# shellcheck shell=bash
# Sourced by deploy.sh. Only the wizard handles restore credentials.
has_volume() { grep -Fxq -- "$1" <<< "$volumes"; }

export_ledger() {
  local dir
  say '将停止服务并导出当前账本。旧机保持停机，避免两台服务器同时记账。' \
    'Setup will stop this service, export the current ledger and leave it stopped to prevent conflicting writes.'
  confirm '现在停机导出吗？' 'Stop and export now?'
  dir=$(mktemp -d "$HOME/slowbooks-export.XXXXXXXX")
  local original=("${docker_cli[@]}" compose -p "$project" -f "$file" -f "compose.$(setting SLOWBOOKS_INGRESS).yaml")
  "${original[@]}" build slowbooks
  "${original[@]}" stop
  say "如需回退，请在新机停服后运行 ${original[*]} start" \
    "For rollback, stop the new server first, then run ${original[*]} start"
  "${original[@]}" run --rm --no-deps -T slowbooks node server/recovery.ts verify-export "$edition" ||
    fail '导出校验失败。请检查原账本和密钥，旧机仍处于停机状态。' \
      'Export check failed. Check the original ledger and key. This service remains stopped.'
  copy_stopped_ledger "$dir/ledger.sqlite" "${original[@]}"
  chmod 600 "$dir/ledger.sqlite"
  say "已导出 $dir/ledger.sqlite。请安全传到新机，另行保管原 .env。" \
    "Exported $dir/ledger.sqlite. Transfer it securely to the new server. Keep the original .env separately."
  say "新机选择相同登录方式 ($edition) 和操作 3。可用原 .env 读取密钥，或单独输入原账本密钥。" \
    "On the new host choose the same sign-in method ($edition) and action 3. Read the key from the original .env or enter it manually."
  exit 0
}

read_path() {
  case "$answer" in
    /*) input=$answer ;;
    \~/*) input=$HOME/${answer#*/} ;;
    *) input=$launch_dir/$answer ;;
  esac
  [[ -f "$input" && -r "$input" && -s "$input" ]] ||
    fail '找不到可读的文件。请检查路径，建议输入绝对路径。' 'File unreadable or empty. Check the path or enter an absolute path.'
}

select_source() {
  if [[ "$action" == 3 ]]; then
    if [[ "$existing" == true ]] && has_volume "${project}_ledger"; then export_ledger; fi
    say '请先在旧机运行 bash deploy.sh 并选 3 导出，旧机保持停机。' \
      'On the old host run bash deploy.sh and select 3 to export. Keep the old service stopped.'
    source_type='file'
  else
    say '  1  本地文件（.sqlite 或 .enc）' '  1  Local file (.sqlite or .enc)'
    say '  2  Cloudflare R2' '  2  Cloudflare R2'
    say '  3  Amazon S3' '  3  Amazon S3'
    local choices='^[123]?$'
    if has_volume "${project}_snapshots"; then
      say '  4  此服务器上的自动快照' '  4  Automatic snapshots on this server'
      choices='^[1234]?$'
    fi
    field "$choices" '备份来源 [1] ' 'Backup source [1] ' '请选择列表中的编号。' 'Choose a listed number.'
    case "$answer" in
      2) source_type=r2 ;;
      3) source_type=s3 ;;
      4) source_type=volume ;;
      *) source_type='file' ;;
    esac
  fi
  if [[ "$source_type" == file ]]; then
    ask '备份或迁移文件路径 ' 'Backup or exported ledger path '
    read_path
    snapshot=$input
    [[ "$snapshot" == *.sqlite || "$snapshot" == *.enc ]] ||
      fail '请提供 .sqlite 或 .enc 文件。' 'Choose a .sqlite or .enc file.'
    if [[ "$snapshot" == *.enc ]]; then source_type=encrypted; fi
  fi
  original_env=''
  if [[ "$existing" == true ]]; then
    original_env=.env
  else
    ask '原 .env 路径（直接回车可手动输入密钥） ' 'Original .env path (Enter to type keys manually) '
    if [[ -n "$answer" ]]; then read_path; original_env=$input; fi
  fi
  key=$(read_key LEDGER_ENCRYPTION_KEY)
  if [[ "$source_type" != file && "$source_type" != volume ]]; then
    backup_key=$(read_key BACKUP_ENCRYPTION_KEY)
  fi
}

# Read literal values only. Never execute an imported configuration.
original_value() {
  if [[ -n "$original_env" ]]; then
    sed -n "s/^$1=//p" "$original_env" | tail -n 1 | tr -d '\r'
  fi
}
read_key() {
  local value
  value=$(original_value "$1")
  while [[ ! "$value" =~ ^[A-Za-z0-9+/]{43}=$ ]]; do
    hidden "原 $1（隐藏输入） " "Original $1 (hidden) "
    value=$answer
    if [[ ! "$value" =~ ^[A-Za-z0-9+/]{43}=$ ]]; then
      say '密钥格式有误，请粘贴原始 Base64 值。' 'Invalid key. Paste the original Base64 value.' >&2
    fi
  done
  printf '%s' "$value"
}

bucket_field() {
  local value
  value=$(original_value "$1")
  value=${value:-${2:-}}
  prompt "$1 [$value] " "$1 [$value] " >&2
  IFS= read -r answer || exit 1
  printf '%s' "${answer:-$value}"
}
read_bucket() {
  if [[ "$(original_value BACKUP_REMOTE)" == "$source_type" ]]; then
    bucket=$(original_value BACKUP_BUCKET)
    prefix=$(original_value BACKUP_PREFIX)
    access=$(original_value BACKUP_ACCESS_KEY_ID)
    secret=$(original_value BACKUP_SECRET_ACCESS_KEY)
    if [[ -n "$bucket" && -n "$access" && -n "$secret" ]]; then
      say "已配置 $source_type  ·  $bucket/${prefix:-slowbooks}" "Configured $source_type  ·  $bucket/${prefix:-slowbooks}"
      field '^[YyNn]?$' '使用原凭据列举并读取备份吗？仅有上传权限时选 n [Y/n] ' \
        'List and read backups with the saved credentials? Choose n for upload-only keys [Y/n] ' \
        '请输入 y 或 n。' 'Enter y or n.'
      if [[ "$answer" != [nN] ]]; then
        region=$(original_value BACKUP_REGION)
        account=$(original_value BACKUP_R2_ACCOUNT_ID)
        jurisdiction=$(original_value BACKUP_R2_JURISDICTION)
        session=$(original_value BACKUP_SESSION_TOKEN)
        return
      fi
    fi
  fi
  bucket=$(bucket_field BACKUP_BUCKET)
  prefix=$(bucket_field BACKUP_PREFIX slowbooks)
  region='' account='' jurisdiction='' session=''
  if [[ "$source_type" == s3 ]]; then
    region=$(bucket_field BACKUP_REGION)
  else
    account=$(bucket_field BACKUP_R2_ACCOUNT_ID)
    jurisdiction=$(bucket_field BACKUP_R2_JURISDICTION)
  fi
  say '请输入可列举和读取对象的凭据。仅供本次使用，输入隐藏。' \
    'Use credentials with list and read access. Input is hidden and used only during recovery.'
  hidden 'Access Key ID ' 'Access Key ID '
  access=$answer
  hidden 'Secret Access Key ' 'Secret Access Key '
  secret=$answer
  if [[ "$source_type" == s3 ]]; then
    hidden 'Session Token（长期凭据直接回车） ' 'Session token (Enter for long-term credentials) '
    session=$answer
  fi
  unset answer
}
send_credentials() {
  printf '%s\n' "$source_type" "$bucket" "$prefix" "$region" "$account" "$jurisdiction" "$access" "$secret" "$session"
}

choose_snapshot() {
  local line count=0 offset=0 i
  local names=() tags=()
  while IFS= read -r line; do
    [[ -n "$line" ]] || continue
    if [[ "$source_type" == volume ]]; then
      [[ "$line" == latest.sqlite || "$line" =~ ^slowbooks-[0-9]{4}-[0-9]{2}-[0-9]{2}\.sqlite$ ]] || continue
    else
      [[ "$line" =~ ^[0-9]{4}-[0-9]{2}-[0-9]{2}\.sqlite\.enc\ \"[a-zA-Z0-9._:-]+\"$ ]] || continue
    fi
    count=$((count+1))
    names[count]=${line%% *}
    tags[count]=${line#* }
  done <<< "$1"
  ((count)) || fail '未找到备份。请检查登录方式、桶和前缀。' 'No backups found. Check the sign-in method, bucket and prefix.'
  say '可用备份（UTC，最新在前）' 'Available backups (UTC, newest first)'
  while true; do
    for ((i=offset+1; i<=count && i<=offset+10; i++)); do printf '  %s  %s\n' "$i" "${names[$i]}"; done
    if ((i<=count)); then say '  n  下一页' '  n  Next page'; fi
    ask '选择编号 [1]，q 取消 ' 'Select a number [1] or q to cancel '
    if [[ "$answer" == q ]]; then exit 0; fi
    if [[ "$answer" == n ]] && ((i<=count)); then offset=$((offset+10)); continue; fi
    answer=${answer:-1}
    if [[ "$answer" =~ ^[1-9][0-9]{0,7}$ ]] && ((answer<=count)); then break; fi
    say '请选择列表中的编号。' 'Choose a listed number.'
  done
  snapshot=${names[$answer]}
  selected_tag=${tags[$answer]}
}

restore_ledger() {
  local target listing previous
  target="slowbooks-$(date +%Y%m%d%H%M%S)-$$"
  if has_volume "${target}_ledger" || has_volume "${target}_snapshots"; then
    fail '目标卷已存在，请重试。' 'Destination volume exists. Please retry.'
  fi
  local recovery=("${docker_cli[@]}" compose -p "$target" -f "$file")
  local run=("${recovery[@]}" run --rm --no-deps -T)
  tmp=$(mktemp .env.XXXXXXXX)
  trap 'rm -f -- "$tmp"' EXIT
  printf 'LEDGER_ENCRYPTION_KEY=%s\nBACKUP_ENCRYPTION_KEY=%s\nBACKUP_REMOTE=off\n' "$key" "${backup_key:-}" > "$tmp"
  export SLOWBOOKS_ENV_FILE="$tmp"
  say '正在准备校验工具 …' 'Preparing verification tools …'
  "${recovery[@]}" build slowbooks
  case "$source_type" in
    s3|r2)
      read_bucket
      listing=$(send_credentials | "${docker_cli[@]}" run --rm -i "slowbooks:$edition" node server/recovery.ts list "$edition") ||
        fail '读取清单失败，请检查网络、桶、区域、前缀和列举权限。' \
          'Listing failed. Check connectivity, bucket, region, prefix and list permission.'
      choose_snapshot "$listing" ;;
    volume)
      listing=$("${docker_cli[@]}" run --rm --network none -v "${project}_snapshots:/source:ro" "slowbooks:$edition" sh -ec '
        cd /source
        if test -f latest.sqlite; then echo latest.sqlite; fi
        for f in slowbooks-*.sqlite; do if test -f "$f"; then echo "$f"; fi; done | sort -r')
      choose_snapshot "$listing" ;;
  esac
  say "将恢复 $snapshot 到新项目 ${target}，保留旧卷，暂时关闭异地上传。" \
    "Restore $snapshot to new project $target. Original volumes are kept and off-site uploads stay off."
  if [[ "$existing" == true ]]; then
    say '校验通过后将备份原配置，停止原服务并切换到新卷。恢复点之后的交易不会合并。' \
      'After verification, setup saves the old settings, stops the old service and switches volumes. Later entries are not merged.'
  fi
  confirm "请确认其他服务器已停机。恢复并启动 $url 吗？" \
    "Confirm other servers are stopped. Restore and start $url?"
  say '正在恢复并校验账本 …' 'Restoring and verifying the ledger …'
  local dest=/app/data/slowbooks.sqlite
  case "$source_type" in
    s3|r2)
      send_credentials | "${run[@]}" slowbooks node server/recovery.ts restore "$edition" "$snapshot" "$selected_tag" ||
        fail '恢复失败。请检查读取权限、密钥和登录方式。如果备份已更新，请重新选择。' \
          'Restore failed. Check read permission, keys and sign-in method. Select again if the backup changed.'
      unset access secret session ;;
    volume)
      "${run[@]}" -v "${project}_snapshots:/source:ro" slowbooks node server/backup.ts "/source/$snapshot" "$dest" "$edition" ;;
    file|encrypted)
      "${run[@]}" slowbooks sh -ec '
        umask 077
        cat > "/tmp/backup.$1"
        node server/backup.ts "/tmp/backup.$1" "$2" "$3"
      ' sh "${snapshot##*.}" "$dest" "$edition" < "$snapshot" ||
        fail '恢复失败。请检查备份文件、密钥和登录方式。' 'Restore failed. Check the backup file, keys and sign-in method.' ;;
  esac
  unset SLOWBOOKS_ENV_FILE backup_key
  rm -f -- "$tmp"
  trap - EXIT
  if [[ "$existing" == true ]]; then
    previous=$(mktemp .env.previous.XXXXXXXX)
    cat .env > "$previous"
    tmp=$(mktemp .env.XXXXXXXX)
    trap 'rm -f -- "$tmp"' EXIT
    sed -E '/^(COMPOSE_PROJECT_NAME|BACKUP_REMOTE)=/d' "$previous" > "$tmp"
    printf '\nBACKUP_REMOTE=off\nCOMPOSE_PROJECT_NAME=%s\n' "$target" >> "$tmp"
    say "原配置已保存至 ${previous}。回退时先停新项目，再还原此文件为 .env 并启动 ${project}。" \
      "Previous settings saved to $previous. To roll back, stop the new project, restore this file as .env and start $project."
    if has_volume "${project}_ledger"; then "${compose[@]}" stop; fi
    mv "$tmp" .env
    trap - EXIT
  fi
  project=$target
}
