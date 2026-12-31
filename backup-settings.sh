# shellcheck shell=bash
# Sourced by deploy.sh. Only single-line, literal values go into Compose's .env.
backup_field() {
  local name=$1 pattern=$2 default=${3:-} value
  if [[ "$existing" == true && "$(setting BACKUP_REMOTE)" == "$provider" ]]; then
    value=$(setting "$name")
    default=${value:-$default}
  fi
  while true; do
    printf '%s [%s] ' "$name" "$default" >&2
    IFS= read -r value || exit 1
    value=${value:-$default}
    if [[ "$value" =~ $pattern ]]; then printf '%s' "$value"; return; fi
    say "请检查 $name 的格式。" "Check the format of $name." >&2
  done
}
backup_secret() {
  local name=$1 optional=${2:-no}
  while true; do
    hidden "${name}（隐藏输入） " "$name (hidden) "
    if [[ "$answer" =~ ^[a-zA-Z0-9_./+=:-]+$ || ( "$optional" == yes && -z "$answer" ) ]]; then
      printf '%s' "$answer"
      return
    fi
    say '请检查凭据，不要包含空格或引号。' 'Check the credential. Omit spaces and quotes.' >&2
  done
}

backup_settings() {
  local bucket prefix region='' account='' jurisdiction='' access secret session='' encryption='' reuse=false
  local current=off
  if [[ "$existing" == true ]]; then
    current=$(setting BACKUP_REMOTE)
    encryption=$(setting BACKUP_ENCRYPTION_KEY)
    say "当前异地备份  ${current:-off}" "Current off-site backup  ${current:-off}"
  fi
  say '自动备份（始终保留本地快照）' 'Automatic backups (local snapshots always stay enabled)'
  say '  1  仅本地' '  1  Local only'
  say '  2  本地 + Cloudflare R2' '  2  Local + Cloudflare R2'
  say '  3  本地 + Amazon S3' '  3  Local + Amazon S3'
  field '^[123qQ]?$' '备份方式 [1]，q 取消 ' 'Backup option [1] or q to cancel ' '请选择 1、2 或 3。' 'Choose 1, 2 or 3.'
  case "$answer" in
    q|Q) exit 0 ;;
    2) provider=r2 ;;
    3) provider=s3 ;;
    *)
      provider=off
      if [[ "$existing" == true ]]; then
        if [[ "${current:-off}" == off ]]; then say '已是仅本地备份。' 'Local only is already selected.'; exit 0; fi
        confirm '停止以后的异地上传并重新启动？已上传的文件会保留。' \
          'Disable future uploads and restart? Existing cloud copies will be kept.'
      fi
      backup_config=BACKUP_REMOTE=off
      if [[ -n "$encryption" ]]; then backup_config+=$'\n'"BACKUP_ENCRYPTION_KEY=$encryption"; fi
      return ;;
  esac

  say '请使用私有桶，每个账本单独使用一个前缀。同一天的上传会更新同名对象。' \
    'Use a private bucket and a unique prefix for this ledger. Uploads replace the object for the same UTC day.'
  while true; do
    bucket=$(backup_field BACKUP_BUCKET '^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$')
    if [[ "$bucket" != *..* ]]; then break; fi
    say '桶名不能含连续的点。' 'Avoid consecutive dots in bucket names.'
  done
  while true; do
    prefix=$(backup_field BACKUP_PREFIX '^[-_a-zA-Z0-9][-.a-zA-Z0-9_]*(/[-_a-zA-Z0-9][-.a-zA-Z0-9_]*)*/?$' slowbooks)
    prefix=${prefix%/}
    if (( ${#prefix} <= 800 )); then break; fi
    say '前缀最多 800 个字符。' 'Use at most 800 characters for the prefix.'
  done
  if [[ "$provider" == r2 ]]; then
    say '填写 32 位账户 ID。普通桶的辖区留空，其他可填 eu、us 或 fedramp。' \
      'Enter the 32-character account ID. Leave jurisdiction blank for a standard bucket or use eu, us or fedramp.'
    account=$(backup_field BACKUP_R2_ACCOUNT_ID '^[a-fA-F0-9]{32}$')
    jurisdiction=$(backup_field BACKUP_R2_JURISDICTION '^(eu|us|fedramp)?$')
  else
    say '填写桶所在的 AWS 区域，例如 us-west-2。' 'Enter the AWS bucket region, for example us-west-2.'
    region=$(backup_field BACKUP_REGION '^[a-z]{2}(-[a-z0-9]+)+-[0-9]+$')
  fi

  if [[ "$current" == "$provider" && -n "$(setting BACKUP_ACCESS_KEY_ID)" && -n "$(setting BACKUP_SECRET_ACCESS_KEY)" ]]; then
    field '^[yYnN]?$' '继续使用已保存的上传凭据？[Y/n] ' 'Reuse saved upload credentials? [Y/n] ' '请输入 y 或 n。' 'Enter y or n.'
    if [[ "$answer" != [nN] ]]; then
      access=$(setting BACKUP_ACCESS_KEY_ID)
      secret=$(setting BACKUP_SECRET_ACCESS_KEY)
      session=$(setting BACKUP_SESSION_TOKEN)
      reuse=true
    fi
  fi
  if [[ "$reuse" == false ]]; then
    say '请输入允许向目标桶写入对象的 S3 API 凭据。' 'Use S3 API credentials with permission to upload objects to this bucket.'
    access=$(backup_secret 'Access Key ID')
    secret=$(backup_secret 'Secret Access Key')
    if [[ "$provider" == s3 ]]; then
      say '长期凭据的 Session Token 留空。' 'Leave the session token blank for long-term credentials.'
      session=$(backup_secret 'Session Token' yes)
    fi
  fi
  if [[ -z "$encryption" ]]; then
    if [[ "$existing" == true ]]; then
      hidden '原异地密钥 BACKUP_ENCRYPTION_KEY（回车自动生成新密钥） ' \
        'Original BACKUP_ENCRYPTION_KEY (Enter to generate a new key) '
      encryption=$answer
      unset answer
    fi
    if [[ -z "$encryption" ]]; then encryption=$(new_key); fi
  fi
  [[ "$encryption" =~ ^[A-Za-z0-9+/]{42}[AEIMQUYcgkosw048]=$ && "$encryption" != "${key:-}" ]] ||
    fail '请检查异地密钥。它必须是独立的 32 字节 Base64 密钥。' 'Use a separate Base64-encoded 32-byte backup key.'
  say '请单独离线备份 .env 中的两把密钥。丢失任一把都无法恢复云端副本。' \
    'Back up both keys from .env offline. You need both to restore a cloud copy.'
  confirm "允许将校验后再次加密的快照自动上传到 $provider · $bucket/$prefix/$edition/ 并启动服务吗？" \
    "Enable automatic uploads of verified, double-encrypted snapshots to $provider · $bucket/$prefix/$edition/ and start the service?"
  backup_config=$(printf '%s\n' "BACKUP_REMOTE=$provider" "BACKUP_BUCKET=$bucket" "BACKUP_PREFIX=$prefix" \
    "BACKUP_REGION=$region" "BACKUP_R2_ACCOUNT_ID=$account" "BACKUP_R2_JURISDICTION=$jurisdiction" \
    "BACKUP_ACCESS_KEY_ID=$access" "BACKUP_SECRET_ACCESS_KEY=$secret" "BACKUP_SESSION_TOKEN=$session" \
    "BACKUP_ENCRYPTION_KEY=$encryption")
}

change_backups() {
  key=$(setting LEDGER_ENCRYPTION_KEY)
  backup_settings
  previous=$(mktemp .env.previous.XXXXXXXX)
  cat .env > "$previous"
  tmp=$(mktemp .env.XXXXXXXX)
  trap 'rm -f -- "$tmp"' EXIT
  sed -E '/^BACKUP_(REMOTE|BUCKET|PREFIX|REGION|R2_ACCOUNT_ID|R2_JURISDICTION|ACCESS_KEY_ID|SECRET_ACCESS_KEY|SESSION_TOKEN|ENCRYPTION_KEY)=/d' "$previous" > "$tmp"
  printf '\n%s\n' "$backup_config" >> "$tmp"
  unset backup_config key
  say "原配置保存在 ${previous}。" "Previous settings saved to $previous."
  mv "$tmp" .env
  trap - EXIT
}
