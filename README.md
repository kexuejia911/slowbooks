# SlowBooks

面向单人 LLC 的开源美元账本。每月导入银行和信用卡 CSV，系统自动生成借贷分录、总账和报表。可按月对账，年末一次下载会计资料包。支持简体中文和英文，单用户自托管，采用 [Apache License 2.0](LICENSE)。

![SlowBooks 示例账本的年度收支与近期交易](docs/overview.png)

[部署](#部署) · [每月怎么用](#每月怎么用) · [备份与恢复](#备份与恢复) · [换登录版本](#换登录版本) · [开发](#开发)

## 部署

**0.6.0 使用格式 3，需要全新数据目录和备份目录。** 首个 GitHub Release 前不提供旧开发版升级。原来的数据卷、快照和密钥请单独保管，新版会拒绝打开旧账本。登录版本间的离线迁移工具仅支持同一账本格式。

**最低运行版本为 Node.js 24.24.0。** 两个发行版的 Docker 镜像都使用 `node:24.24.0-alpine`。在主机直接运行服务、恢复快照或迁移账本前，请用 `node -v` 确认版本。旧版 Node.js 在写入失败后重新加载账本时可能崩溃，程序会在打开账本前检查版本。

两个版本都必须设置 `LEDGER_ENCRYPTION_KEY`。首次部署时在可信终端运行一次 `openssl rand -base64 32`，将结果填入下文创建的 `.env`，并在数据卷之外单独离线保存。每次启动、恢复和登录版本迁移都要使用原密钥。**丢失后无法恢复账本或任何快照。** 不要覆盖现有密钥，不要复用登录密码、异地备份密钥或导出密码。

### 先选一个发行版

| 发行版 | 身份验证 | 适用场景 |
| --- | --- | --- |
| **cloudflare（默认）** | Cloudflare Access，源站验证 JWT 和唯一允许的邮箱 | 通过 Cloudflare Tunnel 访问自己的服务器 |
| local（可选） | 本地用户名与密码，内存会话 | 无 Access 的内网环境。不建议直接暴露到公网 |

两个发行包只带各自的登录实现。没有运行时切换参数、注册或访客入口。首次启动会把发行版写入 SQLite，之后用另一版本打开同一账本会拒绝启动。管理员仍须保护数据卷、主机和环境配置。持有主机写权限的人可以直接修改数据文件。

下载对应的 `slowbooks-0.6.0-cloudflare.zip` 或 `slowbooks-0.6.0-local.zip`，解压并进入其中的文件夹。两个 ZIP 均含预构建网页、运行依赖和独立 Compose 配置。下文使用固定项目名 `slowbooks`，这样以后换发行包目录也会使用相同的数据卷。不同账本须用不同项目名。

如果从源码安装，使用 `git clone https://github.com/kexuejia911/slowbooks.git` 并进入 `slowbooks`。默认版可直接按下面的步骤操作。本地版在源码目录中将命令里的 `.env.example` 换成 `.env.local.example`，将所有 `docker compose -p slowbooks` 换成 `docker compose -p slowbooks -f compose.local.yaml`。

### Cloudflare Access 版

1. 在 Cloudflare Zero Trust 创建一个 Self-hosted 应用，保护整个站点域名，包括 `/api/*`，仅允许自己的邮箱。使用 RS256。将 Cloudflare Tunnel 的源站指向宿主机的 `http://127.0.0.1:3000`，这里假设 cloudflared 运行在宿主机上。
2. 运行 `cp .env.example .env` 和 `chmod 600 .env`。填入账本密钥、团队域名、应用的 Application Audience (AUD) Tag 和允许登录的邮箱。域名使用团队的 cloudflareaccess.com 地址。
3. 启动服务，然后从 Access 保护的 HTTPS 域名打开。

```dotenv
LEDGER_ENCRYPTION_KEY=replace-with-generated-base64-key
CF_TEAM_DOMAIN=https://your-team.cloudflareaccess.com
CF_AUD=replace-with-application-aud
CF_EMAIL=owner@example.com
```

```sh
docker compose -p slowbooks up -d --build
docker compose -p slowbooks logs --tail=30
```

源站读取 `Cf-Access-Jwt-Assertion`，从团队的 JWKS 端点获取签名公钥，校验签名、签发者、应用、时效和邮箱。直接请求源站得到 403 是正常行为。服务器需要能出站访问该团队域名。详见 [Cloudflare 官方 JWT 验证指南](https://developers.cloudflare.com/cloudflare-one/access-controls/applications/http-apps/authorization-cookie/validating-json/)。

### 本地版

在本地版目录运行以下命令，用 Bash 或 Zsh 输入至少 12 位的长密码。密码通过标准输入传递。生成的随机盐和 scrypt 哈希只有一行，将该行填入 .env 对应项。请勿把明文密码填入配置或命令行。

```sh
cp .env.example .env
chmod 600 .env
printf 'Password: '
read -rs slowbooks_password
printf '\n'
printf '%s' "$slowbooks_password" | docker run --rm -i -v "$PWD/editions/local:/cli:ro" node:24.24.0-alpine node /cli/password.ts
unset slowbooks_password
```

在 .env 填写 `LEDGER_ENCRYPTION_KEY`、`LOCAL_USERNAME` 和 `LOCAL_PASSWORD_HASH`。HTTPS 反向代理环境保留 `COOKIE_SECURE=true`。仅在个人电脑通过 HTTP 回环访问时设为 `false`。执行 `docker compose -p slowbooks up -d --build`。本机访问 `http://127.0.0.1:3000`，远程访问请使用启用 HTTPS 的代理。会话 12 小时过期，重启会退出所有会话。重置密码时重新生成哈希并重建容器，保留原账本密钥。退出会通知同一浏览器、同一站点的其他标签页清除账本。切回页面、定时检查和导出前后都会验证会话，无法验证时需重新登录。

### 不用 Docker

发行 ZIP 需要 Node.js 24.24.0 或更高版本，直接设置 .env 后执行 `npm start`。默认监听 127.0.0.1:3000，账本在当前目录的 `data/slowbooks.sqlite`。可设置 `PORT`、`HOST`、`DATA_DIR`。本地版可将上面的密码管道改为 `node editions/local/password.ts`。ZIP 已包含运行依赖，无须运行 npm install。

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

### 自动快照和恢复校验

非空账本在启动时、每 30 秒检查到版本变化时、UTC 换日时及正常停服前自动备份。Compose 将快照放在独立卷 `slowbooks_snapshots`，容器路径为 `/app/backups`。直接运行 Node 时默认为 `DATA_DIR/backups`，可设置 `BACKUP_DIR`，请给每个账本使用单独的目录。目录应支持硬链接。保留最新通过校验的 `latest.sqlite` 和最近 30 个有备份日期的首份快照 `slowbooks-YYYY-MM-DD.sqlite`。启动、快照、恢复和离线迁移共用校验，检查加密认证、格式、登录模式、表和审计触发器、SQLite 完整性、外键、借贷、拆分金额和凭证 SHA-256，并从期初余额和流水复算各次月末对账。账本设置中可查看最近校验时间和版本。同一台机器的卷无法防范整机故障，可按下文启用加密异地备份。

恢复前先在 .env 填入原 `LEDGER_ENCRYPTION_KEY`。用新项目名恢复时，先停止原服务。以下示例在默认版使用新数据卷，恢复脚本只创建新文件，再次验证快照并拒绝覆盖目标。要恢复特定日期可替换 `latest.sqlite`，本地版将最后的 `cloudflare` 改为 `local`，并按部署章节选本地 Compose 文件。

```sh
docker compose -p slowbooks stop
docker compose -p restored run --rm --no-deps --build -v slowbooks_snapshots:/source:ro slowbooks node server/backup.ts /source/latest.sqlite /app/data/slowbooks.sqlite cloudflare
docker compose -p restored up -d
```

直接运行 Node 时可执行 `mkdir -m 700 restored`，再执行 `node server/backup.ts data/backups/latest.sqlite restored/slowbooks.sqlite cloudflare`。核对账户及报表后将 DATA_DIR 指向新目录。仅对自动快照使用该脚本，运行中的数据库可能处于写入事务内。

### 可选的 AWS S3 或 Cloudflare R2 异地备份

两种登录发行版都支持。默认 `BACKUP_REMOTE=off`，只做本地快照。启用后，服务器把已校验的本地加密快照用独立的异地密钥再次进行 AES-256-GCM 加密，再通过 HTTPS 上传。凭据、加密密钥和 .env 文件不会写入账本。备份设置与登录方式独立，改动后重建容器即可。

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

- **AWS S3** 使用普通通用型桶，`BACKUP_REGION` 填桶所在区域。授权可限制为对 `arn:aws:s3:::my-private-bucket/slowbooks/my-llc/*` 执行 [s3:PutObject](https://docs.aws.amazon.com/AmazonS3/latest/API/API_PutObject.html)。使用临时凭据时另填 `BACKUP_SESSION_TOKEN`，过期前需自行更新。程序不申请列举或删除权限。
- **Cloudflare R2** 将 `BACKUP_REMOTE` 改为 `r2`，把 `BACKUP_REGION` 换为 `BACKUP_R2_ACCOUNT_ID` 并填入 32 位账户 ID。按 [Cloudflare 凭据说明](https://developers.cloudflare.com/r2/api/tokens/) 创建仅限目标桶的 Object Read & Write 凭据，填写其 Access Key ID 和 Secret Access Key。普通桶留空 `BACKUP_R2_JURISDICTION`，指定辖区的桶填写 `us`、`eu` 或 `fedramp`。程序自动选择 [R2 S3 端点及签名区域](https://developers.cloudflare.com/r2/api/s3/api/)。

4. 运行 `docker compose -p slowbooks up -d --build --force-recreate`，直接运行 Node 时重启进程。创建账本后在“账本设置”查看本地校验及云端上传状态。建议首次启用后下载一份并试恢复。

每次本地快照成功后排队上传，单次上传超时为 120 秒。每次都是单个 PUT 上传完整加密文件，备份目录需额外预留一份快照大小的临时空间。网络或授权错误不阻止本地记账，重试间隔从 1 分钟逐步增加到 1 小时。积压时合并为最新一份，重启后从当前账本重新生成快照。配置无效时仅保留本地备份，设置页会提示。

云端路径为 `<前缀>/<登录版本>/YYYY-MM-DD.sqlite.enc`，日期使用 UTC。例如 `slowbooks/my-llc/cloudflare/2026-12-31.sqlite.enc`。同一天更新同一对象，跨天保留旧对象。程序不清理云端文件，建议在桶中配置生命周期规则，按需保留 30 天或更长，并留意历史版本和存储费用。

#### 从加密副本恢复

用有读取权限的账户从存储控制台下载选定的对象，保留 `.enc` 后缀。在原登录版本的干净部署目录中配置好认证信息、原始 `LEDGER_ENCRYPTION_KEY` 和 `BACKUP_ENCRYPTION_KEY`，先保持 `BACKUP_REMOTE=off`，以免试恢复时覆盖当天的云端备份。恢复会检查加密认证标签、账本格式、登录版本和本地快照校验项，拒绝覆盖现有数据库。

直接运行 Node 时使用以下命令，示例中的 `cloudflare` 可改为 `local`。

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

恢复时在相同发行版目录用新项目名创建空卷，复制完整备份，再启动。请先停止旧项目以释放同一端口。以下项目名须未使用过，且容器中的 node 用户 UID 为 1000。

```sh
docker compose -p restored create --build
docker run --rm -v restored_ledger:/new -v "$backup:/backup:ro" node:24.24.0-alpine sh -ec 'test ! -e /new/slowbooks.sqlite && cp -R /backup/. /new/ && chown -R 1000:1000 /new'
docker compose -p restored start
```

非 Docker 部署请停服后备份整个 DATA_DIR。保留自己的 .env 到安全位置，切勿放入开源仓库。

## 换登录版本

使用单独下载的离线工具 `slowbooks-migrate-0.6.0.mjs`，源码中为 `tools/migrate.ts`。两个运行包均不含此工具。只对自己信任的账本执行。在原部署目录运行并保留原 `LEDGER_ENCRYPTION_KEY`。先完成备份，然后停掉原服务并保持停机，避免遗漏迁移期间的交易。

```sh
mkdir -m 700 "$HOME/slowbooks-migrated"
node slowbooks-migrate-0.6.0.mjs "$backup/slowbooks.sqlite" "$HOME/slowbooks-migrated/slowbooks.sqlite" local --offline
```

将 `local` 换成 `cloudflare` 即可反向迁移。工具只读打开输入，拒绝覆盖目标，检查 SQLite 完整性、外键和各业务表逐行一致性。登录凭据、会话不随账本迁移。

在目标发行版目录配置新的 .env，沿用原账本密钥，设置 `backup="$HOME/slowbooks-migrated"`，按照上文恢复到一个全新项目；非 Docker 部署将 DATA_DIR 指向新目录。核对账户、利润和最近一次对账后再继续记账。回退时停止新版并用原版及原数据重新启动。回退不会同步新版新增的交易。

## 开发

前端为 React + TypeScript，服务端、双版本认证、共享记账逻辑、测试与打包工具均采用 TypeScript 严格模式。Node.js 24.24.0 或更高版本直接运行服务端 .ts 文件，Vite 构建前端。单独运行类型检查可使用 `npm run typecheck`。

```sh
npm ci
npm test
npm run build
# 按部署章节配置 .env 中的账本密钥和对应的登录方式
npm start
```

本地登录源码版配对使用 `npm run build:local` 和 `npm run start:local`。两个构建会覆盖同一个 dist。设置 BROWSER_PATH 为 Chromium 或 Edge 可执行文件路径后运行 `npm run test:browser`。浏览器测试使用独立内存数据库。运行 `npm run release` 生成两份 ZIP、独立迁移工具及 SHA256SUMS。发布前可在 release/v0.6.0 下运行 `shasum -a 256 -c SHA256SUMS`。
