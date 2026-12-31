# Backup, Recovery & Migration Guide

[Back to README](../README.en.md) · [简体中文](backup.md) · **English**

[Guided Recovery & Server Moves](#guided-recovery-and-server-moves) · [Automatic Snapshots & Checks](#automatic-snapshots-and-checks) · [Encrypted Off-Site Backups (AWS S3 / Cloudflare R2)](#encrypted-off-site-backups-aws-s3-or-cloudflare-r2) · [Manual Full Backups](#manual-full-backups) · [Change Sign-In Method](#change-sign-in-method)

> [!IMPORTANT]
> Ledger backups **exclude** login passwords, tunnel tokens, and encryption keys. Always keep `LEDGER_ENCRYPTION_KEY` (and `BACKUP_ENCRYPTION_KEY`, if enabled) **stored separately offline**.

## Guided Recovery and Server Moves

- **Existing installation**: Run `bash deploy.sh` inside the installation folder.
- **New server**: Run `bash install.sh` in an empty folder and select the **original sign-in method**.
- Setup can read keys from a saved `.env` file or prompt for them with hidden input. A fresh folder prompts for new site and sign-in settings.

### Wizard actions

| Menu option | Steps |
| --- | --- |
| **2 → 1 · Restore a file** | Enter the path to a snapshot (`.sqlite`) or downloaded cloud backup (`.enc`); absolute paths recommended. |
| **2 → 2 / 3 · Restore from the cloud** | Pick **2** (Cloudflare R2) or **3** (Amazon S3). Confirm saved settings or enter bucket, prefix, R2 account & jurisdiction / S3 region, and read credentials. Pick a UTC date (`Enter` for newest, `n` for next page). |
| **2 → 4 · Restore local snapshot** | Available when the current snapshot volume is detected; choose `latest.sqlite` or a dated snapshot. |
| **3 · Move servers** | ① On the old server, confirm shutdown and export `ledger.sqlite`, leaving it stopped; ② Transfer `ledger.sqlite` securely to the new server; ③ On the new server choose **3**, enter the file path and original ledger key, and update DNS or Tunnel routing as needed. Exports current ledger, receipts, and history (older snapshots stay on the old host). |

### Cloud read permissions

- Requires both the original `LEDGER_ENCRYPTION_KEY` and the `BACKUP_ENCRYPTION_KEY` used for that copy.
- **R2**: Bucket-scoped [Object Read only](https://developers.cloudflare.com/r2/api/tokens/) credentials work.
- **S3**: Requires [s3:ListBucket](https://docs.aws.amazon.com/AmazonS3/latest/API/API_ListObjectsV2.html) on the bucket and [s3:GetObject](https://docs.aws.amazon.com/AmazonS3/latest/API/API_GetObject.html) under the backup prefix.
- If your saved credentials are upload-only, choose `n` and enter temporary read credentials (never saved to disk). Setup lists only the original prefix and sign-in method and downloads only the selected object; list again if the object updates during selection.

### Cutover and rollback

1. Pause bookkeeping and stop any instance running on another host before confirming.
2. Setup restores and verifies the backup in a **new volume** before stopping the old local service. Prior settings remain in `.env.previous.*`, and `COMPOSE_PROJECT_NAME` is updated in `.env`.
3. Verify recent transactions, reconciliation balances, and receipts before resuming bookkeeping or re-enabling off-site uploads (keep offline copies of old keys). Use the printed management commands or run `docker compose` inside the folder after confirming the Docker context. In manual commands below, replace project `slowbooks` and volume prefix `slowbooks_` with your active project name (the service name stays `slowbooks`).
4. **Rollback**: Stop the new project first. On the same host, restore `.env.previous.*` to `.env` and start the old project. For a server move, restart the old host and point routing back. Transactions added on either side are never merged automatically.

## Automatic Snapshots and Checks

### Snapshot schedule & verification

- **Triggers**: For any nonempty ledger, SlowBooks takes verified snapshots on startup, when a 30-second check detects a new revision, at UTC midnight, and before a graceful shutdown.
- **Location**: Compose stores snapshots in the `slowbooks_snapshots` volume (`/app/backups`). Direct Node installs default to `DATA_DIR/backups` (override with `BACKUP_DIR`; use a separate directory with hard-link support per ledger).
- **Retention**: Keeps the latest verified `latest.sqlite` plus the first snapshot `slowbooks-YYYY-MM-DD.sqlite` for each of the last 30 days with backups.
- **Shared checks**: Startup, snapshots, restores, and offline migration all verify authenticated encryption, ledger format, sign-in method, tables & audit triggers, SQLite integrity, foreign keys, balanced entries, split totals, receipt SHA-256 hashes, and recalculated month-end reconciliations. Check last verified time and revision in **Book settings**.

> Local volumes cannot protect against full host loss—enable encrypted off-site backups below.

### Manually restore an automatic snapshot

Put the original `LEDGER_ENCRYPTION_KEY` in `.env` first. The restore script verifies the snapshot again and refuses to overwrite an existing destination. Replace `latest.sqlite` with a dated file if needed, and change the trailing `cloudflare` argument to `local` for password sign-in.

**Docker** (stop the old service and restore into a new project's empty volume):

```sh
docker compose -p slowbooks stop
docker compose -p restored run --rm --no-deps --build -v slowbooks_snapshots:/source:ro slowbooks node server/backup.ts /source/latest.sqlite /app/data/slowbooks.sqlite cloudflare
docker compose -p restored up -d
```

**Direct Node** (run only on automatic snapshots, never on a live database):

```sh
mkdir -m 700 restored
node server/backup.ts data/backups/latest.sqlite restored/slowbooks.sqlite cloudflare
```

Verify accounts and reports before pointing `DATA_DIR` to the restored directory.

## Encrypted Off-Site Backups (AWS S3 or Cloudflare R2)

When enabled, SlowBooks wraps each verified local snapshot in a **second layer of AES-256-GCM encryption** using an independent `BACKUP_ENCRYPTION_KEY`, then uploads it over HTTPS. Credentials, keys, and `.env` are never written to the ledger.

### Guided setup (recommended)

Choose a cloud target during initial setup, or run `bash deploy.sh` inside an existing installation and pick **4** (local only / R2 / S3). Enter your private bucket, unique prefix, S3 region or R2 account ID/jurisdiction, and credentials (plus session token for temporary AWS credentials).

- Setup generates a separate backup key and preserves it when changing credentials or disabling uploads without deleting cloud objects; prior settings stay in `.env.previous.*`.
- After a restore without a saved backup key, enter the original key to reuse it—verify restored data before turning uploads back on.
- Write permissions are tested on the first verified snapshot upload; check **Book settings** after creating the ledger.

### Manual `.env` configuration

Defaults to `BACKUP_REMOTE=off`. Works identically for both editions and is independent of sign-in settings.

1. Create a **private bucket** in AWS or Cloudflare, using a unique `BACKUP_PREFIX` per deployment so daily copies never overwrite each other.
2. Generate an independent backup key and store it separately offline (separate from bucket keys; retain old keys after rotation):

```sh
openssl rand -base64 32
```

3. Add the variables to `.env` (choose S3 or R2):

```dotenv
BACKUP_REMOTE=s3
BACKUP_BUCKET=my-private-bucket
BACKUP_PREFIX=slowbooks/my-llc
BACKUP_ACCESS_KEY_ID=replace-me
BACKUP_SECRET_ACCESS_KEY=replace-me
BACKUP_ENCRYPTION_KEY=replace-with-generated-base64-key
BACKUP_REGION=us-west-2
```

- **AWS S3**: Use a general-purpose bucket and set `BACKUP_REGION`. Minimum IAM permission is [s3:PutObject](https://docs.aws.amazon.com/AmazonS3/latest/API/API_PutObject.html) on `arn:aws:s3:::my-private-bucket/slowbooks/my-llc/*` (no list or delete required for uploads). Set `BACKUP_SESSION_TOKEN` for temporary credentials and refresh before expiry.
- **Cloudflare R2**: Set `BACKUP_REMOTE=r2` and replace `BACKUP_REGION` with `BACKUP_R2_ACCOUNT_ID` (32-char account ID). Create bucket-scoped Object Read & Write credentials per the [Cloudflare R2 token guide](https://developers.cloudflare.com/r2/api/tokens/). Leave `BACKUP_R2_JURISDICTION` blank for standard buckets or set `us`, `eu`, or `fedramp`; SlowBooks picks the [R2 S3 endpoint and signing region](https://developers.cloudflare.com/r2/api/s3/api/) automatically.

4. Recreate the container: `docker compose -p slowbooks up -d --build --force-recreate` (or restart Node). Check **Book settings** and test a restore after enabling.

### Upload behavior & object paths

- **Object key**: `<prefix>/<sign-in-method>/YYYY-MM-DD.sqlite.enc` in UTC (for example, `slowbooks/my-llc/cloudflare/2026-12-31.sqlite.enc`). Same-day uploads overwrite that day's object; prior days stay intact.
- **Retries & space**: Each snapshot uploads via a single PUT (120s timeout), requiring extra temp space in the backup directory for one snapshot. Failures never block bookkeeping—retries back off from 1 minute to 1 hour and coalesce into the latest copy. Invalid settings keep local backups running and show a warning in settings.
- **Retention**: SlowBooks never deletes cloud objects. Add a bucket lifecycle rule (such as 30+ days) and monitor versioning/storage costs.

### Manually restore an encrypted `.enc` copy

Download the object from your storage console using read-capable credentials (keep the `.enc` extension). In a fresh directory matching the original sign-in method, configure sign-in, `LEDGER_ENCRYPTION_KEY`, and `BACKUP_ENCRYPTION_KEY`, keeping **`BACKUP_REMOTE=off`** while testing so you do not overwrite today's cloud copy. Change `cloudflare` to `local` for password sign-in.

**Direct Node**:

```sh
mkdir -m 700 restored
node server/backup.ts cloud-copy.sqlite.enc restored/slowbooks.sqlite cloudflare
```

**Docker** (pipe via stdin to a temporary container; stop the old service first if sharing the port):

```sh
docker compose -p restored run --rm --no-deps --build -T slowbooks sh -ec '
  umask 077
  cat > /tmp/cloud.sqlite.enc
  node server/backup.ts /tmp/cloud.sqlite.enc /app/data/slowbooks.sqlite cloudflare
' < cloud-copy.sqlite.enc
docker compose -p restored up -d
```

Verify transactions, month-end balances, and receipts before enabling off-site uploads in production. Only one production instance should write to a given prefix.

## Manual Full Backups

Compose stores ledger data in the `slowbooks_ledger` volume at `/app/data`.

> [!CAUTION]
> **Never run `docker compose down -v`**, which deletes your data volumes.

**Stop and copy the volume** (store outside the project folder and encrypt separately):

```sh
umask 077
backup="$HOME/slowbooks-backup-$(date +%Y%m%d-%H%M%S)"
mkdir -m 700 "$backup"
docker compose -p slowbooks stop
docker compose -p slowbooks cp slowbooks:/app/data/. "$backup/"
docker compose -p slowbooks start
```

**Restore into a fresh project** (keep the original sign-in method and stop the old project first; assumes an unused project name and container `node` UID 1000):

```sh
docker compose -p restored create --build
docker run --rm -v restored_ledger:/new -v "$backup:/backup:ro" node:24.24.0-alpine sh -ec 'test ! -e /new/slowbooks.sqlite && cp -R /backup/. /new/ && chown -R 1000:1000 /new'
docker compose -p restored start
```

Without Docker, stop the service before copying the entire `DATA_DIR`, and keep `.env` securely outside any repository.

## Change Sign-In Method

Download the standalone offline tool `slowbooks-migrate-0.1.0.mjs` (or use `tools/migrate.ts` from source). Neither runtime ZIP includes it. Run only on trusted ledgers.

1. In the original deployment folder (with the original `LEDGER_ENCRYPTION_KEY`), complete a backup, then **stop the original service and leave it stopped** so no transactions are missed.
2. Run the migration tool (example below migrates to password sign-in; replace `local` with `cloudflare` for the reverse):

```sh
mkdir -m 700 "$HOME/slowbooks-migrated"
node slowbooks-migrate-0.1.0.mjs "$backup/slowbooks.sqlite" "$HOME/slowbooks-migrated/slowbooks.sqlite" local --offline
```

The tool opens the source read-only, refuses to overwrite the target, and checks SQLite integrity, foreign keys, and row-by-row equality of all business tables. Login credentials and sessions stay behind.

3. Extract the target edition's [release ZIP](deployment.en.md#manual-downloads) and configure `.env` in a new folder using the **original ledger key**.
4. Set `backup="$HOME/slowbooks-migrated"` and follow [Manual Full Backups](#manual-full-backups) to restore into a fresh project (without Docker, point `DATA_DIR` to the new directory).
5. Verify accounts, profit, and the latest reconciliation before resuming. To roll back, stop the new service and restart the original service with its original data (post-migration transactions do not carry back).
