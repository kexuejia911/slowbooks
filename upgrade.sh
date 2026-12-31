# shellcheck shell=bash
# Only for installed release archives. Never replace a working tree.
newer_release() {
  local major minor patch old_major old_minor old_patch
  IFS=. read -r major minor patch <<< "$1"
  IFS=. read -r old_major old_minor old_patch <<< "$2"
  (( major > old_major || (major == old_major &&
      (minor > old_minor || (minor == old_minor && patch > old_patch))) ))
}

upgrade_download() {
  curl -q -fsSL --proto '=https' --proto-redir '=https' --retry 2 --connect-timeout 15 \
    --max-time 300 -o "$2" "https://github.com/kexuejia911/slowbooks/releases/$1" ||
    fail '无法下载正式发行文件，请检查网络和 GitHub Release。' \
      'Could not download release files. Check your connection and GitHub Releases.'
}

image_identity() {
  "${docker_cli[@]}" inspect --format '{{with .ImageManifestDescriptor}}{{.Digest}}{{else}}{{.Image}}{{end}} {{.Config.Image}}' "$1" 2>/dev/null ||
    "${docker_cli[@]}" inspect --format '{{.Image}} {{.Config.Image}}' "$1"
}

# Remember the actual images in use, including the proxy built by Compose.
save_image() {
  local id data digest tag saved probe actual
  id=$("${compose[@]}" ps -q "$1")
  [[ -n "$id" && "$id" != *$'\n'* ]] ||
    fail '请先启动原项目，确认只有一个服务实例。' 'Start the original project with a single service instance first.'
  data=$(image_identity "$id")
  read -r digest tag <<< "$data"
  [[ "$digest" =~ ^sha256:[0-9a-f]{64}$ && -n "$tag" ]] ||
    fail '无法确认当前镜像。' 'Could not identify the current image.'
  # With containerd the running container's config digest may not be a
  # runnable image ID. Pin its tag before building and compare a stopped probe.
  saved="slowbooks-rollback:${stage##*.}-$1"
  "${docker_cli[@]}" image tag "$tag" "$saved"
  probe=$("${docker_cli[@]}" create --network none "$saved" /bin/true)
  actual=$(image_identity "$probe")
  "${docker_cli[@]}" container rm "$probe" >/dev/null
  if [[ "${actual%% *}" != "$digest" ]]; then
    "${docker_cli[@]}" image rm "$saved" >/dev/null
    fail '镜像标签与当前运行的服务不一致。请检查部署，已停止升级。' \
      'Image tag does not match the running service. Check the deployment before upgrading.'
  fi
  printf '%s %s\n' "$saved" "$tag" >> "$stage/images"
}

rollback_upgrade() {
  local status=$? saved tag
  trap - EXIT INT TERM
  set +e
  rm -f -- "$stage/.env.key"
  if [[ -f "$stage/images" ]]; then
    while read -r saved tag; do
      if "${docker_cli[@]}" image tag "$saved" "$tag"; then
        "${docker_cli[@]}" image rm "$saved" >/dev/null
      else
        rollback_error=true
      fi
    done < "$stage/images"
  fi
  if [[ "$stopping" == true ]]; then
    say '升级未完成，正在恢复原版本 …' 'Upgrade incomplete. Restoring the previous version …'
    if [[ -d "$stage/previous" ]]; then
      if [[ -d "$installation" ]]; then mv "$installation" "$stage/failed" || rollback_error=true; fi
      if [[ ! -e "$installation" ]]; then mv "$stage/previous" "$installation" || rollback_error=true; fi
    fi
    if [[ "$rollback_error" == false ]] && cd "$installation" &&
      "${compose[@]}" up -d --no-build --force-recreate --wait --wait-timeout 120; then
      say '已重新启动原版本。' 'Previous version restarted.'
    else
      say "自动回退失败。请保留数据卷，检查 $installation 和 $stage 后手动启动原版本。" \
        "Rollback failed. Keep the volumes. Check $installation and $stage before starting the previous version manually." >&2
    fi
  else
    rm -rf -- "$stage"
  fi
  rmdir "$lock"
  exit "$status"
}

prepare_upgrade() {
  local format installed pattern checksum archive package actual next
  local check=(sha256sum)
  if ! command -v sha256sum >/dev/null; then check=(shasum -a 256); fi
  if ! command -v "${check[0]}" >/dev/null || ! command -v unzip >/dev/null; then
    fail '请安装 unzip 和 sha256sum 或 shasum。' 'Install unzip and either sha256sum or shasum.'
  fi
  pattern='(0|[1-9][0-9]{0,7})\.(0|[1-9][0-9]{0,7})\.(0|[1-9][0-9]{0,7})'
  read -r current_version installed format < release.txt
  [[ "$current_version" =~ ^${pattern}$ && "$installed" == "$edition" && "$format" =~ ^[1-9][0-9]*$ &&
    ! -e .git && ! -f compose.local.yaml && ! -L .env && ! -L release.txt ]] ||
    fail '安装包信息不匹配，已停止升级。' 'Release metadata mismatch. Upgrade stopped.'
  [[ -z "$(setting DATA_DIR)" || "$(setting DATA_DIR)" == /app/data ]] ||
    fail '自定义数据目录需要手动升级。' 'Upgrade custom data directories manually.'
  installation=$(pwd -P)
  stage=$(mktemp -d "${installation%/*}/.slowbooks-upgrade.XXXXXXXX")
  lock="$installation.upgrade-lock"
  mkdir "$lock" || { rmdir "$stage"; fail '已有升级在进行，请检查升级锁。' 'Upgrade already in progress. Check the upgrade lock.'; }
  stopping=false
  rollback_error=false
  trap rollback_upgrade EXIT
  trap 'exit 130' INT TERM
  say "当前版本 v$current_version · 正在检查 GitHub 正式版 …" "Installed v$current_version · Checking GitHub Releases …"
  upgrade_download latest/download/SHA256SUMS "$stage/SHA256SUMS"
  archive=$(awk -v suffix="-$edition.zip" 'NF==2 && index($2,"slowbooks-")==1 && substr($2,length($2)-length(suffix)+1)==suffix {print $2}' "$stage/SHA256SUMS")
  latest=${archive#slowbooks-}
  latest=${latest%-"$edition".zip}
  [[ "$latest" =~ ^${pattern}$ && "$archive" == "slowbooks-$latest-$edition.zip" ]] ||
    fail '未找到匹配的正式版。' 'No matching stable release found.'
  checksum=$(awk -v name="$archive" '$2==name {print $1}' "$stage/SHA256SUMS")
  [[ "$checksum" =~ ^[0-9a-f]{64}$ ]] || fail '校验清单无效。' 'Invalid checksum manifest.'
  if ! newer_release "$latest" "$current_version"; then
    say "没有高于 v$current_version 的正式版。" "No stable release newer than v$current_version."
    exit 0
  fi
  say '将保留配置和数据卷。构建成功后会短暂停机并备份账本，期间请勿记账。' \
    'Settings and volumes will be kept. Pause bookkeeping during the short shutdown and backup after the build.'
  confirm "从 v$current_version 升级到 v$latest 吗？" "Upgrade from v$current_version to v$latest?"
  upgrade_download "download/v$latest/$archive" "$stage/package.zip"
  actual=$("${check[@]}" < "$stage/package.zip")
  [[ "${actual%% *}" == "$checksum" ]] || fail '安装包校验失败。' 'Package checksum mismatch.'
  package=${archive%.zip}
  next="$stage/$package"
  unzip -Z1 "$stage/package.zip" | awk -v root="$package/" '
    index($0,root)!=1 || /(^|\/)\.\.?($|\/)|\\/ {exit 1}
    END {if(!NR) exit 1}' || fail '安装包路径无效。' 'Invalid package paths.'
  (umask 022; unzip -q "$stage/package.zip" -d "$stage")
  if ! [[ ! -L "$next" && -z "$(find "$next" -type l -print -quit)" &&
    -f "$next/release.txt" && "$(<"$next/release.txt")" == "$latest $edition $format" &&
    -f "$next/editions/$edition/start.ts" && -f "$next/$overlay" && -f "$next/deploy.sh" &&
    -f "$next/dependencies.sh" && -f "$next/upgrade.sh" && -f "$next/.dockerignore" &&
    ! -e "$next/.env" && ! -e "$next/.env.tunnel" && ! -e "$next/.slowbooks-docker" ]] ||
    ! grep -Fxq "    image: slowbooks:$edition" "$next/compose.yaml"; then
      fail '新版账本格式、登录方式或文件不匹配，已停止升级。' \
        'Incompatible ledger format, sign-in method or release files. Upgrade stopped.'
  fi
  cat .env > "$next/.env"
  if [[ "$ingress" == tunnel ]]; then cat .env.tunnel > "$next/.env.tunnel"; fi
  save_image slowbooks
  if [[ "$ingress" == caddy ]]; then save_image caddy; fi
  (cd "$next"; "${compose[@]}" build)
  if [[ "$ingress" == tunnel ]]; then (cd "$next"; "${compose[@]}" pull cloudflared); fi
  say '正在停服并校验升级前的账本 …' 'Stopping the service and verifying the pre-upgrade ledger …'
  stopping=true
  "${compose[@]}" stop
  local old_image
  old_image=$(awk 'NR==1 {print $1}' "$stage/images")
  grep '^LEDGER_ENCRYPTION_KEY=' .env > "$stage/.env.key"
  "${docker_cli[@]}" run --rm --network none --env-file "$stage/.env.key" -v "${project}_ledger:/app/data:ro" \
    "$old_image" node server/recovery.ts verify-export "$edition" ||
    fail '旧账本校验失败，无法升级。' 'Original ledger verification failed.'
  copy_stopped_ledger "$stage/ledger.sqlite" "${compose[@]}"
  chmod 600 "$stage/ledger.sqlite"
  "${docker_cli[@]}" run --rm -i --network none --env-file "$stage/.env.key" "slowbooks:$edition" sh -ec '
    umask 077
    cat > /tmp/input.sqlite
    node server/backup.ts /tmp/input.sqlite /tmp/verified.sqlite "$1"
  ' sh "$edition" < "$stage/ledger.sqlite" ||
    fail '新版无法验证账本副本，已停止升级。' 'The new version could not verify the ledger copy.'
  rm -f -- "$stage/.env.key" "$stage/package.zip"
  mv "$installation" "$stage/previous"
  mv "$next" "$installation"
  cd "$installation"
}

finish_upgrade() {
  trap - EXIT INT TERM
  rmdir "$lock"
  say "已升级至 v${latest}。旧安装目录和升级前的账本副本位于 ${stage}，请妥善保管。" \
    "Upgraded to v$latest. Keep the previous installation and pre-upgrade ledger copy in $stage private."
}
