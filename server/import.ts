import type { Category, Column, Mapping, Rule, Fingerprint, Preview } from '../shared/model.ts'
import { validDate, categoryKeys, categories } from '../shared/ledger.ts'
import { createHash } from 'node:crypto'
import { check, dateOf, readStatement, bankCents, normalize } from './banks.ts'
export { check }
const hash = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex')
const fileCategories = new Map<string, Category>([
  ['food & drink', 'meals'],
  ['restaurants', 'meals'],
  ['restaurant-restaurant', 'meals'],
  ['restaurants & bars', 'meals'],
  ['software & subscriptions', 'software'],
  ['office supplies & equipment', 'supplies'],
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
    /credit card payment|payment (?:received )?(?:- )?thank you|amex epayment|chase credit crd (?:autopay|epay)|autopay payment|capital one (?:mobile |online |autopay )?(?:pymt|payment)|payment to .*card|信用卡还款/i,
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
export function savedMapping(p: Preview) {
  return JSON.stringify({
    columns: p.mapping,
    sourceHash: p.sourceAccount ? hash(p.sourceAccount) : undefined,
  })
}
const contentKey = (r: Pick<Fingerprint, 'date' | 'description' | 'amount'>) =>
  hash([r.date, normalize(r.description), r.amount])

// Reserve exact IDs across the entire file before consuming any fallback matches.
// A stored transaction can cover at most one occurrence, even when ID coverage changes.
function matchExisting(
  rows: Preview['rows'],
  existing: Fingerprint[],
  locked: string,
  errors: Preview['errors'],
) {
  const reserved = new Set(rows.filter((r) => r.duplicate).map((r) => r.fingerprint))
  const groups = new Map<string, { plain: number; identified: number; next: number }>()
  const group = (k: string) => {
    let g = groups.get(k)
    if (!g) {
      g = { plain: 0, identified: 0, next: 1 }
      groups.set(k, g)
    }
    return g
  }
  for (const old of existing) {
    if (reserved.has(old.fingerprint)) continue
    const g = group(contentKey(old))
    if (old.fingerprint.startsWith('id:')) g.identified++
    else {
      g.plain++
      g.next = Math.max(g.next, Number(old.fingerprint.split(':')[1]) + 1)
    }
  }
  // New stable IDs can only cover unidentified rows. Different IDs stay distinct.
  for (const row of rows) {
    if (row.duplicate || !row.fingerprint.startsWith('id:')) continue
    const g = group(contentKey(row))
    if (g.plain) {
      g.plain--
      row.duplicate = true
      row.matchedByContent = true
    }
  }
  for (const row of rows) {
    if (!row.fingerprint) {
      const k = contentKey(row),
        g = group(k)
      if (g.plain) {
        g.plain--
        row.duplicate = true
      } else if (g.identified) {
        g.identified--
        row.duplicate = true
        row.matchedByContent = true
      }
      row.fingerprint = k + ':' + g.next++
    }
    if (!row.duplicate && row.date.slice(0, 7) <= locked)
      errors.push({ line: row.line, error: 'locked' })
  }
}
export function preview(
  csv: string,
  account: { schema: string | null; mapping: string | null },
  mapping: Mapping | null | undefined,
  existing: Fingerprint[],
  rules: Rule[],
  locked: string,
  requestedSource?: string,
): Preview {
  check(
    typeof csv === 'string' && csv.length <= 5000000 && !csv.includes('\0') && !csv.includes('�'),
    'badCsv',
  )
  const text = csv.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n')
  const { bank, headers, records, headerless, skipped, totals } = readStatement(text)
  const schema = hash(headers)
  const saved = account.schema === schema && account.mapping ? JSON.parse(account.mapping) : undefined
  const m: Mapping = mapping ?? saved?.columns ?? bank.mapping
  const sourceOf = (record: string[]) => record[bank.account]?.trim() || ''
  const sourceAccounts =
    bank.account < 0 ? [] : [...new Set(records.map((r) => sourceOf(r.record)).filter(Boolean))]
  check(sourceAccounts.length <= 100 && sourceAccounts.every((a) => a.length <= 255), 'badCsv')
  check(requestedSource === undefined || sourceAccounts.includes(requestedSource), 'badCsv')
  const sourceAccount =
    requestedSource ??
    (sourceAccounts.length === 1
      ? sourceAccounts[0]
      : sourceAccounts.find((name) => saved?.sourceHash === hash(name)))
  const results: Preview = {
    headers,
    schema,
    mapping: m,
    rows: [],
    errors: [],
    source: hash(text.trim()),
    headerless,
    skipped,
    institution: bank.institution,
    sourceAccounts,
    sourceAccount,
  }
  if (sourceAccounts.length > 1 && !sourceAccount) return results
  check(
    ['normal', 'reverse', 'split', 'direction'].includes(m.mode) && ['dmy', 'mdy'].includes(m.format),
  )
  const columns: Column[] = [
    'date',
    'description',
    ...(m.mode === 'split' ? (['debit', 'credit'] as const) : (['amount'] as const)),
    ...(m.mode === 'direction' ? (['direction'] as const) : []),
    'id',
    'category',
  ]
  const used = columns.filter((key) => m[key] !== -1).map((key) => m[key])
  if (
    !used.every((n) => Number.isInteger(n) && n >= 0 && n < headers.length) ||
    new Set(used).size !== used.length ||
    m.date < 0 ||
    m.description < 0 ||
    (m.mode === 'direction' && m.direction < 0) ||
    (m.mode === 'split' ? m.debit < 0 && m.credit < 0 : m.amount < 0)
  ) {
    results.incomplete = true
    return results
  }
  const seen = new Map(existing.map((row) => [row.fingerprint, row]))
  let incoming = 0,
    outgoing = 0
  for (const { line, record } of records) {
    if (record.length !== headers.length) {
      results.errors.push({ line, error: 'columns' })
      continue
    }
    if (bank.account >= 0) {
      const from = sourceOf(record)
      if (!from && (sourceAccounts.length || bank.institution === 'Mercury')) {
        results.errors.push({ line, error: 'sourceAccount' })
        continue
      }
      if (from !== sourceAccount && sourceAccount) continue
    }
    if (bank.status >= 0) {
      const status = normalize(record[bank.status])
      if (
        [
          'pending',
          'pending approval',
          'processing',
          'scheduled',
          'in progress',
          'authorized',
          'pendingapproval',
        ].includes(status)
      ) {
        skipped.push({ line, reason: 'pending' })
        continue
      }
      if (
        ['failed', 'cancelled', 'canceled', 'declined', 'blocked', 'voided', 'rejected'].includes(status)
      ) {
        skipped.push({ line, reason: 'failed' })
        continue
      }
      if (
        ![
          'posted',
          'cleared',
          'sent',
          'received',
          'settled',
          'completed',
          'complete',
          'success',
          'successful',
          'paid',
          'processed',
          'booked',
        ].includes(status)
      ) {
        results.errors.push({ line, error: 'status' })
        continue
      }
    }
    const currency = record[bank.currency]?.trim()
    if (currency && currency.toUpperCase() !== 'USD') {
      results.errors.push({ line, error: 'currency' })
      continue
    }
    const get = (key: Column) => record[m[key]]?.trim() || ''
    const rawDate = get('date')
    const date = dateOf(
      bank.institution === 'Charles Schwab'
        ? rawDate.replace(/ as of \d{1,2}\/\d{1,2}\/\d{4}$/i, '')
        : rawDate,
      m.format,
    )
    const note = record[bank.note]?.trim() || ''
    const extra = record[bank.fallback]?.trim() || ''
    const description = get('description') || (m.description === bank.mapping.description ? extra : '')
    let amount
    if (m.mode === 'split') {
      const debit = bankCents(get('debit') || '0'),
        credit = bankCents(get('credit') || '0')
      if (debit !== null && credit !== null && !(debit && credit))
        amount = Math.abs(credit) - Math.abs(debit)
    } else {
      const value = bankCents(get('amount'))
      if (m.mode === 'direction') {
        const side = normalize(get('direction'))
        const sign = ['debit', 'dr', 'withdrawal', '支出'].includes(side)
          ? -1
          : ['credit', 'cr', 'deposit', '收入'].includes(side)
            ? 1
            : 0
        if (!sign || (sign === 1 && value !== null && value < 0)) {
          results.errors.push({ line, error: 'direction' })
          continue
        }
        if (value !== null) amount = Math.abs(value) * sign
      } else if (value !== null) amount = value * (m.mode === 'reverse' ? -1 : 1)
    }
    let error: Preview['errors'][number]['error'] | undefined
    if (headerless && bank.institution === 'Wells Fargo' && record[2] !== '*') error = 'columns'
    else if (!validDate(date)) error = 'date'
    else if (!description || description.length > 500) error = 'description'
    else if (note.length > 500) error = 'note'
    else if (!amount) error = 'amount'
    if (error) {
      results.errors.push({ line, error })
      continue
    }
    check(amount)
    if (amount > 0) incoming += amount
    else outgoing += amount
    const id = get('id')
    const fingerprint = id && !/^(?:n\/?a|null|-+)$/i.test(id) ? 'id:' + hash(id) : ''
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
    const cardPayment =
      (bank.institution === 'Chase' && normalize(record[bank.type] || '') === 'payment' && amount > 0) ||
      (bank.institution === 'Mercury' && /\bIO AUTOPAY\b/i.test(extra))
    const row = {
      line,
      date,
      description,
      note,
      amount,
      category: classify(description, rules, cardPayment ? 'credit card payment' : get('category')),
      fingerprint,
      duplicate: !!prior,
    }
    results.rows.push(row)
    if (fingerprint) seen.set(fingerprint, row)
  }
  matchExisting(results.rows, existing, locked, results.errors)
  if (!results.errors.length && totals.size) {
    const credits = totals.get('total credits'),
      debits = totals.get('total debits')
    const opening = totals.get('beginning balance'),
      ending = totals.get('ending balance')
    if (credits && credits.amount !== incoming)
      results.errors.push({ line: credits.line, error: 'totals' })
    if (debits && Math.abs(debits.amount) !== -outgoing)
      results.errors.push({ line: debits.line, error: 'totals' })
    if (opening && ending && ending.amount - opening.amount !== incoming + outgoing)
      results.errors.push({ line: ending.line, error: 'totals' })
  }
  return results
}
