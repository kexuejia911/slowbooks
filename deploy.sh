#!/usr/bin/env bash
# Runs from a source checkout or from either edition's extracted ZIP.
set +x
set -euo pipefail
umask 077
unset SLOWBOOKS_ENV_FILE
launch_dir=$PWD
cd -- "$(dirname -- "$0")"

# install.sh passes the choice for this run only.
upgrade_only=false
case "${1:-}" in
  --upgrade)
    upgrade_only=true
    language=zh
    if [[ "${2:-}" == --lang=en ]]; then language=en; fi
    ;;
  --lang=zh|--lang=en) language=${1#--lang=} ;;
  *)
    while true; do
      printf 'SlowBooks  ·  请选择语言 / Choose a language\n  1  简体中文\n  2  English\n[1/2] '
      IFS= read -r answer || exit 1
      case "$answer" in
        1|zh) language=zh; break ;;
        2|en) language=en; break ;;
        *) echo '请输入 1 或 2 / Enter 1 or 2.' ;;
      esac
    done
    ;;
esac

prompt() {
  if [[ "$language" == en ]]; then printf '%s' "$2"; else printf '%s' "$1"; fi
}
say() { prompt "$1" "$2"; printf '\n'; }
fail() { say "$1" "$2" >&2; exit 1; }

release_install() {
  [[ -f release.txt && ! -L release.txt && ! -e .git && ! -f compose.local.yaml ]]
}
if [[ "$upgrade_only" == true ]] && { ! release_install || [[ ! -f .env ]]; }; then
  fail '一键升级适用于已安装的正式发行包。源码目录和未安装的目录不会被替换。' \
    'One-click upgrade requires an installed release package. Source checkouts and unconfigured folders are unchanged.'
fi

ask() {
  prompt "$1" "$2"
  IFS= read -r answer || fail '输入已结束。请在终端运行 bash deploy.sh。' 'Input ended. Run bash deploy.sh in a terminal.'
}
hidden() {
  prompt "$1" "$2" >&2
  IFS= read -rs answer || fail '输入中断。' 'Input interrupted.'
  printf '\n' >&2
}
new_key() {
  local generated
  generated=$("${docker_cli[@]}" run --rm --network none "$image" node -p "require('node:crypto').randomBytes(32).toString('base64')") ||
    fail '生成密钥失败，请检查 Docker。' 'Could not generate the key. Check Docker.'
  [[ "$generated" =~ ^[A-Za-z0-9+/]{43}=$ ]] || fail '密钥格式异常。' 'Unexpected key format.'
  printf '%s' "$generated"
}
confirm() {
  ask "$1 [y/N] " "$2 [y/N] "
  case "$answer" in
    y|Y|yes|YES) ;;
    *) say '已取消。' 'Canceled.'; exit 0 ;;
  esac
}
field() {
  while true; do
    ask "$2" "$3"
    if [[ "$answer" =~ $1 ]]; then return; fi
    say "$4" "$5"
  done
}

say 'SlowBooks  ·  设置' 'SlowBooks  ·  Setup'
say '按回车使用方括号中的默认值。随时按 Ctrl+C 退出。' \
  'Press Enter for the default in brackets. Press Ctrl+C at any time to quit.'
echo
say '[1/5] 检查本机环境' '[1/5] Check this computer'
[[ -f compose.yaml && -f Dockerfile ]] || fail '请先完整解压 SlowBooks，再运行包内的 deploy.sh。' 'Extract the entire SlowBooks ZIP before running deploy.sh.'
# shellcheck source=dependencies.sh
source ./dependencies.sh
if release_install; then ensure_tools archive; else ensure_tools deploy; fi
ensure_docker
say 'Docker 和 Compose 已就绪。' 'Docker and Compose are ready.'

echo
say '[2/5] 登录方式' '[2/5] Sign-in method'
existing=false
if [[ -e .env || -L .env ]]; then
  [[ -f .env && ! -L .env ]] || fail '请检查 .env，向导不会写入链接或目录。' 'Check .env. The wizard cannot use a symbolic link or directory.'
  IFS= read -r marker < .env || fail '已有空白或不完整的 .env，请检查原配置。' 'Your .env file is empty or incomplete. Check the original configuration.'
  case "$marker" in
    '# SlowBooks wizard: cloudflare') edition=cloudflare ;;
    '# SlowBooks wizard: local') edition=local ;;
    *) fail '已有手工配置的 .env。已保留原文件，请按 docs/deployment.md 的手动部署说明启动。' \
      'Your custom .env is unchanged. Follow the manual setup instructions in docs/deployment.en.md.' ;;
  esac
  grep -Eq '^LEDGER_ENCRYPTION_KEY=[A-Za-z0-9+/]{43}=$' .env ||
    fail '原账本密钥缺失或格式不符。请从离线备份恢复原 .env，切勿生成新密钥。' \
      'The ledger key is missing or invalid. Restore your original .env from an offline backup. Do not generate a new key.'
  existing=true
  say '找到上次向导保存的 .env。将沿用原登录方式、密钥和配置。' \
    'Found a previous setup. The wizard will reuse your sign-in method, key and settings from .env.'
else
  if [[ -f compose.local.yaml ]]; then
    say '  1  Cloudflare Access（默认），使用 Cloudflare 验证邮箱' \
      '  1  Cloudflare Access (default), verify your email with Cloudflare'
    say '  2  用户名和密码，由 SlowBooks 验证' \
      '  2  Username and password, verified by SlowBooks'
    field '^[12qQ]?$' \
      '选择登录方式 [1]，输入 q 退出。' 'Sign-in method [1] or q to quit. ' \
      '请输入 1 或 2。' 'Enter 1 or 2.'
    case "$answer" in
      1|'') edition=cloudflare ;;
      2) edition=local ;;
      q|Q) exit 0 ;;
    esac
  elif [[ -f editions/local/start.ts ]]; then
    edition=local
  else
    edition=cloudflare
  fi
fi
[[ -f "editions/$edition/start.ts" ]] || fail '当前安装与原登录方式不符。请回到原目录，切勿更换账本密钥。' \
  'Sign-in method mismatch. Use the original installation and keep the original ledger key.'
file=compose.yaml
if [[ "$edition" == local && -f compose.local.yaml ]]; then file=compose.local.yaml; fi
grep -Fq "image: slowbooks:$edition" "$file" || fail 'Compose 与所选登录方式不符，请重新检查发行包。' \
  'The Compose file does not match your sign-in method. Check the release package.'
if [[ "$edition" == local ]]; then
  say '使用 SlowBooks 用户名和密码登录。' 'Sign in with a SlowBooks username and password.'
else
  say '使用 Cloudflare Access 登录。' 'Sign in with Cloudflare Access.'
fi

local_config() {
  field '^[a-zA-Z0-9_.-]{1,64}$' \
    '设置登录用户名（字母、数字、点、下划线或短横线） ' 'Choose a username (letters, digits, dots, underscores or hyphens) ' \
    '请输入 1 到 64 个允许的字符。' 'Use 1 to 64 of the allowed characters.'
  local username="$answer" password repeat hash
  while true; do
    prompt '设置登录密码（至少 12 个字符，输入不显示） ' 'Choose a password (at least 12 characters, input hidden) '
    IFS= read -rs password || fail '密码输入中断。' 'Password entry interrupted.'
    printf '\n'
    if (( ${#password} < 12 || ${#password} > 512 )); then say '密码长度应为 12 到 512 个字符。' 'Use 12 to 512 characters.'; continue; fi
    prompt '再输一次密码 ' 'Repeat your password '
    IFS= read -rs repeat || fail '密码输入中断。' 'Password entry interrupted.'
    printf '\n'
    if [[ "$password" == "$repeat" ]]; then break; fi
    say '两次密码不同，请重试。' 'Passwords do not match. Try again.'
  done
  say '正在生成密码哈希。首次运行可能需要下载 Node.js 镜像。' \
    'Hashing the password. Docker may need to download the Node.js image on the first run.'
  hash=$(printf '%s' "$password" | "${docker_cli[@]}" run --rm -i --network none \
    "$image" node --input-type=module-typescript -e "$(<editions/local/password.ts)") ||
    fail '无法生成密码哈希。请检查镜像下载、密码助手文件和密码长度。' \
      'Could not hash the password. Check the image download, password helper and password length.'
  unset password repeat
  [[ "$hash" =~ ^LOCAL_PASSWORD_HASH=[0-9a-f]{32}:[0-9a-f]{128}$ ]] || fail '密码哈希格式异常。' 'Unexpected password hash format.'
  config=$(printf 'LOCAL_USERNAME=%s\n%s' "$username" "$hash")
}

cloudflare_config() {
  say '请先在 Cloudflare Zero Trust 创建 Self-hosted 应用，保护整个域名（含 /api/*），只放行你的邮箱。' \
    'First create a self-hosted app in Cloudflare Zero Trust. Protect the whole hostname, including /api/*, and allow only your email.'
  local domain aud
  field '^(https://)?[a-z0-9-]+\.cloudflareaccess\.com/?$' \
    '团队域名（如 myteam.cloudflareaccess.com） ' 'Team domain (for example, myteam.cloudflareaccess.com) ' \
    '请输入团队的 cloudflareaccess.com 地址，不要填网站域名。' 'Enter your team address ending in .cloudflareaccess.com.'
  domain=${answer#https://}
  field '^[A-Za-z0-9_-]+$' \
    '从应用详情复制 Application Audience (AUD) Tag ' 'Paste the Application Audience (AUD) Tag from the app details ' \
    '请检查 AUD，不要填 API 密钥或带空格的内容。' 'Check the AUD. Avoid spaces and never enter an API key.'
  aud=$answer
  field '^[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}$' \
    '唯一允许登录的邮箱 ' 'Only allow this email address ' \
    '请输入完整邮箱，例如 owner@example.com。' 'Enter a complete email address such as owner@example.com.'
  config=$(printf 'CF_TEAM_DOMAIN=https://%s\nCF_AUD=%s\nCF_EMAIL=%s' "${domain%/}" "$aud" "$answer")
}

valid_domain() {
  local LC_ALL=C
  local pattern='^([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$'
  [[ "$1" == localhost && "$edition" == local ]] ||
    [[ ${#1} -le 253 && "$1" != *.localhost && "$1" =~ $pattern ]]
}
valid_port() {
  [[ "$1" =~ ^[1-9][0-9]{3,4}$ ]] && (( $1 >= 1024 && $1 <= 65535 ))
}
setting() {
  sed -n "s/^$1=//p" .env
}
project=slowbooks
if [[ "$existing" == true ]]; then
  project=$(setting COMPOSE_PROJECT_NAME)
  project=${project:-slowbooks}
  [[ "$project" =~ ^[a-z0-9][a-z0-9_-]*$ ]] || fail '请检查 Compose 项目名。' 'Check the Compose project name.'
  say '  1  使用原配置启动或重试' '  1  Start or retry with existing settings'
else
  say '  1  全新安装' '  1  New installation'
fi
say '  2  恢复备份（本地、R2 或 S3）' '  2  Restore a backup (local, R2 or S3)'
say '  3  迁移服务器（旧机导出，新机导入）' '  3  Move servers (export here or import on a new host)'
choices='^[123qQ]?$'
if [[ "$existing" == true ]]; then
  say '  4  设置自动备份（仅本地、R2 或 S3）' '  4  Configure automatic backups (local only, R2 or S3)'
  choices='^[1234qQ]?$'
  if release_install; then
    say '  5  升级到最新正式版' '  5  Upgrade to the latest stable release'
    choices='^[12345qQ]?$'
  fi
fi
if [[ "$upgrade_only" == true ]]; then
  action=5
else
  field "$choices" '选择操作 [1] ' 'Choose an action [1] ' '请选择列表中的编号。' 'Choose a listed number.'
  action=${answer:-1}
fi
case "$action" in q|Q) exit 0 ;; esac
restoring=false
if [[ "$action" != 1 || "$existing" == false || "$project" != slowbooks || -n "$previous_target" ]]; then
  volumes=$("${docker_cli[@]}" volume ls --format '{{.Name}}') || fail '无法检查已有数据卷，请检查 Docker 权限。' 'Cannot check existing volumes. Check your Docker permissions.'
  if [[ "$action" == 1 || "$action" == 4 || "$action" == 5 ]]; then
    if [[ "$existing" == true ]]; then
      grep -Fxq "${project}_ledger" <<< "$volumes" ||
        fail '找不到账本卷。请检查 Docker 环境或选择恢复备份。' \
          'Ledger volume missing. Check the Docker environment or choose recovery.'
    elif grep -Eq '^slowbooks_(ledger|snapshots)$' <<< "$volumes"; then
      fail '已发现 slowbooks 数据卷。请回到原部署目录启动，或先恢复原 .env。不会重新生成密钥。' \
        'Found existing SlowBooks volumes. Restore your original .env or use the original installation folder.'
    fi
  else
    if [[ "$existing" == true && -n "$(setting DATA_DIR)" && "$(setting DATA_DIR)" != /app/data ]]; then
      fail '自定义数据目录请用手动恢复步骤。' 'Use manual recovery for a custom data directory.'
    fi
    # shellcheck source=recovery.sh
    source ./recovery.sh
    restoring=true
    select_source
  fi
fi
echo
say '[3/5] 访问方式和账本设置' '[3/5] Site access and ledger settings'
port=3000
if [[ "$existing" == false ]]; then
  if [[ "$edition" == cloudflare ]]; then
    say '  1  Cloudflare Tunnel（默认），使用已有隧道的 Token，无需开放入站端口' \
      '  1  Cloudflare Tunnel (default) with an existing tunnel token, no inbound ports'
    say '  2  自有域名 + Caddy 自动 HTTPS，开放 TCP 80 和 443' \
      '  2  Your domain with Caddy automatic HTTPS on TCP 80 and 443'
  else
    say '  1  自有域名 + Caddy 自动 HTTPS（默认），开放 TCP 80 和 443' \
      '  1  Your domain with Caddy automatic HTTPS on TCP 80 and 443 (default)'
    say '  2  localhost，仅在这台电脑上使用 HTTP' \
      '  2  localhost, HTTP on this computer only'
  fi
  field '^[12]?$' '选择访问方式 [1] ' 'Access option [1] ' '请输入 1 或 2。' 'Enter 1 or 2.'
  ingress=caddy
  if [[ "$edition" == cloudflare && "$answer" != 2 ]]; then ingress=tunnel; fi
  if [[ "$edition" == local && "$answer" == 2 ]]; then ingress=localhost; fi
  if [[ "$ingress" == localhost ]]; then
    site=localhost
    while true; do
      ask '本机端口 [3000] ' 'Local port [3000] '
      port=${answer:-3000}
      if ! valid_port "$port"; then
        say '请输入 1024 到 65535 之间的数字。' 'Enter a number from 1024 to 65535.'
      elif (exec 3<>"/dev/tcp/127.0.0.1/$port") 2>/dev/null; then
        say '端口已被占用，试试另一个端口。' 'That port is in use. Try another one.'
      else
        break
      fi
    done
  else
    while true; do
      ask '访问域名（例如 books.example.com，不含协议、端口或路径） ' 'Site hostname (e.g. books.example.com, no scheme, port or path) '
      site=$answer
      if [[ "$site" != localhost ]] && valid_domain "$site"; then break; fi
      say '域名无效。请输入小写域名，不能使用 IP 地址。' 'Invalid hostname. Use a lowercase domain, never an IP address.'
    done
  fi
else
  site=$(setting SLOWBOOKS_DOMAIN)
  ingress=$(setting SLOWBOOKS_INGRESS)
  port=$(setting SLOWBOOKS_PORT)
  valid_domain "$site" || fail '请检查 .env 中的 SLOWBOOKS_DOMAIN。' 'Check SLOWBOOKS_DOMAIN in .env.'
  [[ "$(setting COMPOSE_FILE)" == "$file:compose.$ingress.yaml" ]] ||
    fail '请核对 .env 中的 COMPOSE_FILE 和入口方式。' 'Check COMPOSE_FILE and ingress in .env.'
fi
if [[ "$site" == localhost ]]; then
  if [[ "$ingress" != localhost ]] || ! valid_port "$port"; then
    fail '请检查 localhost 入口和端口。' 'Check the localhost ingress and port.'
  fi
  url="http://localhost:$port"
else
  url="https://$site"
  if [[ "$ingress" == tunnel && "$edition" == cloudflare ]]; then
    say "请在 Zero Trust 为已有隧道添加公开主机名 ${site}，服务选择 HTTP，地址为 127.0.0.1:3000。保留原 Host 并启用边缘 HTTPS 重定向。" \
      "In Zero Trust, route $site through the tunnel to HTTP 127.0.0.1:3000. Preserve Host and enable HTTPS redirects at the edge."
    if [[ "$existing" == true ]]; then
      if [[ ! -f .env.tunnel || -L .env.tunnel ]] || ! grep -Eq '^TUNNEL_TOKEN=[A-Za-z0-9_+/-]{32,}={0,2}$' .env.tunnel; then
        fail '请恢复私有文件 .env.tunnel。' 'Restore the private .env.tunnel file.'
      fi
    else
      [[ ! -e .env.tunnel && ! -L .env.tunnel ]] || fail '已有 .env.tunnel，请先检查原配置。' 'Check the existing .env.tunnel file first.'
      while true; do
        prompt '粘贴 Tunnel Token（只填令牌，输入隐藏） ' 'Paste the tunnel token only (hidden) '
        IFS= read -rs token || fail '令牌输入中断。' 'Token entry interrupted.'
        printf '\n'
        if [[ "$token" =~ ^[A-Za-z0-9_+/-]{32,}={0,2}$ ]]; then break; fi
        say '令牌格式无效。' 'Invalid token format.'
      done
    fi
  elif [[ "$ingress" == caddy ]]; then
    say "Caddy 将为 $site 自动申请和续期证书。请先配置 DNS 并开放 TCP 80、443，确保端口空闲。" \
      "Caddy will obtain and renew a certificate for $site. Set up DNS and make TCP 80 and 443 available and reachable."
    if [[ "$edition" == cloudflare ]]; then
      say 'Cloudflare 请使用完全（严格）模式，开启边缘 HTTPS 重定向并允许 ACME 验证。详见 docs/deployment.md。' \
        'Use Full (strict) in Cloudflare, redirect to HTTPS at the edge and allow ACME validation. See docs/deployment.en.md.'
    fi
  else
    fail '域名和入口配置不匹配。' 'Hostname and ingress do not match.'
  fi
fi
overlay="compose.$ingress.yaml"
[[ -f "$overlay" ]] || fail "缺少 ${overlay}，请检查安装目录。" "Missing $overlay. Check the installation."
say "访问地址 $url" "Site address  $url"
image=$(awk '/^FROM node:/ {print $2; exit}' Dockerfile)
provider=off
backup_config=BACKUP_REMOTE=off
if [[ "$action" == 4 || ( "$existing" == false && "$restoring" == false ) ]]; then
  # shellcheck source=backup-settings.sh
  source ./backup-settings.sh
fi
if [[ "$existing" == false ]]; then
  if [[ "$edition" == local ]]; then local_config; else cloudflare_config; fi
  say '请单独离线备份 .env。丢失密钥将无法恢复账本和快照。默认只做本地快照。' \
    'Back up .env separately offline. Losing the key makes the ledger and snapshots unrecoverable. Snapshots stay local by default.'
  if [[ "$restoring" == false ]]; then
    backup_settings
    if [[ "$provider" == off ]]; then
      confirm "创建账本并在 $url 启动 SlowBooks 吗？首次启动将绑定登录方式。" \
        "Create the ledger and start SlowBooks at $url? The first start binds the sign-in method."
    fi
    key=$(new_key)
    [[ "$backup_config" != *"BACKUP_ENCRYPTION_KEY=$key"* ]] || fail '两把密钥必须不同。' 'The two keys must differ.'
  fi
fi

export SLOWBOOKS_DOMAIN="$site" SLOWBOOKS_PORT="$port"
compose=("${docker_cli[@]}" compose -p "$project" -f "$file" -f "$overlay")
if [[ "$restoring" == true ]]; then
  restore_ledger
  compose=("${docker_cli[@]}" compose -p "$project" -f "$file" -f "$overlay")
elif [[ "$action" == 4 ]]; then
  change_backups
elif [[ "$action" == 5 ]]; then
  # shellcheck source=upgrade.sh
  source ./upgrade.sh
  prepare_upgrade
elif [[ "$existing" == true ]]; then
  confirm "使用原配置重新构建并启动 $url 吗？运行中的服务可能短暂中断。" \
    "Rebuild and start $url with your existing settings? This may briefly interrupt service."
fi
if [[ "$existing" == false ]]; then
  tmp=$(mktemp .env.XXXXXXXX)
  trap 'rm -f -- "$tmp"' EXIT
  printf '# SlowBooks wizard: %s\nCOMPOSE_FILE=%s:%s\nSLOWBOOKS_DOMAIN=%s\nSLOWBOOKS_INGRESS=%s\nSLOWBOOKS_PORT=%s\nLEDGER_ENCRYPTION_KEY=%s\n%s\n%s\n' \
    "$edition" "$file" "$overlay" "$site" "$ingress" "$port" "$key" "$config" "$backup_config" > "$tmp"
  printf 'COMPOSE_PROJECT_NAME=%s\n' "$project" >> "$tmp"
  ln "$tmp" .env || fail '无法安全创建 .env，已保留原文件。' 'Could not safely create .env. Existing files are unchanged.'
  rm -f -- "$tmp"
  if [[ "$ingress" == tunnel ]]; then
    tmp=$(mktemp .env.XXXXXXXX)
    printf 'TUNNEL_TOKEN=%s\n' "$token" > "$tmp"
    ln "$tmp" .env.tunnel || fail '无法安全创建 .env.tunnel。' 'Could not safely create .env.tunnel.'
    rm -f -- "$tmp"
    unset token
  fi
  trap - EXIT
  unset key config backup_config
fi

echo
say '[4/5] 构建并启动，首次下载可能需要几分钟。' '[4/5] Build and start. Initial downloads may take a few minutes.'
if [[ "$action" == 5 ]]; then
  "${compose[@]}" up -d --no-build --force-recreate --wait --wait-timeout 120 ||
    fail '新版启动失败。' 'The new version failed to start.'
else
  "${compose[@]}" up -d --build --wait --wait-timeout 120 ||
    fail '配置已保留。请检查镜像下载、端口和服务健康状态，再运行 bash deploy.sh。' \
      'Settings saved. Check image downloads, ports and service health, then retry bash deploy.sh.'
fi

echo
say '[5/5] 检查入口和未登录访问限制' '[5/5] Check ingress and authentication'
expected=401
if [[ "$edition" == cloudflare ]]; then expected=403; fi
if [[ "$ingress" == tunnel ]]; then
  ready=false
  for ((i=0; i<30; i++)); do
    if "${compose[@]}" exec -T slowbooks node server/health.ts cloudflare tunnel; then ready=true; break; fi
    sleep 2
  done
  [[ "$ready" == true ]] ||
    fail 'Tunnel 尚未连通。请检查 .env.tunnel 和出站网络，保留 .env 后重试。' \
      'Tunnel is not connected. Check .env.tunnel and outbound connectivity. Keep .env and retry.'
else
  resolve="localhost:$port:127.0.0.1"
  if [[ "$ingress" == caddy ]]; then resolve="$site:443:127.0.0.1"; fi
  for ((i=0; i<30; i++)); do
    code=$(curl -q --noproxy '*' --resolve "$resolve" -s -o /dev/null -w '%{http_code}' --max-time 3 "$url/api/session" || true)
    if [[ "$code" == "$expected" ]]; then break; fi
    sleep 2
  done
  [[ "$code" == "$expected" ]] ||
    fail "入口检查未得到 ${expected}。请检查 DNS、端口和证书签发状态，保留 .env 后重试。" \
      "Ingress did not return $expected. Check DNS, ports and certificate issuance. Keep .env and retry."
fi
if [[ "$action" == 5 ]]; then finish_upgrade; fi
if ! save_docker_target; then
  say '部署已成功，但未能保存 Docker 环境。下次请手动核对。' \
    'Deployment succeeded but the Docker environment could not be saved. Check it manually next time.' >&2
fi
if [[ "$provider" != off ]]; then
  say '已启用异地备份。首次记账后请在“账本设置”确认上传成功。' \
    'Off-site backups enabled. After your first entry, check the upload in Book settings.'
fi
say "源站未登录检查返回 ${expected}。请打开 $url 登录并验证访问。" \
  "SlowBooks is running. The origin returned $expected without a login. Open $url and sign in."
if [[ "$edition" == cloudflare ]]; then
  say '请实际确认 Access 只放行指定邮箱，向导无法验证你的云端策略。' \
    'Verify that Access allows only your email. Setup cannot verify your cloud policies.'
fi
if [[ "$restoring" == true ]]; then
  say "已恢复到项目 ${project}。请核对最近交易、对账和凭证。确认后再启用异地备份。" \
    "Restored to project $project. Check recent entries, reconciliations and receipts before re-enabling off-site backups."
elif [[ "$existing" == false ]]; then
  say '首次登录后点击“导入 CSV”，创建公司和首个账户。' \
    'After signing in, choose Import CSV to create your company and first account.'
fi
say "请离线备份 $PWD/.env，切勿分享。" "Back up $PWD/.env offline and keep it private."
if [[ "$ingress" == tunnel ]]; then say '请单独保管 .env.tunnel。' 'Store .env.tunnel privately.'; fi
prompt '管理服务前请进入安装目录  ' 'To manage the service, first run  '
printf 'cd %q\n' "$PWD"
say "暂停服务  ${compose[*]} stop" "Stop the service    ${compose[*]} stop"
say "再次启动  ${compose[*]} start" "Start it again      ${compose[*]} start"
say "查看日志  ${compose[*]} logs --tail=30 slowbooks" "View logs           ${compose[*]} logs --tail=30 slowbooks"
if release_install; then say '一键升级  bash deploy.sh --upgrade' 'Upgrade             bash deploy.sh --upgrade --lang=en'; fi
