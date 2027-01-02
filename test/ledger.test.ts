import { restore, snapshots, verify } from '../server/backup.ts'
import { financials } from '../shared/accounting.ts'
import { DatabaseSync } from 'node:sqlite'
import { randomBytes } from 'node:crypto'
import { writeStorage, ledgerKey } from '../server/storage.ts'
import type { TestContext } from 'node:test'
import type { Requests, Actions, Category } from '../shared/model.ts'
import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, writeFileSync, readFileSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openBook } from '../server/book.ts'
import { cents, totals, balance } from '../shared/ledger.ts'
import { migrate } from '../tools/migrate.ts'
import { annualFiles } from '../src/reports.ts'
import { parse } from 'csv-parse/sync'
const key = randomBytes(32).toString('base64')
const bank = readFileSync('examples/bank.csv', 'utf8')
const card = readFileSync('examples/credit.csv', 'utf8')
function setup(t: TestContext, path = ':memory:') {
  const b = openBook(path, 'cloudflare', key)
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
  run('account', { id: 1, name: 'Bank', type: 'bank', opening: 1000, configured: '2026-01-01' })
  const s = run('rule', { keyword: 'FAKE', category: 'ads' })
  assert.equal(s.entries[0].category, 'ads')
  assert.equal(run('preview', { csv, account: 2 }).rows[0].duplicate, true)
  const exports = annualFiles(s, '2025')
  const tx = parse(exports['Transactions.csv'], { bom: true, columns: true }) as Record<string, string>[]
  assert.equal(tx[0]['USD signed'], '-15.65')
  assert.equal(tx[0].Description, "'=FAKE()")
  const pnl = parse(exports['Profit-and-loss.csv'], { bom: true }) as string[][]
  assert.equal(pnl.find((r) => r[0] === 'profit')!.at(-2), '-15.65')
  assert.equal(parse(exports['Monthly-balances.csv'], { bom: true }).length, 13)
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
  assert.throws(() => openBook(src, 'local', key), /does not match/)
  migrate(src, dst, 'local', key)
  assert.throws(() => migrate(src, dst, 'local', key), /already exists/)
  migrate(dst, back, 'cloudflare', key)
  for (const [file, mode] of [
    [src, 'cloudflare'],
    [dst, 'local'],
    [back, 'cloudflare'],
  ] as const) {
    const opened = openBook(file, mode, key)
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
  run('account', { name: 'Credit', id: 2, type: 'credit', opening: 50000, configured: '2024-01-01' })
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
  // The only transaction moved to the card. Anchor the empty bank account to the report year.
  run('account', { type: 'bank', id: 1, name: 'Checking', opening: 8500, configured: '2026-01-01' })
  assert.equal(b.state().openings.length, 2)
  assert.equal(financials(b.state(), '2026').assets, 8500)
  run('removeEntry', { id: row.id })
  run('account', { type: 'credit', id: 2, name: 'Card', opening: 0 })
  run('removeAccount', { id: 1 })
  assert.equal(b.db.prepare('SELECT count(*) AS n FROM journal').get()?.n, 0)
})

test('all nine CSVs are parseable, include journal IDs and agree with the trial balance', (t) => {
  const { load, b } = setup(t)
  load(bank)
  load(card, 2)
  const files = annualFiles(b.state(), '2026')
  assert.equal(Object.keys(files).length, 9)
  for (const data of Object.values(files)) assert.ok(parse(data, { bom: true }).length >= 1)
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
  assert.throws(() => openBook(path, 'local', key), /Unsupported ledger/)
  assert.throws(() => migrate(path, join(dir, 'copy'), 'cloudflare', key), /Unsupported ledger/)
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

test('opening dates exclude future accounts and reject earlier dates at both entry points', (t) => {
  const { run, b, load } = setup(t)
  const s = run('account', {
    id: 1,
    name: 'Bank',
    type: 'bank',
    opening: 12345,
    configured: '2024-06-12',
  })
  const csv = 'Date,Description,Amount\n2024-06-11,X,-1'
  assert.equal(run('preview', { csv, account: 1 }).errors[0].error, 'beforeStart')
  assert.throws(() => load(csv), /badCsv/)
  assert.throws(
    () =>
      run('entry', {
        account: 1,
        date: '2024-06-11',
        amount: -100,
        description: 'x',
        category: 'sales',
        note: '',
      }),
    /beforeStart/,
  )
  assert.throws(() => run('reconcile', { account: 1, month: '2024-05', statement: 0 }), /beforeStart/)
  assert.equal(balance(s.accounts[0], [], '2024-05').closing, 0)
  assert.equal(financials(b.state(), '2023').assets, 0)
  const f = financials(s, '2024')
  assert.equal(f.journal[0].date, '2024-06-12')
  assert.equal(f.assets, 12345)
  assert.equal(financials(s, '2025').byCode.get('1000-1')!.opening, 12345)
  load(csv.replace('06-11', '06-12'))
  assert.throws(
    () =>
      run('account', { id: 1, type: 'bank', name: 'Bank', opening: 12345, configured: '2024-06-13' }),
    /beforeStart/,
  )
})

test('split deposits retain a single bank movement, audit, gross income, fees and optional Schedule C', (t) => {
  const { run, load, b } = setup(t)
  const r = load('Date,Description,Amount\n2024-03-01,Stripe Payout,970').entries[0]
  const parts = [
    { amount: 100000, category: 'sales' },
    { amount: -3000, category: 'fees' },
  ] as const
  assert.throws(() => run('entry', { ...r, parts: [parts[0], { ...parts[1], amount: -2999 }] }), /split/)
  for (const category of ['pending', 'transfer', 'equipment', 'split', 'depreciation'] as const) {
    const invalid = [parts[0], { ...parts[1], category }]
    assert.throws(() => run('entry', { ...r, parts: invalid }), /split/)
  }
  assert.deepEqual(b.state().entries, [r])
  const s = run('entry', { ...r, parts: [...parts] })
  assert.equal(s.entries.length, 1)
  const f = financials(s, '2024')
  assert.equal(f.profit, 97000)
  assert.equal(f.byCode.get('1810')!.ending, 0)
  assert.equal(f.byCode.get('4000')!.credits, 100000)
  assert.equal(f.byCode.get('6150')!.debits, 3000)
  assert.equal(f.lines.filter((l) => l.code === '1000-1' && !l.item.opening).length, 1)
  assert.equal(
    b.db.prepare("SELECT sum(debit-credit) AS net FROM journal_lines WHERE code='1810'").get()?.net,
    0,
  )
  assert.throws(() => run('bulk', { ids: [r.id], category: 'fees' }), /split/)
  const files = annualFiles(s, '2024')
  assert.ok(!('Schedule-C-reference.csv' in files))
  const tax = annualFiles(s, '2024', true)['Schedule-C-reference.csv']!
  assert.match(Buffer.from(tax).toString(), /"1","Sales & services","1000.00"/)
  assert.match(Buffer.from(tax).toString(), /"10","Bank fees","30.00"/)
  assert.match(Buffer.from(files['Profit-and-loss.csv']).toString(), /1000.00/)
  run('undo', { id: r.batch! })
  assert.equal(
    b.db
      .prepare(
        "SELECT count(*) AS n FROM audit WHERE entity='journal' AND operation='DELETE' AND previous LIKE '%Stripe%'",
      )
      .get()?.n,
    1,
  )
  assert.throws(() => b.db.exec('DELETE FROM audit'), /Immutable/)
})

test('year locks cover retroactive changes, receipt removal, batch undo, dated balances and reopening order', (t) => {
  const { run, load, b } = setup(t)
  const row = load('Date,Description,Amount\n2023-01-02,Example,1').entries[0]
  assert.throws(() => run('closeYear', { year: '2023' }), /pending/)
  run('entry', {
    ...row,
    category: 'sales',
    upload: { name: 'file.pdf', base64: Buffer.from('%PDF-sample').toString('base64') },
  })
  run('reconcile', { account: 1, month: '2023-01', statement: 1100 })
  run('closeYear', { year: '2023' })
  const s = run('closeYear', { year: '2024' })
  const entry = s.entries[0]
  for (const update of [
    () => run('reopenYear', { year: '2023' }),
    () => run('reopen', { account: 1, month: '2023-01' }),
    () => run('entry', { ...entry, note: 'modified' }),
    () => run('entry', { ...entry, discard: [entry.receipts![0].id] }),
    () => run('bulk', { ids: [entry.id], category: 'ads' }),
    () => run('account', { type: 'bank', opening: 0, name: 'New', configured: '2023-04-01' }),
    () =>
      run('entry', {
        date: '2023-05-01',
        description: 'hidden',
        account: 1,
        amount: -1,
        note: '',
        category: 'fees',
      }),
  ])
    assert.throws(update, /closed/)
  assert.deepEqual(b.state(), s)
  run('entry', {
    date: '2025-01-01',
    description: 'later',
    account: 1,
    amount: -1,
    note: '',
    category: 'fees',
  })
  run('reopenYear', { year: '2024' })
  run('reopenYear', { year: '2023' })
  run('reopen', { account: 1, month: '2023-01' })
  run('closeYear', { year: '2024' })
  assert.throws(() => run('undo', { id: row.batch! }), /closed/)
  run('reopenYear', { year: '2024' })
  run('undo', { id: row.batch! })
  assert.equal(b.db.prepare('SELECT count(*) AS n FROM receipts').get()?.n, 0)
})

test('automatic transfers require mutual uniqueness, tolerate card delays and allow manual ambiguity resolution', (t) => {
  const { load, run, b } = setup(t)
  const csv = 'Date,Description,Amount\n2024-01-30,Payment to Amex Card,-100'
  load(csv)
  const first = load('Date,Description,Amount\n2024-02-02,Payment Thank You,100', 2)
  assert.equal(first.entries[0].mate, first.entries[1].id)
  const ambiguous = load(csv.replace('01-30', '01-31'))
  assert.ok(ambiguous.entries.every((e) => !e.mate))
  const fixed = run('pair', { first: first.entries[0].id, second: first.entries[1].id })
  assert.equal(fixed.entries.filter((e) => e.mate).length, 2)
  assert.throws(() => run('bulk', { ids: [first.entries[0].id, 99999], category: 'sales' }))
  assert.deepEqual(b.state(), fixed)
  const changed = run('bulk', { ids: fixed.entries.map((e) => e.id), category: 'owner' })
  assert.ok(changed.entries.every((e) => !e.mate && e.category === 'owner'))
})

test('straight-line book charges stop at residual, exact cents roll forward and cash stays unchanged', (t) => {
  const { run } = setup(t)
  const purchase = {
    account: 1,
    category: 'equipment' as const,
    note: '',
    description: 'Printer',
    amount: -10101,
    date: '2023-12-15',
  }
  const asset = { service: '2023-12-18', months: 3, residual: 100 }
  assert.throws(() => run('entry', { ...purchase, asset: { ...asset, months: 0 } }), /asset/)
  const s = run('entry', { ...purchase, asset })
  const first = financials(s, '2023')
  assert.equal(first.profit, -3334)
  assert.equal(first.byCode.get('1590')!.ending, -3334)
  assert.equal(financials({ ...s, asOf: '2023-12-30' }, '2023').profit, 0)
  const f = financials(s, '2024')
  assert.equal(f.profit, -6667)
  assert.equal(f.byCode.get('1590')!.ending, -10001)
  assert.equal(f.assets, 1000 - 10101 + 100)
  assert.equal(balance(s.accounts[0], s.entries, '2024-12').closing, 1000 - 10101)
  assert.equal(financials(s, '2025').profit, 0)
  const files = annualFiles(s, '2024')
  assert.match(Buffer.from(files['Fixed-assets.csv']).toString(), /"66.67","100.01","1.00"/)
  const pnl = parse(files['Profit-and-loss.csv'], { bom: true, columns: true }) as Record<
    string,
    string
  >[]
  const charges = pnl.find((row) => row.Category === 'Book depreciation')!
  assert.equal(charges['2024-01'], '33.33')
  assert.equal(charges['2024-02'], '33.34')
  assert.equal(charges['2024-03'], '0.00')
  assert.equal(charges['Year total (USD)'], '66.67')
  run('closeYear', { year: '2023' })
  assert.throws(() => run('entry', { ...s.entries[0], asset: { ...asset, months: 2 } }), /closed/)
})

test('verified backups and edition migration preserve attachments, splits, closures and history', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'slowbooks-test-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const { b, run } = setup(t, join(dir, 'source.sqlite'))
  const entry = {
    account: 1,
    date: '2023-01-01',
    amount: -90,
    description: 'sample',
    note: '',
    category: 'fees' as const,
  }
  const upload = { name: '凭证.pdf', base64: Buffer.from('%PDF-1.4 sample').toString('base64') }
  assert.throws(() => run('entry', { ...entry, upload: { ...upload, name: 'test.png' } }), /receipt/)
  const row = run('entry', {
    ...entry,
    upload,
    parts: [
      { amount: -60, category: 'fees' },
      { amount: -30, category: 'ads' },
    ],
  }).entries[0]
  assert.throws(() => run('entry', { ...row, upload }), /receipt/)
  const s = run('closeYear', { year: '2023' })
  const backup = snapshots(b.db, 'cloudflare', join(dir, 'backups'), key)
  await backup.save()
  assert.equal(backup.status.revision, s.revision)
  assert.equal(backup.status.failed, false)
  b.db.close()
  const copy = join(dir, 'backups', 'latest.sqlite'),
    restored = join(dir, 'restored.sqlite')
  assert.throws(() => restore(copy, restored, 'local', key), /verification/)
  restore(copy, restored, 'cloudflare', key)
  assert.throws(() => restore(copy, restored, 'cloudflare', key), /already exists/)
  const migrated = join(dir, 'local.sqlite')
  migrate(restored, migrated, 'local', key)
  const local = openBook(migrated, 'local', key)
  assert.deepEqual(local.state(), s)
  assert.ok(local.db.prepare('SELECT * FROM audit').get())
  local.db.prepare('UPDATE receipts SET data=?').run(Buffer.from('wrong'))
  const broken = join(dir, 'damaged.sqlite')
  writeStorage(broken, ledgerKey(key), local.db)
  local.db.close()
  assert.throws(() => verify(broken, 'local', key), /Receipt/)
})

test('reopening can match a late cross-year counterpart without rewriting an older lock', (t) => {
  const { load, run } = setup(t)
  run('closeYear', { year: '2022' })
  load('Date,Description,Amount\n2023-12-31,Payment to Amex Card,-100')
  run('closeYear', { year: '2023' })
  const locked = load('Date,Description,Amount\n2024-01-02,Payment Thank You,100', 2)
  assert.ok(locked.entries.every((r) => !r.mate))
  const open = run('reopenYear', { year: '2023' })
  assert.deepEqual(open.closed, ['2022'])
  assert.ok(open.entries.every((r) => r.mate))
  const closed = run('closeYear', { year: '2023' })
  assert.ok(closed.entries.every((r) => r.mate))
  assert.throws(() => run('undo', { id: closed.entries[0].batch! }), /closed/)
})

test('a first statement before the first import still includes the inferred opening balance', (t) => {
  const { run, load } = setup(t)
  load('Date,Description,Amount\n2024-05-01,Sample,14')
  assert.throws(() => run('reconcile', { account: 1, month: '2024-04', statement: 0 }), /mismatch/)
  const s = run('reconcile', { account: 1, month: '2024-04', statement: 1000 })
  assert.equal(s.accounts[0].start, '2024-04-01')
  assert.equal(balance(s.accounts[0], s.entries, '2024-04').closing, s.checks[0].statement)
})

test('overlapping statements can replace exactly the rows removed by undo, even with identical rows', (t) => {
  for (const ids of [false, true]) {
    const { run, load } = setup(t)
    const a =
      'Date,Description,Amount' +
      (ids ? ',Transaction ID' : '') +
      '\n2025-01-01,Stripe payout,100' +
      (ids ? ',one' : '')
    const full =
      a +
      '\n2025-01-01,Stripe payout,100' +
      (ids ? ',two' : '') +
      '\n2025-01-02,Stripe payout,50' +
      (ids ? ',three' : '')
    load(a)
    load(full)
    run('undo', { id: 1 })
    const preview = run('preview', { account: 1, csv: full })
    assert.equal(preview.rows.filter((r) => !r.duplicate).length, 1)
    assert.equal(financials(load(full), '2025').profit, 25000)
    assert.throws(() => load(full), /duplicates/)
    run('undo', { id: 2 })
    assert.equal(load(full).entries.length, 3)
  }
})

test('changing ID coverage matches old rows once, gives matching IDs priority and preserves new purchases', (t) => {
  const plain = 'Date,Description,Amount\n2025-01-01,Stripe payout,100'
  const numbered = 'Date,Description,Amount,Transaction ID\n2025-01-01,Stripe payout,100,id1'
  for (const [first, second] of [
    [plain, numbered],
    [numbered, plain],
  ]) {
    const { load, run } = setup(t)
    load(first)
    assert.equal(run('preview', { account: 1, csv: second }).rows[0].duplicate, true)
    assert.throws(() => load(second), /duplicates/)
    assert.equal(
      load(second + '\n2025-01-01,Stripe payout,100' + (second === plain ? '' : ',id2')).entries.length,
      2,
    )
  }
  const { load, run } = setup(t)
  load(numbered)
  const mixed = numbered.replace('id1', '') + '\n2025-01-01,Stripe payout,100,id1'
  assert.deepEqual(
    run('preview', { csv: mixed, account: 1 }).rows.map((r) => r.duplicate),
    [false, true],
  )
  assert.equal(load(numbered.replace('id1', 'id2')).entries.length, 2)
  assert.throws(() => load(numbered.replace('100', '110')), /badCsv/)
})

test('a named source cannot be posted to another destination even in a single-source export', (t) => {
  const { load, run } = setup(t)
  const csv =
    'Date (UTC),Description,Amount,Status,Source Account,Transaction ID\n2025-01-01,Stripe payout,100,Sent,Example checking,T1'
  load(csv)
  for (const input of [csv, csv.replace('T1', 'T2')]) {
    assert.equal(run('preview', { account: 2, csv: input }).routeConflict, true)
    assert.throws(() => load(input, 2), /badCsv/)
  }
  run('undo', { id: 1 })
  assert.equal(load(csv, 2).entries.length, 1)
})

test('saving an unrelated rule preserves pending choices, including matches of older rules', (t) => {
  const { load, run } = setup(t)
  run('rule', { keyword: 'vendor', category: 'ads' })
  const posted = load('Date,Description,Amount\n2025-01-01,Adobe,-35\n2025-01-02,Vendor,-5')
  const s = run('bulk', { ids: posted.entries.map((r) => r.id), category: 'pending' })
  const updated = run('rule', { keyword: 'unrelated', category: 'rent' })
  assert.deepEqual(updated.entries, s.entries)
  assert.equal(financials(updated, '2025').profit, 0)
  assert.throws(() => run('closeYear', { year: '2025' }), /pending/)
  assert.equal(
    run('rule', { keyword: 'adobe', category: 'software' }).entries.at(-1)?.category,
    'software',
  )
})

test('a failed save after restart restores the last commit and permits a retry', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'slowbooks-retry-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const file = join(dir, 'book.sqlite')
  setup(t, file).b.db.close()
  const book = openBook(file, 'cloudflare', key)
  const before = book.state()
  const change = { name: 'Updated sample', revision: before.revision }
  try {
    t.mock.method(
      book.db,
      'serialize',
      () => {
        throw Error('Simulated save failure')
      },
      { times: 1 },
    )
    assert.throws(() => book.execute('setup', change), /Simulated save failure/)
    assert.deepEqual(book.state(), before)
    assert.equal(verify(file, 'cloudflare', key), before.revision)
    assert.equal(book.execute('setup', change).revision, before.revision + 1)
  } finally {
    book.db.close()
  }
  assert.equal(verify(file, 'cloudflare', key), before.revision + 1)
})

test('encrypted ledger and snapshots reject missing keys, wrong keys, damaged storage and stale writers', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'slowbooks-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const file = join(dir, 'book.sqlite')
  assert.throws(() => openBook(file, 'cloudflare'), /LEDGER_ENCRYPTION_KEY/)
  assert.equal(existsSync(file), false)
  const { b, run } = setup(t, file)
  const stale = openBook(file, 'cloudflare', key)
  const s = run('entry', {
    account: 1,
    date: '2025-01-01',
    category: 'fees',
    amount: -500,
    description: 'Private fictional shop',
    note: '',
    upload: {
      name: 'private.pdf',
      base64: Buffer.from('%PDF-1.4 private test receipt').toString('base64'),
    },
  })
  assert.throws(() => stale.execute('setup', { name: 'Another', revision: s.revision - 1 }), /stale/)
  assert.deepEqual(stale.state(), s)
  stale.db.close()
  const snapshotsDir = join(dir, 'snapshots')
  const backup = snapshots(file, 'cloudflare', snapshotsDir, key)
  await backup.save()
  assert.equal(backup.status.failed, false)
  b.db.close()
  const wrong = randomBytes(32).toString('base64')
  for (const path of [file, join(snapshotsDir, 'latest.sqlite')]) {
    const data = readFileSync(path)
    for (const text of ['Private fictional shop', 'private test receipt', 'Example LLC', 'private.pdf'])
      assert.equal(data.includes(text), false)
    assert.throws(() => openBook(path, 'cloudflare', wrong))
    assert.deepEqual(readFileSync(path), data)
    const opened = openBook(path, 'cloudflare', key)
    assert.deepEqual(opened.state(), s)
    opened.db.close()
  }
  const disk = new DatabaseSync(file)
  disk.exec('UPDATE sealed SET tag=zeroblob(16)')
  disk.close()
  assert.throws(() => openBook(file, 'cloudflare', key))
  await backup.save()
  assert.equal(backup.status.failed, true)
  assert.equal(verify(join(snapshotsDir, 'latest.sqlite'), 'cloudflare', key), s.revision)
  assert.throws(() => restore(file, join(dir, 'copy'), 'cloudflare', key))
  assert.equal(existsSync(join(dir, 'copy')), false)
})

for (const [name, change] of [
  ['missing audit trigger', 'DROP TRIGGER log_journal_INSERT'],
  [
    'modified trigger',
    'DROP TRIGGER log_journal_INSERT; CREATE TRIGGER log_journal_INSERT AFTER INSERT ON journal BEGIN SELECT 1; END',
  ],
  ['outdated format', 'PRAGMA user_version=2'],
  ['inconsistent statement', 'UPDATE reconciled SET statement=statement+1'],
  ['corrupt receipt', "UPDATE receipts SET data=x'00'"],
] as const)
  test('all verification paths reject ' + name, async (t) => {
    const dir = mkdtempSync(join(tmpdir(), 'slowbooks-'))
    t.after(() => rmSync(dir, { recursive: true, force: true }))
    const { b, run } = setup(t)
    run('entry', {
      account: 2,
      date: '2024-02-01',
      amount: -200,
      description: 'Sample',
      note: '',
      category: 'fees',
      upload: { name: 'test.pdf', base64: Buffer.from('%PDF-test').toString('base64') },
    })
    run('reconcile', { account: 2, month: '2024-03', statement: 50200 })
    run('closeYear', { year: '2024' })
    const backup = snapshots(b.db, 'cloudflare', dir, key)
    await backup.save()
    assert.equal(backup.status.failed, false)
    const previous = readFileSync(join(dir, 'latest.sqlite'))
    b.db.exec(change)
    await backup.save()
    assert.equal(backup.status.failed, true)
    assert.deepEqual(readFileSync(join(dir, 'latest.sqlite')), previous)
    const file = join(dir, 'broken.sqlite'),
      out = join(dir, 'output.sqlite')
    writeStorage(file, ledgerKey(key), b.db)
    const bytes = readFileSync(file)
    assert.throws(() => openBook(file, 'cloudflare', key))
    assert.throws(() => verify(file, 'cloudflare', key))
    assert.throws(() => restore(file, out, 'cloudflare', key))
    assert.throws(() => migrate(file, out, 'local', key))
    assert.deepEqual(readFileSync(file), bytes)
    assert.equal(existsSync(out), false)
  })

test('offline tools refuse stale SQLite sidecars at the destination', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'slowbooks-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const src = join(dir, 'src.sqlite'),
    dst = join(dir, 'dst.sqlite')
  const { b } = setup(t, src)
  b.db.close()
  writeFileSync(dst + '-wal', 'fictional')
  assert.throws(() => migrate(src, dst, 'local', key), /already exists/)
  assert.throws(() => restore(src, dst, 'cloudflare', key), /already exists/)
  assert.equal(existsSync(dst), false)
})
