# Bookkeeping & Year-End Guide

[Back to README](../README.en.md) · [简体中文](usage.md) · **English**

[Monthly Workflow](#monthly-workflow) · [Bank CSV Formats](#bank-csv-formats) · [Occasional Tasks](#occasional-tasks) · [Year-End Handoff](#year-end-handoff) · [Double-Entry & Limitations](#double-entry--limitations)

## Monthly Workflow

1. **Initialize company & accounts**
   - An empty ledger opens with a read-only demo. Click **Import CSV** to create your company and first account (demo transactions never enter your ledger).
   - Create one account per bank account or credit card. Enter the balance just before your first imported transaction, and enter **credit card debt as a positive amount**.
   - If left blank, the opening date defaults to the first day of the earliest transaction or reconciliation month (empty accounts temporarily use their creation date). Set it explicitly for a mid-month start or earlier opening balance.
2. **Upload CSV**
   - Up to 5 MB and 10,000 rows per file. Supports commas, semicolons, and tabs, with UTF-8, UTF-16 (with BOM), GB18030, or Windows-1252 encoding.
   - Common US bank formats are auto-detected (see [Bank CSV Formats](#bank-csv-formats)). Try `examples/bank.csv` and `examples/credit.csv` to explore.
3. **Preview & map columns**
   - Check dates, signs, categories, and duplicate counts. Dates default to US `MM/DD/YYYY` (year-first dates auto-detect). **Purchases should be negative and card payments received positive.**
   - Under **Columns & encoding**, adjust columns, reverse signs, use separate debit/credit columns, or derive direction from transaction type. In headerless files, a recognizable date in any column preserves row 1—verify your first transaction appears.
   - Each account remembers its last successful header and mapping. Auto-categorization checks: custom rules → common payment descriptions → English/Chinese categories in the file → built-in merchant matches. Any error row blocks the batch.
4. **Categorize & review**
   - Open uncategorized transactions to set categories and notes, and save keyword rules for recurring items. Review automatic matches as well.
   - Use **Transfer / card payment** for both sides of a card payment. Categorize refunds under the original expense to offset it.
   - Transfers, owner activity, personal spending, asset purchases, loan principal, and uncategorized items **stay out of operating profit**, while all transactions count toward account balances.
5. **Reconcile monthly**
   - In **Reconcile**, pick the account and calendar month and enter the month-end statement balance. Confirm only when the difference is zero.
   - Confirming locks amounts, dates, and opening balances through that month while leaving categories and notes editable. Undo reconciliations from the latest backward. For cards with mid-month statements, look up the calendar month-end balance separately.
6. **Reports & year-end export**
   - In **Reports**, pick the year, review **Year-end**, and download your accountant package. Routine bookkeeping needs no manual debits or credits.

## Bank CSV Formats

Auto-detection inspects headers and file structure, not filenames. Bank guides rarely guarantee stable headers or sign conventions across regions, products, or export options. **On your first import for an account, verify signs using one known purchase and one payment or refund.** Generic three-column files (date, description, amount) cannot identify the issuer—confirm signs in the preview.

### Mercury

Filter by month on the Transactions page and export CSV (see [Mercury's export guide](https://support.mercury.com/hc/en-us/articles/28768700685844-Bulk-export-statements-receipts-and-CSVs-from-Mercury-Business)), or test with the [fictional Mercury sample](../examples/mercury.csv). QuickBooks/NetSuite statement files are parsed by their actual headers.

- **Multi-account files**: Create a ledger account for each bank account and separate card first. Upload a file containing multiple `Source Account` values once, then pair each source with its destination and confirm independently (each creates its own undoable batch). Previously imported files display their mappings; matching headers preselect the last source used.
- **Fields**: Uses the calendar date in `Date (UTC)` without browser timezone conversion. Keeps `Amount` sign and `Note`, falling back to `Bank Description` if blank. Uses the settled USD amount without converting `Original Currency`. Only dedicated transaction IDs identify rows uniquely (`Reference` can repeat). See a [sample file](https://app.beanhub.io/repos/beanhub/example/blob/master/import-data/mercury/2024.csv?date_range=Y2023Q1) and [field notes](https://numvue.com/integrations/mercury).
- **Statuses**: `Sent` rows post; re-export `Pending` rows after settlement; `Failed`, `Cancelled`, and `Blocked` are skipped with reasons in the preview; `Reversed` and unknown statuses prompt manual review so real reversals are not missed. See [Mercury payment statuses](https://docs.mercury.com/docs/send-money).

### Other common banks

| Bank & reference | Automatic handling |
| --- | --- |
| [Chase](https://numvue.com/integrations/chase) | `Posting Date` for bank accounts, `Post Date` for cards; preserves signs and card `Memo`; accepts trailing empty columns. |
| [Bank of America](https://numvue.com/integrations/bank-of-america) | Detects header after summary, ignores opening/closing rows without amounts, verifies summary totals and balance deltas (including duplicates); uses `Payee` and `Reference Number` for cards. |
| [Wells Fargo guide](https://www.wellsfargo.com/help/online-banking/activity-faqs/) · [Example](https://numvue.com/integrations/wells-fargo) | Detects classic 5-column headerless format via asterisk in column 3 (reads columns 1, 2, 5); also supports a status column. |
| [American Express guide](https://www.americanexpress.com/us/customer-service/faq.download-export-transactions-software.html) · [Example](https://numvue.com/integrations/american-express) | Recognizes member/account or extended headers, reverses charge/refund signs, handles quoted line breaks, deduplicates by `Reference`. |
| [Discover](https://richdue.com/guides/export-transactions/discover) | Recognizes 5 columns including `Trans. Date` and `Post Date`; posts on `Post Date` and flips positive purchases to negative. |
| [Capital One](https://numvue.com/integrations/capital-one) | Uses debit/credit columns for cards; for 360 accounts, uses `Transaction Type` for single-column amount direction. |
| [Citi](https://numvue.com/integrations/citi) | Skips pending rows; `Debit` is outflow, `Credit` is inflow (accepts negative values in Credit). |
| [U.S. Bank](https://numvue.com/integrations/us-bank) | Uses `Name` and preserves signs; allows trailing decimal zeros and rejects nonzero sub-cent fractions. |
| [PNC](https://numvue.com/integrations/pnc) · [TD Bank US](https://numvue.com/integrations/td-bank) | Supports separate withdrawal/deposit columns and ignores balances, check numbers, and routing numbers (similar headers yield a tentative match). |
| [Charles Schwab Bank](https://numvue.com/integrations/schwab) | Detects withdrawal/deposit columns; uses the first date when two dates appear with `"as of"`. |
| [USAA](https://numvue.com/integrations/usaa) · [Truist](https://numvue.com/integrations/truist) | USAA falls back to the original description; Truist prefers posting date and ignores balances. |

**Generic files**: Explicit `Status` columns distinguish posted, pending, and failed rows. Non-USD currency, ambiguous status, or unknown direction blocks that account's batch. Preview line numbers match physical starting lines (including summaries, blank lines, and quoted line breaks). Files with only pending or duplicate rows create no empty batch.

## Occasional Tasks

- **Transfer & payment pairing**: Two transfer-categorized rows in different accounts with opposite amounts within 5 days that are each other's sole candidate link automatically; pair repeated amounts manually in transaction details. If one side is missing, check whether the other account was imported. Equal amounts alone never reclassify income or expenses.
- **Bulk categorization & rules**: Filter by account, date, or keyword and click **Bulk categorize** (select-all handles up to 10,000 filtered rows, excluding splits, registered fixed assets, and closed years). Adding or editing a rule recalculates only uncategorized rows where that rule takes priority—built-in merchant guesses do not rerun.
- **Net payouts & splits**: For a \$970 payout, verify the platform statement and split into \$1,000 sales and -\$30 fee (also works for loan principal and interest). Supports 2–20 lines with one-click remainder fill on the last line; total must match the original transaction. Clearing account `1810` nets to zero and the bank account keeps one transaction. Split lines cannot use uncategorized, transfer, or equipment asset categories.
- **Receipts**: Attach PDF, PNG, or JPEG in transaction details (one per save, up to 6 MiB each; repeat to add more). Stored encrypted in SQLite and require sign-in to download. Undoing an import or deleting a transaction removes linked receipts and depreciation schedules.
- **Fixed assets & depreciation**: Categorize the full purchase as **Equipment & other assets**, then register its in-service date, useful life (1–600 months), and residual value. Full-month straight-line depreciation runs from the in-service month through completed UTC month-ends, rounded cumulatively to cents. Reports generate noncash `6800` / `1590` entries without changing bank balances. Disposals and tax depreciation are not supported.
- **Activity history**: In **Book settings**, inspect backup status and revision history covering additions, edits, deletions, and undone imports (keeps prior transaction data and receipt metadata, not deleted file bytes). History is for in-ledger traceability and cannot prevent a host administrator from modifying the database.

## Year-End Handoff

### Review & closing

- **Year-end** highlights uncategorized rows, unpaired transfers, equipment without depreciation schedules, expenses missing receipts, and unreconciled months.
- Once the year ends and all transactions through that year are categorized, you can **close the year** (other checklist items are reminders). Closing locks transactions, categories, notes, receipts, depreciation schedules, opening balances, reconciliations, and related names for that year and earlier.
- Reopen from the most recent closed year backward (monthly reconciliation locks stay intact). If the other side of a cross-year transfer is imported after closing, reopen to verify pairing. **You do not need to close the year before exporting.**

### Accountant package & encryption

- **Default ZIP (9 English CSVs)**: transactions, monthly profit & loss, month-end balances & reconciliation status, journal, general ledger, trial balance, balance sheet, fixed assets, and year-end checklist.
- **Optional receipts**: Include original receipts for that year's transactions (named by transaction and receipt ID inside the ZIP; original filenames stay in the encrypted transactions CSV). Packaging runs in browser memory—watch available RAM for large attachment sets.
- **AES-256 ZIP encryption**: Requires confirming a separate strong password (≥ 12 characters). File contents are AES-256 encrypted (filenames and sizes remain visible), so use an AES-capable extractor. Share the password with your accountant over a separate channel. Session expiry or a ledger revision change aborts the download.
- **Optional Schedule C reference**: Adds a category mapping labeled with [IRS 2026 Schedule C](https://www.irs.gov/pub/irs-pdf/f1040sc.pdf) line references across all years. Uses book amounts, separate sales refunds, unreduced meals, and book depreciation. Have your accountant review against the filing year, tax classification, and [IRS instructions](https://www.irs.gov/instructions/i1040sc). SlowBooks does not assess eligibility, calculate tax, or file returns.

## Double-Entry & Limitations

### How double-entry works

Every transaction generates balanced journal entries automatically. Click any report account to view its general ledger, or any journal row to inspect the original transaction.

| Transaction | Debit | Credit |
| --- | --- | --- |
| Sales proceeds received | Bank | Sales and services revenue |
| Software purchased by card | Software subscriptions | Credit card liability |
| Software refund to card | Credit card liability | Software subscriptions |
| Card payment leaves bank | Transfer clearing | Bank |
| Card receives payment | Credit card liability | Transfer clearing |
| Owner contributes cash | Bank | Owner contributions and draws |

- **Opening balances & rollover**: Opening bank balances and card debt post against opening equity on the account's opening date without affecting operating profit. Prior-year results roll into retained earnings automatically.
- **Suspense & clearing**: Uncategorized items post to suspense until categorized. Both sides of a payment offset in transfer clearing (a nonzero balance suggests a missing side or cross-period timing; zero net clearing does not guarantee individual matches).
- **Statement conventions**: General ledger exports show debit balances as positive and credit balances as negative. The trial balance lists opening, period activity, and closing balances. The annual balance sheet runs through December 31 based on imported transactions and entered opening balances.

### Scope, deduplication & storage limits

- **Scope**: Integer cents, single USD ledger, transaction-date basis, built-in chart of accounts. Does not support arbitrary multiline journal entries, payroll, AR/AP, automated tax filing, or direct bank feeds.
- **Deduplication & undo**: Each source in a file maps to one ledger account (named sources also validate across files by bank and source name). Exact transaction IDs match first; without IDs, rows match one-to-one by date, normalized description, and amount. Rows with an ID on only one side are flagged for review. After undoing an earlier batch, reimport overlapping files with the same mapping to restore gaps. Identical transactions across files without IDs (or altered descriptions) can affect matching—verify previews and balances, and add missing items manually if needed. Undo unlocked batches from **Imports**.
- **Storage & encryption**: Original CSVs are discarded after parsing; the database stores only filenames, digests, and transaction fields, and never sends data to third-party categorization services. The on-disk SQLite container holds the entire ledger, receipts, and history encrypted with **AES-256-GCM**. The server runs SQLite in memory, re-encrypting the full ledger on every write in an atomic disk transaction. Run **only one instance** on a filesystem supporting hard links. Larger ledgers take longer to write and verify, with peak memory up to several times the ledger size—test capacity before attaching many receipts. Encryption does not protect against someone with both server access and the key.
