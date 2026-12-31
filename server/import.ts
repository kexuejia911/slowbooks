import type { Category, Column, Mapping, Rule, Fingerprint, Preview } from '../shared/model.ts'
import { parse } from 'csv-parse/sync'
import { validDate, cents, categoryKeys, categories } from '../shared/ledger.ts'
import { createHash } from 'node:crypto'
export function check(ok: unknown, code = 'invalid'): asserts ok {
  if (!ok) throw Object.assign(new Error(code), { code, status: 400 })
}
const hash = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex')
const normalize = (s: string) => s.trim().toLowerCase().replace(/\s+/g, ' ')
const fields = {
  date: [
    'posting date',
    'posted date',
    'post date',
    'date posted',
    '入账日期',
    'transaction date',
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
    'memo',
    '交易摘要',
    '摘要',
    '描述',
    '交易对方',
  ],
  amount: ['amount', 'transaction amount', 'amount (usd)', '金额', '交易金额', '金额(美元)'],
  debit: ['debit', 'debit amount', 'withdrawal', 'withdrawals', 'money out', '支出', '支出金额'],
  credit: ['credit', 'credit amount', 'deposit', 'deposits', 'money in', '收入', '收入金额'],
  category: ['category', 'transaction category', '分类', '交易分类', '交易类别'],
  id: ['transaction id', 'fitid', '交易流水号', '交易编号'],
}
function detect(headers: string[]): Mapping {
  const keys = headers.map(normalize)
  const mapping = {} as Record<Column, number>
  for (const [field, names] of Object.entries(fields)) {
    mapping[field as Column] = names.map((n) => keys.indexOf(n)).find((i) => i >= 0) ?? -1
  }
  return {
    ...mapping,
    mode: mapping.amount < 0 && (mapping.credit >= 0 || mapping.debit >= 0) ? 'split' : 'normal',
    format: 'mdy',
  }
}
function dateOf(input: string, format: Mapping['format']) {
  const m = /^(\d{1,4})[-/.](\d{1,2})[-/.](\d{1,4})(?:[T ]\d\d?:\d\d(?::\d\d)?)?$/.exec(input)
  if (!m) return ''
  let [, a, b, c] = m
  let [y, mo, d] = a.length === 4 ? [a, b, c] : format === 'dmy' ? [c, b, a] : [c, a, b]
  if (y.length === 2) y = '20' + y
  return [y, mo.padStart(2, '0'), d.padStart(2, '0')].join('-')
}
const fileCategories = new Map<string, Category>([
  ['food & drink', 'meals'],
  ['restaurants', 'meals'],
  ['travel & transportation', 'travel'],
  ['office & shipping', 'supplies'],
  ['fees & adjustments', 'fees'],
  ['bank charges', 'fees'],
  ['advertising & marketing', 'ads'],
  ['credit card payment', 'transfer'],
  ['card payment', 'transfer'],
  ['transfer', 'transfer'],
  ['转账', 'transfer'],
  ['信用卡还款', 'transfer'],
  ['软件', 'software'],
  ['办公', 'supplies'],
  ['差旅', 'travel'],
  ['手续费', 'fees'],
  ['服务收入', 'sales'],
])
for (const key of categoryKeys) {
  for (const name of [key, categories[key][0], categories[key][1]])
    fileCategories.set(normalize(name), key)
}
const guesses: [Category, RegExp][] = [
  [
    'transfer',
    /credit card payment|payment (?:received )?(?:- )?thank you|amex epayment|chase credit crd (?:autopay|epay)|autopay payment|payment to .*card|信用卡还款/i,
  ],
  ['interest', /interest earned|interest paid to you/i],
  [
    'software',
    /github|adobe|figma|notion|openai|dropbox|vercel|amazon web services|google workspace|slack|zoom\.us|microsoft 365|digitalocean/i,
  ],
  ['ads', /google ads|facebook ads|meta ads|linkedin ads/i],
  ['supplies', /staples|office depot|office max/i],
  ['travel', /\buber\b(?!\s*eats)|lyft|airbnb|airlines|marriott|hilton/i],
  ['meals', /starbucks|uber eats|doordash|restaurant/i],
  ['fees', /maintenance fee|bank fee|wire fee|monthly service fee/i],
  ['sales', /stripe (?:payout|transfer)|square (?:payout|deposit)|sales receipt/i],
]
export function classify(description: string, rules: Rule[], fileCategory = ''): Category {
  const key = normalize(description)
  const custom = rules.find((r) => key.includes(r.keyword))
  if (custom) return custom.category
  const guess = guesses.find(([, re]) => re.test(description))?.[0]
  if (guess === 'transfer') return guess
  return fileCategories.get(normalize(fileCategory)) ?? guess ?? 'pending'
}
export function preview(
  csv: string,
  account: { schema: string | null; mapping: string | null },
  mapping: Mapping | null | undefined,
  existing: Fingerprint[],
  rules: Rule[],
  locked: string,
): Preview {
  check(
    typeof csv === 'string' && csv.length <= 5000000 && !csv.includes('\0') && !csv.includes('�'),
    'badCsv',
  )
  let records: string[][]
  try {
    const head = csv.split(/\r?\n/, 1)[0]
    const delimiter = [',', ';', '\t'].sort((a, b) => head.split(b).length - head.split(a).length)[0]
    records = parse(csv, {
      bom: true,
      skip_empty_lines: true,
      trim: true,
      delimiter,
      relax_column_count: true,
      max_record_size: 50000,
    })
  } catch {
    check(false, 'badCsv')
  }
  check(records.length > 1 && records.length <= 10001, 'size')
  const headers = records.shift()!
  // Some bank exporters append an extra, empty cell to each data row.
  for (const row of records) if (row.length === headers.length + 1 && row.at(-1) === '') row.pop()
  check(headers.length > 1 && headers.length <= 100, 'badCsv')
  const schema = hash(headers)
  const m: Mapping =
    mapping ??
    (account.schema === schema && account.mapping ? JSON.parse(account.mapping) : detect(headers))
  const results: Preview = {
    headers,
    schema,
    mapping: m,
    rows: [],
    errors: [],
    source: hash(
      csv
        .replace(/^\uFEFF/, '')
        .replaceAll('\r\n', '\n')
        .trim(),
    ),
  }
  check(['normal', 'reverse', 'split'].includes(m.mode) && ['dmy', 'mdy'].includes(m.format))
  const columns: Column[] = [
    'date',
    'description',
    ...(m.mode === 'split' ? (['debit', 'credit'] as const) : (['amount'] as const)),
    'id',
    'category',
  ]
  const used = columns.filter((key) => m[key] !== -1).map((key) => m[key])
  if (
    !used.every((n) => Number.isInteger(n) && n >= 0 && n < headers.length) ||
    new Set(used).size !== used.length ||
    m.date < 0 ||
    m.description < 0 ||
    (m.mode === 'split' ? m.debit < 0 && m.credit < 0 : m.amount < 0)
  ) {
    results.incomplete = true
    return results
  }
  const seen = new Map(existing.map((row) => [row.fingerprint, row]))
  const occurrences = new Map<string, number>()
  for (const [index, record] of records.entries()) {
    const get = (key: Column) => record[m[key]]?.trim() || ''
    const date = dateOf(get('date'), m.format),
      description = get('description')
    let amount
    if (m.mode === 'split') {
      const debit = cents(get('debit') || '0'),
        credit = cents(get('credit') || '0')
      if (debit !== null && credit !== null && !(debit && credit))
        amount = Math.abs(credit) - Math.abs(debit)
    } else {
      const value = cents(get('amount'))
      if (value !== null) amount = value * (m.mode === 'reverse' ? -1 : 1)
    }
    const line = index + 2
    let error: Preview['errors'][number]['error'] | undefined
    if (record.length !== headers.length) error = 'columns'
    else if (!validDate(date)) error = 'date'
    else if (!description || description.length > 500) error = 'description'
    else if (!amount) error = 'amount'
    if (error) {
      results.errors.push({ line, error })
      continue
    }
    check(amount)
    const key = hash([date, normalize(description), amount])
    const n = (occurrences.get(key) || 0) + 1
    occurrences.set(key, n)
    const fingerprint = get('id') ? 'id:' + hash(get('id')) : key + ':' + n
    const prior = seen.get(fingerprint)
    if (
      prior &&
      (prior.date !== date ||
        prior.amount !== amount ||
        normalize(prior.description) !== normalize(description))
    ) {
      results.errors.push({ line, error: 'conflict' })
      continue
    }
    if (!prior && date.slice(0, 7) <= locked) {
      results.errors.push({ line, error: 'locked' })
      continue
    }
    const row = {
      line,
      date,
      description,
      amount,
      category: classify(description, rules, get('category')),
      fingerprint,
      duplicate: !!prior,
    }
    results.rows.push(row)
    seen.set(fingerprint, row)
  }
  return results
}
