import { review } from '../shared/review.ts'
import type { Book, Category, Entry } from '../shared/model.ts'
import {
  movements,
  financials,
  debitOf,
  creditOf,
  kindNames,
  type Financials,
} from '../shared/accounting.ts'
import { strToU8 } from 'fflate'
import { ZipWriter, BlobWriter, Uint8ArrayReader } from '@zip.js/zip.js/lib/zip-core-native.js'
import { requireSession, sessionSignal, endSession } from './session.ts'
import {
  categories,
  allKeys,
  totals,
  monthlyTotals,
  months,
  balance,
  groupBy,
  decimal as usd,
} from '../shared/ledger.ts'
type Rows = (number | string)[][]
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
export function annualFiles(book: Book, year: string, schedule = false) {
  const postings = movements(book)
  const annual = postings.filter((r) => r.date.startsWith(year))
  return {
    ...ledgerFiles(financials(book, year, postings), year),
    ...reviewFiles(book, year, review(book, year, postings)),
    ...(schedule ? { 'Schedule-C-reference.csv': scheduleC(annual, year) } : {}),
    'Transactions.csv': transactionCsv(book, year),
    'Profit-and-loss.csv': profitLossCsv(annual, year, book.name),
    'Monthly-balances.csv': balanceCsv(book, year),
  }
}

function profitLossCsv(postings: Entry[], year: string, company: string) {
  const sum = totals(postings)
  const lines = [...monthlyTotals(postings, year), sum]
  const pnl: Rows = [['Group', 'Category', ...months(year), 'Year total (USD)', 'Company']]
  for (const group of ['income', 'expense', 'profit', 'excluded', 'pending'] as const) {
    for (const key of allKeys) {
      const [, label, g] = categories[key]
      if (g === group && Object.hasOwn(sum.groups, key))
        pnl.push([g, label, ...lines.map((l) => usd((l.groups[key] || 0) * (g === 'expense' ? -1 : 1)))])
    }
    if (group !== 'excluded' && group !== 'pending')
      pnl.push([group, 'Total ' + group, ...lines.map((l) => usd(l[group]))])
  }
  pnl.push(['Uncategorized count', 'Excluded from P&L', ...lines.map((l) => l.pending)])
  return csv(pnl.map((row, i) => (i ? [...row, company] : row)))
}

function transactionCsv(book: Book, year: string) {
  const entries = book.entries.filter((r) => r.date.startsWith(year)).reverse()
  const accounts = new Map(book.accounts.map((a) => [a.id, a]))
  const batches = new Map<number | null, string>(book.batches.map((b) => [b.id, b.filename]))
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
      'Transfer counterpart ID',
      'Receipt filenames',
      'Split detail (signed USD)',
    ],
  ]
  for (const r of entries) {
    const acc = accounts.get(r.account)!
    tx.push([
      r.date,
      acc.name,
      acc.type,
      r.description,
      usd(r.amount),
      ...categories[r.category].slice(1),
      r.note,
      batches.get(r.batch) ?? 'Manual',
      r.id,
      r.mate ?? '',
      r.receipts?.map((f) => f.name).join(' | ') ?? '',
      r.parts?.map((p) => categories[p.category][1] + ' ' + usd(p.amount)).join(' | ') ?? '',
    ])
  }
  return csv(tx)
}

function balanceCsv(book: Book, year: string) {
  const periods = months(year)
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
      'Account start',
    ],
  ]
  for (const a of book.accounts)
    for (const month of periods) {
      if (month < a.start.slice(0, 7)) continue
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
        a.start,
      ])
    }
  return csv(accounts)
}

export async function encryptedZip(files: Record<string, Uint8Array>, password: string) {
  if (password.trim().length < 12 || password.length > 256) throw Error('password')
  const zip = new ZipWriter(new BlobWriter('application/zip'), {
    useWebWorkers: false,
    password,
    encryptionStrength: 3,
    zipCrypto: false,
  })
  for (const [name, bytes] of Object.entries(files)) {
    sessionSignal.throwIfAborted()
    await zip.add(name, new Uint8ArrayReader(bytes), { signal: sessionSignal })
  }
  return zip.close()
}

export async function download(
  book: Book,
  year: string,
  demo: boolean,
  password: string,
  schedule = false,
  includeReceipts = false,
) {
  const revision = demo ? undefined : book.revision
  await requireSession(revision)
  const files: Record<string, Uint8Array> = annualFiles(book, year, schedule)
  if (includeReceipts) {
    for (const row of book.entries.filter((r) => r.date.startsWith(year)))
      for (const f of row.receipts ?? []) {
        const res = await fetch('/api/receipt/' + f.id, { signal: sessionSignal })
        if (res.status === 401 || res.status === 403 || res.redirected) endSession()
        if (!res.ok || res.headers.get('content-type') !== 'application/octet-stream')
          throw Error('receipt')
        // ZIP directory entries are public. Keep original names inside the encrypted CSV only.
        files['Receipts/' + row.id + '-' + f.id + '.' + f.name.split('.').at(-1)] = new Uint8Array(
          await res.arrayBuffer(),
        )
      }
  }
  const archive = await encryptedZip(files, password)
  await requireSession(revision)
  sessionSignal.throwIfAborted()
  const url = URL.createObjectURL(archive)
  const a = document.createElement('a')
  a.href = url
  a.download = (demo ? 'SAMPLE-' : '') + 'SlowBooks-' + year + '.zip'
  a.click()
  setTimeout(() => URL.revokeObjectURL(url), 2000)
}

function ledgerFiles(f: Financials, year: string) {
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
      item.description,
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
  const grouped = groupBy(f.lines, (line) => line.code)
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

function reviewFiles(book: Book, year: string, data: ReturnType<typeof review>) {
  const assets: Rows = [
    [
      'Source ID',
      'Description',
      'Acquired',
      'Cost USD',
      'In service',
      'Months',
      'Residual USD',
      'Book depreciation USD this year',
      'Accumulated USD',
      'Net USD',
      'Calculated through',
    ],
  ]
  for (const { row, annual, total, net } of data.assets) {
    assets.push([
      row.id,
      row.description,
      row.date,
      usd(-row.amount),
      row.asset?.service ?? 'Review',
      row.asset?.months ?? '',
      row.asset ? usd(row.asset.residual) : '',
      usd(annual),
      usd(total),
      usd(net),
      [book.asOf, year + '-12-31'].sort()[0],
    ])
  }
  const checks: Rows = [
    ['Review item', 'Count', 'Reference'],
    ['Period', year, year <= (book.closed[0] || '') ? 'Closed' : 'Open'],
  ]
  for (const [label, rows] of [
    ['Pending through year-end', data.pending],
    ['Transfer without match', data.unmatched],
    ['Expense or asset without receipt', data.missing],
    ['Asset without schedule', data.unregistered],
  ] as const) {
    checks.push([label, rows.length, ''])
    for (const r of rows) checks.push([label, '', '#' + r.id + ' ' + r.date + ' ' + r.description])
  }
  checks.push(['Statements not reconciled', data.statements.length, ''])
  for (const s of data.statements) checks.push(['Statement', '', s])
  return { 'Year-end-review.csv': csv(checks), 'Fixed-assets.csv': csv(assets) }
}

function scheduleC(entries: Entry[], year: string) {
  type Line = Category | 'returns'
  const refs: Partial<Record<Line, [string, string?]>> = {
    sales: ['1', 'Verify gross receipts against processor reports'],
    returns: ['2'],
    cost: ['4 / Part III', 'Reconcile inventory and purchases'],
    otherIn: ['6'],
    ads: ['8'],
    fees: ['10'],
    contractor: ['11'],
    depreciation: ['13', 'Book only. Determine tax depreciation separately'],
    insurance: ['15', 'Check insurance type'],
    loanInterest: ['16c', 'Review loan type and business use'],
    professional: ['17'],
    rent: ['20b', 'Check property type'],
    supplies: ['22'],
    travel: ['24a'],
    meals: ['24b', 'Gross before deductibility limits'],
    utilities: ['25'],
    other: ['27b'],
    software: ['27b'],
    interest: ['Review', 'Verify business treatment'],
  }
  const rows: Rows = [
    [
      'Book year',
      '2026 Schedule C candidate line',
      'Category',
      'Book USD',
      'Review with accountant · no tax calculation',
    ],
  ]
  const groups = new Map<Line, number>()
  for (const r of entries) {
    const group = categories[r.category][2]
    if (group !== 'income' && group !== 'expense' && group !== 'pending') continue
    const key = r.category === 'sales' && r.amount < 0 ? 'returns' : r.category
    groups.set(
      key,
      (groups.get(key) ?? 0) + (group === 'expense' || key === 'returns' ? -r.amount : r.amount),
    )
  }
  for (const [key, value] of groups) {
    const [line, caution] = refs[key] ?? ['Review']
    rows.push([
      year,
      line,
      key === 'returns' ? 'Sales refunds' : categories[key][1],
      usd(value),
      caution ?? 'Verify eligibility, line and business use',
    ])
  }
  return csv(rows)
}
