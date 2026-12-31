import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openBook } from '../server/book.js'
import { cents, totals, balance } from '../shared/ledger.js'
import { migrate } from '../tools/migrate.js'
import { annualFiles } from '../src/reports.js'
import { parse } from 'csv-parse/sync'
const bank = readFileSync('examples/bank.csv', 'utf8')
const card = readFileSync('examples/credit.csv', 'utf8')
function setup(t, path = ':memory:') {
  const b = openBook(path, 'cloudflare')
  const run = (action, params = {}) => b.execute(action, { revision: b.state().revision, ...params })
  run('setup', { name: 'Example LLC' })
  run('account', { name: 'Bank', opening: 1000, type: 'bank' })
  run('account', { name: 'Credit', opening: 50000, type: 'credit' })
  if (path === ':memory:') t.after(() => b.db.close())
  return {
    b,
    run,
    load: (csv, account = 1, params = {}) =>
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
  assert.throws(() => load(bank, 1, { overrides: { 3: 'bogus' } }), /invalid/)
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
  const tx = parse(exports['Transactions.csv'], { bom: true, columns: true })
  assert.equal(tx[0]['USD signed'], '-15.65')
  assert.equal(tx[0].Description, "'=FAKE()")
  const pnl = parse(exports['Profit-and-loss.csv'], { bom: true })
  assert.equal(pnl.find((r) => r[0] === 'profit').at(-2), '-15.65')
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
  ]) {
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
