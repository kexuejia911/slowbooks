# SlowBooks

**简体中文** · [English](README.en.md)

面向单人 LLC 的开源自托管美元账本。每月导入银行和信用卡 CSV，自动生成借贷分录、总账和财务报表，支持按月对账与年末一键打包会计资料。单用户运行，支持简体中文和英文，采用 [Apache License 2.0](LICENSE)。

![SlowBooks 示例账本的年度收支与近期交易](docs/overview.png)

[快速开始](#快速开始) · [每月怎么用](#每月怎么用) · [常用运维](#常用运维) · [文档目录](#文档目录) · [本地开发](#本地开发)

## 核心特性

- **极简日常记账**：只需导入银行/信用卡 CSV，自动完成复式借贷记账，平时无需手动录入分录或科目。
- **开箱支持主流美国银行**：自动识别 Mercury、Chase、Bank of America、Wells Fargo、Amex、Discover、Capital One、Citi 等格式。
- **按月对账与年末交接**：差额归零后锁定当月金额与日期；年末可导出 AES-256 加密会计资料包（含 9 份英文报表，可选附原始凭证及 Schedule C 参考表）。
- **两种独立登录方式**：默认通过 Cloudflare Access（Zero Trust）验证；也可选择独立的本地用户名密码版，首次启动后绑定账本。
- **端到端本地加密与自动备份**：本地 SQLite 账本与自动快照均采用 AES-256-GCM 加密，可选开启 AWS S3 或 Cloudflare R2 加密异地备份。

## 快速开始

> [!NOTE]
> **v0.1.0 使用账本格式 3**，需要全新的数据目录和备份目录，不支持从旧开发版升级。请单独保管旧版数据卷、快照和密钥。

在 Linux、macOS 或 WSL 2 的 Bash 中进入一个空目录，运行安装向导（所有登录方式共用同一脚本）：

```sh
curl -q -fsSL --proto '=https' https://github.com/kexuejia911/slowbooks/releases/download/v0.1.0/install.sh -o install.sh && bash install.sh
```

- 向导会优先复用现有 Docker 环境，缺少组件时经你确认后自动安装开源工具（Linux 安装 Docker Engine，macOS 通过 Homebrew 安装 Colima），**无需 Docker Desktop 订阅，宿主机也无需安装 Node.js**。
- 如果本机没有 `curl`，可直接从 [v0.1.0 发布页](https://github.com/kexuejia911/slowbooks/releases/tag/v0.1.0) 下载 `install.sh`，然后运行 `bash install.sh`。

### 选择登录与访问方式

先选**登录方式**，再选**访问方式**。每种登录方式都有两个访问选项。

#### 用 Cloudflare Access 登录（默认）

- **Cloudflare Tunnel（默认）** 需要自有域名和隧道令牌，无需开放入站端口。
- **Caddy 自动 HTTPS** 需要自有域名，并开放 TCP 端口 80 和 443。

#### 用用户名和密码登录

- **Caddy 自动 HTTPS（默认）** 需要自有域名，并开放 TCP 端口 80 和 443。
- **仅本机 HTTP** 无需域名，仅限本机访问。默认地址为 `http://localhost:3000`，端口可调整。

> 只在这台电脑上记账？用用户名和密码登录，选择「仅本机 HTTP」并只做本地备份，就无需域名或云服务。

### 向导步骤一览

1. **选择语言与登录方式**。向导会下载并校验对应版本，解压到 `slowbooks/`，不会覆盖已有目录。首次使用请选择「全新安装」。恢复备份或迁移服务器时，请沿用原账本绑定的登录方式。
2. **选择访问方式**：自有域名填小写主机名（如 `books.example.com`，不含协议与路径）；`localhost` 仅需确认端口。
3. **配置登录凭据**：Access 填写团队域名、AUD 和邮箱（Tunnel 另填令牌）；本地登录设置用户名和 12–512 位密码。
4. **选择自动备份并启动**：默认仅本地快照，可选增加 Cloudflare R2 或 Amazon S3。确认后向导生成加密密钥、`slowbooks/.env`（权限 600）并构建启动容器。
5. **验证访问**：向导会自动验证未登录拦截状态码（Access 为 403，密码版为 401）及入口状态。完成后在浏览器打开地址并点击 **导入 CSV**。

> [!IMPORTANT]
> **启动后请立即离线备份 `slowbooks/.env`**（以及异地备份密钥，如启用）。丢失 `LEDGER_ENCRYPTION_KEY` 将**永久无法恢复**账本和快照。

需要重试安装时，在原父目录运行 `bash slowbooks/deploy.sh`，向导会自动复用已保存的配置和密钥。关于 Docker 环境细节、Cloudflare/Caddy 配置、手动部署或不用 Docker 运行，详见 [部署与升级指南](docs/deployment.md)。

## 每月怎么用

1. **建立账户**：首次打开空账本会显示只读示例，点击 **导入 CSV** 创建公司和首个账户。每个银行账户和信用卡各建一个账户；期初余额填导入前余额（信用卡欠款填正数）。
2. **上传 CSV**：选择目标账户并上传文件（最多 5 MB、10,000 笔），支持常见编码及分隔符。自动识别 Mercury、Chase、Bank of America、Wells Fargo、Amex、Discover、Capital One、Citi、U.S. Bank、PNC、TD Bank、Charles Schwab、USAA、Truist 等格式，也可用 `examples/` 下的虚构文件测试。
3. **预览并确认**：核对日期、金额方向（消费为负、信用卡还款为正）及重复数，必要时在“调整列和编码”中手工微调。错误行会阻止整批入账，入账后也可整批撤销。
4. **分类与核对**：为待分类交易设置类别和备注，可保存关键词规则自动匹配。转账、信用卡还款、业主资金往来、资产购置与贷款本金不计入经营损益；退款归入原支出类别冲减费用。
5. **月度对账**：在 **月度对账** 中输入自然月末账单余额，差额归零后确认锁定截至当月的金额与日期（仍可修正分类和备注）。
6. **年末交接**：在 **财务报表** 中查看 **年末检查**，按需关账并下载 AES-256 加密会计资料包（含 9 份英文 CSV，可选附原始凭证与 Schedule C 参考表）。

关于各银行 CSV 细节、拆分交易、凭证附件、固定资产折旧、复式记账原理与数据限制，详见 [记账与年末交接指南](docs/usage.md)。

## 常用运维

| 任务 | 命令 / 入口 | 详细文档 |
| --- | --- | --- |
| **一键升级**（正式发行包） | 在安装目录上一级运行 `bash slowbooks/deploy.sh --upgrade`（或选菜单 **5**） | [部署与升级指南](docs/deployment.md#一键升级) |
| **配置异地备份**（S3 / R2） | 在安装目录运行 `bash deploy.sh` 选 **4** | [备份、恢复与迁移指南](docs/backup.md#加密异地备份aws-s3-或-cloudflare-r2) |
| **恢复备份 / 迁移服务器** | 在安装目录运行 `bash deploy.sh` 选 **2** 或 **3** | [备份、恢复与迁移指南](docs/backup.md#向导恢复与服务器迁移) |
| **更改登录方式** | 使用独立离线工具 `slowbooks-migrate-0.1.0.mjs` | [备份、恢复与迁移指南](docs/backup.md#更改登录方式) |

## 文档目录

| 文档 | 内容概要 |
| --- | --- |
| [部署与升级指南](docs/deployment.md) | Docker/Colima/WSL 2 环境、Cloudflare Access / Caddy / 本地登录配置、一键升级与回滚、手动部署、不用 Docker 运行 |
| [记账与年末交接指南](docs/usage.md) | 月度流程详解、14 家银行 CSV 识别规则、转账/拆分/凭证/固定资产、年末资料包、复式记账与数据限制 |
| [备份、恢复与迁移指南](docs/backup.md) | 向导恢复与服务器迁移、自动本地快照与校验、AWS S3 / Cloudflare R2 异地备份、手工全量备份、离线更改登录方式 |

## 本地开发

技术栈：React + 严格模式 TypeScript + SQLite + Vite，需要 **Node.js 24.24.0+ 或 26.15.1+**（支持直接运行服务端 `.ts` 文件）。

```sh
npm ci
npm test          # 严格类型检查 + 单元测试
npm run build     # 构建 Cloudflare Access 版前端
# 按 docs/deployment.md 配置 .env 后启动
npm start
```

- **本地登录版源码运行**：配对使用 `npm run build:local` 和 `npm run start:local`（两者共用 `dist/`）。
- **单独类型检查与浏览器测试**：`npm run typecheck`；设置 `BROWSER_PATH` 为 Chromium/Edge 路径后运行 `npm run test:browser`（使用独立内存库）。
- **构建发行包**：运行 `npm run release` 生成 `install.sh`、两份发行 ZIP、独立迁移工具及 `SHA256SUMS`。请一起上传同一次构建的五个文件，发布前可在 `release/v0.1.0` 下运行 `shasum -a 256 -c SHA256SUMS` 校验。

## 许可与商标

代码采用 [Apache License 2.0](LICENSE)。Sendou Systems 的名称和标志归 Sendou Systems 所有，不随该许可授权。分发修改版时，请去掉或替换界面中的“Sendou Systems 出品”署名，详见 [NOTICE](NOTICE)。
