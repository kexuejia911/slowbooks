# SlowBooks

[简体中文](README.md) · **English**

An open-source, self-hosted USD ledger built for single-member LLCs. Import monthly bank and credit card CSVs to generate double-entry journal entries, a general ledger, and financial statements automatically—then reconcile each month and download an encrypted year-end package for your accountant. Single-user, bilingual (Simplified Chinese & English), licensed under [Apache License 2.0](LICENSE).

![Annual income, expenses and recent transactions in the SlowBooks demo ledger](docs/overview.png)

[Quick start](#quick-start) · [Monthly workflow](#monthly-workflow) · [Common operations](#common-operations) · [Documentation](#documentation) · [Development](#development)

## Highlights

- **Simple monthly bookkeeping**: Import bank and credit card CSVs—SlowBooks creates balanced double-entry records automatically without manual debits or credits.
- **Built-in US bank CSV recognition**: Automatically detects Mercury, Chase, Bank of America, Wells Fargo, Amex, Discover, Capital One, Citi, and more.
- **Monthly reconciliation & year-end handoff**: Lock verified amounts and dates each month; export an AES-256 encrypted accountant ZIP (9 English CSVs, plus optional receipts and Schedule C reference).
- **Two independent sign-in editions**: Cloudflare Access (Zero Trust) by default, or a standalone username/password edition—bound to the ledger on first startup.
- **Encrypted storage & verified backups**: Local SQLite ledger and automatic snapshots are encrypted with AES-256-GCM, with optional encrypted off-site backups to AWS S3 or Cloudflare R2.

## Quick start

> [!NOTE]
> **v0.1.0 uses ledger format 3** and requires fresh data and backup directories. It cannot upgrade older development builds—keep previous volumes, snapshots, and keys separately.

Open Bash on Linux, macOS, or WSL 2 in an empty folder and run the unified installer:

```sh
curl -q -fsSL --proto '=https' https://github.com/kexuejia911/slowbooks/releases/download/v0.1.0/install.sh -o install.sh && bash install.sh
```

- The wizard reuses any working Docker environment or offers to install open-source tools (Docker Engine on Linux, Colima via Homebrew on macOS). **No Docker Desktop subscription or host Node.js is required.**
- If `curl` is unavailable, download `install.sh` from the [v0.1.0 release page](https://github.com/kexuejia911/slowbooks/releases/tag/v0.1.0) and run `bash install.sh`.

### Sign-in & access options

First choose **how to sign in**, then pick one of the two **access options** listed under that method.

#### Sign in with Cloudflare Access (default)

- **Cloudflare Tunnel (default)** requires your own domain and a tunnel token. No inbound ports are needed.
- **Caddy automatic HTTPS** requires your own domain and open TCP ports 80 and 443.

#### Sign in with a username and password

- **Caddy automatic HTTPS (default)** requires your own domain and open TCP ports 80 and 443.
- **HTTP on this computer only** works without a domain. The default address is `http://localhost:3000`, and you can change the port.

> If you only use SlowBooks on this computer, choose **Username and password**, **HTTP on this computer only**, and **local backups only** to run without a domain or cloud services.

### What the wizard does

1. **Choose your language and sign-in method**. The wizard downloads and verifies the selected edition, then extracts it into `slowbooks/` without overwriting an existing directory. For a fresh setup, choose **New installation**. To restore a backup or move servers, use the original ledger’s sign-in method.
2. **Choose access option**: Enter a lowercase hostname (such as `books.example.com`, no scheme or path), or confirm the port for `localhost`.
3. **Configure credentials**: For Access, enter your team domain, AUD, and allowed email (plus tunnel token for Tunnel). For password sign-in, set a username and 12–512 character password.
4. **Choose backups & start**: Local snapshots by default, or add Cloudflare R2 / Amazon S3. Setup generates encryption keys, writes `slowbooks/.env` (`chmod 600`), and builds and starts the containers.
5. **Verify access**: Setup verifies unauthenticated rejection (403 for Access, 401 for password sign-in) and ingress readiness. Open the displayed URL in your browser, sign in, and click **Import CSV**.

> [!IMPORTANT]
> **Back up `slowbooks/.env` offline immediately** (along with your off-site backup key, if enabled). Losing `LEDGER_ENCRYPTION_KEY` makes the ledger and all snapshots **permanently unrecoverable**.

To retry an installation, run `bash slowbooks/deploy.sh` from the original parent folder to reuse your saved config and keys. For Docker environment details, Cloudflare/Caddy setup, manual setup, or running without Docker, see the [Deployment & Upgrade Guide](docs/deployment.en.md).

## Monthly workflow

1. **Create accounts**: An empty ledger opens with a read-only demo. Click **Import CSV** to create your company and first account (one per bank account or credit card; enter card debt as a positive opening balance).
2. **Upload CSV**: Select the destination account and upload a CSV (up to 5 MB, 10,000 rows). SlowBooks auto-detects Mercury, Chase, Bank of America, Wells Fargo, Amex, Discover, Capital One, Citi, U.S. Bank, PNC, TD Bank, Charles Schwab, USAA, and Truist, plus generic CSVs. Sample files are in `examples/`.
3. **Preview & confirm**: Verify dates, signs (purchases negative, card payments positive), and duplicates, adjusting columns or encoding if needed. Errors block the batch, and imported batches can be undone.
4. **Categorize**: Assign categories and notes to uncategorized rows and save keyword rules. Transfers, card payments, owner funds, asset purchases, and loan principal stay out of operating profit; refunds categorize under the original expense.
5. **Reconcile monthly**: In **Reconcile**, enter the calendar month-end balance and confirm at zero difference to lock amounts and dates through that month (categories and notes remain editable).
6. **Year-end handoff**: In **Reports**, review **Year-end**, optionally close the year, and export an AES-256 encrypted accountant ZIP (9 English CSVs, plus optional receipts and Schedule C reference).

For bank CSV specifics, splits, receipts, fixed assets, double-entry details, and limitations, see the [Bookkeeping & Year-End Guide](docs/usage.en.md).

## Common operations

| Task | Command / action | Guide |
| --- | --- | --- |
| **One-click upgrade** (release ZIPs) | From the parent folder: `bash slowbooks/deploy.sh --upgrade --lang=en` (or menu **5**) | [Deployment & Upgrade Guide](docs/deployment.en.md#one-click-upgrade) |
| **Off-site backups** (S3 / R2) | In the install folder: `bash deploy.sh` → option **4** | [Backup, Recovery & Migration Guide](docs/backup.en.md#encrypted-off-site-backups-aws-s3-or-cloudflare-r2) |
| **Restore / move servers** | In the install folder: `bash deploy.sh` → option **2** or **3** | [Backup, Recovery & Migration Guide](docs/backup.en.md#guided-recovery-and-server-moves) |
| **Change sign-in method** | Standalone offline tool `slowbooks-migrate-0.1.0.mjs` | [Backup, Recovery & Migration Guide](docs/backup.en.md#change-sign-in-method) |

## Documentation

| Guide | What it covers |
| --- | --- |
| [Deployment & Upgrade Guide](docs/deployment.en.md) | Docker/Colima/WSL 2 setup, Cloudflare Access / Caddy / password sign-in, one-click upgrade & rollback, manual setup, running without Docker |
| [Bookkeeping & Year-End Guide](docs/usage.en.md) | Monthly workflow details, 14 bank CSV layouts, transfers/splits/receipts/fixed assets, year-end package, double-entry & limitations |
| [Backup, Recovery & Migration Guide](docs/backup.en.md) | Guided recovery & server moves, automatic snapshots & checks, AWS S3 / Cloudflare R2 off-site backups, manual full backups, offline sign-in migration |

## Development

Stack: React + strict TypeScript + SQLite + Vite. Requires **Node.js 24.24.0+ or 26.15.1+** (runs server `.ts` files directly).

```sh
npm ci
npm test          # Strict typecheck + unit tests
npm run build     # Build Cloudflare Access frontend
# Configure .env per docs/deployment.en.md, then start
npm start
```

- **Local password edition from source**: Pair `npm run build:local` with `npm run start:local` (both share `dist/`).
- **Typecheck & browser tests**: Run `npm run typecheck`; set `BROWSER_PATH` to a Chromium or Edge executable and run `npm run test:browser` (uses an isolated in-memory database).
- **Release packaging**: Run `npm run release` to generate `install.sh`, both ZIPs, the standalone migration tool, and `SHA256SUMS`. Upload all five assets from the same build and verify with `shasum -a 256 -c SHA256SUMS` inside `release/v0.1.0`.

## License and trademarks

The code is licensed under the [Apache License 2.0](LICENSE). The Sendou Systems name and symbol belong to Sendou Systems and are not covered by that license. If you distribute a modified version, remove or replace the "By Sendou Systems" credit in the interface. See [NOTICE](NOTICE).
