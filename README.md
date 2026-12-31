# SlowBooks

**简体中文** · [English](README.en.md)

面向单人 LLC 的开源美元账本。每月导入银行和信用卡 CSV，系统自动生成借贷分录、总账和报表。可按月对账，年末一次下载会计资料包。支持简体中文和英文，单用户自托管，采用 [Apache License 2.0](LICENSE)。

![SlowBooks 示例账本的年度收支与近期交易](docs/overview.png)

[部署](#部署) · [升级](#一键升级) · [每月怎么用](#每月怎么用) · [备份与恢复](#备份与恢复) · [更改登录方式](#更改登录方式) · [开发](#开发)

## 部署

**v0.1.0 使用账本格式 3，需要全新的数据目录和备份目录。** 首个正式版不支持从旧开发版升级。原来的数据卷、快照和密钥请单独保管，新版会拒绝打开旧账本。更改登录方式的离线工具仅支持同一账本格式。

### 安装向导

在 Linux、macOS 或 WSL 2 的 Bash 中运行向导。向导优先复用已有的 Docker 环境，缺少工具时会列出需要安装的开源组件，确认后再安装。不会安装 Docker Desktop，宿主机无需安装 Node.js。

**先确认 Docker 环境。** 首次运行时，向导列出当前上下文和其他使用本地 Unix 套接字的上下文。成功部署后，向导会在安装目录的 `.slowbooks-docker` 中记录所选环境名称和可用的引擎标识。下次运行向导或一键升级时，按回车确认上次的环境，或输入其他编号。向导不会改变 Docker 的全局默认上下文。取消或部署失败会保留原记录。

**不同引擎的数据卷相互独立。** 如果上次的环境不在列表中，向导会要求明确选择。若引擎标识与记录不符，会再次请求确认。已有部署记录时，重启和升级前还会检查原账本卷，找不到就停止。设置了 `DOCKER_HOST` 或 `DOCKER_CONTEXT` 时只提供指定目标，不保存主机地址或凭据。手动管理时沿用向导打印的命令，例如 `docker --context colima compose ps`。

**已安装但没启动时**，可按提示查看启动选项（`s`），输入对应字母启动应用，或手动启动后回车重试。向导能识别 Docker Desktop、OrbStack、Rancher Desktop、Colima、Podman 和 Lima 等常见环境。检测到这些环境后，启动失败不会触发另装引擎。应用本身可能在启动时改变当前上下文，请核对向导显示的目标。兼容环境仍需要 Docker CLI、可用的 Docker API、Compose 和 Buildx。仅安装 Podman 或使用 containerd 模式时，请先配置兼容接口并验证构建和运行能力。

| 环境 | 向导会做什么 |
| --- | --- |
| [Ubuntu](https://docs.docker.com/engine/install/ubuntu/) 或 [Debian](https://docs.docker.com/engine/install/debian/) | 在启用 systemd 的主机上使用 APT。全新安装时按需添加 Docker 官方软件源，安装 Docker Engine、Compose 和 Buildx，启动服务并设置开机自启。 |
| [Fedora](https://docs.docker.com/engine/install/fedora/)、[CentOS Stream](https://docs.docker.com/engine/install/centos/) 或 [RHEL](https://docs.docker.com/engine/install/rhel/) | 在启用 systemd 的主机上通过 DNF 和 Docker 官方软件源安装。 |
| macOS | 全新安装需要 [Homebrew](https://brew.sh/)。按需安装 [Colima](https://formulae.brew.sh/formula/colima)、Docker CLI、Compose 和 Buildx，优先复用已有插件，确认后在用户 Docker 配置目录链接缺少的插件。 |
| WSL 2 | 优先复用可用的 Docker 集成。发现 Docker Desktop 时请在 Windows 启动并检查 WSL 集成。没有现成环境时，受支持的发行版可[启用 systemd](https://learn.microsoft.com/en-us/windows/wsl/systemd) 后按 Linux 方式安装。 |

Linux 上请使用 root 或有 sudo 权限的用户。若当前用户无法访问本机 Docker，向导会询问是否仅在本次使用 `sudo docker`。不会自动加入[高权限的 docker 用户组](https://docs.docker.com/engine/install/linux-postinstall/)、放宽套接字权限或强行卸载冲突包。遇到其他平台、软件包冲突或自定义 Docker 上下文，请先确认 `docker info`、`docker compose version` 和 `docker buildx version` 均可用，再重试。

这套开源运行环境无需 Docker Desktop 订阅。如果希望不依赖域名和云服务，可选用户名密码登录、localhost 和仅本地备份。服务器、域名和可选的异地存储可能产生费用。

[v0.1.0 发布附件](https://github.com/kexuejia911/slowbooks/releases/tag/v0.1.0) 上线后，在空目录运行下面这条命令。所有登录方式共用一个安装脚本。

```sh
curl -q -fsSL --proto '=https' https://github.com/kexuejia911/slowbooks/releases/download/v0.1.0/install.sh -o install.sh && bash install.sh
```

如果没有 curl，可用浏览器或 wget 从发行页下载 `install.sh`，然后运行 `bash install.sh`。安装脚本可在下载发行包前补齐 curl、unzip 和 SHA-256 校验工具。向导只下载所选登录方式对应的安装包，校验后解压到当前目录的 `slowbooks/`，不会覆盖已有目录。

选好语言和登录方式后，选 **1** 全新安装、**2** [恢复备份](#向导恢复与服务器迁移) 或 **3** [迁移服务器](#向导恢复与服务器迁移)。恢复和迁移时请选择原账本的登录方式。以下步骤适用于全新安装。

1. **选择语言和登录方式。** 语言选 **1** 简体中文或 **2** 英文。登录方式选 **1** Cloudflare Access（默认）或 **2** 用户名和密码。两种方式都能部署在服务器上。首次启动后，账本绑定所选登录方式。
2. **选择访问方式。** 向导只显示下表中对应的两个选项。使用自有域名时填写小写主机名，例如 `books.example.com`，不含协议、端口或路径。选 `localhost` 时向导自动设置域名，只需确认端口。
3. **配置登录。** 使用 Access 时，按提示输入团队域名、应用 AUD 和允许登录的邮箱。选择 Tunnel 还需提供隧道令牌。使用用户名和密码时，设置用户名并输入两次 12 至 512 个字符的密码。密码和令牌均隐藏输入。
4. **选择自动备份并确认启动。** 选 **1** 仅本地（默认）、**2** 增加 Cloudflare R2 或 **3** 增加 Amazon S3。核对地址和上传目标，输入 **y** 启动。 向导生成账本密钥，创建权限为 600 的 `slowbooks/.env`，构建并启动容器。启用异地备份时会另设独立密钥。立即单独离线备份 `.env`。**丢失密钥将无法恢复账本和快照。**
5. **验证登录。** 向导检查未登录请求是否返回预期状态码（Access 为 403，用户名和密码为 401），并按需检查 Tunnel 连接或 Caddy 证书。请在实际使用的设备上打开给出的地址，登录后点击“导入 CSV”。

| 登录方式 | 访问方式 | 域名 | 宿主机端口 |
| --- | --- | --- | --- |
| 1 · Cloudflare Access | 1 · Cloudflare Tunnel（默认） | 自有域名 | 无需开放入站端口 |
| 1 · Cloudflare Access | 2 · Caddy 自动 HTTPS | 自有域名 | TCP 80、443 |
| 2 · 用户名和密码 | 1 · Caddy 自动 HTTPS（默认） | 自有域名 | TCP 80、443 |
| 2 · 用户名和密码 | 2 · 仅本机 HTTP | `localhost` | `127.0.0.1:3000`，端口可调整 |

**重试安装**请在原来的父目录运行 `bash slowbooks/deploy.sh`。向导会复用已保存的配置和密钥。手动下载或从源码安装请参阅[高级部署](#高级部署)。

### 一键升级

在运行中的安装目录上一级执行下面的命令，也可以运行 `bash slowbooks/deploy.sh` 后选 **5**。

```sh
bash slowbooks/deploy.sh --upgrade
```

适用于使用向导安装、含 `release.txt` 的正式发行包。源码仓库和手工配置的目录保持原样。向导检查 [GitHub 最新正式版](https://docs.github.com/en/repositories/releasing-projects-on-github/linking-to-releases)，显示当前和目标版本，确认一次后执行升级。只接受版本号更高、登录方式和账本格式相同的发行包，不降级、不转换账本格式。

请暂停记账，提前单独离线备份，确保父目录可写并有空间存放两套程序和一份完整账本。向导按发行清单核对 ZIP 的 SHA-256，保留当前镜像，构建成功后才停服。旧镜像校验停机后的账本，新镜像校验账本副本。原 Compose 项目、数据卷、`.env` 和隧道配置继续使用。启动后检查健康状态和访问入口。切换失败时会尝试用原卷重新启动旧版。

请妥善保管提示中的私有目录 `.slowbooks-upgrade.*`。其中有旧安装目录 `previous/`、原配置和加密账本副本 `ledger.sqlite`。若自动回退失败，请先停止新版，保留两个目录和所有卷，再用旧目录和原配置重新构建启动。只有需要回退数据时才恢复账本副本。升级后请重新进入向导显示的安装路径执行管理命令。

### 使用 Cloudflare Access 登录

先在 Zero Trust 中为整个主机名创建 Self-hosted 应用，覆盖 `/api/*`，只允许自己的邮箱。启用边缘 HTTPS 重定向。准备团队地址（如 `https://myteam.cloudflareaccess.com`）、应用的 Application Audience (AUD) Tag 和邮箱。团队地址与访问域名分别填写。保留 RS256 签名。源站会[验证 Access JWT](https://developers.cloudflare.com/cloudflare-one/access-controls/applications/http-apps/authorization-cookie/validating-json/)，需要能连接团队的 JWKS 地址。

两种入口选一种，向导会自动启动所选容器。域名、DNS 和 Access 策略由你在 Cloudflare 管理。

- **Tunnel**。在 Cloudflare 创建或选择一个远程管理的隧道，把公开主机名设为填写的访问域名。服务类型选 HTTP，目标为 `127.0.0.1:3000`，保留原始 Host。在向导中只粘贴 [Tunnel Token](https://developers.cloudflare.com/tunnel/reference/run-parameters/)，输入时不会显示。向导将它保存在单独的 `.env.tunnel`，仅传给 cloudflared。不要粘贴整条安装命令。请单独保管这个文件，令牌泄露时在 Cloudflare 轮换并更新文件，再重建连接器。
- **Caddy**。将 DNS 记录代理到服务器，Cloudflare SSL/TLS 选择完全（严格）。须允许证书机构经 HTTP 访问 `/.well-known/acme-challenge/*`。如果 Access、重定向或 WAF 拦截了验证，仅对该验证路径调整规则，保留账本页面和 API 的保护。无法满足此条件时请选择 Tunnel。

### 使用用户名和密码登录

使用 SlowBooks 自己的用户名和密码验证。选择自有域名时自动启动 Caddy。只有明确选择 `localhost` 才能用 HTTP，默认打开 `http://localhost:3000`。请使用实际选择的端口，不能将地址换成 IP，也不要将此端口转发到外网。`localhost.example.com` 仍然需要 HTTPS。

向导通过标准输入生成带随机盐的 scrypt 密码哈希。域名登录自动启用 Secure Cookie。会话在内存中保留 12 小时，重启服务后需要重新登录。退出时同一浏览器的其他标签页也会清除账本。重置密码时重新生成哈希并重建容器，保留原账本密钥。

### 证书与网络

使用 Caddy 前，请确保域名解析到正确的服务器，检查 A 和 AAAA 记录、端口转发及防火墙。保持 TCP 80、443 空闲并允许外部访问。[Caddy 自动申请和续期证书](https://caddyserver.com/docs/automatic-https)，80 端口用于验证和跳转到 HTTPS。保留 `caddy_data` 和 `caddy_config` 卷。首次签发需要时间，失败时请检查 `docker compose -p slowbooks logs --tail=50 caddy`，向导不会降级到 HTTP。

域名模式下代理和应用共用网络命名空间。代理只通过内部回环地址 `127.0.0.1:3000` 连接应用，宿主机不发布应用端口。源站核对域名、原始访问协议和请求来源。此方案仅适用于可信的同机部署，跨主机时须另外保护回源链路。Tunnel 连接就绪不代表域名路由及邮箱策略正确，务必实际登录确认。

### 高级部署

**手动下载。** 两种登录方式分别构建独立镜像，各自只包含所需的认证实现。Cloudflare Access 镜像不含密码登录页。更改已有账本的登录方式需要[离线迁移](#更改登录方式)，无法通过环境变量切换。

- Cloudflare Access 使用 [slowbooks-0.1.0-cloudflare.zip](https://github.com/kexuejia911/slowbooks/releases/download/v0.1.0/slowbooks-0.1.0-cloudflare.zip)，构建 `slowbooks:cloudflare`。
- 用户名和密码使用 [slowbooks-0.1.0-local.zip](https://github.com/kexuejia911/slowbooks/releases/download/v0.1.0/slowbooks-0.1.0-local.zip)，构建 `slowbooks:local`。

将 ZIP 放在同一发行版本的 `install.sh` 旁，运行 `bash install.sh` 并选择对应登录方式，向导会优先校验并使用本地文件。也可以按 [SHA256SUMS](https://github.com/kexuejia911/slowbooks/releases/download/v0.1.0/SHA256SUMS) 校验后自行解压，在解压目录运行 `bash deploy.sh`，跳过登录方式选择。从源码安装时，在仓库根目录运行 `bash deploy.sh`，仍可选择登录方式。

**手动配置。** 以下命令均在安装目录内运行。若已有数据卷但缺少密钥，先找回原 `.env`，切勿删除卷或生成新密钥。仅在首次手动配置时复制示例。两个 ZIP 都使用 `.env.example`，从源码使用用户名和密码时改用 `.env.local.example`。

```sh
cp .env.example .env
chmod 600 .env
openssl rand -base64 32
```

将最后一行的结果填入 `LEDGER_ENCRYPTION_KEY`，与异地备份密钥、密码分开保管。设置 `SLOWBOOKS_DOMAIN`，按下表设置入口。macOS、Linux 和 WSL 使用冒号分隔 Compose 文件。从源码使用用户名和密码时，将第一段 `compose.yaml` 换成 `compose.local.yaml`。保留项目名 `slowbooks` 以复用卷。多个账本应使用不同项目名。

| SLOWBOOKS_INGRESS | COMPOSE_FILE | 其他设置 |
| --- | --- | --- |
| `tunnel` | `compose.yaml:compose.tunnel.yaml` | 仅限 Cloudflare Access，另建权限 600 的 `.env.tunnel`，仅一行 `TUNNEL_TOKEN=你的令牌` |
| `caddy` | `compose.yaml:compose.caddy.yaml` | 两种登录方式均可，填写自有域名 |
| `localhost` | `compose.yaml:compose.localhost.yaml` | 仅限用户名和密码，域名为 `localhost`，`SLOWBOOKS_PORT` 在 1024 至 65535 之间 |

使用 Access 时填写 `CF_TEAM_DOMAIN`、`CF_AUD`、`CF_EMAIL`。使用用户名和密码时填写 `LOCAL_USERNAME` 和 `LOCAL_PASSWORD_HASH`。可以在 Bash 或 Zsh 中用以下命令生成哈希，将输出的一整行填入配置。不要把明文密码放入命令行或文件。

```sh
printf 'Password: '
read -rs slowbooks_password
printf '\n'
printf '%s' "$slowbooks_password" | docker run --rm -i --network none node:24.24.0-alpine node --input-type=module-typescript -e "$(<editions/local/password.ts)"
unset slowbooks_password
```

```sh
docker compose -p slowbooks up -d --build --wait
docker compose -p slowbooks logs --tail=30 slowbooks
```

### 不用 Docker

**支持 Node.js 24.x（至少 24.24.0）和 26.x（至少 26.15.1）的正式版。** 较早的 26.x 受 [JSON.parse 严重漏洞](https://nodejs.org/en/blog/vulnerability/december-2026-json-parse-vulnerability)影响。两个 Docker 镜像都使用 `node:24.24.0-alpine`，首次构建需要联网从 Alpine 官方仓库安装安全更新。在主机直接运行服务、恢复快照或迁移账本前，请用 `node -v` 确认版本。旧版 Node.js 在写入失败后重新加载账本时可能崩溃，程序会在打开账本前检查版本。

发行 ZIP 已包含依赖，配置好 `.env` 后执行 `npm start`。可用 `node editions/local/password.ts` 替换上面的密码管道中的 Docker 命令。应用监听 `127.0.0.1` 和 `SLOWBOOKS_PORT`（默认 3000），数据默认在 `data/slowbooks.sqlite`，可设置 `DATA_DIR`。域名模式需在同一主机自行运行所选代理，保留 Host，向源站传递真实的 `X-Forwarded-Proto: https`，不要对外发布源站端口。直接运行 Node 不会启动代理。

## 每月怎么用

1. 空账本首次打开时展示只读示例。点击“导入 CSV”创建自己的公司与首个账户，示例流水不会写进真实账本。每个银行账户、每张信用卡各建一个账户。期初余额使用第一笔导入交易之前的余额，信用卡欠款填正数。期初日期留空时，有流水或对账后会自动采用两者中最早月份的月初，空账户暂用创建日。若从月中开始或有更早的期初余额，请明确填写日期。
2. 选择目标账户并上传 CSV，最多 5 MB、10,000 笔。支持逗号、分号、制表符、UTF-8、带 BOM 的 UTF-16、GB18030 和 Windows-1252。常见银行格式会自动识别，详见[银行 CSV 格式](#银行-csv-格式)。通用示例见 `examples/bank.csv` 和 `examples/credit.csv`。
3. 预览中检查日期、金额方向、分类及重复数。默认按美国月/日/年解析，年在前自动识别。消费须为负，还款进入信用卡为正。可选反向金额、借贷分列或按交易类型区分收支，在“调整列和编码”中手工选列。无表头文件首行任一列含可识别日期时会保留首行，请确认预览包含第一笔交易。每个账户记住最近一次成功使用的表头和映射。系统依次尝试自定义规则、常见还款描述、文件中的中英文分类和商户匹配。错误记录会阻止整批入账。
4. 点击待分类交易设置类别和备注，可保存描述关键词规则。已识别的分类也请复核。信用卡还款的银行和信用卡两侧都选“转账与信用卡还款”。退款选原支出类别以冲减费用。转账、业主资金、个人消费、资产与贷款本金、待分类均不计入经营损益。所有流水都参与余额计算。
5. 在“月度对账”选择账户和自然月，输入月末账单余额。差额为零才能确认。确认锁定截至当月的金额、日期和期初余额，仍允许修正分类和备注。撤销时从最近一次开始。非月末结单的信用卡需另取自然月末余额。
6. 在“财务报表”选择年份，查看“年末检查”，下载会计资料包。平时无需进入报表或操作借贷科目。

### 银行 CSV 格式

自动识别依据列名和文件结构，不依赖文件名。银行官方帮助通常说明如何导出，未承诺固定的列名和符号。下表结合官方说明和公开样例，链接到相应依据。不同地区、产品及导出选项可能不同。第一次导入请用一笔已知消费和一笔还款或退款核对方向。仅含日期、描述和金额的通用三列表无法辨别发卡行，需要在预览中确认方向。

**Mercury（水星银行）** 建议在 Transactions 页面筛选月份后导出 CSV，见 [Mercury 官方导出说明](https://support.mercury.com/hc/en-us/articles/28768700685844-Bulk-export-statements-receipts-and-CSVs-from-Mercury-Business)。这里主要适配 Transactions 明细，月结单中的 QuickBooks 或 NetSuite 文件按实际列名识别。可用 [虚构 Mercury 示例](examples/mercury.csv) 测试。

- 先为每个银行账户、每张独立信用卡建立账本账户。一个文件含多个 Source Account 时，只需上传一次。分别选择文件来源和账本目标，核对后逐个确认。每次确认都是独立批次，可分别撤销。如果目标不够，请先补齐账户后再上传。已入账的同一文件会显示对应关系。相同表头下，下次会预选该目标账户上次导入的来源。
- 按 Date (UTC) 的日历日期入账，不转换到浏览器时区。保留 Amount 的正负号和 Note 备注。描述空缺时取 Bank Description。Original Currency 表示原币，美元账本使用结算金额，不自动换汇。仅识别独立的交易 ID，普通 Reference 可能重复。参见 [公开文件示例](https://app.beanhub.io/repos/beanhub/example/blob/master/import-data/mercury/2024.csv?date_range=Y2023Q1) 和 [字段说明](https://numvue.com/integrations/mercury)。
- 已发送的 Sent 行可入账。Pending 等待处理项请在入账后重新导出。Failed、Cancelled 和 Blocked 等不会入账，预览中列出行号和原因。遇到 Reversed 或未知状态会提示人工确认，防止漏掉实际发生的冲正。参见 [Mercury 状态说明](https://docs.mercury.com/docs/send-money)。

| 其他常见格式及样例来源 | 自动处理 |
| --- | --- |
| [Chase](https://numvue.com/integrations/chase) | 银行账户用 Posting Date，信用卡用 Post Date，保留金额正负。兼容尾部多余空列，保留信用卡 Memo。 |
| [Bank of America](https://numvue.com/integrations/bank-of-america) | 识别摘要后的交易表头，忽略无金额的期初及期末行。有摘要时核对收支合计和首尾余额差，包含已重复的流水。信用卡用 Payee 和 Reference Number。 |
| [Wells Fargo 官方下载](https://www.wellsfargo.com/help/online-banking/activity-faqs/) · [格式示例](https://numvue.com/integrations/wells-fargo) | 经典五列无表头格式以第三列星号识别，读取第一、二、五列。支持带状态列的版本。 |
| [American Express 官方下载](https://www.americanexpress.com/us/customer-service/faq.download-export-transactions-software.html) · [格式示例](https://numvue.com/integrations/american-express) | 识别会员和账户列或扩展详情表头，反转消费和退款符号，兼容引号内的换行，用 Reference 查重。 |
| [Discover](https://richdue.com/guides/export-transactions/discover) | 识别 Trans. Date 与 Post Date 等五列，按入账日记账，消费正数转负数。 |
| [Capital One](https://numvue.com/integrations/capital-one) | 信用卡读取借贷两列，360 账户按 Transaction Type 判定单列金额的收支方向。 |
| [Citi](https://numvue.com/integrations/citi) | 忽略待入账行。Debit 为支出，Credit 为流入，兼容带负号的信用列。 |
| [U.S. Bank](https://numvue.com/integrations/us-bank) | 取 Name，保留金额符号。兼容小数末尾补零，拒绝不足一美分的非零尾数。 |
| [PNC](https://numvue.com/integrations/pnc) · [TD Bank 美国版](https://numvue.com/integrations/td-bank) | 支持支取和存入分列，忽略余额、支票号和路由号码。PNC 等相似表头只能提示可能的格式。 |
| [Charles Schwab 银行账户](https://numvue.com/integrations/schwab) | 识别支取和存入列，出现 as of 双日期时取首个日期。 |
| [USAA](https://numvue.com/integrations/usaa) · [Truist](https://numvue.com/integrations/truist) | USAA 描述为空时使用原始描述。Truist 优先使用入账日期，忽略余额。 |

通用 CSV 如有明确的 Status 列，系统也会区分已入账、待处理及失败记录。非 USD 账户币种、无法判断的状态或收支方向会阻止所选账户的整批入账。预览行号为文件中的实际起始行，包括摘要、空白行和引号内换行。若文件只含待处理记录或重复交易，不会生成空批次。

### 只在需要时处理的事项

- **转账和还款**。已分类为转账的两笔记录，如果账户不同、金额相反、日期相差不超过 5 天且互为唯一候选，会自动显示对方编号。多笔同额时可在详情中手动配对。只有一侧时，先检查另一个账户是否已导入。系统不会根据同额把收入或费用改为转账。
- **批量分类**。在交易明细中按账户、时间、关键词筛选，点击“批量分类”选择交易。全选最多处理当前筛选结果中的 10,000 笔，排除已拆分、已登记固定资产或年度关账的交易。新增或修改规则仅重算由这条规则优先匹配的待分类交易，不重新应用内置商户猜测。
- **净额与拆分**。例如平台仅打款 970 美元，请根据平台明细拆成销售 1000、手续费 -30。也可拆出贷款本金和利息。明细允许 2 到 20 行，末行可一键补齐差额，合计必须与原始流水一致。清算科目 1810 归零，原账户仍只有一笔。拆分行不能选待分类、转账或设备资产。仅凭银行净额无法反推平台扣费。
- **凭证**。在交易详情中附加 PDF、PNG 或 JPEG，每次一份、每份最多 6 MiB，可以重复保存添加多份。文件保存在 SQLite，下载需登录。撤销导入和删除交易会一并删除关联文件和折旧计划。
- **固定资产**。将整笔购置支出归入“设备及其他资产”。需要折旧时勾选登记，填入启用日期、1 到 600 个月的使用期和残值。按启用月开始计提整月直线折旧，计算到服务器 UTC 当日已到达的月末，按累计金额取整到分。报表按需生成借记 6800、贷记 1590 的非现金分录，不影响月末银行余额。当前只支持整笔购入和持有，未实现资产处置及税务折旧。
- **操作记录**。从账本设置查看备份状态和历史，按版本追溯业务记录的新增、修改和删除，包括撤销导入。历史保留旧交易内容和凭证元数据，不保存已删除凭证的文件内容。仅限账本内追溯，无法防止主机管理员改库。

### 年末交接

“年末检查”列出待分类、未配对转账、未登记折旧的设备、缺少凭证的支出和未对账月份。年度结束且截至该年的待分类清空后，可选择关账。关账锁定本年及以前的流水、分类、备注、凭证、折旧计划、期初、对账和相关名称。其他检查项作为提醒。年末锁可从最近一次开始重开，月度对账锁仍保留。跨年转账在关账后才导入另一侧时，需重开后复核配对。导出无需先关账。

默认 ZIP 有 9 份通用英文 CSV，包括流水、逐月损益、月末余额及对账状态、日记账、总账、试算平衡表、资产负债表、固定资产表、年末检查清单。可以单独勾选附上当年流水的原始凭证，压缩包内凭证按流水和凭证编号命名，原文件名保留在加密的交易表内。浏览器在本机内存中打包，附件较多时注意可用内存。

导出时设置至少 12 个字符的独立强密码并再次确认。每个文件的内容都使用 AES-256 ZIP 加密，目录中的文件名和大小仍可见。解压时使用支持 AES ZIP 的工具。密码仅在当前页面使用，请通过其他渠道单独交给会计。导出过程中会话失效或账本版本变化会中止下载。

按需勾选 Schedule C 参考表后才会生成额外的分类对照表。所有年度均标明采用 [IRS 2026 Schedule C](https://www.irs.gov/pub/irs-pdf/f1040sc.pdf) 的参考行号。金额采用账面值，销售退款单列，餐费未计算扣除比例，折旧为账面折旧。请会计结合实际申报年度、企业税务身份和 [IRS 填表说明](https://www.irs.gov/instructions/i1040sc) 复核，不会自动判断是否适用、计算税额或提交申报。

### 复式记账如何工作

首次添加账户后，日常只要选择账户、上传 CSV、确认预览。记账时无需输入借方、贷方或科目编号。每笔流水自动对应一组借贷分录。点击报表中的科目可查看其总账，在日记账中点击交易可以复核原始流水。

| 交易 | 借方 | 贷方 |
| --- | --- | --- |
| 银行收到销售款 | 银行存款 | 销售与服务收入 |
| 信用卡购买软件 | 软件订阅费用 | 信用卡负债 |
| 软件退款到信用卡 | 信用卡负债 | 软件订阅费用 |
| 还款从银行转出 | 转账清算 | 银行存款 |
| 信用卡收到还款 | 信用卡负债 | 转账清算 |
| 业主向银行注资 | 银行存款 | 业主出资与提款 |

- 银行期初余额和信用卡期初欠款以期初权益为对方科目，从该账户期初日期开始入账，不影响经营利润。以前年度损益在新年度报表中自动结转至留存收益。
- 未识别的流水先记入暂记科目，待确认分类后重算对应分录。还款两端都入账时，清算科目净额抵消。余额非零时请核对是否缺少一侧或存在跨月、跨年入账。清算净额为零不代表已经逐笔匹配。
- 总账导出使用借方为正、贷方为负的余额；试算平衡表列出每个会计科目的期初、当期发生额和期末余额。年度资产负债表截至当年 12 月 31 日，只反映已导入的交易和录入的期初余额。

### 数据口径与限制

- 使用整数美分、单账本、单一美元币种，按流水日期统计。支持基于流水的复式记账和拆分，使用内置科目表。暂不支持任意多行凭证、工资、应收应付、自动报税或银行直连。
- 同一文件的同一来源只能对应一个账本账户。有来源名称时还会按银行和来源名称检查跨文件的目标账户。优先保留交易编号完全一致的匹配，编号缺失时再按日期、标准化描述和金额逐笔匹配，每笔最多抵扣一次。只有一侧有编号时会列出需复核的行号。撤销早期批次后，可以用原映射重新导入重叠文件以补回缺少的流水。没有编号时，分散在两个文件的同日同额同描述交易可能无法区分，描述变更也会影响识别。请核对预览与余额，必要时手动补录。可以从“导入记录”整批撤销未锁定的流水。
- 数据保存在服务器的 SQLite 文件中。原始 CSV 仅在解析期间使用，保存文件名、摘要值及交易字段。程序不会把流水提交给第三方分类服务。本地账本和自动快照使用 AES-256-GCM。磁盘上的 SQLite 容器保存加密后的完整账本，包含凭证与操作历史。服务在内存中运行 SQLite，每次写入都重新加密整个账本并通过磁盘事务提交。仅运行一个服务实例，数据目录需支持硬链接。账本越大，写入和校验越慢，内存峰值可达账本大小的数倍。大量凭证请先测试主机容量。加密无法防止持有服务器和密钥访问权限的人查看数据。

## 备份与恢复

### 向导恢复与服务器迁移

在已有向导安装目录运行 `bash deploy.sh`。新服务器在空目录运行 `bash install.sh`，选择原账本的登录方式。请单独保管原 `.env`。向导可从指定文件读取密钥，也可以隐藏输入密钥。全新目录需要重新设置访问地址和登录信息。账本备份不含密码、隧道令牌和加密密钥。

| 操作 | 步骤 |
| --- | --- |
| **2** · 从文件恢复 | 选 **1**，输入快照（`.sqlite`）或已下载的加密备份（`.enc`）路径，建议使用绝对路径。 |
| **2** · 直接从云端恢复 | 选 **2** Cloudflare R2 或 **3** Amazon S3。确认沿用原配置，或填写桶、前缀、R2 账户和辖区或 S3 区域，以及读取凭据。按 UTC 日期选择备份，回车选最新一份，`n` 翻页。 |
| **2** · 从本机自动快照恢复 | 检测到当前项目的快照卷时可选 **4**，再选 `latest.sqlite` 或指定日期。 |
| **3** · 迁移服务器 | 在旧机确认停服并导出。通过安全通道将提示路径中的 `ledger.sqlite` 传到新机，旧机保持停机。在新机选 **3**，输入文件路径并提供原账本密钥。按需调整域名解析或 Tunnel。导出包含当前账本、凭证和操作历史，历次快照留在旧机。 |

**云端读取权限。** 需要原 `LEDGER_ENCRYPTION_KEY` 和生成该副本时使用的 `BACKUP_ENCRYPTION_KEY`。R2 可用仅限目标桶的 [Object Read only](https://developers.cloudflare.com/r2/api/tokens/) 凭据。S3 需要桶的 [s3:ListBucket](https://docs.aws.amazon.com/AmazonS3/latest/API/API_ListObjectsV2.html) 和备份前缀下的 [s3:GetObject](https://docs.aws.amazon.com/AmazonS3/latest/API/API_GetObject.html)。原凭据只能上传时，选 `n` 并单独填写读取凭据。向导按原前缀和登录方式列出备份，只下载所选对象，不保存手动输入的读取凭据。若选择期间对象已更新，请重新选择。

**切换和回退。** 暂停记账，确认前先停掉其他服务器上的实例。向导先将备份恢复到新卷，校验通过后才停止本机原服务。原配置留在 `.env.previous.*`，新项目名写入 `.env` 的 `COMPOSE_PROJECT_NAME`。后续使用向导显示的管理命令，或确认 Docker 上下文一致后在安装目录运行 `docker compose`。下文手动示例中的项目名 `slowbooks` 和卷名前缀 `slowbooks_` 要按当前项目替换，服务名保持 `slowbooks`。

先核对最近流水、对账余额和凭证，再恢复记账并重新配置异地上传。保留原密钥的离线副本。如需回退，先停新项目。同机恢复时把保存的原配置还原为 `.env` 并启动旧项目。跨机迁移时重新启动旧机并切回访问入口。两边新增的交易不会自动合并。

### 自动快照和恢复校验

非空账本在启动时、每 30 秒检查到版本变化时、UTC 换日时及正常停服前自动备份。Compose 将快照放在独立卷 `slowbooks_snapshots`，容器路径为 `/app/backups`。直接运行 Node 时默认为 `DATA_DIR/backups`，可设置 `BACKUP_DIR`，请给每个账本使用单独的目录。目录应支持硬链接。保留最新通过校验的 `latest.sqlite` 和最近 30 个有备份日期的首份快照 `slowbooks-YYYY-MM-DD.sqlite`。启动、快照、恢复和离线迁移共用校验，检查加密认证、格式、登录方式、表和审计触发器、SQLite 完整性、外键、借贷、拆分金额和凭证 SHA-256，并从期初余额和流水复算各次月末对账。账本设置中可查看最近校验时间和版本。同一台机器的卷无法防范整机故障，可按下文启用加密异地备份。

恢复前先在 .env 填入原 `LEDGER_ENCRYPTION_KEY`。用新项目名恢复时，先停止原服务。以下示例使用 Cloudflare Access 和新数据卷，恢复脚本只创建新文件，再次验证快照并拒绝覆盖目标。要恢复特定日期可替换 `latest.sqlite`。如果使用用户名和密码登录，请把恢复命令末尾的 `cloudflare` 改为 `local`。安装向导已在 `.env` 中保存对应的 Compose 文件设置。

```sh
docker compose -p slowbooks stop
docker compose -p restored run --rm --no-deps --build -v slowbooks_snapshots:/source:ro slowbooks node server/backup.ts /source/latest.sqlite /app/data/slowbooks.sqlite cloudflare
docker compose -p restored up -d
```

直接运行 Node 时可执行 `mkdir -m 700 restored`，再执行 `node server/backup.ts data/backups/latest.sqlite restored/slowbooks.sqlite cloudflare`。核对账户及报表后将 DATA_DIR 指向新目录。仅对自动快照使用该脚本，运行中的数据库可能处于写入事务内。

### 可选的 AWS S3 或 Cloudflare R2 异地备份

**向导配置。** 首次安装时选择备份方式，已有安装在安装目录运行 `bash deploy.sh` 选 **4**。选 **1** 仅本地、**2** Cloudflare R2 或 **3** Amazon S3。填写私有桶名、账本专用前缀，以及 R2 账户 ID 和辖区或 S3 区域。按隐藏提示输入 Access Key ID 和 Secret Access Key，AWS 临时凭据还需 Session Token。确认目标路径后生效。首次上传已校验的快照时才实际验证写入权限，请在记账后查看“账本设置”。

向导会生成独立的异地密钥，更换凭据或关闭上传时保留这把密钥。恢复后若新配置中没有异地密钥，可按提示输入原密钥继续使用。请单独离线备份两把密钥。选项 **4** 可更新凭据或关闭上传，已上传的对象会保留。原配置保存在私有文件 `.env.previous.*`。从备份恢复后先核对数据，再重新开启上传。

#### 手动配置

两种登录方式均支持异地备份。默认 `BACKUP_REMOTE=off`，只做本地快照。启用后，服务器把已校验的本地加密快照用独立的异地密钥再次进行 AES-256-GCM 加密，再通过 HTTPS 上传。凭据、加密密钥和 .env 文件不会写入账本。备份设置与登录方式独立，改动后重建容器即可。

1. 在 AWS 或 Cloudflare 创建**私有桶**，每套独立部署使用不同的 `BACKUP_PREFIX`，避免同日副本相互覆盖。
2. 运行一次 `openssl rand -base64 32`，把结果填入 `BACKUP_ENCRYPTION_KEY`。**单独离线保管这把密钥，丢失后无法恢复云端副本。** 它与存储桶访问密钥相互独立，轮换时保留旧的解密密钥。不要把任何密钥提交到 Git 或发送到聊天中。
3. 在服务器的 .env 中设置下列变量，替换示例值。两种存储服务选其一。

```dotenv
BACKUP_REMOTE=s3
BACKUP_BUCKET=my-private-bucket
BACKUP_PREFIX=slowbooks/my-llc
BACKUP_ACCESS_KEY_ID=replace-me
BACKUP_SECRET_ACCESS_KEY=replace-me
BACKUP_ENCRYPTION_KEY=replace-with-generated-base64-key
BACKUP_REGION=us-west-2
```

- **AWS S3** 使用普通通用型桶，`BACKUP_REGION` 填桶所在区域。授权可限制为对 `arn:aws:s3:::my-private-bucket/slowbooks/my-llc/*` 执行 [s3:PutObject](https://docs.aws.amazon.com/AmazonS3/latest/API/API_PutObject.html)。使用临时凭据时另填 `BACKUP_SESSION_TOKEN`，过期前需自行更新。自动上传无需列举或删除权限。
- **Cloudflare R2** 将 `BACKUP_REMOTE` 改为 `r2`，把 `BACKUP_REGION` 换为 `BACKUP_R2_ACCOUNT_ID` 并填入 32 位账户 ID。按 [Cloudflare 凭据说明](https://developers.cloudflare.com/r2/api/tokens/) 创建仅限目标桶的 Object Read & Write 凭据，填写其 Access Key ID 和 Secret Access Key。普通桶留空 `BACKUP_R2_JURISDICTION`，指定辖区的桶填写 `us`、`eu` 或 `fedramp`。程序自动选择 [R2 S3 端点及签名区域](https://developers.cloudflare.com/r2/api/s3/api/)。

4. 运行 `docker compose -p slowbooks up -d --build --force-recreate`，直接运行 Node 时重启进程。创建账本后在“账本设置”查看本地校验及云端上传状态。建议首次启用后下载一份并试恢复。

每次本地快照成功后排队上传，单次上传超时为 120 秒。每次都是单个 PUT 上传完整加密文件，备份目录需额外预留一份快照大小的临时空间。网络或授权错误不阻止本地记账，重试间隔从 1 分钟逐步增加到 1 小时。积压时合并为最新一份，重启后从当前账本重新生成快照。配置无效时仅保留本地备份，设置页会提示。

云端路径为 `<前缀>/<登录方式>/YYYY-MM-DD.sqlite.enc`，日期使用 UTC。例如 `slowbooks/my-llc/cloudflare/2026-12-31.sqlite.enc`。同一天更新同一对象，跨天保留旧对象。程序不清理云端文件，建议在桶中配置生命周期规则，按需保留 30 天或更长，并留意历史版本和存储费用。

#### 手动从加密副本恢复

用有读取权限的账户从存储控制台下载选定的对象，保留 `.enc` 后缀。在与原登录方式匹配的全新部署目录中配置好认证信息、原始 `LEDGER_ENCRYPTION_KEY` 和 `BACKUP_ENCRYPTION_KEY`，先保持 `BACKUP_REMOTE=off`，以免试恢复时覆盖当天的云端备份。恢复会检查加密认证标签、账本格式、登录方式和本地快照校验项，拒绝覆盖现有数据库。

直接运行 Node 时使用以下命令，使用用户名和密码登录时，将下方 Node 和 Docker 示例里的 `cloudflare` 改为 `local`。

```sh
mkdir -m 700 restored
node server/backup.ts cloud-copy.sqlite.enc restored/slowbooks.sqlite cloudflare
```

Docker 部署可通过标准输入向临时容器传送文件。使用新的项目名创建空卷，启动前先停止占用同一端口的旧服务。

```sh
docker compose -p restored run --rm --no-deps --build -T slowbooks sh -ec '
  umask 077
  cat > /tmp/cloud.sqlite.enc
  node server/backup.ts /tmp/cloud.sqlite.enc /app/data/slowbooks.sqlite cloudflare
' < cloud-copy.sqlite.enc
docker compose -p restored up -d
```

核对最新交易、月末余额和凭证后，再为正式部署启用异地备份。只保留一个生产实例写入同一前缀。

### 手工完整备份

Compose 将数据保存在 `slowbooks_ledger` 卷，路径为 `/app/data`。以下命令会短暂停服，复制整个目录。备份应保存在项目目录之外并单独加密。不要执行 `docker compose down -v`。

```sh
umask 077
backup="$HOME/slowbooks-backup-$(date +%Y%m%d-%H%M%S)"
mkdir -m 700 "$backup"
docker compose -p slowbooks stop
docker compose -p slowbooks cp slowbooks:/app/data/. "$backup/"
docker compose -p slowbooks start
```

恢复时保留原登录方式，在安装目录中用新项目名创建空卷，复制完整备份，再启动。请先停止旧项目以释放同一端口。以下项目名须未使用过，且容器中的 node 用户 UID 为 1000。

```sh
docker compose -p restored create --build
docker run --rm -v restored_ledger:/new -v "$backup:/backup:ro" node:24.24.0-alpine sh -ec 'test ! -e /new/slowbooks.sqlite && cp -R /backup/. /new/ && chown -R 1000:1000 /new'
docker compose -p restored start
```

非 Docker 部署请停服后备份整个 DATA_DIR。保留自己的 .env 到安全位置，切勿放入开源仓库。

## 更改登录方式

使用单独下载的离线工具 `slowbooks-migrate-0.1.0.mjs`，源码中为 `tools/migrate.ts`。两个运行包均不含此工具。只对自己信任的账本执行。在原部署目录运行并保留原 `LEDGER_ENCRYPTION_KEY`。先完成备份，然后停掉原服务并保持停机，避免遗漏迁移期间的交易。

```sh
mkdir -m 700 "$HOME/slowbooks-migrated"
node slowbooks-migrate-0.1.0.mjs "$backup/slowbooks.sqlite" "$HOME/slowbooks-migrated/slowbooks.sqlite" local --offline
```

将 `local` 换成 `cloudflare` 即可反向迁移。工具只读打开输入，拒绝覆盖目标，检查 SQLite 完整性、外键和各业务表逐行一致性。登录凭据、会话不随账本迁移。

解压与目标登录方式对应的 [ZIP](#高级部署)，在新目录中配置 `.env`，沿用原账本密钥，设置 `backup="$HOME/slowbooks-migrated"`，按照上文恢复到一个全新项目。非 Docker 部署将 `DATA_DIR` 指向新目录。核对账户、利润和最近一次对账后再继续记账。回退时停止新服务，用原配置及原数据重新启动原服务。迁移后新增的交易不会同步回原账本。

## 开发

前端为 React + TypeScript，服务端、两种登录方式、共享记账逻辑、测试与打包工具均采用 TypeScript 严格模式。使用上述受支持的 Node.js 版本直接运行服务端 .ts 文件，Vite 构建前端。单独运行类型检查可使用 `npm run typecheck`。

```sh
npm ci
npm test
npm run build
# 按部署章节配置 .env 中的账本密钥和对应的登录方式
npm start
```

从源码运行用户名和密码登录时，配对使用 `npm run build:local` 和 `npm run start:local`。两个构建会覆盖同一个 dist。设置 BROWSER_PATH 为 Chromium 或 Edge 可执行文件路径后运行 `npm run test:browser`。浏览器测试使用独立内存数据库。

运行 `npm run release` 生成统一安装脚本 `install.sh`、两份 ZIP、独立迁移工具及 SHA256SUMS。两个 ZIP 都包含 `deploy.sh` 和中英文 README。请将同一次构建的五个文件一起上传，安装脚本内含两个 ZIP 的校验值。发布前可在 release/v0.1.0 下运行 `shasum -a 256 -c SHA256SUMS`。
