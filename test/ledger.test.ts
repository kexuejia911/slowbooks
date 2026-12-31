import { financials } from '../shared/accounting.ts'
import { DatabaseSync } from 'node:sqlite'
import type { TestContext } from 'node:test'
import type { Requests, Actions, Category } from '../shared/model.ts'
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openBook } from '../server/book.ts'
import { cents, totals, balance } from '../shared/ledger.ts'
import { migrate } from '../tools/migrate.ts'
import { annualFiles } from '../src/reports.ts'
import { parse } from 'csv-parse/sync'
const bank = readFileSync('examples/bank.csv', 'utf8')
const card = readFileSync('examples/credit.csv', 'utf8')
function setup(t: TestContext, path = ':memory:') {
  const b = openBook(path, 'cloudflare')
  const run = <K extends keyof Requests>(action: K, params: Requests[K] & { revision?: number }) =>
    b.execute(action, { revision: b.state().revision, ...params })
  run('setup', { name: 'Example LLC' })
  run('account', { name: 'Bank', opening: 1000, type: 'bank' })
  run('account', { name: 'Credit', opening: 50000, type: 'credit' })
  if (path === ':memory:') t.after(() => b.db.close())
  return {
    b,
    run,
    load: (csv: string, account = 1, params: Partial<Actions['import']> = {}) =>
      run('import', { csv, filename: 'sample.csv', account, ...params }),
  }
}

test('cents and date validation reject lossy conversions', (t) => {
  assert.equal(cents('($1,234.56)'), -123456)
  assert.equal(cents('-.01'), -1)
  assert.equal(cents('0.1'), 10)
  for (const text of ['0x99', '12,00', '0.009', '1.23.3', '', '1e8', 'Infinity'])
    assert.equal(cents(text), null)
  const { run } = setup(t)
  const p = run('preview', {
    csv: 'Date,Description,Amount\n2/29/2025,x,1\n2024-02-29,x,(5.30)',
    account: 1,
  })
  assert.deepEqual(p.errors, [{ line: 2, error: 'date' }])
  assert.equal(p.rows[0].amount, -530)
})
test('transfer pairs and card refunds, profit, closing debt and monthly reconciliation', (t) => {
  const { run, load, b } = setup(t)
  load(bank)
  load(card, 2)
  const s = b.state()
  const profit = totals(s.entries)
  assert.equal(profit.income, 320000)
  assert.equal(profit.expense, 17199)
  assert.equal(profit.pending, 1)
  assert.equal(profit.excluded, 0)
  assert.equal(balance(s.accounts[0], s.entries, '2026-01').closing, 255800)
  assert.equal(balance(s.accounts[1], s.entries, '2026-01').closing, 13999)
  assert.equal(balance(s.accounts[1], s.entries, '2026-02').opening, 13999)
  assert.throws(() => run('reconcile', { account: 2, month: '2026-01', statement: 13998 }), /mismatch/)
  run('reconcile', { account: 2, month: '2026-01', statement: 13999 })
  assert.throws(() => run('account', { id: 2, name: 'card', type: 'credit', opening: 0 }), /locked/)
  assert.throws(() => run('undo', { id: 2 }), /locked/)
  assert.throws(() => load('Date,Description,Amount\n2025-12-31,X,-5', 2), /badCsv/)
  assert.throws(() => run('entry', { ...s.entries[0], amount: 33 }), /locked/)
  run('entry', { ...s.entries[0], note: 'tagged' })
  run('reconcile', { account: 2, month: '2026-02', statement: 13999 })
  assert.throws(() => run('reopen', { account: 2, month: '2026-01' }), /latest/)
  run('reopen', { account: 2, month: '2026-02' })
  run('reopen', { account: 2, month: '2026-01' })
  assert.equal(run('undo', { id: 2 }).entries.length, 4)
})
test('atomic imports, exact duplicates in a file, overlapping statements, stable IDs', (t) => {
  const { b, load, run } = setup(t)
  const same = 'Date,Description,Amount\n01/02/26,"A, B",1\n01/02/26,"A, B",1'
  assert.equal(load(same).entries.length, 2)
  assert.throws(() => load(same), /duplicates/)
  assert.equal(load(same + '\n01/02/26,"A, B",1').entries.length, 3)
  const s = b.state()
  assert.throws(() => load(bank + '\n03/01/2026,Error,1.111,b5'), /badCsv/)
  assert.throws(() => load(bank, 1, { overrides: { 3: 'bogus' as Category } }), /invalid/)
  assert.deepEqual(b.state(), s)
  load(bank)
  assert.throws(() => load(bank.replace('3,200', '2,500')), /badCsv/)
  assert.throws(() => run('rule', { revision: 1, keyword: 'a', category: 'sales' }), /stale/)
  assert.equal(b.state().entries.length, 7)
})
test('custom mapping, positive expenses, remembered format, rules and CSV injection', (t) => {
  const { b, run, load } = setup(t)
  const csv = 'When;Merchant;Value\r\n31/01/2025;=FAKE();15.65'
  const p = run('preview', { csv, account: 2 })
  assert.equal(p.incomplete, true)
  load(csv, 2, {
    mapping: { ...p.mapping, date: 0, description: 1, amount: 2, mode: 'reverse', format: 'dmy' },
  })
  assert.equal(b.state().entries[0].amount, -1565)
  const s = run('rule', { keyword: 'FAKE', category: 'ads' })
  assert.equal(s.entries[0].category, 'ads')
  assert.equal(run('preview', { csv, account: 2 }).rows[0].duplicate, true)
  const exports = annualFiles(s, '2025')
  const tx = parse(exports['Transactions.csv'], { bom: true, columns: true }) as Record<string, string>[]
  assert.equal(tx[0]['USD signed'], '-15.65')
  assert.equal(tx[0].Description, "'=FAKE()")
  const pnl = parse(exports['Profit-and-loss.csv'], { bom: true }) as string[][]
  assert.equal(pnl.find((r) => r[0] === 'profit')!.at(-2), '-15.65')
  assert.equal(parse(exports['Monthly-balances.csv'], { bom: true }).length, 25)
})
test('edition pinning and two-way offline migration preserve all rows and refuse overwrite', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'slowbooks-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const src = join(dir, 'src'),
    dst = join(dir, 'dst'),
    back = join(dir, 'back')
  const { b, load, run } = setup(t, src)
  load(bank)
  load(card, 2)
  run('rule', { keyword: 'studio', category: 'rent' })
  run('reconcile', { account: 2, month: '2026-01', statement: 13999 })
  const snapshot = b.state()
  assert.throws(() => b.db.exec("UPDATE deployment SET mode='local'"), /Immutable/)
  b.db.close()
  assert.throws(() => openBook(src, 'local'), /does not match/)
  migrate(src, dst, 'local')
  assert.throws(() => migrate(src, dst, 'local'), /already exists/)
  migrate(dst, back, 'cloudflare')
  for (const [file, mode] of [
    [src, 'cloudflare'],
    [dst, 'local'],
    [back, 'cloudflare'],
  ] as const) {
    const opened = openBook(file, mode)
    assert.deepEqual(opened.state(), snapshot)
    opened.db.close()
  }
})

test('a trailing blank column is accepted and the exact upload cannot be posted with a flipped sign', (t) => {
  const { load, run } = setup(t)
  const csv = 'Date,Description,Amount\n01/10/2026,Adobe,49.99,'
  const { mapping } = run('preview', { csv, account: 2 })
  assert.equal(load(csv, 2, { mapping: { ...mapping, mode: 'reverse' } }).entries[0].amount, -4999)
  assert.throws(() => load(csv, 2, { mapping }), /duplicates/)
})

test('every source row yields exactly two equal, opposite lines including openings, refunds and clearing', (t) => {
  const { b, load, run } = setup(t)
  load(bank)
  const interim = financials(b.state(), '2026')
  assert.equal(interim.byCode.get('1800')!.ending, 50000)
  assert.equal(interim.byCode.get('1900')!.ending, 12000)
  load(card, 2)
  const state = run('rule', { keyword: 'Cloud Studio', category: 'software' })
  const journal = b.db.prepare('SELECT * FROM journal_lines ORDER BY id').all()
  assert.equal(journal.length, 20)
  assert.equal(
    b.db
      .prepare(
        'SELECT id FROM journal_lines GROUP BY id HAVING count(*)<>2 OR sum(debit)<>sum(credit) OR sum(debit)<=0',
      )
      .get(),
    undefined,
  )
  const f = financials(state, '2026')
  assert.equal(f.byCode.get('1800')!.ending, 0)
  assert.equal(f.byCode.get('1900')!.ending, 0)
  assert.equal(f.byCode.get('6120')!.credits, 2000)
  assert.equal(f.byCode.get('6120')!.ending, 8000)
  assert.equal(f.assets, 255800)
  assert.equal(f.liabilities, 13999)
  assert.equal(f.profit, 290801)
  assert.equal(f.profit, totals(state.entries).profit)
  assert.equal(f.equity, 241801)
  assert.equal(f.debit, f.credit)
  for (const row of f.trial) assert.equal(row.opening + row.debits - row.credits, row.ending)
  assert.throws(() => b.db.prepare("UPDATE journal SET debit='1234' WHERE id=1").run(), /generated/)
  assert.throws(
    () => b.db.prepare("UPDATE journal SET category='invalid' WHERE id=3").run(),
    /constraint/i,
  )
  assert.throws(
    () => b.db.prepare("UPDATE journal SET fund='2000-2' WHERE account=1").run(),
    /constraint/i,
  )
  const cleared = run('undo', { id: 2 })
  assert.equal(cleared.entries.length, 4)
  assert.equal(b.db.prepare('SELECT count(*) AS n FROM journal_lines').get()?.n, 12)
})

test('prior profit rolls forward once, including a loss, with no closing transactions', (t) => {
  const { run, b } = setup(t)
  const add = (date: string, category: Category, amount: number) =>
    run('entry', { date, account: 1, description: 'test', note: '', amount, category })
  add('2024-12-31', 'software', -1500)
  add('2025-01-01', 'sales', 10000)
  add('2025-12-31', 'sales', -1000)
  add('2026-01-01', 'owner', 30000)
  add('2026-02-09', 'personal', -500)
  add('2026-02-10', 'equipment', -5500)
  add('2026-04-01', 'loan', 12000)
  add('2026-04-20', 'loan', -4500)
  add('2026-05-10', 'sales', 500)
  add('2027-01-01', 'software', -28000)
  const state = b.state()
  const prior = financials(state, '2025')
  assert.equal(prior.byCode.get('3300')!.opening, 1500)
  assert.equal(prior.profit, 9000)
  const f = financials(state, '2026')
  assert.equal(f.byCode.get('3300')!.opening, -7500)
  assert.equal(f.byCode.get('4000')!.opening, 0)
  assert.equal(f.byCode.get('1500')!.ending, 5500)
  assert.equal(f.byCode.get('2100')!.ending, -7500)
  assert.equal(f.profit, 500)
  assert.equal(f.equity, prior.equity + 30000 - 500 + 500)
  assert.equal(f.assets, f.liabilities + f.equity)
  assert.equal(f.journal.length, 6)
  assert.equal(f.debit, f.credit)
  assert.deepEqual(b.state(), state)
})

test('editing a cash entry and an opening replaces both sides, deleting leaves no orphan', (t) => {
  const { run, b } = setup(t)
  const base = { account: 1, date: '2026-04-02', description: 'Example', note: '' }
  const row = run('entry', { ...base, category: 'pending', amount: 500 }).entries[0]
  assert.equal(row.credit, '1900')
  const edited = run('entry', { ...row, account: 2, amount: -300, category: 'ads' }).entries[0]
  assert.equal(edited.id, row.id)
  assert.equal(edited.debit, '6110')
  assert.equal(edited.credit, '2000-2')
  run('account', { type: 'bank', id: 1, name: 'Checking', opening: 8500 })
  assert.equal(b.state().openings.length, 2)
  assert.equal(financials(b.state(), '2026').assets, 8500)
  run('removeEntry', { id: row.id })
  run('account', { type: 'credit', id: 2, name: 'Card', opening: 0 })
  run('removeAccount', { id: 1 })
  assert.equal(b.db.prepare('SELECT count(*) AS n FROM journal').get()?.n, 0)
})

test('all seven CSVs are parseable, include journal IDs and agree with the trial balance', (t) => {
  const { load, b } = setup(t)
  load(bank)
  load(card, 2)
  const files = annualFiles(b.state(), '2026')
  assert.equal(Object.keys(files).length, 7)
  for (const data of Object.values(files)) assert.ok(parse(data, { bom: true }).length > 1)
  const trial = parse(files['Trial-balance.csv'], { bom: true }) as string[][]
  const sums = trial.at(-1)!
  assert.equal(sums[3], sums[4])
  assert.equal(sums[5], sums[6])
  assert.equal(sums[7], sums[8])
  const journal = parse(files['Journal.csv'], { bom: true, columns: true }) as Record<string, string>[]
  assert.equal(journal.length, 10)
  const gl = parse(files['General-ledger.csv'], { bom: true, columns: true }) as Record<string, string>[]
  for (const row of journal.filter((r) => r.Date)) {
    const pair = gl.filter((line) => line['Journal ID'] === row.ID)
    assert.equal(pair.length, 2)
    assert.equal(pair.find((p) => p.Code === row['Debit code'])!['Debit USD'], row.USD)
    assert.equal(pair.find((p) => p.Code === row['Credit code'])!['Credit USD'], row.USD)
  }
})

test('unrecognized databases are rejected without creating tables or offering offline conversion', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'slowbooks-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const path = join(dir, 'db')
  const db = new DatabaseSync(path)
  db.exec('CREATE TABLE unrelated (id INTEGER PRIMARY KEY)')
  db.close()
  const before = readFileSync(path)
  assert.throws(() => openBook(path, 'local'), /Unsupported ledger/)
  assert.throws(() => migrate(path, join(dir, 'copy'), 'cloudflare'), /Unsupported ledger/)
  assert.deepEqual(readFileSync(path), before)
})

test('bank categories post automatically, specific rules win and unknown labels remain pending', (t) => {
  const { run, load } = setup(t)
  run('rule', { keyword: 'Orchid', category: 'rent' })
  const csv = [
    'Date,Description,Amount,Category',
    '2026-01-01,Orchid,-110,Software',
    '2026-01-02,Stationery Store,-20,Office supplies',
    '2026-01-03,Studio,99,服务收入',
    '2026-01-04,Amex EPAYMENT,-50,Bank fees',
    '2026-01-05,Unknown,-10,Shopping',
  ].join('\n')
  const state = load(csv)
  assert.deepEqual(
    state.entries.map((e) => e.category),
    ['pending', 'transfer', 'sales', 'supplies', 'rent'],
  )
  assert.equal(financials(state, '2026').profit, -3100)
  const next = load(csv.replaceAll('2026-01', '2026-02'))
  assert.equal(next.entries.length, 10)
  assert.equal(financials(next, '2026').profit, -6200)
})
