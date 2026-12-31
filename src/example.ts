import type { Entry, Category, Book } from '../shared/model.ts'
import { sides } from '../shared/accounting.ts'
// An illustrative, read-only book. It is never persisted or sent to the API.
export function example(year: string): Book {
  const entries: Entry[] = []
  const income = [6450, 8430, 7280, 10820, 9690, 12450, 10280, 13700, 11600, 15160, 13680, 17250]
  const costs = [3150, 3860, 2600, 4390, 3740, 5600, 3980, 6310, 4750, 6850, 5280, 7280]
  for (const y of [+year - 1, +year])
    for (let i = 0; i < 12; i++) {
      const month = y + '-' + String(i + 1).padStart(2, '0')
      const add = (day: number, description: string, value: number, category: Category, account = 2) =>
        entries.unshift({
          id: entries.length + 2,
          batch: null,
          ...sides(account === 1 ? '1000-1' : '2000-2', category, value),
          description,
          date: month + '-' + day,
          category,
          amount: Math.round(value * 100),
          account,
          note: '',
        })
      const gross = income[i] * (y === +year ? 1 : 0.82),
        cost = costs[i] * (y === +year ? 1 : 0.91)
      add(10, 'Bright Studio', gross - 3280, 'sales', 1)
      add(12, 'Meta Ads', -cost * 0.24, 'ads')
      add(15, 'WeWork', -cost * 0.16, 'rent', 1)
      add(16, 'Staples', -cost * 0.09, 'supplies')
      add(18, 'Marriott', -cost * 0.1, 'travel')
      add(19, 'Amazon Web Services', -cost * 0.34 + 52, 'software')
      add(20, 'Bank service fee', -cost * 0.07, 'fees', 1)
      add(23, 'Figma', -20, 'software')
      add(24, 'GitHub', -32, 'software')
      add(25, 'Stripe Payout', 3280, 'sales', 1)
      add(26, 'Uber', -46.8, 'travel')
      add(27, 'Adobe Creative Cloud', -59.99, 'software')
      add(28, 'Stripe Payout', 1840, 'sales', 1)
    }
  const start = String(+year - 1) + '-01-01'
  return {
    closed: [],
    asOf: year + '-12-31',
    name: 'Northstar LLC',
    revision: 0,
    openings: [{ id: 1, date: start, cents: 480000, debit: '1000-1', credit: '3000' }],
    entries,
    checks: [],
    rules: [],
    batches: [],
    accounts: [
      { id: 1, start, configured: start, name: 'Chase Checking', type: 'bank', opening: 480000 },
      { id: 2, start, configured: start, name: 'Amex Business', type: 'credit', opening: 0 },
    ],
  }
}
