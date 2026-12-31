# 备份、恢复与迁移指南

[返回 README](../README.md) · **简体中文** · [English](backup.en.md)

[向导恢复与服务器迁移](#向导恢复与服务器迁移) · [自动快照与恢复校验](#自动快照与恢复校验) · [加密异地备份（AWS S3 / Cloudflare R2）](#加密异地备份aws-s3-或-cloudflare-r2) · [手工完整备份](#手工完整备份) · [更改登录方式](#更改登录方式)

> [!IMPORTANT]
> 账本备份**不含**登录密码、Tunnel 令牌和加密密钥。请务必将 `LEDGER_ENCRYPTION_KEY`（以及启用异地备份时的 `BACKUP_ENCRYPTION_KEY`）**独立离线保管**。

## 向导恢复与服务器迁移

- **已有安装目录**：在安装目录运行 `bash deploy.sh`。
- **全新服务器**：在空目录运行 `bash install.sh`，并选择**原账本的登录方式**。
- 向导支持从原 `.env` 读取密钥或隐藏输入密钥；全新目录需重新设置访问地址和登录信息。

### 向导操作一览

| 菜单选项 | 适用场景与步骤 |
| --- | --- |
| **2 → 1 · 从文件恢复** | 输入本地快照（`.sqlite`）或已下载的云端加密备份（`.enc`）路径（推荐绝对路径）。 |
| **2 → 2 / 3 · 从云端恢复** | 选 **2**（Cloudflare R2）或 **3**（Amazon S3）。复用已有配置或填写桶、前缀、R2 账户与辖区 / S3 区域及读取凭据。按 UTC 日期选择备份，回车选最新，`n` 翻页。 |
| **2 → 4 · 从本机快照恢复** | 检测到当前项目的快照卷时可选 **4**，再选 `latest.sqlite` 或指定日期快照。 |
| **3 · 迁移服务器** | ① 在旧机确认停服并导出 `ledger.sqlite`，保持旧机停机；② 通过安全通道传到新机；③ 在新机选 **3**，输入文件路径并提供原账本密钥，按需更新 DNS 或 Tunnel。导出含当前账本、凭证与操作历史（历次旧快照留在旧机）。 |

### 云端恢复权限

- 需同时提供原 `LEDGER_ENCRYPTION_KEY` 和生成该副本时的 `BACKUP_ENCRYPTION_KEY`。
- **R2**：可使用仅限目标桶的 [Object Read only](https://developers.cloudflare.com/r2/api/tokens/) 凭据。
- **S3**：需要桶级 [s3:ListBucket](https://docs.aws.amazon.com/AmazonS3/latest/API/API_ListObjectsV2.html) 和前缀下的 [s3:GetObject](https://docs.aws.amazon.com/AmazonS3/latest/API/API_GetObject.html)。
- 若原配置凭据仅能上传，按提示选 `n` 临时输入只读凭据（向导不会保存手动输入的读取凭据）。向导仅按原前缀和登录方式列举并下载所选对象；选择期间若对象更新请重新列举。

### 切换与回退

1. 暂停记账，确认前先停掉其他服务器上的旧实例。
2. 向导会先将备份恢复到**新数据卷**并校验通过，之后才停止本机旧服务。旧配置保留在 `.env.previous.*`，新项目名写入 `.env` 的 `COMPOSE_PROJECT_NAME`。
3. 核对最近流水、对账余额和凭证无误后，再恢复记账并重新配置异地上传（保留旧密钥的离线副本）。后续管理请使用向导打印的命令，或在确认 Docker 上下文一致后于安装目录执行 `docker compose`。下文手动命令中的项目名 `slowbooks` 和卷前缀 `slowbooks_` 需按实际项目替换，服务名仍为 `slowbooks`。
4. **回退**：先停新项目；同机恢复时将 `.env.previous.*` 还原为 `.env` 并启动旧项目；跨机迁移时重启旧机并切回入口。两边新增交易不会自动合并。

## 自动快照与恢复校验

### 快照机制与校验项

- **触发时机**：非空账本在启动时、每 30 秒检测到版本变化时、UTC 换日时及正常停服前自动备份。
- **存储位置**：Compose 使用独立卷 `slowbooks_snapshots`（容器路径 `/app/backups`）；直接运行 Node 默认在 `DATA_DIR/backups`（可用 `BACKUP_DIR` 覆盖，每个账本单独目录且需支持硬链接）。
- **保留策略**：保存最新通过校验的 `latest.sqlite` 及最近 30 个有备份日期的首份快照 `slowbooks-YYYY-MM-DD.sqlite`。
- **共享校验**：启动、快照、恢复和离线迁移均会校验加密认证、账本格式、登录方式、表与审计触发器、SQLite 完整性、外键、借贷平衡、拆分合计、凭证 SHA-256，并从期初和流水复算全部月末对账。最近校验时间和版本可在 **账本设置** 查看。

> 本机卷无法防范整机故障，建议按下一节开启加密异地备份。

### 手动从自动快照恢复

恢复前先在 `.env` 填入原 `LEDGER_ENCRYPTION_KEY`。恢复脚本会再次校验快照且拒绝覆盖已有目标。以下命令默认 Cloudflare Access，**本地密码版请将末尾 `cloudflare` 改为 `local`**；要恢复指定日期请替换 `latest.sqlite`。

**Docker 部署**（先停原服务，用新项目名建空卷）：

```sh
docker compose -p slowbooks stop
docker compose -p restored run --rm --no-deps --build -v slowbooks_snapshots:/source:ro slowbooks node server/backup.ts /source/latest.sqlite /app/data/slowbooks.sqlite cloudflare
docker compose -p restored up -d
```

**直接运行 Node**（仅对自动快照使用，切勿直接复制运行中数据库）：

```sh
mkdir -m 700 restored
node server/backup.ts data/backups/latest.sqlite restored/slowbooks.sqlite cloudflare
```

核对账户与报表后将 `DATA_DIR` 指向新目录。

## 加密异地备份（AWS S3 或 Cloudflare R2）

启用后，服务器用独立的 `BACKUP_ENCRYPTION_KEY` 对已校验的本地快照进行**二次 AES-256-GCM 加密**，再通过 HTTPS 上传。凭据、密钥和 `.env` 绝不写入账本。

### 向导配置（推荐）

首次安装时选择，或在已有安装目录运行 `bash deploy.sh` 选 **4**（可选仅本地 / R2 / S3）。按提示填写私有桶、账本专用前缀、区域或 R2 账户 ID/辖区及凭据（AWS 临时凭据另填 Session Token）。

- 向导会自动生成独立异地密钥，更换凭据或关闭上传时保留该密钥，且不删除已上传对象；原配置保存在 `.env.previous.*`。
- 恢复后若新配置缺异地密钥，可按提示填入原密钥复用；请务必先核对恢复数据，再重新启用上传。
- 写入权限在首次上传已校验快照时实际验证，请在记账后于 **账本设置** 查看状态。

### 手动配置 `.env`

默认 `BACKUP_REMOTE=off`。两种登录方式均支持，配置独立于登录方式。

1. 在 AWS 或 Cloudflare 创建**私有桶**，每套部署使用不同的 `BACKUP_PREFIX` 防止互相覆盖。
2. 生成独立异地密钥并单独离线保管（与桶访问密钥分开；轮换时保留旧解密密钥）：

```sh
openssl rand -base64 32
```

3. 在服务器 `.env` 中写入配置（S3 / R2 二选一）：

```dotenv
BACKUP_REMOTE=s3
BACKUP_BUCKET=my-private-bucket
BACKUP_PREFIX=slowbooks/my-llc
BACKUP_ACCESS_KEY_ID=replace-me
BACKUP_SECRET_ACCESS_KEY=replace-me
BACKUP_ENCRYPTION_KEY=replace-with-generated-base64-key
BACKUP_REGION=us-west-2
```

- **AWS S3**：使用通用型桶，`BACKUP_REGION` 填区域。最小权限可限为对 `arn:aws:s3:::my-private-bucket/slowbooks/my-llc/*` 的 [s3:PutObject](https://docs.aws.amazon.com/AmazonS3/latest/API/API_PutObject.html)（自动上传无需列举或删除权限）。使用临时凭据时另填 `BACKUP_SESSION_TOKEN` 并在过期前更新。
- **Cloudflare R2**：设 `BACKUP_REMOTE=r2`，将 `BACKUP_REGION` 替换为 `BACKUP_R2_ACCOUNT_ID`（32 位账户 ID）。按 [Cloudflare 凭据说明](https://developers.cloudflare.com/r2/api/tokens/) 创建仅限目标桶的 Object Read & Write 凭据。普通桶留空 `BACKUP_R2_JURISDICTION`，辖区桶填 `us`、`eu` 或 `fedramp`，程序自动选择 [R2 S3 端点与签名区域](https://developers.cloudflare.com/r2/api/s3/api/)。

4. 重建容器生效：`docker compose -p slowbooks up -d --build --force-recreate`（直接运行 Node 则重启进程）。在 **账本设置** 核对状态，并建议下载一份试恢复。

### 上传策略与路径格式

- **云端路径**：`<前缀>/<登录方式>/YYYY-MM-DD.sqlite.enc`（UTC 日期，如 `slowbooks/my-llc/cloudflare/2026-12-31.sqlite.enc`）。当日多次上传覆盖当天对象，跨天保留历史。
- **重试与空间**：每次本地快照后以单个 PUT 完整上传，超时 120 秒，备份目录需预留一份快照大小的临时空间。上传失败不阻塞记账，重试间隔从 1 分钟递增至 1 小时，积压时自动合并为最新一份；配置无效时降级为仅本地备份并在设置页提示。
- **生命周期**：程序不会删除云端文件，建议在桶中配置生命周期规则（如保留 30 天或更长）并留意版本与存储费用。

### 手动从云端 `.enc` 副本恢复

用有读取权限的账户从控制台下载目标对象（保留 `.enc` 后缀）。在与原登录方式一致的新部署目录中配置好认证、`LEDGER_ENCRYPTION_KEY` 和 `BACKUP_ENCRYPTION_KEY`，**先保持 `BACKUP_REMOTE=off`** 以免覆盖当天云端副本。密码登录版将下方 `cloudflare` 改为 `local`。

**直接运行 Node**：

```sh
mkdir -m 700 restored
node server/backup.ts cloud-copy.sqlite.enc restored/slowbooks.sqlite cloudflare
```

**Docker 部署**（通过标准输入传入临时容器，先停占用同端口的旧服务）：

```sh
docker compose -p restored run --rm --no-deps --build -T slowbooks sh -ec '
  umask 077
  cat > /tmp/cloud.sqlite.enc
  node server/backup.ts /tmp/cloud.sqlite.enc /app/data/slowbooks.sqlite cloudflare
' < cloud-copy.sqlite.enc
docker compose -p restored up -d
```

核对数据后再为正式实例开启异地上传，确保同一前缀仅有一个生产实例写入。

## 手工完整备份

Compose 将账本数据保存在 `slowbooks_ledger` 卷（`/app/data`）。

> [!CAUTION]
> **切勿运行 `docker compose down -v`**，否则会直接删除数据卷。

**停服复制数据卷**（请将备份存于项目目录外并单独加密）：

```sh
umask 077
backup="$HOME/slowbooks-backup-$(date +%Y%m%d-%H%M%S)"
mkdir -m 700 "$backup"
docker compose -p slowbooks stop
docker compose -p slowbooks cp slowbooks:/app/data/. "$backup/"
docker compose -p slowbooks start
```

**恢复到全新项目**（保留原登录方式，先停旧项目释放端口；以下假设新项目名未使用且容器内 `node` 用户 UID 为 1000）：

```sh
docker compose -p restored create --build
docker run --rm -v restored_ledger:/new -v "$backup:/backup:ro" node:24.24.0-alpine sh -ec 'test ! -e /new/slowbooks.sqlite && cp -R /backup/. /new/ && chown -R 1000:1000 /new'
docker compose -p restored start
```

非 Docker 部署请停服后备份整个 `DATA_DIR`，并将 `.env` 妥善保存在开源仓库之外。

## 更改登录方式

使用单独下载的离线工具 `slowbooks-migrate-0.1.0.mjs`（源码为 `tools/migrate.ts`），两个运行包均不含此工具。仅对可信账本执行。

1. 在原部署目录（保留原 `LEDGER_ENCRYPTION_KEY`）先做好完整备份，然后**停止原服务并保持停机**，避免迁移期间漏记交易。
2. 运行迁移命令（下例为迁往本地密码版；将 `local` 改为 `cloudflare` 即反向迁移）：

```sh
mkdir -m 700 "$HOME/slowbooks-migrated"
node slowbooks-migrate-0.1.0.mjs "$backup/slowbooks.sqlite" "$HOME/slowbooks-migrated/slowbooks.sqlite" local --offline
```

工具以只读方式打开输入、拒绝覆盖目标，并校验 SQLite 完整性、外键及所有业务表逐行一致性。登录凭据和会话不会随账本迁移。

3. 解压目标登录方式对应的[发行 ZIP](deployment.md#手动下载发行包)，在新目录配置 `.env`（**沿用原账本密钥**）。
4. 令 `backup="$HOME/slowbooks-migrated"`，按上方[手工完整备份](#手工完整备份)的步骤恢复到一个全新项目（非 Docker 则将 `DATA_DIR` 指向新目录）。
5. 核对账户、利润和最近一次对账无误后再恢复记账。如需回退，停止新服务并用原配置和原数据重启旧服务（迁移后新增的交易不会同步回原账本）。
