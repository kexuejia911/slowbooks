import type { Book } from '../shared/model.ts'
import { financials, debitOf, creditOf, kindNames } from '../shared/accounting.ts'
import { strToU8, zipSync } from 'fflate'
import { categories, categoryKeys, totals, balance } from '../shared/ledger.ts'
type Rows = (number | string)[][]
const usd = (n: number) => (n / 100).toFixed(2)
function field(value: string | number) {
  let text = String(value ?? '')
  // Protect spreadsheet readers against merchant descriptions interpreted as formulas.
  if (typeof value === 'string' && /^[\s\uFEFF]*[=+@\-]/.test(text) && !/^[-]?\d+\.\d{2}$/.test(text))
    text = "'" + text
  return '"' + text.replaceAll('"', '""') + '"'
}
function csv(rows: Rows) {
  return strToU8('\ufeff' + rows.map((row) => row.map(field).join(',')).join('\r\n') + '\r\n')
}
export function annualFiles(book: Book, year: string) {
  const entries = book.entries.filter((r) => r.date.startsWith(year)).reverse()
  const sum = totals(entries)
  const months = Array.from({ length: 12 }, (_, i) => year + '-' + String(i + 1).padStart(2, '0'))
  const lines = months.map((m) => totals(entries.filter((r) => r.date.startsWith(m))))
  const pnl: Rows = [['Group', 'Category', ...months, 'Year total (USD)', 'Company']]
  for (const group of ['income', 'expense', 'profit', 'excluded', 'pending'] as const) {
    for (const key of categoryKeys) {
      const [, label, g] = categories[key]
      if (g === group && Object.hasOwn(sum.groups, key))
        pnl.push([
          g,
          label,
          ...[...lines, sum].map((l) => usd((l.groups[key] || 0) * (g === 'expense' ? -1 : 1))),
        ])
    }
    if (group !== 'excluded' && group !== 'pending')
      pnl.push([group, 'Total ' + group, ...[...lines, sum].map((l) => usd(l[group]))])
  }
  pnl.push(['Uncategorized count', 'Excluded from P&L', ...[...lines, sum].map((l) => l.pending)])
  const tx: Rows = [
    [
      'Date',
      'Account',
      'Type',
      'Description',
      'USD signed',
      'Category',
      'Group',
      'Notes',
      'Source file',
      'Entry ID',
    ],
  ]
  for (const r of entries) {
    const acc = book.accounts.find((a) => a.id === r.account)!
    tx.push([
      r.date,
      acc.name,
      acc.type,
      r.description,
      usd(r.amount),
      ...categories[r.category].slice(1),
      r.note,
      book.batches.find((b) => b.id === r.batch)?.filename ?? 'Manual',
      r.id,
    ])
  }
  const accounts: Rows = [
    [
      'Month',
      'Account',
      'Balance type',
      'Opening USD',
      'Change USD',
      'Closing USD',
      'Statement USD',
      'Reconciled',
    ],
  ]
  for (const a of book.accounts)
    for (const month of months) {
      const b = balance(a, book.entries, month),
        c = book.checks.find((c) => c.account === a.id && c.month === month)
      accounts.push([
        month,
        a.name,
        a.type === 'credit' ? 'Amount owed' : 'Cash',
        usd(b.opening),
        usd(b.change),
        usd(b.closing),
        c ? usd(c.statement) : '',
        c ? 'Yes' : 'No',
      ])
    }
  return {
    ...ledgerFiles(book, year),
    'Transactions.csv': csv(tx),
    'Profit-and-loss.csv': csv(pnl.map((row, i) => (i ? [...row, book.name] : row))),
    'Monthly-balances.csv': csv(accounts),
  }
}
export function download(book: Book, year: string, demo: boolean) {
  const url = URL.createObjectURL(
    new Blob([new Uint8Array(zipSync(annualFiles(book, year)))], { type: 'application/zip' }),
  )
  const a = document.createElement('a')
  a.href = url
  a.download = (demo ? 'SAMPLE-' : '') + 'SlowBooks-' + year + '.zip'
  a.click()
  setTimeout(() => URL.revokeObjectURL(url), 2000)
}

function ledgerFiles(book: Book, year: string) {
  const f = financials(book, year)
  const name = (code: string) => f.byCode.get(code)!.name[1]
  const columns: Rows = [
    [
      'Code',
      'Account',
      'Type',
      'Opening debit',
      'Opening credit',
      'Debits',
      'Credits',
      'Closing debit',
      'Closing credit',
    ],
  ]
  const journal: Rows = [
    [
      'ID',
      'Date',
      'Description',
      'Debit code',
      'Debit account',
      'Credit code',
      'Credit account',
      'USD',
      'Note',
    ],
  ]
  for (const item of f.journal)
    journal.push([
      item.id,
      item.date,
      item.opening ? 'Opening balance' : item.description,
      item.debit,
      name(item.debit),
      item.credit,
      name(item.credit),
      usd(item.cents),
      item.note,
    ])
  const ledger: Rows = [
    [
      'Code',
      'Account',
      'Date',
      'Journal ID',
      'Description',
      'Offset',
      'Debit USD',
      'Credit USD',
      'Balance USD (debit positive)',
    ],
  ]
  const sums = [0, 0, 0, 0, 0, 0]
  const grouped = new Map<string, typeof f.lines>()
  for (const line of f.lines) {
    const group = grouped.get(line.code)
    if (group) group.push(line)
    else grouped.set(line.code, [line])
  }
  for (const r of f.trial) {
    const amounts = [
      debitOf(r.opening),
      creditOf(r.opening),
      r.debits,
      r.credits,
      debitOf(r.ending),
      creditOf(r.ending),
    ]
    amounts.forEach((amount, i) => (sums[i] += amount))
    columns.push([r.code, r.name[1], kindNames[r.kind][1], ...amounts.map(usd)])
    if (!r.opening && !r.debits && !r.credits) continue
    ledger.push([r.code, r.name[1], year + '-01-01', '', 'Opening balance', '', '', '', usd(r.opening)])
    for (const { item, amount, other, balance } of grouped.get(r.code) ?? []) {
      ledger.push([
        r.code,
        r.name[1],
        item.date,
        item.id,
        item.description,
        other,
        usd(debitOf(amount)),
        usd(creditOf(amount)),
        usd(balance),
      ])
    }
  }
  columns.push(['', 'Total', '', ...sums.map(usd)])
  const sheet: Rows = [['As of', 'Type', 'Code', 'Account', 'USD']]
  const end = year + '-12-31'
  for (const kind of ['asset', 'liability', 'equity'] as const) {
    const rows = f.statement.filter((s) => s.kind === kind)
    for (const r of rows) sheet.push([end, kindNames[kind][1], r.code, r.name[1], usd(r.value)])
    sheet.push([
      end,
      'Total',
      '',
      'Total ' + kindNames[kind][1],
      usd(rows.reduce((n, r) => n + r.value, 0)),
    ])
  }
  sheet.push([end, 'Total', '', 'Liabilities and equity', usd(f.liabilities + f.equity)])
  return {
    'Journal.csv': csv(journal),
    'General-ledger.csv': csv(ledger),
    'Balance-sheet.csv': csv(sheet),
    'Trial-balance.csv': csv(columns),
  }
}
