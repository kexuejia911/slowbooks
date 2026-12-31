import type { Book, Entry } from './model.ts'
import { movements } from './accounting.ts'
import { categories } from './ledger.ts'

export function compatible(a: Entry, b: Entry) {
  return (
    a.category === 'transfer' &&
    b.category === 'transfer' &&
    a.account !== b.account &&
    a.amount === -b.amount &&
    Math.abs(Date.parse(a.date) - Date.parse(b.date)) <= 5 * 86400000
  )
}

// Match only mutually unique candidates. Equal amounts alone never change a category.
export function matchTransfers(entries: Entry[]) {
  const groups = new Map<number, Entry[]>()
  for (const r of entries) {
    if (r.category !== 'transfer' || r.mate) continue
    const group = groups.get(r.amount) ?? []
    group.push(r)
    groups.set(r.amount, group)
  }
  const candidates = new Map<number, Entry>()
  for (const group of groups.values())
    for (const row of group) {
      let match: Entry | undefined
      for (const other of groups.get(-row.amount) ?? []) {
        if (!compatible(row, other)) continue
        if (match) {
          match = undefined
          break
        }
        match = other
      }
      if (match) candidates.set(row.id, match)
    }
  for (const [id, other] of candidates) if (candidates.get(other.id)?.id === id) other.mate = id
}

export function review(book: Book, year: string) {
  const entries = book.entries.filter((r) => r.date.startsWith(year))
  const pending = book.entries.filter((r) => r.date.slice(0, 4) <= year && r.category === 'pending')
  const unmatched = entries.filter((r) => r.category === 'transfer' && !r.mate)
  const missing = entries.filter(
    (r) =>
      !r.receipts?.length &&
      (r.parts ?? [r]).some(
        (p) => p.amount < 0 && (categories[p.category][2] === 'expense' || p.category === 'equipment'),
      ),
  )
  const equipment = book.entries.filter(
    (r) => r.date.slice(0, 4) <= year && r.category === 'equipment' && r.amount < 0,
  )
  const unregistered = equipment.filter((r) => !r.asset)
  const statements: string[] = []
  for (const a of book.accounts) {
    for (let i = 1; i <= 12; i++) {
      const month = year + '-' + String(i).padStart(2, '0')
      if (month < a.start.slice(0, 7) || month > book.asOf.slice(0, 7)) continue
      if (!book.checks.some((c) => c.account === a.id && c.month === month))
        statements.push(a.name + ' · ' + month)
    }
  }
  const charges = new Map<number, { annual: number; total: number }>()
  for (const r of movements(book)) {
    if (r.category !== 'depreciation' || r.date.slice(0, 4) > year) continue
    const charge = charges.get(r.id) ?? { annual: 0, total: 0 }
    charge.total -= r.amount
    if (r.date.startsWith(year)) charge.annual -= r.amount
    charges.set(r.id, charge)
  }
  const assets = equipment.map((row) => {
    const { annual, total } = charges.get(row.id) ?? { annual: 0, total: 0 }
    return { row, annual, total, net: -row.amount - total }
  })
  return { pending, unmatched, missing, unregistered, statements, assets }
}
