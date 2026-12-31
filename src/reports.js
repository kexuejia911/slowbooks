import { strToU8, zipSync } from 'fflate'
import { categories, totals, balance } from '../shared/ledger.js'
const usd = (n) => (n / 100).toFixed(2)
function field(value) {
  let text = String(value ?? '')
  // Protect spreadsheet readers against merchant descriptions interpreted as formulas.
  if (typeof value === 'string' && /^[\s\uFEFF]*[=+@\-]/.test(text) && !/^[-]?\d+\.\d{2}$/.test(text))
    text = "'" + text
  return '"' + text.replaceAll('"', '""') + '"'
}
function csv(rows) {
  return strToU8('\ufeff' + rows.map((row) => row.map(field).join(',')).join('\r\n') + '\r\n')
}
export function annualFiles(book, year) {
  const entries = book.entries.filter((r) => r.date.startsWith(year)).reverse()
  const sum = totals(entries)
  const months = Array.from({ length: 12 }, (_, i) => year + '-' + String(i + 1).padStart(2, '0'))
  const lines = months.map((m) => totals(entries.filter((r) => r.date.startsWith(m))))
  const pnl = [['Group', 'Category', ...months, 'Year total (USD)', 'Company']]
  for (const group of ['income', 'expense', 'profit', 'excluded', 'pending']) {
    for (const [key, [, label, g]] of Object.entries(categories)) {
      if (g === group && Object.hasOwn(sum.groups, key))
        pnl.push([
          g,
          label,
          ...[...lines, sum].map((l) => usd((l.groups[key] || 0) * (g === 'expense' ? -1 : 1))),
        ])
    }
    if (['income', 'expense', 'profit'].includes(group))
      pnl.push([group, 'Total ' + group, ...[...lines, sum].map((l) => usd(l[group]))])
  }
  pnl.push(['Uncategorized count', 'Excluded from P&L', ...[...lines, sum].map((l) => l.pending)])
  const tx = [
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
    const acc = book.accounts.find((a) => a.id === r.account)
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
  const accounts = [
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
    'Transactions.csv': csv(tx),
    'Profit-and-loss.csv': csv(pnl.map((row, i) => (i ? [...row, book.name] : row))),
    'Monthly-balances.csv': csv(accounts),
  }
}
export function download(book, year, demo) {
  const url = URL.createObjectURL(
    new Blob([zipSync(annualFiles(book, year))], { type: 'application/zip' }),
  )
  const a = document.createElement('a')
  a.href = url
  a.download = (demo ? 'SAMPLE-' : '') + 'SlowBooks-' + year + '.zip'
  a.click()
  setTimeout(() => URL.revokeObjectURL(url), 2000)
}
