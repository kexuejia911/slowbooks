import type { Column, Mapping, Preview } from '../shared/model.ts'
import { parse } from 'csv-parse/sync'
import { cents } from '../shared/ledger.ts'

export function check(ok: unknown, code = 'invalid'): asserts ok {
  if (!ok) throw Object.assign(new Error(code), { code, status: 400 })
}
export const normalize = (s: string) => s.trim().toLowerCase().replace(/\s+/g, ' ')

const fields: Record<Column, string[]> = {
  date: [
    'posting date',
    'posted date',
    'post date',
    'date posted',
    'date (utc)',
    '入账日期',
    'transaction date',
    'trans date',
    'date',
    '交易日期',
    '日期',
    '交易时间',
  ],
  description: [
    'description',
    'original description',
    'transaction description',
    'payee',
    'merchant name',
    'merchant',
    'name',
    'bank description',
    'memo',
    '交易摘要',
    '摘要',
    '描述',
    '交易对方',
  ],
  amount: [
    'amount',
    'transaction amount',
    'amount (usd)',
    'amount usd',
    '金额',
    '交易金额',
    '金额(美元)',
  ],
  debit: [
    'debit',
    'debits',
    'debit amount',
    'withdrawal',
    'withdrawals',
    'money out',
    '支出',
    '支出金额',
  ],
  credit: ['credit', 'credits', 'credit amount', 'deposit', 'deposits', 'money in', '收入', '收入金额'],
  direction: [
    'transaction type',
    'debit/credit',
    'credit/debit',
    'direction',
    'type',
    'details',
    'transaction',
    '收支方向',
  ],
  category: ['category', 'transaction category', '分类', '交易分类', '交易类别'],
  id: ['transaction id', 'mercury transaction id', 'fitid', '交易流水号', '交易编号'],
}

const heading = (value: string) =>
  normalize(
    value
      .replace(/date\s*\(utc\)/i, 'date (utc)')
      .replace(/([a-z])([A-Z])/g, '$1 $2')
      .replaceAll('_', ' ')
      .replaceAll('.', ''),
  )
function profile(headers: string[], classic = false) {
  const keys = headers.map(heading)
  const has = (...names: string[]) => names.every((n) => keys.includes(n))
  const column = (names: string[]) => names.map((n) => keys.indexOf(n)).find((i) => i >= 0) ?? -1
  const mapped = {} as Record<Column, number>
  for (const key of Object.keys(fields) as Column[]) mapped[key] = column(fields[key])
  const mapping: Mapping = {
    ...mapped,
    mode: mapped.amount < 0 && (mapped.debit >= 0 || mapped.credit >= 0) ? 'split' : 'normal',
    format: 'mdy',
  }
  let institution: string | undefined
  // Distinctive column combinations only. In particular, a plain Date/Description/Amount
  // export cannot tell us whether the issuer uses positive or negative purchases.
  if (
    has('date (utc)', 'amount') &&
    (has('source account') || has('bank description') || has('status', 'description'))
  ) {
    institution = 'Mercury'
    mapping.date = keys.indexOf('date (utc)')
  } else if (has('details', 'posting date', 'description', 'amount', 'type')) institution = 'Chase'
  else if (has('transaction date', 'post date', 'description', 'category', 'type', 'amount'))
    institution = 'Chase'
  else if (has('date', 'description', 'amount', 'running bal')) institution = 'Bank of America'
  else if (has('posted date', 'reference number', 'payee', 'amount')) {
    institution = 'Bank of America'
    mapping.id = keys.indexOf('reference number')
  } else if (classic || has('date', 'description', 'amount', 'check #', 'status'))
    institution = 'Wells Fargo'
  else if (
    has('date', 'description', 'amount') &&
    (has('card member', 'account #') || has('extended details', 'appears on your statement as'))
  ) {
    institution = 'American Express'
    mapping.mode = 'reverse'
    mapping.id = keys.indexOf('reference')
  } else if (has('trans date', 'post date', 'description', 'amount', 'category') && !has('type')) {
    institution = 'Discover'
    mapping.mode = 'reverse'
  } else if (has('transaction date', 'posted date', 'card no', 'debit', 'credit'))
    institution = 'Capital One'
  else if (
    has('transaction description', 'transaction date', 'transaction type', 'transaction amount')
  ) {
    institution = 'Capital One 360'
    mapping.mode = 'direction'
  } else if (has('status', 'date', 'description', 'debit', 'credit')) institution = 'Citi'
  else if (has('date', 'transaction', 'name', 'memo', 'amount')) {
    institution = 'U.S. Bank'
    mapping.description = keys.indexOf('name')
  } else if (has('date', 'description', 'withdrawals', 'deposits', 'balance')) institution = 'PNC'
  else if (has('bank rtn', 'account number', 'transaction type', 'debit', 'credit'))
    institution = 'TD Bank'
  else if (has('description', 'original description', 'category', 'amount', 'status'))
    institution = 'USAA'
  else if (has('check/serial #', 'daily posted balance', 'posted date')) institution = 'Truist'
  else if (
    has('date', 'description', 'running balance') &&
    (has('withdrawal', 'deposit') || has('debits', 'credits'))
  )
    institution = 'Charles Schwab'
  return {
    keys,
    mapping,
    institution,
    account: column(['source account', 'account number']),
    status: column(['status', 'transaction status']),
    currency: column(['account currency', 'currency']),
    fallback: column(['bank description', 'original description', 'memo']),
    note:
      institution === 'Mercury'
        ? keys.indexOf('note')
        : institution === 'Chase'
          ? keys.indexOf('memo')
          : -1,
    type: keys.indexOf('type'),
    summary: has('date', 'amount', 'description', 'running bal'),
  }
}

export function bankCents(value: string) {
  // Some exports use four decimal places. Never round sub-cent amounts.
  return cents(value.replace(/(\.\d\d)0+(?=\)?$)/, '$1').replace(/^\$\s*-/, '-$'))
}
export function dateOf(input: string, format: Mapping['format']) {
  const m =
    /^(\d{1,4})[-/.](\d{1,2})[-/.](\d{1,4})(?:[T ](?:[01]?\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:\.\d+)?)?(?:Z|[+-]\d\d:?\d\d| UTC| [AP]M)?)?$/i.exec(
      input,
    )
  if (!m) return ''
  const [, a, b, c] = m
  const [y, mo, d] = a.length === 4 ? [a, b, c] : format === 'dmy' ? [c, b, a] : [c, a, b]
  return [(y.length === 2 ? '20' : '') + y, mo.padStart(2, '0'), d.padStart(2, '0')].join('-')
}

type Row = { record: string[]; line: number }
function delimiterOf(csv: string) {
  const lines = csv.split('\n', 24).filter((l) => l.trim())
  const explicit = /^sep=([,;\t])$/i.exec(lines[0] || '')
  if (explicit) return explicit[1]
  // Ignore punctuation inside quoted fields and single-cell titles.
  for (const line of lines) {
    const plain = line.replace(/"(?:[^"]|"")*"/g, '')
    const delimiters = [',', ';', '\t'].sort((a, b) => plain.split(b).length - plain.split(a).length)
    if (plain.includes(delimiters[0])) return delimiters[0]
  }
  return ','
}
function readRows(csv: string): Row[] {
  const rows: Row[] = []
  try {
    parse(csv, {
      skip_empty_lines: true,
      trim: true,
      delimiter: delimiterOf(csv),
      relax_column_count: true,
      max_record_size: 50000,
      on_record(record: string[], info: { lines: number }) {
        check(rows.length < 10025, 'size')
        check(record.length <= 101, 'badCsv')
        const line = info.lines - record.reduce((n, v) => n + v.split('\n').length - 1, 0)
        rows.push({ record, line })
        return null
      },
    })
  } catch (error) {
    if (error instanceof Error && error.message === 'size') throw error
    check(false, 'badCsv')
  }
  return rows
}

export function readStatement(csv: string) {
  const rows = readRows(csv)
  const skipped: Preview['skipped'] = []
  const totals = new Map<string, { line: number; amount: number }>()
  const skip = (r: Row, reason: Preview['skipped'][number]['reason']) =>
    skipped.push({ line: r.line, reason })
  if (/^sep=[,;\t]$/i.test(csv.split('\n', 1)[0])) skip(rows.shift()!, 'summary')
  check(rows.length, 'size')
  // Only step past identifiable report metadata. An arbitrary first transaction
  // must never disappear because a header happened to occur later in the file.
  const headerIndex = rows.slice(0, 24).findIndex((r) => {
    const p = profile(r.record)
    return (
      p.mapping.date >= 0 &&
      p.mapping.description >= 0 &&
      (p.mapping.amount >= 0 || p.mapping.mode === 'split')
    )
  })
  if (headerIndex > 0) {
    const top = rows.slice(0, headerIndex)
    const header = profile(rows[headerIndex].record)
    for (const r of top) {
      const title = normalize(r.record[0])
      if (
        header.summary &&
        /^(beginning balance as of |ending balance as of |total credits$|total debits$)/.test(title)
      ) {
        const amount = bankCents(r.record.filter(Boolean).at(-1)!)
        check(amount !== null, 'badCsv')
        totals.set(title.split(' as of ')[0], { line: r.line, amount })
      } else if (
        header.summary &&
        title === 'description' &&
        r.record.some((v) => heading(v) === 'summary amt')
      ) {
        // Bank of America's summary table has its own column headings.
      } else {
        check(
          (r.record.filter(Boolean).length === 1 && !dateOf(title, 'mdy')) ||
            (header.institution === 'Charles Schwab' &&
              /^(account|from|to|date range|transactions)\b/.test(title)),
          'badCsv',
        )
      }
      skip(r, 'summary')
    }
    rows.splice(0, headerIndex)
  }
  const first = rows[0].record
  const classic =
    first.length >= 5 &&
    first.slice(5).every((v) => !v) &&
    first[2] === '*' &&
    heading(first[0]) !== 'date'
  const headerless = classic || first.some((v) => !!dateOf(v.trim(), 'mdy'))
  const headers = classic
    ? ['Date', 'Amount', '*', 'Check #', 'Description']
    : headerless
      ? first.map((_, i) => 'Column ' + (i + 1))
      : rows.shift()!.record
  while (headers.at(-1) === '') headers.pop()
  check(headers.length > 1 && headers.length <= 100, 'badCsv')
  const bank = profile(headers, classic)
  const records: Row[] = []
  for (const row of rows) {
    const r = row.record
    while (r.length > headers.length && r.at(-1) === '') r.pop()
    if (!headerless && r.length === headers.length && r.every((v, i) => heading(v) === bank.keys[i])) {
      skip(row, 'repeat')
      continue
    }
    if (
      bank.summary &&
      r.length === headers.length &&
      !r[bank.mapping.amount] &&
      /^(?:beginning|ending) balance(?: as of .*)?$/i.test(r[bank.mapping.description])
    ) {
      skip(row, 'balance')
      continue
    }
    records.push(row)
  }
  check((records.length || skipped.length) && records.length <= 10000, 'size')
  return { headers, records, bank, headerless, skipped, totals }
}
