# SlowBooks

[简体中文](README.md) · **English**

SlowBooks is an open-source USD ledger for a single-member LLC. Import bank and credit card CSVs each month to generate journal entries, a general ledger and financial statements. Reconcile monthly and download a year-end package for your accountant. SlowBooks is self-hosted, supports one user and offers Simplified Chinese and English. It uses the [Apache License 2.0](LICENSE).

![Annual income, expenses and recent transactions in the SlowBooks demo ledger](docs/overview.png)

[Setup](#setup) · [Upgrade](#one-click-upgrade) · [Monthly workflow](#monthly-workflow) · [Backup and recovery](#backup-and-recovery) · [Change sign-in method](#change-sign-in-method) · [Development](#development)

## Setup

**v0.1.0 uses ledger format 3 and requires fresh data and backup directories.** This first release cannot upgrade development builds. Keep your old volumes, snapshots and keys separately. SlowBooks refuses to open older ledgers. The offline tool for changing sign-in methods works only within the same ledger format.

### Guided setup

Run the wizard in Bash on Linux, macOS or WSL 2. It reuses a working Docker setup and offers to install missing open-source tools after confirmation. It never installs Docker Desktop. You do not need Node.js on the host.

**Confirm the Docker environment first.** On the first run, setup lists the current context and other local Unix socket contexts. After a successful deployment, setup records the chosen environment name and the engine ID, if available, in `.slowbooks-docker` in the installation folder. When rerunning setup or upgrading, press Enter to confirm the last successful environment or enter another number. Setup leaves the global Docker context unchanged. Canceling or failing a deployment preserves the prior choice.

**Different engines have separate volumes.** If the previous environment is unavailable, setup requires an explicit selection. A mismatch with the recorded engine ID requires another confirmation. For a remembered installation, setup also checks the original ledger volume before restarting or upgrading and stops if it is missing. If you set `DOCKER_HOST` or `DOCKER_CONTEXT`, setup offers only that target. It never stores host addresses or credentials in the preference file. Use the printed management commands, for example `docker --context colima compose ps`.

**If an installed engine is stopped**, use the startup menu (`s` when shown) and enter the letter for the app, or start it manually and press Enter to retry. Setup recognizes common installations of Docker Desktop, OrbStack, Rancher Desktop, Colima, Podman and Lima. A failed launch of a detected runtime never triggers installation of another engine. An app may change the active context on startup, so check the target shown. Compatible environments still need a Docker CLI, a working Docker API, Compose and Buildx. For Podman or containerd setups, configure a compatible endpoint and verify build and run support first.

| Environment | What the wizard does |
| --- | --- |
| [Ubuntu](https://docs.docker.com/engine/install/ubuntu/) or [Debian](https://docs.docker.com/engine/install/debian/) | Uses APT on a systemd host. For a new installation, adds Docker’s official repository as needed, installs Docker Engine, Compose and Buildx, starts the service and enables it at boot. |
| [Fedora](https://docs.docker.com/engine/install/fedora/), [CentOS Stream](https://docs.docker.com/engine/install/centos/) or [RHEL](https://docs.docker.com/engine/install/rhel/) | Uses DNF and the official Docker repository on a systemd host. |
| macOS | New installations require [Homebrew](https://brew.sh/). Installs [Colima](https://formulae.brew.sh/formula/colima), the Docker CLI, Compose and Buildx as needed. Reuses existing plugins and asks before linking missing ones in the user's Docker configuration directory. |
| WSL 2 | Reuses working Docker integration. If Docker Desktop is detected, start it in Windows and check WSL integration. On a supported distribution with no existing runtime, [enable systemd](https://learn.microsoft.com/en-us/windows/wsl/systemd) to use the Linux setup. |

On Linux, use root or a user with sudo access. The wizard offers session-only `sudo docker` when the local socket is inaccessible. It never adds users to the [privileged Docker group](https://docs.docker.com/engine/install/linux-postinstall/), changes socket permissions or forces package removal. For other platforms, package conflicts or custom Docker contexts, make sure `docker info`, `docker compose version` and `docker buildx version` work, then retry.

The open-source runtime requires no Docker Desktop subscription. To avoid a domain or cloud service, choose password sign-in, localhost and local snapshots. Hosting, domains and optional off-site storage may incur charges.

Once the [v0.1.0 release assets](https://github.com/kexuejia911/slowbooks/releases/tag/v0.1.0) are available, run this command in an empty folder. Both sign-in methods use the same installer.

```sh
curl -q -fsSL --proto '=https' https://github.com/kexuejia911/slowbooks/releases/download/v0.1.0/install.sh -o install.sh && bash install.sh
```

If curl is missing, download `install.sh` from the release page with a browser or wget, then run `bash install.sh`. The installer can install missing curl, unzip and SHA-256 tools before downloading and checking the chosen package. It extracts to `slowbooks/` in the current folder and refuses to overwrite an existing folder.

After choosing your language and sign-in method, select **1** for a new installation, **2** to [restore a backup](#guided-recovery-and-server-moves) or **3** to [move servers](#guided-recovery-and-server-moves). Use the original sign-in method for either recovery option. The following steps cover new installations.

1. **Choose a language and sign-in method.** Enter **1** for Simplified Chinese or **2** for English. Then choose **1** for Cloudflare Access (default) or **2** for a username and password. Both work on a server. First startup binds the ledger to your choice.
2. **Choose how to access SlowBooks.** The wizard offers the two options for your sign-in method shown below. Enter a lowercase hostname such as `books.example.com` without a scheme, port or path. Choosing `localhost` sets the hostname automatically and prompts only for the port.
3. **Configure sign-in.** For Access, enter your team domain, application AUD and allowed email. Tunnel also requires a tunnel token. For password sign-in, choose a username and enter a 12–512 character password twice. Password and token input is hidden.
4. **Choose automatic backups and confirm the address.** Select **1** for local only (default), **2** to add Cloudflare R2 or **3** to add Amazon S3. Check the destination and enter **y** to start. Setup generates a ledger key, creates `slowbooks/.env` with permissions 600 and builds and starts the containers. Off-site backups use a separate key. Back up `.env` separately offline immediately. **Losing the key makes the ledger and snapshots unrecoverable.**
5. **Verify sign-in.** Setup checks that unauthenticated requests return 403 for Access or 401 for password sign-in. It also checks the tunnel connection or Caddy certificate when applicable. Open the displayed address on your device, sign in and select **Import CSV**.

| Sign-in | Access option | Hostname | Host ports |
| --- | --- | --- | --- |
| 1 · Cloudflare Access | 1 · Cloudflare Tunnel (default) | Your domain | No inbound ports |
| 1 · Cloudflare Access | 2 · Caddy automatic HTTPS | Your domain | TCP 80 and 443 |
| 2 · Username and password | 1 · Caddy automatic HTTPS (default) | Your domain | TCP 80 and 443 |
| 2 · Username and password | 2 · HTTP on this computer only | `localhost` | `127.0.0.1:3000` with adjustable port |

**To retry**, run `bash slowbooks/deploy.sh` from the original parent folder. Setup reuses your saved configuration and key. See [Advanced setup](#advanced-setup) for manual downloads and source installs.

### One-click upgrade

From the parent folder of a running installation, run the following command or choose **5** in `bash slowbooks/deploy.sh`.

```sh
bash slowbooks/deploy.sh --upgrade --lang=en
```

This applies to wizard installations from release ZIPs with `release.txt`. Source checkouts and custom installations stay untouched. The installer checks [GitHub’s latest release](https://docs.github.com/en/repositories/releasing-projects-on-github/linking-to-releases), displays both versions and asks once before upgrading. Only newer stable packages with the same sign-in method and ledger format qualify. No downgrade or format conversion is performed.

Pause bookkeeping and keep a separate offline backup. Allow space in the parent folder for both versions and a full ledger copy. The wizard checks the ZIP against the release SHA-256 manifest, pins the running images and builds before stopping the service. It checks the stopped ledger with the original image and verifies a copy with the new one. The Compose project, volumes, `.env` and Tunnel settings are preserved. After startup it checks service health and ingress. If the switch fails, the wizard attempts to restart the previous version using the same volumes.

Keep the printed private `.slowbooks-upgrade.*` folder secure. It contains `previous/`, the original configuration and the encrypted `ledger.sqlite` copy. If automatic rollback fails, stop any new instance, keep both directories and all volumes, and rebuild the original project from the previous installation with its saved settings. Use recovery only if you need to revert data. After a successful upgrade, return to the displayed installation path before running further commands.

### Sign in with Cloudflare Access

In Zero Trust, create a self-hosted application covering the entire hostname including `/api/*`. Allow only your email and redirect HTTP to HTTPS at the edge. Have your team address (such as `https://myteam.cloudflareaccess.com`), Application Audience (AUD) Tag and email ready. Enter the team address separately from the site hostname. Keep RS256 signing enabled. The origin [validates the Access JWT](https://developers.cloudflare.com/cloudflare-one/access-controls/applications/http-apps/authorization-cookie/validating-json/) and needs outbound access to your team's JWKS endpoint.

Choose one ingress. The wizard starts the selected container. You manage the hostname, DNS and Access policy in Cloudflare.

- **Tunnel**. Create or select a remotely managed tunnel. Route the public hostname you entered to the HTTP service at `127.0.0.1:3000`. Preserve the original Host header. Paste only the [tunnel token](https://developers.cloudflare.com/tunnel/reference/run-parameters/) at the hidden prompt. The wizard saves it separately in `.env.tunnel` and passes it only to cloudflared. Keep this file private. If the token leaks, rotate it in Cloudflare, update the file and recreate the connector.
- **Caddy**. Proxy the DNS record to your server and select Full (strict) in Cloudflare. Certificate authorities must be able to reach `/.well-known/acme-challenge/*` over HTTP. If Access, redirects or WAF rules block validation, adjust the rules for that challenge path only. Keep the app and API protected. Choose Tunnel if you cannot allow these challenges.

### Sign in with a username and password

SlowBooks verifies the username and password itself. Enter your domain to start Caddy automatically. Only the literal hostname `localhost` enables HTTP, at `http://localhost:3000` by default. Use the port you selected. Keep this port private and use the hostname instead of its IP address. A name such as `localhost.example.com` still requires HTTPS.

The wizard sends the password through standard input to generate a salted scrypt hash. Domain deployments always use Secure cookies. Sessions expire after 12 hours in memory. Restarting signs everyone out. Signing out clears the ledger in other tabs on the same site in that browser. To reset a password, regenerate the hash and recreate the container with the original ledger key.

### Certificates and networking

For Caddy, check the A and AAAA records, port forwarding and firewall. TCP ports 80 and 443 must be available and reachable. [Caddy obtains and renews certificates automatically](https://caddyserver.com/docs/automatic-https/). Port 80 handles validation and HTTPS redirects. Preserve the `caddy_data` and `caddy_config` volumes. Initial issuance can take time. Check `docker compose -p slowbooks logs --tail=50 caddy` if it fails. Setup never falls back to HTTP.

With a domain, the proxy shares the app's network namespace and connects over loopback at `127.0.0.1:3000`. Compose leaves the app port unpublished. The origin checks the hostname, original scheme and request origin. This assumes a trusted single host. Protect the origin connection separately if it crosses hosts. A connected tunnel cannot confirm your public route or email policy. Verify both by signing in.

### Advanced setup

**Manual downloads.** Each sign-in method has a separate image containing only its own authentication code. The Access image excludes the password login page. Changing an existing ledger's sign-in method requires [offline migration](#change-sign-in-method). Environment variables cannot switch methods.

- For Cloudflare Access, [slowbooks-0.1.0-cloudflare.zip](https://github.com/kexuejia911/slowbooks/releases/download/v0.1.0/slowbooks-0.1.0-cloudflare.zip) builds `slowbooks:cloudflare`.
- For a username and password, [slowbooks-0.1.0-local.zip](https://github.com/kexuejia911/slowbooks/releases/download/v0.1.0/slowbooks-0.1.0-local.zip) builds `slowbooks:local`.

Place the ZIP next to `install.sh` from the same release. Run `bash install.sh` and select the matching method to verify and use the local file. Alternatively, verify the ZIP against [SHA256SUMS](https://github.com/kexuejia911/slowbooks/releases/download/v0.1.0/SHA256SUMS), extract it and run `bash deploy.sh` inside its folder. The ZIP skips sign-in selection. To install from source, run `bash deploy.sh` at the repository root and choose your sign-in method.

**Manual configuration.** Run the commands below in the installation folder. If volumes exist but the key is missing, restore the original `.env`. Keep the volumes and avoid generating a replacement key. Copy an example only for a fresh setup. Both ZIPs use `.env.example`. For password sign-in from source, use `.env.local.example`.

```sh
cp .env.example .env
chmod 600 .env
openssl rand -base64 32
```

Set `LEDGER_ENCRYPTION_KEY` to the generated value and keep it separate from passwords and the off-site backup key. Set `SLOWBOOKS_DOMAIN` and choose the matching settings below. Use a colon between Compose files on macOS, Linux and WSL. For password sign-in from source, replace the first `compose.yaml` with `compose.local.yaml`. Keep the same project name `slowbooks` to reuse the volumes. Use a different project name for each ledger.

| SLOWBOOKS_INGRESS | COMPOSE_FILE | Additional settings |
| --- | --- | --- |
| `tunnel` | `compose.yaml:compose.tunnel.yaml` | Access only. Create a private `.env.tunnel` with permissions 600 and a single line `TUNNEL_TOKEN=your-token` |
| `caddy` | `compose.yaml:compose.caddy.yaml` | Either sign-in method with your domain |
| `localhost` | `compose.yaml:compose.localhost.yaml` | Password sign-in only. Set the hostname to `localhost` and `SLOWBOOKS_PORT` to 1024–65535 |

For Access, set `CF_TEAM_DOMAIN`, `CF_AUD` and `CF_EMAIL`. For password sign-in, set `LOCAL_USERNAME` and `LOCAL_PASSWORD_HASH`. Use Bash or Zsh to generate the hash below. Copy the entire output line into the configuration. Keep plaintext passwords out of files and command arguments.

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

### Run without Docker

**Use a stable Node.js 24.x release from 24.24.0 onward or 26.x from 26.15.1 onward.** Earlier 26.x releases have a [critical JSON.parse vulnerability](https://nodejs.org/en/blog/vulnerability/december-2026-json-parse-vulnerability). Both Docker images use `node:24.24.0-alpine`. The first build needs network access to the Alpine repositories for security updates. Before running directly on the host, restoring a snapshot or migrating a ledger, check `node -v`. Older versions may crash when reloading a ledger after a failed write. SlowBooks checks the runtime before opening the ledger.

Release ZIPs include the runtime dependencies. Configure `.env` and run `npm start`. In the password pipeline, replace the Docker command with `node editions/local/password.ts`. The app listens on `127.0.0.1` at `SLOWBOOKS_PORT` (default 3000). The ledger defaults to `data/slowbooks.sqlite`. Set `DATA_DIR` to change the directory. Domain deployments must run the chosen proxy separately on the same host. Preserve Host, forward the actual `X-Forwarded-Proto: https` and keep the origin port private. Starting Node alone does not start the proxy.

## Monthly workflow

1. An empty ledger opens with a read-only demo. Choose **Import CSV** to create your company and first account. Demo transactions stay out of your ledger. Create one account per bank account or credit card. Use the balance just before the first imported transaction. Enter credit card debt as a positive amount. If the opening date is blank, SlowBooks uses the first day of the earliest transaction or reconciliation month. Empty accounts temporarily use their creation date. Specify the date for a mid-month start or an earlier opening balance.
2. Select the destination account and upload a CSV of up to 5 MB and 10,000 transactions. SlowBooks supports commas, semicolons and tabs, with UTF-8, UTF-16 with a BOM, GB18030 or Windows-1252 encoding. See [Bank CSV formats](#bank-csv-formats) for automatic detection. Try `examples/bank.csv` or `examples/credit.csv`.
3. Preview dates, signs, categories and duplicate counts. The default date order is US month/day/year. Year-first dates are detected automatically. Purchases should be negative and payments received by a card positive. Under **Columns & encoding**, select columns, reverse signs, use separate debit and credit columns or set direction by transaction type. A recognizable date in any column keeps the first row of a headerless file. Check that the preview includes your first transaction. Each account remembers its last successful header and mapping. Categorization checks custom rules, common payment descriptions, English or Chinese categories in the file, then merchant matches. Any error blocks the batch.
4. Open uncategorized transactions to add categories and notes. Save keyword rules for recurring descriptions and review automatic matches. Use **Transfer / card payment** for both sides of a card payment. Categorize refunds under the original expense to reduce that expense. Transfers, owner activity, personal spending, asset purchases, loan principal and uncategorized amounts stay out of operating profit. All transactions count toward balances.
5. In **Reconcile**, select the account and calendar month and enter the closing statement balance. Confirm only when the difference is zero. This locks amounts, dates and opening balances through that month. Categories and notes remain editable. Undo reconciliations starting with the latest. For cards with mid-month statements, get the balance at calendar month-end separately.
6. In **Reports**, select the year, review **Year-end** and download the accountant package. Routine imports require no manual debit or credit entries.

### Bank CSV formats

Detection uses headers and file structure. Bank guides usually explain how to export without guaranteeing column names or signs. The table below links to guides and public examples. Formats vary by region, product and export option. Check one known purchase and one payment or refund on your first import. With only date, description and amount, a generic file cannot identify the issuer. Confirm the signs in the preview.

**Mercury** users can filter by month on the Transactions page and [export a CSV](https://support.mercury.com/hc/en-us/articles/28768700685844-Bulk-export-statements-receipts-and-CSVs-from-Mercury-Business). SlowBooks primarily supports Transactions exports. It reads QuickBooks or NetSuite statement files according to their actual headers. Try the [fictional Mercury sample](examples/mercury.csv).

- Create a ledger account for each bank account and separate card. Upload a file with multiple Source Account values once. Select each source and destination, review and confirm each batch independently. Each can be undone separately. If destinations are missing, create the accounts and upload again. Previously imported files show their mappings. For the same header, the wizard preselects the last source used for that destination.
- SlowBooks uses the calendar date in Date (UTC) without browser time zone conversion. It keeps the Amount sign and Note, falling back to Bank Description for blank descriptions. Original Currency describes the original purchase. The USD ledger uses the settled amount without currency conversion. Only dedicated transaction IDs identify transactions uniquely. Reference values can repeat. See a [sample file](https://app.beanhub.io/repos/beanhub/example/blob/master/import-data/mercury/2024.csv?date_range=Y2023Q1) and [field descriptions](https://numvue.com/integrations/mercury).
- Sent rows can post. Export Pending rows again after settlement. The preview lists row numbers and reasons for skipped statuses such as Failed, Cancelled and Blocked. Review Reversed and unknown statuses manually to catch actual reversals. See [Mercury payment statuses](https://docs.mercury.com/docs/send-money).

| Other common formats and examples | How SlowBooks reads them |
| --- | --- |
| [Chase](https://numvue.com/integrations/chase) | Uses Posting Date for bank accounts and Post Date for cards. Preserves signs and card Memo fields. Accepts trailing empty columns. |
| [Bank of America](https://numvue.com/integrations/bank-of-america) | Finds the header after the summary and ignores opening and closing rows without amounts. Checks summary totals and changes in balances including duplicates. Reads Payee and Reference Number for cards. |
| [Wells Fargo downloads](https://www.wellsfargo.com/help/online-banking/activity-faqs/) · [Example](https://numvue.com/integrations/wells-fargo) | Recognizes the classic five-column headerless format by the asterisk in column three. Reads columns one, two and five. Also supports a status column. |
| [American Express downloads](https://www.americanexpress.com/us/customer-service/faq.download-export-transactions-software.html) · [Example](https://numvue.com/integrations/american-express) | Recognizes member and account fields or extended detail headers. Reverses charge and refund signs, supports quoted line breaks and checks Reference for duplicates. |
| [Discover](https://richdue.com/guides/export-transactions/discover) | Recognizes five columns including Trans. Date and Post Date. Uses the posting date and turns positive purchases into negative amounts. |
| [Capital One](https://numvue.com/integrations/capital-one) | Uses debit and credit columns for cards. For 360 accounts, Transaction Type determines the direction of the single amount column. |
| [Citi](https://numvue.com/integrations/citi) | Skips pending rows. Debit means outflow and Credit means inflow. Accepts negative values in the credit column. |
| [U.S. Bank](https://numvue.com/integrations/us-bank) | Uses Name and preserves signs. Accepts trailing decimal zeros and rejects nonzero fractions of a cent. |
| [PNC](https://numvue.com/integrations/pnc) · [TD Bank US](https://numvue.com/integrations/td-bank) | Supports separate withdrawals and deposits. Ignores balances, check numbers and routing numbers. Similar headers may yield only a tentative match. |
| [Charles Schwab Bank](https://numvue.com/integrations/schwab) | Detects withdrawal and deposit columns. Uses the first date when two dates appear with “as of”. |
| [USAA](https://numvue.com/integrations/usaa) · [Truist](https://numvue.com/integrations/truist) | USAA falls back to the original description. Truist prefers the posting date and ignores balances. |

For generic files with a Status column, SlowBooks distinguishes posted, pending and failed rows. A non-USD account currency, ambiguous status or unknown direction blocks the selected account's entire batch. Preview row numbers refer to physical starting lines, counting summaries, blank lines and quoted line breaks. Files containing only pending items or duplicates create no empty batch.

### Occasional tasks

- **Transfers and payments.** Two transactions already classified as transfers show each other's IDs if they are in different accounts, have opposite amounts, fall within five days and are each other's only candidate. For repeated amounts, pair them manually in the transaction details. For a missing side, check the other account's imports. Equal amounts alone never reclassify income or expenses.
- **Bulk categorization.** Filter transactions by account, date or keyword, then choose **Bulk categorize**. Selecting all affects up to 10,000 filtered transactions, excluding splits, registered fixed assets and closed years. Adding or editing a rule recalculates only uncategorized transactions for which it takes priority. Built-in merchant guesses do not run again.
- **Net payments and splits.** For a $970 payout, check the platform statement before splitting it into $1,000 in sales and a −$30 fee. You can also separate loan principal and interest. Use 2 to 20 lines and fill the remainder on the last line. The total must equal the original transaction. Clearing account 1810 nets to zero and the bank account retains one transaction. Split lines cannot be uncategorized, transfers or equipment assets. A net deposit alone cannot reveal platform fees.
- **Receipts.** Attach a PDF, PNG or JPEG in transaction details. Save one file at a time, up to 6 MiB each. Repeat to add more. Files live in SQLite and require sign-in to download. Undoing an import or deleting a transaction also removes the associated files and depreciation schedules.
- **Fixed assets.** Categorize the full purchase as **Equipment & other assets**. To record depreciation, register its in-service date, useful life of 1 to 600 months and residual value. Straight-line depreciation starts with a full month and runs through completed month-ends based on the server's UTC date. Cumulative amounts round to cents. Reports generate noncash debits to 6800 and credits to 1590 as needed, leaving bank balances unchanged. Only whole purchases held by the business are supported. Disposals and tax depreciation are outside the current scope.
- **Activity history.** In **Book settings**, review backup status and changes by revision, including additions, edits, deletions and reversed imports. History retains prior transaction details and receipt metadata, excluding the contents of deleted files. This history cannot prevent a host administrator from editing the database.

### Year-end handoff

The year-end review flags uncategorized transactions, unpaired transfers, equipment without registered depreciation, expenses missing receipts and unreconciled months. After year-end, you can close the year once all transactions through that year are categorized. Other items are reminders. Closing locks transactions, categories, notes, receipts, depreciation schedules, opening balances, reconciliations and related names for that year and earlier years. Reopen the latest year first. Monthly reconciliation locks remain. If you import the other side of a cross-year transfer after closing, reopen the year to check the pairing. You can export before closing.

The default ZIP contains nine English CSVs covering transactions, monthly profit and loss, month-end balances and reconciliation status, the journal, general ledger, trial balance, balance sheet, fixed assets and year-end checklist. You can opt in to include original receipts for the year's transactions. Receipt filenames use transaction and receipt IDs. The encrypted transaction table retains original filenames. The browser creates the ZIP in memory, so allow extra memory for large attachments.

Choose and confirm a separate strong password of at least 12 characters. AES-256 ZIP encryption protects each file's contents. Filenames and sizes remain visible. Use an extractor that supports AES ZIP. The password stays on the current page. Share it with your accountant through a separate channel. Session expiry or a ledger revision change cancels the download.

Select the optional Schedule C reference to include a category mapping. Exports for every year identify the line numbers as [IRS 2026 Schedule C](https://www.irs.gov/pub/irs-pdf/f1040sc.pdf) references. They use book amounts, show sales refunds separately, apply no meal deduction percentage and use book depreciation. Ask your accountant to review the filing year, tax classification and [IRS instructions](https://www.irs.gov/instructions/i1040sc). SlowBooks does not determine eligibility, calculate tax or file returns.

### How double-entry bookkeeping works

After adding an account, select it, upload a CSV and confirm the preview. SlowBooks generates balanced journal entries automatically. Select a report account to open its general ledger, or select a journal transaction to review the original activity.

| Transaction | Debit | Credit |
| --- | --- | --- |
| Sales proceeds received | Bank | Sales and services revenue |
| Software purchased by card | Software subscriptions | Credit card liability |
| Software refund to card | Credit card liability | Software subscriptions |
| Card payment leaves bank | Transfer clearing | Bank |
| Card receives payment | Credit card liability | Transfer clearing |
| Owner contributes cash | Bank | Owner contributions and draws |

- Opening bank balances and card debt post against opening equity on the account's opening date, leaving operating profit unchanged. Prior-year results roll into retained earnings on the new year's reports.
- Uncategorized transactions post to suspense until classification updates their entries. Both sides of a payment offset in clearing. A remaining balance may mean one side is missing or posted in a different month or year. Zero net clearing does not guarantee individual matches.
- General ledger exports show debit balances as positive and credit balances as negative. The trial balance lists opening balances, activity and closing balances for each account. The annual balance sheet reports imported transactions and entered opening balances through December 31.

### Scope and limitations

- SlowBooks uses integer cents, one USD ledger and transaction dates. It supports transaction-based double-entry bookkeeping and splits with a built-in chart of accounts. It does not support arbitrary multiline journal entries, payroll, receivables, payables, automated tax filing or direct bank connections.
- Each source in a file maps to one ledger account. Named sources are also checked across files by bank and source name. Exact transaction IDs take priority. When IDs are missing, each match by date, normalized description and amount offsets at most one row. Rows with an ID on only one side are flagged for review. After undoing an earlier batch, reimport overlapping files with the original mapping to restore missing entries. Identical transactions spread across files without IDs can be indistinguishable. Description changes can affect matching. Check previews and balances and add missing transactions manually if necessary. Undo unlocked batches from **Imports**.
- The server stores data in SQLite. CSV processing retains filenames, digests and transaction fields. SlowBooks discards the original CSV after parsing and uses no third-party categorization service. AES-256-GCM protects the local ledger and snapshots. The on-disk SQLite container holds the entire encrypted ledger, including receipts and history. The service runs SQLite in memory, re-encrypts the whole ledger on each write and commits it in a disk transaction. Run one instance on a filesystem that supports hard links. Larger ledgers take longer to write and verify. Peak memory can reach several times the ledger size. Test capacity before attaching many receipts. Anyone with access to both the server and key can read the data.

## Backup and recovery

### Guided recovery and server moves

On an existing wizard installation, run `bash deploy.sh` in its folder. On a new server, run `bash install.sh` in an empty folder and choose the original sign-in method. Keep the original `.env` separately. The wizard can read the keys from that file or prompt for them with input hidden. A fresh installation asks for new site and sign-in settings. The backup excludes passwords, tunnel tokens and encryption keys.

| Action | Steps |
| --- | --- |
| **2** · Restore a file | Select **1** and enter a snapshot path (`.sqlite`) or downloaded backup path (`.enc`). Use an absolute path if unsure. |
| **2** · Restore from the cloud | Choose **2** for R2 or **3** for S3. Confirm saved settings or enter the bucket, prefix, account and jurisdiction for R2 or region for S3, and read credentials. Choose a UTC date. Enter selects the newest copy and `n` shows more. |
| **2** · Restore on this host | Select **4** when the current snapshot volume is available. Choose `latest.sqlite` or a dated snapshot. |
| **3** · Move servers | On the old server, confirm shutdown and export. Transfer the displayed `ledger.sqlite` securely and keep the old server stopped. On the new server select **3**, enter the file path and supply the original ledger key. Update DNS or Tunnel routing as needed. The export includes the current ledger, receipts and history. Older snapshots stay on the old host. |

**Cloud access.** Use the original `LEDGER_ENCRYPTION_KEY` and the `BACKUP_ENCRYPTION_KEY` valid for the selected copy. For R2, use bucket-scoped [Object Read only](https://developers.cloudflare.com/r2/api/tokens/). For S3, allow [s3:ListBucket](https://docs.aws.amazon.com/AmazonS3/latest/API/API_ListObjectsV2.html) on the bucket and [s3:GetObject](https://docs.aws.amazon.com/AmazonS3/latest/API/API_GetObject.html) under the backup prefix. With upload-only credentials, choose `n` and supply separate read credentials. The wizard only lists the original prefix and sign-in method, downloads the selected object and discards manually entered read credentials. If the object changes during selection, list it again.

**Cutover and rollback.** Pause bookkeeping. Stop any other host before confirming. Setup verifies the backup in a new volume before stopping the old local service. It saves the previous configuration as `.env.previous.*` and sets `COMPOSE_PROJECT_NAME` in `.env`. Use the printed management commands or run `docker compose` in this folder after checking the active context. In manual examples below, replace the project name `slowbooks` and volume prefix `slowbooks_` with the active project's values. Keep the service name `slowbooks`.

Check recent transactions, reconciliation balances and receipts before resuming. Uploads stay off until you configure off-site backups again. Keep the old keys offline. To roll back, stop the new project first. On the same host restore the saved configuration as `.env`, then start the previous project. For a move, restart the old host and switch routing back. Later transactions are never merged automatically.

### Automatic snapshots and restore checks

For a nonempty ledger, SlowBooks takes snapshots on startup, when a 30-second check detects a new revision, at the UTC date change and before a normal shutdown. Compose uses the separate `slowbooks_snapshots` volume at `/app/backups`. Direct Node deployments default to `DATA_DIR/backups`. Set `BACKUP_DIR` to override it. Use a separate directory with hard-link support for each ledger.

SlowBooks keeps the most recent verified `latest.sqlite` and the first snapshot `slowbooks-YYYY-MM-DD.sqlite` for each of the last 30 days with backups. Startup, snapshots, restores and offline migration share checks for authenticated encryption, ledger format, sign-in method, tables and audit triggers, SQLite integrity, foreign keys, balanced entries, split totals and receipt SHA-256 hashes. The checks recalculate each month-end reconciliation from opening balances and transactions. **Book settings** shows the last verified time and revision. Volumes on the same computer cannot protect against total host failure. Consider the encrypted off-site backup option below.

Before restoring, set the original `LEDGER_ENCRYPTION_KEY` in `.env`. Stop the original service before starting a new project. This example uses fresh volumes with Cloudflare Access. The restore tool verifies the snapshot again and refuses to overwrite the destination. Replace `latest.sqlite` with a dated snapshot to select a particular day. For password sign-in, change the final `cloudflare` argument to `local`. The wizard saves the matching Compose settings in `.env`.

```sh
docker compose -p slowbooks stop
docker compose -p restored run --rm --no-deps --build -v slowbooks_snapshots:/source:ro slowbooks node server/backup.ts /source/latest.sqlite /app/data/slowbooks.sqlite cloudflare
docker compose -p restored up -d
```

For a direct Node deployment, run `mkdir -m 700 restored`, then `node server/backup.ts data/backups/latest.sqlite restored/slowbooks.sqlite cloudflare`. Check the accounts and reports before pointing `DATA_DIR` to the new directory. Use this procedure for automatic snapshots only. A running database may be in the middle of a write.

### Optional off-site backups to AWS S3 or Cloudflare R2

**Guided setup.** Choose the backup destination during installation or run `bash deploy.sh` in the existing installation and choose **4**. Select **1** for local only, **2** for R2 or **3** for S3. Use a private bucket and a dedicated prefix. Enter your R2 account ID and optional jurisdiction or your S3 region. Enter the Access Key ID and Secret Access Key at the hidden prompts. For temporary AWS credentials, include the session token. Confirm the exact upload path. Only the first verified snapshot tests write access. Check **Book settings** after creating the ledger.

The wizard generates a separate backup key and preserves it across credential changes and disabling uploads. When configuring a restored installation without a saved backup key, enter the original key to reuse it. Keep both keys offline. Option **4** can change credentials or disable uploads without deleting cloud objects. The prior settings remain in a private `.env.previous.*` file. After recovery, check the data before enabling uploads again.

#### Manual configuration

Both sign-in methods default to `BACKUP_REMOTE=off` and keep snapshots locally. If enabled, the server applies a second layer of AES-256-GCM encryption to the verified local snapshot using a separate off-site key, then uploads it over HTTPS. The ledger excludes credentials, encryption keys and the `.env` file. Backup settings are independent of sign-in. Recreate the container after changing them.

1. Create a **private bucket** on AWS or Cloudflare. Give each deployment a unique `BACKUP_PREFIX` to avoid overwriting another deployment's daily copy.
2. Run `openssl rand -base64 32` once and set `BACKUP_ENCRYPTION_KEY` to the result. **Store this key separately offline. Without it, you cannot recover cloud copies.** Keep it separate from the bucket access keys and retain old decryption keys after rotation. Never commit keys to Git or share them in chat.
3. Choose one storage service. Replace the sample values in the server's `.env` file.

```dotenv
BACKUP_REMOTE=s3
BACKUP_BUCKET=my-private-bucket
BACKUP_PREFIX=slowbooks/my-llc
BACKUP_ACCESS_KEY_ID=replace-me
BACKUP_SECRET_ACCESS_KEY=replace-me
BACKUP_ENCRYPTION_KEY=replace-with-generated-base64-key
BACKUP_REGION=us-west-2
```

- **AWS S3** uses a general purpose bucket. Set `BACKUP_REGION` to the bucket region. You can restrict access to [s3:PutObject](https://docs.aws.amazon.com/AmazonS3/latest/API/API_PutObject.html) on `arn:aws:s3:::my-private-bucket/slowbooks/my-llc/*`. For temporary credentials, set `BACKUP_SESSION_TOKEN` and refresh the credentials when they expire. Automatic uploads need no list or delete permission.
- **Cloudflare R2** uses `BACKUP_REMOTE=r2`. Replace `BACKUP_REGION` with `BACKUP_R2_ACCOUNT_ID` and enter the 32-character account ID. Follow the [Cloudflare credentials guide](https://developers.cloudflare.com/r2/api/tokens/) to create Object Read & Write credentials scoped to the destination bucket. Enter the Access Key ID and Secret Access Key. Leave `BACKUP_R2_JURISDICTION` empty for standard buckets. For jurisdiction-specific buckets use `us`, `eu` or `fedramp`. SlowBooks selects the [R2 S3 endpoint and signing region](https://developers.cloudflare.com/r2/api/s3/api/) automatically.

4. Run `docker compose -p slowbooks up -d --build --force-recreate` or restart the Node process. After creating the ledger, check local verification and cloud upload status in **Book settings**. Download and test a restore after enabling backups.

Each successful local snapshot queues a full encrypted upload with a 120-second timeout. A single PUT sends the whole file. Allow temporary space for one extra snapshot in the backup directory. Network or authorization failures do not block local bookkeeping. Retry intervals increase from one minute to one hour. Pending uploads coalesce into the latest copy. On restart, SlowBooks creates a fresh snapshot from the current ledger. Invalid settings leave local backups active and trigger a warning in settings.

Objects use the UTC date in `<prefix>/<sign-in-method>/YYYY-MM-DD.sqlite.enc`, for example `slowbooks/my-llc/cloudflare/2026-12-31.sqlite.enc`. Uploads on the same day replace that day's object. Previous days remain. SlowBooks never removes cloud files. Consider a bucket lifecycle rule retaining 30 days or more and review version history and storage costs.

#### Manually restore an encrypted cloud copy

Download the chosen object from the storage console using an account with read access. Keep the `.enc` extension. In a clean folder for the original sign-in method, configure sign-in, the original `LEDGER_ENCRYPTION_KEY` and `BACKUP_ENCRYPTION_KEY`. Keep `BACKUP_REMOTE=off` while testing to avoid overwriting today's cloud copy. The restore checks authentication tags, ledger format, sign-in method and all local snapshot checks. It refuses to overwrite an existing database.

For direct Node deployments, use the commands below. For password sign-in, replace `cloudflare` with `local` in both the Node and Docker examples below.

```sh
mkdir -m 700 restored
node server/backup.ts cloud-copy.sqlite.enc restored/slowbooks.sqlite cloudflare
```

With Docker, send the file through standard input to a temporary container. Use a new project name for an empty volume. Stop the old service before starting the restored service on the same port.

```sh
docker compose -p restored run --rm --no-deps --build -T slowbooks sh -ec '
  umask 077
  cat > /tmp/cloud.sqlite.enc
  node server/backup.ts /tmp/cloud.sqlite.enc /app/data/slowbooks.sqlite cloudflare
' < cloud-copy.sqlite.enc
docker compose -p restored up -d
```

Check recent transactions, month-end balances and receipts before enabling off-site backup for production. Only one production instance should write to a prefix.

### Manual full backups

Compose stores the ledger in the `slowbooks_ledger` volume at `/app/data`. The commands below briefly stop the service and copy the entire data directory. Store the backup outside the project folder and encrypt it separately. Never run `docker compose down -v`.

```sh
umask 077
backup="$HOME/slowbooks-backup-$(date +%Y%m%d-%H%M%S)"
mkdir -m 700 "$backup"
docker compose -p slowbooks stop
docker compose -p slowbooks cp slowbooks:/app/data/. "$backup/"
docker compose -p slowbooks start
```

To restore, keep the original sign-in method, create an empty volume under a new project name, copy the full backup and start the service. Stop the old project first to free the port. This example assumes the project name is unused and the `node` user in the container has UID 1000.

```sh
docker compose -p restored create --build
docker run --rm -v restored_ledger:/new -v "$backup:/backup:ro" node:24.24.0-alpine sh -ec 'test ! -e /new/slowbooks.sqlite && cp -R /backup/. /new/ && chown -R 1000:1000 /new'
docker compose -p restored start
```

Without Docker, stop the service before backing up the entire `DATA_DIR`. Store your `.env` securely outside the public repository.

## Change sign-in method

Download `slowbooks-migrate-0.1.0.mjs` separately or use `tools/migrate.ts` from source. Both runtime packages exclude this offline tool. Use it only on trusted ledgers. Run it in the original deployment folder with the original `LEDGER_ENCRYPTION_KEY`. Finish the backup, then stop the original service and leave it stopped throughout migration to prevent missing transactions.

```sh
mkdir -m 700 "$HOME/slowbooks-migrated"
node slowbooks-migrate-0.1.0.mjs "$backup/slowbooks.sqlite" "$HOME/slowbooks-migrated/slowbooks.sqlite" local --offline
```

Replace `local` with `cloudflare` for the reverse direction. The tool opens the original read-only, refuses to overwrite the destination and verifies SQLite integrity, foreign keys and row-by-row equality of business tables. Login credentials and sessions stay behind.

Extract the [ZIP](#advanced-setup) for the new sign-in method and configure `.env` in that folder with the original ledger key. Set `backup="$HOME/slowbooks-migrated"` and follow the [manual restore steps](#manual-full-backups) with a fresh project. Without Docker, point `DATA_DIR` to the new directory. Check accounts, profit and the latest reconciliation before resuming. To roll back, stop the new service and restart the original service with its original data. Transactions added after migration will not carry back.

## Development

The web app uses React and TypeScript. The server, both sign-in implementations, shared bookkeeping logic, tests and packaging tools use strict TypeScript. Supported Node.js versions run server `.ts` files directly. Vite builds the web app. Run `npm run typecheck` for type checking alone.

```sh
npm ci
npm test
npm run build
# Set the ledger key and sign-in settings in .env as described in Setup
npm start
```

For password sign-in from source, pair `npm run build:local` with `npm run start:local`. Both builds overwrite the same `dist` directory. Set `BROWSER_PATH` to a Chromium or Edge executable and run `npm run test:browser`. Browser tests use an isolated in-memory database.

Run `npm run release` to generate the shared `install.sh` installer, two ZIPs, the standalone migration tool and `SHA256SUMS`. Each ZIP includes `deploy.sh` and both READMEs. Upload all five assets from the same build because the installer embeds both ZIP checksums. Before publishing, run `shasum -a 256 -c SHA256SUMS` in `release/v0.1.0`.
