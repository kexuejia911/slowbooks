#!/usr/bin/env bash
# tools/release.ts fills these values after building both ZIPs.
set -euo pipefail
umask 077
version='@VERSION@'
base="https://github.com/kexuejia911/slowbooks/releases/download/v$version"
while true; do
  printf 'SlowBooks  ·  请选择语言 / Choose a language\n  1  简体中文\n  2  English\n[1/2] '
  IFS= read -r answer || exit 1
  case "$answer" in
    1|zh) language=zh; break ;;
    2|en) language=en; break ;;
    *) echo '请输入 1 或 2 / Enter 1 or 2.' ;;
  esac
done

prompt() {
  if [[ "$language" == en ]]; then printf '%s' "$2"; else printf '%s' "$1"; fi
}
say() { prompt "$1" "$2"; printf '\n'; }
fail() { say "$1" "$2" >&2; exit 1; }

[[ "$version" != @* ]] || fail '源码目录请运行 bash deploy.sh。' 'Run bash deploy.sh from the source directory.'
# @DEPENDENCIES@

dir=slowbooks
[[ ! -e "$dir" && ! -L "$dir" ]] || fail '目录 slowbooks 已存在。请确认是自己的安装目录，再运行 bash slowbooks/deploy.sh。' \
  'The slowbooks folder already exists. If this is your installation, run bash slowbooks/deploy.sh.'

say "SlowBooks v$version  ·  登录方式" "SlowBooks v$version  ·  Choose how to sign in"
say '恢复备份或迁移服务器时，请选择原账本的登录方式。解压后可选择具体操作。' \
  'For recovery or a server move, choose the original sign-in method. Select the action after extraction.'
say '  1  Cloudflare Access（默认），使用 Cloudflare 验证邮箱' \
  '  1  Cloudflare Access (default), verify your email with Cloudflare'
say '  2  用户名和密码，由 SlowBooks 验证' \
  '  2  Username and password, verified by SlowBooks'
while true; do
  prompt '选择登录方式 [1]，输入 q 退出。' 'Sign-in method [1] or q to quit. '
  IFS= read -r answer || exit 1
  case "$answer" in
    1|'') edition=cloudflare; expected='@CLOUDFLARE@'; break ;;
    2) edition=local; expected='@LOCAL@'; break ;;
    q|Q) exit 0 ;;
    *) say '请输入 1 或 2。' 'Enter 1 or 2.' ;;
  esac
done
ensure_tools archive
if has_command sha256sum; then check=(sha256sum); else check=(shasum -a 256); fi
package="slowbooks-$version-$edition"
tmp=$(mktemp -d .slowbooks.XXXXXXXX)
trap 'rm -rf -- "$tmp"' EXIT
archive="$(dirname -- "$0")/$package.zip"
if [[ -f "$archive" ]]; then
  say '已找到安装包，正在校验 …' 'Verifying the local package …'
  cp "$archive" "$tmp/package.zip"
else
  say '正在下载并校验 SlowBooks …' 'Downloading and verifying SlowBooks …'
  curl -q -fL --proto '=https' --retry 2 -o "$tmp/package.zip" "$base/$package.zip" ||
    fail '下载失败。请检查 GitHub 连接，或从 Release 页面手动下载发行包。' \
      'Download failed. Check your connection to GitHub or download the ZIP from the release page.'
fi
actual=$("${check[@]}" "$tmp/package.zip")
[[ "${actual%% *}" == "$expected" ]] || fail '校验失败，已停止安装。请重新获取同一 Release 的安装脚本。' \
  'Checksum mismatch. Installation stopped. Get the installer and ZIP from the same release.'
# Docker copies these public files as root, but the service runs as node.
# The private staging directory and deploy.sh's .env keep their 077 mask.
(umask 022; unzip -q "$tmp/package.zip" -d "$tmp") || fail '解压失败，请检查磁盘空间。' 'Extraction failed. Check free disk space.'
[[ -f "$tmp/$package/editions/$edition/start.ts" && -f "$tmp/$package/deploy.sh" ]] ||
  fail '安装包与所选登录方式不符。' 'The package does not match your sign-in method.'
[[ ! -e "$dir" && ! -L "$dir" ]] || fail '目录 slowbooks 已存在。' 'The slowbooks folder already exists.'
mv "$tmp/$package" "$dir"
say "已安装到 $PWD/${dir}。以后请用 bash $dir/deploy.sh 重新运行向导。" \
  "Extracted to $PWD/$dir. To run setup again, use bash $dir/deploy.sh."
bash "$dir/deploy.sh" "--lang=$language"
