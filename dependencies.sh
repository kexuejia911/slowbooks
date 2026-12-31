# shellcheck shell=bash
# Shared by deploy.sh and the self-contained release installer.
has_command() { command -v "$1" >/dev/null 2>&1; }

dependency_consent() {
  local reply
  prompt "$1 [y/N] " "$2 [y/N] "
  IFS= read -r reply || exit 1
  case "$reply" in
    y|Y|yes|YES) ;;
    *) say '已取消，未执行此操作。' 'Canceled. This action was skipped.'; exit 0 ;;
  esac
}

# Package files and service configuration require the normal system umask.
system_command() (
  umask 022
  if (( EUID == 0 )); then "$@"; else sudo "$@"; fi
)

detect_platform() {
  platform=$(uname -s)
  distro='' suite='' manager='' wsl=false
  if [[ "$platform" == Darwin ]]; then
    if has_command brew; then manager=brew; fi
  elif [[ "$platform" == Linux ]]; then
    if [[ -n "${WSL_DISTRO_NAME:-}" || "$(uname -r)" == *[Mm]icrosoft* ]]; then wsl=true; fi
    if [[ -r /etc/os-release ]]; then
      # shellcheck disable=SC1091
      read -r distro suite < <(. /etc/os-release; printf '%s %s\n' "${ID:-}" "${UBUNTU_CODENAME:-${VERSION_CODENAME:-}}")
    fi
    case "$distro" in
      ubuntu|debian) if has_command apt-get; then manager=apt; fi ;;
      fedora|centos|rhel) if has_command dnf; then manager=dnf; fi ;;
    esac
    if (( EUID != 0 )) && ! has_command sudo; then manager=''; fi
  fi
}

install_packages() {
  case "$manager" in
    apt)
      system_command apt-get update
      system_command apt-get install -y --no-remove --no-upgrade --no-install-recommends "$@" ;;
    dnf) system_command dnf install -y "$@" ;;
    brew) (umask 022; brew install --formula "$@") ;;
  esac
  hash -r
}

ensure_tools() {
  local missing=() packages=()
  if ! has_command curl; then missing+=(curl); packages+=(curl); fi
  if [[ "$1" == archive ]]; then
    if ! has_command unzip; then missing+=(unzip); packages+=(unzip); fi
    if ! has_command sha256sum && ! has_command shasum; then
      missing+=(sha256sum); packages+=(coreutils)
    fi
  fi
  if (( ${#missing[@]} == 0 )); then return; fi
  detect_platform
  [[ -n "$manager" ]] ||
    fail "请先安装 ${missing[*]}，再重新运行向导。" "Install ${missing[*]} and run setup again."
  if [[ "$manager" != brew ]] && ! has_command curl; then packages+=(ca-certificates); fi
  if [[ "$manager" != brew ]]; then
    say '安装系统软件包需要管理员权限。' 'Installing system packages requires administrator privileges.'
  fi
  dependency_consent "通过 $manager 安装缺少的工具 ${packages[*]} 吗？" \
    "Use $manager to install missing tools ${packages[*]}?"
  install_packages "${packages[@]}"
  if [[ "$manager" == brew ]]; then
    if [[ "$1" == archive ]] && ! has_command sha256sum && ! has_command shasum; then
      PATH="$(brew --prefix coreutils)/libexec/gnubin:$PATH"
    fi
    if ! has_command curl; then PATH="$(brew --prefix curl)/bin:$PATH"; fi
    if [[ "$1" == archive ]] && ! has_command unzip; then PATH="$(brew --prefix unzip)/bin:$PATH"; fi
  fi
  local cmd
  for cmd in "${missing[@]}"; do
    has_command "$cmd" || fail "安装后仍找不到 $cmd" "Could not find $cmd after installation."
  done
}

# Never replace a repository file or remove conflicting packages.
docker_repository() (
  local url="https://download.docker.com/linux/$distro" work
  work=$(mktemp -d)
  trap 'rm -rf -- "$work"' EXIT
  if [[ "$manager" == apt ]]; then
    local src=/etc/apt/sources.list.d/docker.sources key=/etc/apt/keyrings/docker.asc arch
    if [[ -e "$src" || -L "$src" || -e /etc/apt/sources.list.d/docker.list ]] ||
      grep -qs 'download.docker.com/linux/' /etc/apt/sources.list /etc/apt/sources.list.d/*.list /etc/apt/sources.list.d/*.sources; then
      return
    fi
    [[ "$suite" =~ ^[a-z][a-z0-9-]*$ ]] || fail '无法确认发行版代号。' 'Could not identify the OS codename.'
    arch=$(dpkg --print-architecture)
    curl -q -fsS --proto '=https' --retry 2 "$url/gpg" -o "$work/docker.asc"
    if [[ -e "$key" || -L "$key" ]]; then
      cmp -s "$key" "$work/docker.asc" ||
        fail '已有不同的 Docker 仓库密钥，已保留原文件。' 'Found a different Docker repository key. The original was kept.'
    else
      system_command install -d -m 0755 /etc/apt/keyrings
      system_command install -m 0644 "$work/docker.asc" "$key"
    fi
    printf 'Types: deb\nURIs: %s\nSuites: %s\nComponents: stable\nArchitectures: %s\nSigned-By: %s\n' \
      "$url" "$suite" "$arch" "$key" > "$work/docker.sources"
    system_command install -m 0644 "$work/docker.sources" "$src"
  elif [[ ! -e /etc/yum.repos.d/docker-ce.repo && ! -L /etc/yum.repos.d/docker-ce.repo ]]; then
    curl -q -fsS --proto '=https' --retry 2 "$url/docker-ce.repo" -o "$work/docker-ce.repo"
    system_command install -m 0644 "$work/docker-ce.repo" /etc/yum.repos.d/docker-ce.repo
  fi
)

docker_plugins_ready() {
  "${docker_cli[@]}" compose version >/dev/null 2>&1 &&
    "${docker_cli[@]}" buildx version >/dev/null 2>&1
}

docker_ready() {
  docker_plugins_ready && "${docker_cli[@]}" info >/dev/null 2>&1
}

# This is installation-local data. Never source the file or store a host URL.
load_docker_target() {
  local record
  previous_target='' previous_engine=''
  if [[ ! -e .slowbooks-docker && ! -L .slowbooks-docker ]]; then return; fi
  if [[ -f .slowbooks-docker && ! -L .slowbooks-docker && -r .slowbooks-docker ]]; then
    record=$(<.slowbooks-docker)
    if [[ "$record" =~ ^([a-zA-Z0-9_.-]+|@host|@cli)[[:blank:]]([a-zA-Z0-9_.:-]+)$ ]]; then
      previous_target=${BASH_REMATCH[1]}
      previous_engine=${BASH_REMATCH[2]}
      return
    fi
  fi
  fail '请检查安装目录中的 .slowbooks-docker，无法安全读取上次的 Docker 环境。' \
    'Cannot safely read the previous Docker environment. Check .slowbooks-docker in the installation folder.'
}

save_docker_target() {
  local tmp
  tmp=$(mktemp .slowbooks-docker.XXXXXXXX) || return 1
  if printf '%s %s\n' "$docker_target" "$docker_engine" > "$tmp" &&
    [[ ! -L .slowbooks-docker && ! -d .slowbooks-docker ]] && mv -f -- "$tmp" .slowbooks-docker; then
    return
  fi
  rm -f -- "$tmp"
  return 1
}

# Context discovery reads local metadata only. Never probe other daemons or
# change the user's active context to find one that answers.
choose_docker_target() {
  local name endpoint choice i current targets=() preferred=1 last=$previous_target
  context='' other_contexts=false show_apps=false
  docker_cli=(docker)
  if [[ -n "${DOCKER_CONTEXT:-}" ]]; then
    current="DOCKER_CONTEXT=$DOCKER_CONTEXT"
    docker_target=$DOCKER_CONTEXT
  elif [[ -n "${DOCKER_HOST:-}" ]]; then
    current=DOCKER_HOST
    docker_target=@host
  elif has_command docker; then
    context=$(docker context show 2>/dev/null || true)
    current=${context:-Docker CLI}
    docker_target=${context:-@cli}
    while read -r name endpoint; do
      [[ -n "$name" ]] || continue
      if [[ "$name" != default ]]; then other_contexts=true; fi
      if [[ "$name" != "$context" && "$endpoint" == unix://* && "$name" =~ ^[a-zA-Z0-9_.-]+$ ]]; then
        targets+=("$name")
      fi
    done < <(docker context ls --format '{{.Name}} {{.DockerEndpoint}}' 2>/dev/null || true)
  else
    context=default
    docker_target=default
    if [[ -n "$previous_target" ]]; then
      say '找不到 Docker CLI，请先恢复原环境。' 'Docker CLI missing. Restore the previous environment first.'
    fi
    return
  fi
  if [[ -n "$previous_target" ]]; then
    case "$last" in @host) last=DOCKER_HOST ;; @cli) last='Docker CLI' ;; esac
    say "上次成功部署使用的 Docker 环境  $last" "Last successful deployment  $last"
    if [[ "$previous_target" != "$docker_target" ]]; then preferred=''; fi
  fi
  if [[ -n "$providers" ]]; then say "检测到$providers" "Detected$providers"; fi
  say "  1  当前 Docker  $current" "  1  Current Docker  $current"
  for ((i=0; i<${#targets[@]}; i++)); do
    printf '  %s  %s\n' "$((i+2))" "${targets[i]}"
    if [[ "${targets[i]}" == "$previous_target" ]]; then preferred=$((i+2)); fi
  done
  if [[ -n "$providers" && -n "$context" ]]; then
    say '  s  查看启动选项' '  s  Show startup options'
  fi
  say '不同引擎的数据卷相互独立。已有账本请选原环境。' \
    'Docker environments have separate volumes. For an existing ledger, choose its original environment.'
  if [[ -z "$preferred" ]]; then
    say '上次的环境不在可选列表中。请检查 Docker 上下文和环境变量，或明确选择其他编号。' \
      'The previous environment is unavailable. Check Docker contexts and environment variables, or explicitly select another number.'
  fi
  while true; do
    if [[ -n "$preferred" ]]; then
      prompt "本次使用哪个 Docker？[$preferred]，输入 q 退出。" "Docker for this run [$preferred] or q to quit. "
    else
      prompt '请输入编号，输入 q 退出。' 'Enter a number or q to quit. '
    fi
    IFS= read -r choice || exit 1
    choice=${choice:-$preferred}
    case "$choice" in
      1) break ;;
      s|S) if [[ -n "$providers" && -n "$context" ]]; then show_apps=true; return; fi ;;
      q|Q) exit 0 ;;
    esac
    if [[ "$choice" =~ ^[1-9][0-9]{0,4}$ ]] && (( choice >= 2 && choice <= ${#targets[@]}+1 )); then
      context=${targets[choice-2]}
      docker_target=$context
      break
    fi
  done
  if [[ -n "$context" ]]; then
    [[ "$context" =~ ^[a-zA-Z0-9_.-]+$ ]] ||
      fail '无法识别当前上下文名称，请检查 Docker 配置。' 'Check the current Docker context name.'
    docker_cli+=(--context "$context")
    say "本次使用 Docker 上下文  $context" "Using Docker context for this run  $context"
  fi
}

find_docker_cli() {
  local dir
  if has_command docker; then return; fi
  for dir in "$HOME/.docker/bin" "$HOME/.orbstack/bin" "$HOME/.rd/bin" \
    "/Applications/Docker.app/Contents/Resources/bin" "$HOME/Applications/Docker.app/Contents/Resources/bin"; do
    if [[ -x "$dir/docker" ]]; then
      say "找到 Docker 客户端  $dir/docker" "Found Docker CLI  $dir/docker"
      PATH="$PATH:$dir"
      return
    fi
  done
}

detect_runtimes() {
  local dir dirs=(/Applications)
  desktop='' orb_app='' rancher_app='' providers=''
  if [[ "$platform" == Darwin ]]; then
    if [[ -n "${HOME:-}" ]]; then dirs+=("$HOME/Applications"); fi
    for dir in "${dirs[@]}"; do
      if [[ -d "$dir/Docker.app" ]]; then desktop="$dir/Docker.app"; fi
      if [[ -d "$dir/OrbStack.app" ]]; then orb_app="$dir/OrbStack.app"; fi
      if [[ -d "$dir/Rancher Desktop.app" ]]; then rancher_app="$dir/Rancher Desktop.app"; fi
      if [[ -d "$dir/Podman Desktop.app" ]]; then providers+=' Podman Desktop'; fi
    done
  elif [[ "$wsl" == true && ( -d /mnt/wsl/docker-desktop || -f '/mnt/c/Program Files/Docker/Docker/Docker Desktop.exe' ) ]]; then
    providers+=' Docker Desktop (WSL)'
  elif [[ -d /opt/docker-desktop ]]; then
    desktop=linux
  fi
  if [[ -n "$desktop" ]]; then providers+=' Docker Desktop'; fi
  if [[ -n "$orb_app" ]] || has_command orbctl || has_command orb; then providers+=' OrbStack'; fi
  if [[ -n "$rancher_app" ]] || has_command rdctl; then providers+=' Rancher Desktop'; fi
  if has_command podman; then providers+=' Podman'; fi
  if has_command colima; then providers+=' Colima'; fi
  if has_command limactl; then providers+=' Lima'; fi
  if ! has_command docker; then
    if has_command dockerd || [[ -S /var/run/docker.sock || -S "${XDG_RUNTIME_DIR:-/run/user/$UID}/docker.sock" ]]; then
      providers+=' Docker Engine'
    elif [[ -d "${DOCKER_CONFIG:-$HOME/.docker}/contexts/meta" ]]; then
      providers+=' Docker CLI (contexts)'
    fi
  fi
}

start_existing_app() {
  local choice i app=''
  say "已检测到$providers。请启动所需环境，确认 Docker CLI 和兼容接口可用。" \
    "Detected$providers. Start your preferred environment and check its Docker CLI and API."
  if [[ -n "$desktop" ]]; then say '  d  启动 Docker Desktop' '  d  Start Docker Desktop'; fi
  if [[ -n "$orb_app" ]]; then say '  o  启动 OrbStack' '  o  Start OrbStack'; fi
  if [[ -n "$rancher_app" ]]; then say '  r  启动 Rancher Desktop' '  r  Start Rancher Desktop'; fi
  if [[ "$platform" == Darwin ]] && has_command colima; then say '  c  准备并启动 Colima' '  c  Set up and start Colima'; fi
  prompt '输入对应字母启动，手动处理后按回车重试，或输入 q 退出。' \
    'Enter a launch option, press Enter after manual setup to rescan, or type q to quit. '
  IFS= read -r choice || exit 1
  case "$choice" in
    q|Q) exit 0 ;;
    d|D) app=$desktop ;;
    o|O) app=$orb_app ;;
    r|R) app=$rancher_app ;;
    c|C)
      if [[ "$platform" == Darwin ]] && has_command colima; then mac_docker start; fi
      return ;;
  esac
  [[ -n "$app" ]] || return 0
  if ! launch_docker_app "$app"; then
    say '未能启动，请手动打开后重试。' 'Could not launch the app. Start it manually and retry.'
    return
  fi
  say '正在等待 Docker 启动…' 'Waiting for Docker to start…'
  for ((i=0; i<30; i++)); do
    find_docker_cli
    if has_command docker; then
      # A newly installed CLI or a newly created context needs a fresh choice.
      if [[ "$show_apps" == true || ${#docker_cli[@]} == 1 ]]; then return; fi
      if "${docker_cli[@]}" info >/dev/null 2>&1; then return; fi
      if [[ "$(docker context show 2>/dev/null || true)" != "$context" ]]; then return; fi
    fi
    sleep 2
  done
  say '仍未就绪，请检查应用窗口和 Docker 上下文。' 'Still waiting. Check the app window and Docker context.'
}

launch_docker_app() {
  case "$1" in
    linux) systemctl --user start docker-desktop ;;
    cli) docker desktop start --detach ;;
    *) open -g "$1" ;;
  esac
}

mac_plugin_binary() {
  local plugin=$1 binary prefix
  if [[ "$desktop" == *.app ]]; then
    binary="$desktop/Contents/Resources/cli-plugins/docker-$plugin"
    if [[ -x "$binary" ]]; then printf '%s\n' "$binary"; return; fi
  fi
  if [[ "$manager" == brew ]] && prefix=$(brew --prefix "docker-$plugin" 2>/dev/null); then
    binary="$prefix/bin/docker-$plugin"
    if [[ -x "$binary" ]]; then printf '%s\n' "$binary"; return; fi
  fi
  return 1
}

mac_docker() {
  local packages=() plugin link binary plan action=$1
  if ! has_command docker; then packages+=(docker); fi
  for plugin in compose buildx; do
    if "${docker_cli[@]}" "$plugin" version >/dev/null 2>&1; then continue; fi
    link="${DOCKER_CONFIG:-$HOME/.docker}/cli-plugins/docker-$plugin"
    [[ ! -e "$link" && ! -L "$link" ]] ||
      fail "已有插件 $link，请检查后重试。" "Check the existing plugin $link and retry."
    if binary=$(mac_plugin_binary "$plugin"); then
      say "将链接已有插件  $binary → $link" "Link existing plugin  $binary → $link"
    else
      packages+=("docker-$plugin")
    fi
  done
  if [[ "$action" == start ]] && ! has_command colima; then packages+=(colima); fi
  if (( ${#packages[@]} )); then
    if [[ "$manager" != brew ]]; then
      say '请先安装 Homebrew，然后重试。https://brew.sh/' 'Install Homebrew and retry. https://brew.sh/'
      return
    fi
    plan="brew install --formula ${packages[*]}"
    say "将安装开源组件并按需链接 CLI 插件  $plan" \
      "Install open-source packages and link missing CLI plugins  $plan"
  fi
  if [[ "$action" == start ]]; then
    say '将启动 Colima 虚拟机，仅本次向导使用 colima 上下文。' \
      'Start Colima and use its context for this run only.'
  fi
  dependency_consent '继续准备 Docker 环境吗？' 'Set up Docker now?'
  if (( ${#packages[@]} )); then install_packages "${packages[@]}"; fi
  for plugin in compose buildx; do
    if "${docker_cli[@]}" "$plugin" version >/dev/null 2>&1; then continue; fi
    link="${DOCKER_CONFIG:-$HOME/.docker}/cli-plugins/docker-$plugin"
    [[ ! -e "$link" && ! -L "$link" ]] ||
      fail "已有插件 $link，请检查后重试。" "Check the existing plugin $link and retry."
    binary=$(mac_plugin_binary "$plugin") ||
      fail "未找到 docker-$plugin。" "Could not find docker-$plugin."
    mkdir -p "$(dirname "$link")"
    ln -s "$binary" "$link"
  done
  if [[ "$action" == start ]]; then
    colima start --activate=false
    docker_cli=(docker --context colima)
    docker_target=colima
  fi
}

linux_docker() {
  local packages=() repo=true fresh=false
  if [[ "$manager" != apt && "$manager" != dnf ]]; then return; fi
  if [[ "$wsl" == true && ! -d /run/systemd/system ]]; then return; fi
  if [[ "$context" != default ]]; then return; fi
  if ! has_command docker; then
    if [[ ! -d /run/systemd/system ]] || ! has_command systemctl; then return; fi
    packages+=(docker-ce docker-ce-cli containerd.io)
    fresh=true
  elif [[ "$manager" == apt ]] && dpkg-query -W -f='${db:Status-Status}' docker.io 2>/dev/null | grep -x installed >/dev/null; then
    repo=false
  fi
  if ! "${docker_cli[@]}" compose version >/dev/null 2>&1; then
    if [[ "$repo" == true ]]; then packages+=(docker-compose-plugin)
    elif [[ "$distro" == ubuntu ]]; then packages+=(docker-compose-v2)
    elif apt-cache show docker-compose 2>/dev/null | grep -E '^Version: ([0-9]+:)?[2-9][.]' >/dev/null; then packages+=(docker-compose)
    else return; fi
  fi
  if ! "${docker_cli[@]}" buildx version >/dev/null 2>&1; then
    if [[ "$repo" == true ]]; then packages+=(docker-buildx-plugin); else packages+=(docker-buildx); fi
  fi
  if (( ${#packages[@]} )); then
    say "将通过 $manager 安装 ${packages[*]}" "Install with $manager  ${packages[*]}"
    if [[ "$repo" == true ]]; then
      say '按需添加 Docker 官方软件源。遇到软件包冲突会停止。' \
        'Add the official Docker repository if needed. Stop on package conflicts.'
    fi
    if [[ "$fresh" == true ]]; then
      say '将启动 Docker 并设置开机自启。' 'Start Docker and enable it at boot.'
    fi
    dependency_consent '允许使用管理员权限安装吗？' 'Install with administrator privileges?'
    if [[ "$repo" == true ]]; then
      install_packages ca-certificates
      docker_repository
    fi
    install_packages "${packages[@]}"
    if [[ "$fresh" == true ]]; then system_command systemctl enable --now docker; fi
  fi
  if ! "${docker_cli[@]}" info >/dev/null 2>&1 && has_command systemctl &&
    systemctl cat docker.service >/dev/null 2>&1 && ! systemctl is-active --quiet docker; then
    dependency_consent '启动本机 Docker 服务吗？' 'Start the local Docker service?'
    system_command systemctl start docker
  fi
  if (( EUID != 0 )) && [[ -S /var/run/docker.sock ]] && ! "${docker_cli[@]}" info >/dev/null 2>&1; then
    dependency_consent '当前用户无法访问本机 Docker。本次向导使用 sudo docker 吗？不会修改用户组。' \
      'Cannot access local Docker. Use sudo docker for this session without changing group membership?'
    sudo -v
    if ! has_command tar; then
      dependency_consent '导出和升级时需要 tar，安装吗？' 'Install tar for exports and upgrades?'
      install_packages tar
    fi
    docker_cli=(sudo "--preserve-env=SLOWBOOKS_DOMAIN,SLOWBOOKS_PORT,SLOWBOOKS_ENV_FILE" docker --host unix:///var/run/docker.sock)
  fi
}

prepare_docker() {
  local context other_contexts providers desktop orb_app rancher_app answer show_apps reachable
  detect_platform
  while true; do
    find_docker_cli
    detect_runtimes
    choose_docker_target
    if [[ "$show_apps" == true ]]; then
      start_existing_app
      if (( ${#docker_cli[@]} > 1 )) && docker_ready; then return; fi
      continue
    fi
    reachable=false
    if "${docker_cli[@]}" info >/dev/null 2>&1; then
      if docker_plugins_ready; then return; fi
      reachable=true
    elif [[ -z "$desktop" ]] && has_command docker && docker desktop version >/dev/null 2>&1; then
      desktop=cli
      providers+=' Docker Desktop'
    fi
    if [[ -n "${DOCKER_HOST:-}" || -n "${DOCKER_CONTEXT:-}" ]]; then
      say '请检查指定的 Docker 环境变量。' 'Check the configured Docker environment variables.'
    elif [[ -n "$providers" && "$reachable" == false ]]; then
      start_existing_app
      if (( ${#docker_cli[@]} > 1 )) && docker_ready; then return; fi
      continue
    elif [[ "$platform" == Darwin && "$reachable" == true ]]; then
      mac_docker plugins
    elif [[ "$context" == default && "$other_contexts" == false && -z "$providers" ]] &&
      { [[ -z "$previous_target" ]] || { [[ "$platform" == Linux ]] && has_command docker; }; }; then
      case "$platform" in
        Darwin)
          if has_command docker; then
            say '已有 Docker 客户端，但未连接到引擎。可以先手动启动原环境。' \
              'Docker CLI found but the engine is unreachable. You can start your existing environment manually.'
            prompt '按回车重试，输入 i 查看 Colima 安装方案，或输入 q 退出。' \
              'Press Enter to retry, i to review Colima installation, or q to quit. '
            IFS= read -r answer || exit 1
            case "$answer" in q|Q) exit 0 ;; i|I) ;; *) continue ;; esac
          fi
          mac_docker start ;;
        Linux) linux_docker ;;
      esac
    fi
    if docker_ready; then return; fi
    if [[ "$wsl" == true ]]; then
      say 'WSL 请检查 systemd 或已有的 Docker 集成。' 'Check systemd or your existing Docker integration in WSL.'
    fi
    say '请检查 Docker 服务、权限和当前上下文。需要 Compose 和 Buildx 插件。' \
      'Check Docker service access and your current context. Compose and Buildx plugins are required.'
    say 'https://docs.docker.com/engine/install/' 'https://docs.docker.com/engine/install/'
    prompt '处理后按回车重试，输入 q 退出。' 'Press Enter to retry or type q to quit. '
    IFS= read -r answer || exit 1
    if [[ "$answer" == [qQ] ]]; then exit 0; fi
  done
}

ensure_docker() {
  load_docker_target
  prepare_docker
  [[ "$docker_target" =~ ^([a-zA-Z0-9_.-]+|@host|@cli)$ ]] ||
    fail '请检查 Docker 上下文名称。' 'Check the Docker context name.'
  docker_engine=$("${docker_cli[@]}" info --format '{{.ID}}' 2>/dev/null || true)
  if [[ ! "$docker_engine" =~ ^[a-zA-Z0-9_.:-]+$ ]]; then docker_engine=-; fi
  if [[ -n "$previous_engine" && "$previous_engine" != - && "$previous_engine" != "$docker_engine" ]]; then
    dependency_consent '无法匹配上次部署的 Docker 引擎。确认要使用所选环境吗？' \
      'Docker engine does not match the last deployment. Use this environment anyway?'
  fi
}

# A rootful daemon may write root-owned files with compose cp. Stream its
# archive instead so the invoking user owns the private ledger copy.
copy_stopped_ledger() {
  local dest=$1 id
  shift
  if [[ "${docker_cli[0]}" == sudo ]]; then
    id=$("$@" ps --all --quiet slowbooks)
    [[ "$id" =~ ^[a-f0-9]{12,64}$ ]] ||
      fail '无法确认唯一的账本容器。' 'Expected exactly one ledger container.'
    "${docker_cli[@]}" cp "$id:/app/data/slowbooks.sqlite" - | tar -xOf - > "$dest"
  else
    "$@" cp slowbooks:/app/data/slowbooks.sqlite "$dest"
  fi
}
