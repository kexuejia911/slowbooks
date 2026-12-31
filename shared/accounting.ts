import type { Account, Book, Category } from './model.ts'
import { categories, categoryKeys, kindOf, type Kind } from './ledger.ts'

export type Name = readonly [string, string]
export interface Subject {
  code: string
  name: Name
  kind: Kind
}
export const kindNames: Record<Kind, Name> = {
  asset: ['资产', 'Assets'],
  liability: ['负债', 'Liabilities'],
  equity: ['所有者权益', 'Equity'],
  income: ['收入', 'Income'],
  expense: ['费用', 'Expenses'],
}
// Stable account numbers. Every category must have an explicit posting rule.
export const offsets: Record<Category | 'opening', string> = {
  opening: '3000',
  pending: '1900',
  transfer: '1800',
  owner: '3100',
  personal: '3200',
  equipment: '1500',
  loan: '2100',
  sales: '4000',
  interest: '4100',
  otherIn: '4900',
  cost: '5000',
  software: '6100',
  ads: '6110',
  supplies: '6120',
  travel: '6130',
  meals: '6140',
  fees: '6150',
  rent: '6160',
  utilities: '6170',
  insurance: '6180',
  professional: '6190',
  contractor: '6200',
  other: '6900',
}
export const fundCode = (a: Pick<Account, 'id' | 'type'>) =>
  (a.type === 'bank' ? '1000-' : '2000-') + a.id
const overrideNames: Partial<Record<Category, Name>> = {
  pending: ['待分类暂记', 'Suspense'],
  transfer: ['转账清算', 'Transfer clearing'],
  personal: ['业主个人消费', 'Personal draws'],
  owner: ['业主出资与提款', 'Owner capital & draws'],
}
function subject(code: string, name: Name): Subject {
  return { code, name, kind: kindOf(code) }
}
export function chart(accounts: Account[]) {
  return [
    ...accounts.map((a) => subject(fundCode(a), [a.name, a.name])),
    ...categoryKeys.map((k) =>
      subject(offsets[k], overrideNames[k] ?? [categories[k][0], categories[k][1]]),
    ),
    subject('3000', ['期初权益', 'Opening equity']),
    subject('3300', ['以前年度留存收益', 'Retained earnings']),
  ].sort((a, b) => a.code.localeCompare(b.code))
}
export function sides(fund: string, category: Category | 'opening', amount: number) {
  const offset = offsets[category]
  return amount > 0 ? { debit: fund, credit: offset } : { debit: offset, credit: fund }
}
export interface JournalItem {
  id: number
  date: string
  description: string
  note: string
  debit: string
  credit: string
  cents: number
  opening: boolean
}
export interface Trial extends Subject {
  opening: number
  debits: number
  credits: number
  ending: number
}
export interface StatementRow extends Subject {
  value: number
}
export const debitOf = (value: number) => Math.max(0, value)
export const creditOf = (value: number) => Math.max(0, -value)
export const normal = (kind: Kind, value: number) =>
  ['asset', 'expense'].includes(kind) ? value : -value

// All internal net balances are debit-positive. Only presentation changes the normal sign.
// Close prior revenue/expenses into retained earnings at the reporting boundary.
export function financials(book: Book, year: string) {
  const accounts = chart(book.accounts)
  const trial = accounts.map<Trial>((s) => ({ ...s, opening: 0, debits: 0, credits: 0, ending: 0 }))
  const byCode = new Map(trial.map((r) => [r.code, r]))
  const journal: JournalItem[] = []
  const lines: Array<{
    item: JournalItem
    code: string
    other: string
    amount: number
    balance: number
  }> = []
  const start = year + '-01-01',
    end = year + '-12-31'
  const carry = (code: string, amount: number) => {
    const row = byCode.get(code)!
    const target = row.kind === 'income' || row.kind === 'expense' ? byCode.get('3300')! : row
    target.opening += amount
  }
  // Opening balances are undated and precede the first calendar period in this book.
  const firstYear = book.entries.at(-1)?.date.slice(0, 4)
  for (const o of book.openings) {
    carry(o.debit, o.cents)
    carry(o.credit, -o.cents)
    if (!firstYear || firstYear === year)
      journal.push({ ...o, date: '', description: '', note: '', opening: true })
  }
  for (const tx of book.entries) {
    if (tx.date > end) continue
    const cents = Math.abs(tx.amount)
    if (tx.date < start) {
      carry(tx.debit, cents)
      carry(tx.credit, -cents)
      continue
    }
    journal.push({
      id: tx.id,
      date: tx.date,
      description: tx.description,
      note: tx.note,
      debit: tx.debit,
      credit: tx.credit,
      cents,
      opening: false,
    })
  }
  journal.sort((a, b) => a.date.localeCompare(b.date) || a.id - b.id)
  for (const r of trial) r.ending = r.opening
  for (const item of journal) {
    if (item.opening) continue
    const { debit, credit, cents } = item
    const dr = byCode.get(debit)!,
      cr = byCode.get(credit)!
    dr.debits += cents
    cr.credits += cents
    dr.ending += cents
    cr.ending -= cents
    lines.push(
      { item, code: debit, other: credit, amount: cents, balance: dr.ending },
      { item, code: credit, other: debit, amount: -cents, balance: cr.ending },
    )
  }
  const statement: StatementRow[] = []
  let profit = 0,
    assets = 0,
    liabilities = 0,
    equity = 0
  for (const r of trial) {
    if (r.kind === 'expense' || r.kind === 'income') {
      profit -= r.ending
      continue
    }
    if (!r.ending) continue
    // A credit balance in a temporary clearing account is an outstanding liability.
    const kind = (r.code === '1800' || r.code === '1900') && r.ending < 0 ? 'liability' : r.kind
    const value = normal(kind, r.ending)
    statement.push({ code: r.code, kind, name: r.name, value })
    if (kind === 'asset') assets += value
    if (kind === 'liability') liabilities += value
    if (kind === 'equity') equity += value
  }
  statement.push({
    code: '3400',
    kind: 'equity',
    name: ['本年净利润', 'Current year earnings'],
    value: profit,
  })
  equity += profit
  const debit = trial.reduce((s, r) => s + debitOf(r.ending), 0)
  const credit = trial.reduce((s, r) => s + creditOf(r.ending), 0)
  if (debit !== credit || assets !== liabilities + equity) throw Error('Unbalanced ledger')
  return { trial, byCode, statement, journal, lines, profit, assets, liabilities, equity, debit, credit }
}
export type Financials = ReturnType<typeof financials>
