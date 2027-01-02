import type { Account, Entry, Category, Part } from './model.ts'
// [中文, English, profit-and-loss group]. Amounts are always signed integer cents.
export const categories = {
  split: ['已拆分', 'Split', 'internal'],
  depreciation: ['账面折旧', 'Book depreciation', 'expense'],
  loanInterest: ['贷款利息', 'Loan interest', 'expense'],
  pending: ['待分类', 'Uncategorized', 'pending'],
  sales: ['销售与服务', 'Sales & services', 'income'],
  interest: ['利息收入', 'Interest earned', 'income'],
  otherIn: ['其他收入', 'Other income', 'income'],
  software: ['软件订阅', 'Software', 'expense'],
  ads: ['广告营销', 'Advertising', 'expense'],
  supplies: ['办公用品', 'Office supplies', 'expense'],
  travel: ['差旅交通', 'Travel', 'expense'],
  meals: ['商务餐饮', 'Meals', 'expense'],
  fees: ['银行与手续费', 'Bank fees', 'expense'],
  rent: ['租金', 'Rent', 'expense'],
  utilities: ['水电与通信', 'Utilities', 'expense'],
  insurance: ['保险', 'Insurance', 'expense'],
  professional: ['专业服务', 'Professional services', 'expense'],
  cost: ['销售成本', 'Cost of sales', 'expense'],
  contractor: ['外包劳务', 'Contractors', 'expense'],
  other: ['其他支出', 'Other expenses', 'expense'],
  transfer: ['转账与信用卡还款', 'Transfer / card payment', 'excluded'],
  owner: ['业主投入与提款', 'Owner contribution / draw', 'excluded'],
  personal: ['个人消费', 'Personal', 'excluded'],
  equipment: ['设备及其他资产', 'Equipment & other assets', 'excluded'],
  loan: ['借款与偿还本金', 'Loan principal', 'excluded'],
} as const
export const allKeys = Object.keys(categories) as Category[]
export const categoryKeys: Category[] = allKeys.filter((k) => k !== 'split' && k !== 'depreciation')
export const isCategory = (value: unknown): value is Category =>
  typeof value === 'string' && categoryKeys.includes(value as Category)
export const splitCategories = categoryKeys.filter(
  (k) => !['pending', 'transfer', 'equipment'].includes(k),
)
export const months = (year: string) =>
  Array.from({ length: 12 }, (_, i) => year + '-' + String(i + 1).padStart(2, '0'))
export const validDate = (s: unknown): s is string =>
  typeof s === 'string' &&
  /^\d{4}-\d\d-\d\d$/.test(s) &&
  Number.isFinite(Date.parse(s)) &&
  new Date(s).toISOString().startsWith(s) &&
  s >= '1900' &&
  s < '2200'
export const maxCents = 999999999999
export const validAmount = (value: number) => Number.isSafeInteger(value) && Math.abs(value) <= maxCents
export const validPart = (part: Part) =>
  !!part && splitCategories.includes(part.category) && validAmount(part.amount) && part.amount !== 0
export const decimal = (n: number) => (n / 100).toFixed(2)
export function cents(input: unknown) {
  let value = String(input ?? '')
    .trim()
    .replace(/−/g, '-')
  if (/^\(.*\)$/.test(value)) value = '-' + value.slice(1, -1).trim()
  const match = /^([+-]?)\s*\$?\s*(\d{1,3}(?:,\d{3})+|\d+|(?=\.\d))(?:\.(\d{1,2}))?$/.exec(value)
  if (!match) return null
  const n = Number(match[2].replaceAll(',', '')) * 100 + Number((match[3] || '').padEnd(2, '0'))
  return n <= maxCents ? n * (match[1] === '-' ? -1 : 1) : null
}
export type Kind = 'asset' | 'liability' | 'equity' | 'income' | 'expense'
export const kindOf = (code: string): Kind => {
  switch (code[0]) {
    case '1':
      return 'asset'
    case '2':
      return 'liability'
    case '3':
      return 'equity'
    case '4':
      return 'income'
    case '5':
    case '6':
      return 'expense'
    default:
      throw Error('Invalid ledger code')
  }
}
export function totals(rows: Entry[]) {
  let income = 0,
    expense = 0,
    pending = 0,
    excluded = 0
  const groups: Partial<Record<Category, number>> = {}
  for (const { category, amount, debit, credit } of rows) {
    if (category === 'split') continue
    const group = categories[category][2]
    groups[category] = (groups[category] || 0) + amount
    const value = Math.abs(amount)
    const dr = kindOf(debit),
      cr = kindOf(credit)
    if (dr === 'income') income -= value
    if (cr === 'income') income += value
    if (dr === 'expense') expense += value
    if (cr === 'expense') expense -= value
    if (group === 'pending') pending++
    if (group === 'excluded') excluded += amount
  }
  return { income, expense, profit: income - expense, pending, excluded, groups }
}

export function groupBy<T, K>(rows: T[], key: (row: T) => K) {
  const groups = new Map<K, T[]>()
  for (const row of rows) {
    const k = key(row)
    const group = groups.get(k)
    if (group) group.push(row)
    else groups.set(k, [row])
  }
  return groups
}

export function monthlyTotals(rows: Entry[], year: string) {
  const byMonth = groupBy(rows, (r) => r.date.slice(0, 7))
  return months(year).map((month) => {
    const entries = byMonth.get(month) ?? []
    return { month, rows: entries, ...totals(entries) }
  })
}

// A first statement can establish an earlier start on accounts with inferred dates.
export function statementBalance(
  account: Account,
  rows: Pick<Entry, 'account' | 'date' | 'amount'>[],
  month: string,
) {
  const effective =
    account.configured || account.start.slice(0, 7) <= month
      ? account
      : { ...account, start: month + '-01' }
  return balance(effective, rows, month)
}
export function balance(
  account: Account,
  rows: Pick<Entry, 'account' | 'date' | 'amount'>[],
  month: string,
) {
  if (month < account.start.slice(0, 7)) return { opening: 0, change: 0, closing: 0 }
  const factor = account.type === 'credit' ? -1 : 1
  let opening = account.opening,
    change = 0
  for (const row of rows) {
    if (row.account !== account.id) continue
    const when = row.date.slice(0, 7)
    if (when < month) opening += row.amount
    if (when === month) change += row.amount
  }
  return { opening: opening * factor, change: change * factor, closing: (opening + change) * factor }
}
