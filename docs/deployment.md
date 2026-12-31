# 部署与升级指南

[返回 README](../README.md) · **简体中文** · [English](deployment.en.md)

[Docker 环境与安装向导](#docker-环境与安装向导) · [登录与网络配置](#登录与网络配置) · [一键升级](#一键升级) · [高级与手动部署](#高级与手动部署) · [不用 Docker 运行](#不用-docker-运行)

> [!NOTE]
> **v0.1.0 使用账本格式 3**，需要全新的数据目录和备份目录，不支持从旧开发版升级。旧版的数据卷、快照和密钥请单独保管，新版会拒绝打开旧账本。离线更改登录方式的工具仅支持同一账本格式。

## Docker 环境与安装向导

安装向导在 Linux、macOS 或 WSL 2 的 Bash 中运行，优先复用已有 Docker 环境，缺少组件时会列出待安装的开源软件并经你确认后再安装。**不会安装 Docker Desktop，宿主机无需安装 Node.js。**

### 各平台处理方式

| 平台 | 向导会做什么 |
| --- | --- |
| [Ubuntu](https://docs.docker.com/engine/install/ubuntu/) / [Debian](https://docs.docker.com/engine/install/debian/) | 在启用 systemd 的主机上通过 APT 按需添加 Docker 官方源，安装 Docker Engine、Compose 和 Buildx，启动服务并设置开机自启。 |
| [Fedora](https://docs.docker.com/engine/install/fedora/) / [CentOS Stream](https://docs.docker.com/engine/install/centos/) / [RHEL](https://docs.docker.com/engine/install/rhel/) | 在启用 systemd 的主机上通过 DNF 和 Docker 官方源安装。 |
| macOS | 全新安装需要 [Homebrew](https://brew.sh/)。按需安装 [Colima](https://formulae.brew.sh/formula/colima)、Docker CLI、Compose 和 Buildx，优先复用已有插件，确认后在用户 Docker 配置目录链接缺少的插件。 |
| WSL 2 | 优先复用已有 Docker 集成；检测到 Docker Desktop 时请在 Windows 端启动并开启 WSL 集成。无现成环境时，受支持的发行版可[启用 systemd](https://learn.microsoft.com/en-us/windows/wsl/systemd) 后按 Linux 方式安装。 |

### 多引擎、上下文与权限说明

- **记住上次的环境**：首次运行时列出当前上下文和其他本地 Unix 套接字上下文。部署成功后，向导将所选名称和引擎标识写入安装目录的 `.slowbooks-docker`（不修改全局默认上下文；取消或失败保留原记录）。后续重跑或升级时按回车即可确认。
- **不同引擎的数据卷相互独立**：若上次的环境不在列表或引擎标识不符，向导会要求重新确认；已有部署在重启或升级前还会检查原账本卷，找不到则停止。设置了 `DOCKER_HOST` 或 `DOCKER_CONTEXT` 时仅提供该目标，不保存主机地址或凭据。手动管理请沿用向导打印的命令（如 `docker --context colima compose ps`）。
- **已安装但未启动**：可按提示按 `s` 查看启动菜单并选择对应应用，或手动启动后回车重试。向导能识别 Docker Desktop、OrbStack、Rancher Desktop、Colima、Podman 和 Lima，启动失败不会触发另装其他引擎。兼容环境仍需 Docker CLI、可用 Docker API、Compose 与 Buildx（Podman 或 containerd 模式请先配置兼容接口并验证构建与运行能力）。启动应用可能会改变当前上下文，请核对向导显示的目标。
- **Linux 权限**：请使用 root 或具备 `sudo` 权限的用户。当前用户无权访问本机 Docker 时，向导会询问是否仅本次使用 `sudo docker`，**不会**自动把用户加入[高权限的 docker 用户组](https://docs.docker.com/engine/install/linux-postinstall/)、放宽套接字权限或强行卸载冲突包。遇到其他平台或包冲突，请先确认 `docker info`、`docker compose version` 和 `docker buildx version` 均正常后再重试。
- **离线下载 `install.sh`**：如果没有 `curl`，可用浏览器或 `wget` 从 [v0.1.0 发布页](https://github.com/kexuejia911/slowbooks/releases/tag/v0.1.0) 下载 `install.sh` 后运行 `bash install.sh`。脚本可在下载发行包前补齐 `curl`、`unzip` 和 SHA-256 校验工具，解压到当前目录的 `slowbooks/` 且不会覆盖已有目录。
- **费用说明**：开源运行环境无需 Docker Desktop 订阅；若不想依赖域名或云服务，可选“用户名和密码 + `localhost` + 仅本地备份”。服务器、域名和可选异地存储可能产生费用。

## 登录与网络配置

### Cloudflare Access（默认）

1. 在 Cloudflare Zero Trust 中为整个主机名创建 **Self-hosted** 应用（须覆盖 `/api/*`），策略仅允许自己的邮箱，并启用边缘 HTTPS 重定向。
2. 准备好团队地址（如 `https://myteam.cloudflareaccess.com`，与访问域名分开填写）、应用的 **Application Audience (AUD) Tag** 及邮箱。
3. 保持 **RS256** 签名。源站会[验证 Access JWT](https://developers.cloudflare.com/cloudflare-one/access-controls/applications/http-apps/authorization-cookie/validating-json/)，需能够访问团队的 JWKS 地址。

两种入口二选一，向导会自动启动对应容器（域名、DNS 和 Access 策略在 Cloudflare 管理）：

- **Cloudflare Tunnel（默认，无需开放端口）**
  - 在 Cloudflare 创建或选择远程管理的隧道，将公开主机名路由到 HTTP 服务 `127.0.0.1:3000`，并保留原始 `Host` 头。
  - 在向导中**只粘贴 [Tunnel Token](https://developers.cloudflare.com/tunnel/reference/run-parameters/)**（不要粘贴整条安装命令），输入隐藏并单独保存在 `.env.tunnel`（仅传给 `cloudflared`）。
  - 请单独保管 `.env.tunnel`。若令牌泄露，在 Cloudflare 轮换后更新该文件并重建连接器。
- **Caddy 自动 HTTPS**
  - 将 DNS 记录代理到服务器，Cloudflare SSL/TLS 设为 **完全（严格）**。
  - 须允许证书机构经 HTTP 访问 `/.well-known/acme-challenge/*`；若 Access、重定向或 WAF 拦截了验证，仅放行该路径，保留账本页面和 API 的保护。无法满足时请改用 Tunnel。

### 用户名和密码

- 由 SlowBooks 自身验证。使用自有域名时自动启动 Caddy；仅当域名明确设为 `localhost` 时才启用 HTTP（默认 `http://localhost:3000`）。
- 本机 HTTP 模式下请使用实际端口与 `localhost` 主机名（不要换成 IP，也不要将此端口转发到外网）。类似 `localhost.example.com` 的域名仍需 HTTPS。
- 密码通过标准输入生成带随机盐的 `scrypt` 哈希；域名部署自动启用 `Secure` Cookie。
- 会话在内存中保留 12 小时，重启后需重新登录；退出时同一浏览器的其他标签页也会清除账本。重置密码只需重新生成哈希并重建容器（**保留原账本密钥**）。

### 证书与网络架构

- **Caddy 证书**：确保 A/AAAA 解析、端口转发和防火墙正确，保持 TCP 80 和 443 空闲且外部可达。[Caddy 自动申请和续期证书](https://caddyserver.com/docs/automatic-https)（80 端口用于验证和跳转 HTTPS）。请保留 `caddy_data` 和 `caddy_config` 卷。首次签发可能需要片刻，失败时查看 `docker compose -p slowbooks logs --tail=50 caddy`，向导不会降级到 HTTP。
- **同机回环模型**：域名模式下代理与应用共用网络命名空间，代理仅通过内部回环 `127.0.0.1:3000` 连接应用，宿主机不暴露应用端口。源站会核对域名、原始协议和请求来源。此方案适用于可信的单机部署；跨主机须另行保护回源链路。
- **实际登录验证**：Tunnel 就绪不代表路由或邮箱策略无误，部署后请务必在真实设备上登录验证。

## 一键升级

在运行中的安装目录**上一级**运行以下命令（或在 `bash slowbooks/deploy.sh` 中选择 **5**）：

```sh
bash slowbooks/deploy.sh --upgrade
```

### 适用条件

- 仅适用于通过向导安装、含 `release.txt` 的正式发行包（源码仓库和手工配置目录不受影响）。
- 向导查询 [GitHub 最新正式版](https://docs.github.com/en/repositories/releasing-projects-on-github/linking-to-releases)，展示当前与目标版本并确认一次。仅接受版本号更高、登录方式与账本格式一致的正式包，不降级也不转换格式。

### 升级前准备与安全流程

1. 暂停记账并提前做好独立离线备份；确保父目录可写且有足够空间存放两套程序和一份完整账本。
2. 向导按发行清单校验 ZIP 的 SHA-256，保留当前镜像并在构建新镜像成功后才停服。
3. 旧镜像校验停机后的账本，新镜像校验账本副本；原 Compose 项目、数据卷、`.env` 和隧道配置保持不变。
4. 启动后校验健康状态和入口；若切换失败，会尝试用原卷自动重启旧版。

> [!WARNING]
> **妥善保管提示中的私有目录 `.slowbooks-upgrade.*`**，内含旧安装目录 `previous/`、原配置和加密账本副本 `ledger.sqlite`。
> - 若自动回退失败：先停止新版，保留两个目录与所有卷，用 `previous/` 和原配置重新构建启动（仅在需要回退数据时恢复账本副本）。
> - 升级成功后：请重新进入向导显示的安装路径执行后续管理命令。

## 高级与手动部署

### 手动下载发行包

两种登录方式构建独立镜像，互不包含对方的认证实现（Cloudflare Access 镜像不含密码登录页）。更改已有账本的登录方式必须使用[离线迁移工具](backup.md#更改登录方式)，无法通过环境变量切换。

- Cloudflare Access：[slowbooks-0.1.0-cloudflare.zip](https://github.com/kexuejia911/slowbooks/releases/download/v0.1.0/slowbooks-0.1.0-cloudflare.zip)（构建 `slowbooks:cloudflare`）
- 用户名和密码：[slowbooks-0.1.0-local.zip](https://github.com/kexuejia911/slowbooks/releases/download/v0.1.0/slowbooks-0.1.0-local.zip)（构建 `slowbooks:local`）

使用方式任选其一：
- **配合 `install.sh`**：将 ZIP 放在同版本 `install.sh` 旁并运行 `bash install.sh`，向导会优先校验并使用本地文件。
- **手动解压**：按 [SHA256SUMS](https://github.com/kexuejia911/slowbooks/releases/download/v0.1.0/SHA256SUMS) 校验后解压，进入目录运行 `bash deploy.sh`（自动跳过登录方式选择）。
- **从源码安装**：在仓库根目录运行 `bash deploy.sh`，仍可选择登录方式。

### 手动配置与启动

以下命令均在安装目录内执行。

> [!IMPORTANT]
> 如果已有数据卷但缺少 `.env`，**先找回原 `.env`**，切勿删除卷或生成新密钥。仅在首次手动配置时复制示例文件（两个 ZIP 都用 `.env.example`；源码使用本地登录时改用 `.env.local.example`）。

1. **创建 `.env` 并生成账本加密密钥**：

```sh
cp .env.example .env
chmod 600 .env
openssl rand -base64 32
```

将生成结果填入 `LEDGER_ENCRYPTION_KEY`，与异地备份密钥和密码分开保管。

2. **配置域名与入口**（macOS / Linux / WSL 用冒号分隔 `COMPOSE_FILE`；从源码运行本地登录版时，将首段 `compose.yaml` 改为 `compose.local.yaml`；保留项目名 `slowbooks` 以复用卷，多账本请使用不同项目名）：

| `SLOWBOOKS_INGRESS` | `COMPOSE_FILE` | 其他设置 |
| --- | --- | --- |
| `tunnel` | `compose.yaml:compose.tunnel.yaml` | 仅 Cloudflare Access；另建权限 600 的 `.env.tunnel`，写入单行 `TUNNEL_TOKEN=你的令牌` |
| `caddy` | `compose.yaml:compose.caddy.yaml` | 两种登录方式均可；填写自有域名 `SLOWBOOKS_DOMAIN` |
| `localhost` | `compose.yaml:compose.localhost.yaml` | 仅用户名和密码；`SLOWBOOKS_DOMAIN=localhost`，`SLOWBOOKS_PORT` 填 1024–65535 |

3. **配置认证参数**：
   - **Cloudflare Access**：填写 `CF_TEAM_DOMAIN`、`CF_AUD`、`CF_EMAIL`。
   - **用户名和密码**：填写 `LOCAL_USERNAME` 和 `LOCAL_PASSWORD_HASH`。在 Bash 或 Zsh 中运行以下命令生成哈希，将整行输出填入配置（不要将明文密码写入命令参数或文件）：

```sh
printf 'Password: '
read -rs slowbooks_password
printf '\n'
printf '%s' "$slowbooks_password" | docker run --rm -i --network none node:24.24.0-alpine node --input-type=module-typescript -e "$(<editions/local/password.ts)"
unset slowbooks_password
```

4. **构建并启动**：

```sh
docker compose -p slowbooks up -d --build --wait
docker compose -p slowbooks logs --tail=30 slowbooks
```

## 不用 Docker 运行

> [!IMPORTANT]
> **仅支持 Node.js 24.x（≥ 24.24.0）和 26.x（≥ 26.15.1）正式版。** 较早的 26.x 受 [JSON.parse 严重漏洞](https://nodejs.org/en/blog/vulnerability/december-2026-json-parse-vulnerability)影响，旧版 Node.js 在写入失败后重载账本时可能崩溃。程序会在打开账本前校验版本。运行服务、恢复快照或迁移账本前请先执行 `node -v` 确认。

- 两个 Docker 镜像均基于 `node:24.24.0-alpine`，首次构建需联网从 Alpine 官方仓库安装安全更新。
- **直接启动**：发行 ZIP 已内置运行时依赖，配置好 `.env` 后直接执行 `npm start`。生成本地密码哈希时，把上方管道中的 Docker 命令替换为 `node editions/local/password.ts`。
- **监听与数据目录**：默认监听 `127.0.0.1` 和 `SLOWBOOKS_PORT`（默认 `3000`）；账本默认位于 `data/slowbooks.sqlite`，可通过 `DATA_DIR` 指定目录。
- **反向代理**：直接运行 Node 不会启动代理。使用自有域名时，须在同一主机自行运行代理，保留 `Host` 头、传递真实的 `X-Forwarded-Proto: https`，且**不要对外暴露源站端口**。
