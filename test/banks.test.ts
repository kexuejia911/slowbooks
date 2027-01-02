import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { preview } from '../server/import.ts'
import { openBook } from '../server/book.ts'
import { financials } from '../shared/accounting.ts'
import type { Actions, Requests } from '../shared/model.ts'

const mercury = readFileSync('examples/mercury.csv', 'utf8')
const read = (csv: string, source?: string) =>
  preview(csv, { mapping: null, schema: null }, null, [], [], '', source)
const checking = 'Mercury Checking xx1111',
  credit = 'Mercury Credit'

test('statement statuses are normalized and only posted rows reach the preview', () => {
  const statuses = ['In   Progress', 'Paid', 'Voided', 'PendingApproval', 'Unknown']
  const data = read(
    'Date,Description,Amount,Status\n' +
      statuses.map((status) => '2026-01-01,Example,1,' + status).join('\n'),
  )
  assert.deepEqual(
    data.rows.map((r) => r.line),
    [3],
  )
  assert.deepEqual(data.skipped, [
    { line: 2, reason: 'pending' },
    { line: 4, reason: 'failed' },
    { line: 5, reason: 'pending' },
  ])
  assert.deepEqual(data.errors, [{ line: 6, error: 'status' }])
})

test('Mercury: explicit source selection, settlement, fallback, transfers, routing, undo and re-import', (t) => {
  const b = openBook(':memory:', 'cloudflare')
  t.after(() => b.db.close())
  const run = <K extends keyof Requests>(action: K, data: Requests[K]) =>
    b.execute(action, { ...data, revision: b.state().revision })
  run('account', { name: 'Bank', opening: 0, type: 'bank' })
  run('account', { name: 'Card', opening: 0, type: 'credit' })
  const post = (account: number, sourceAccount?: string, extra: Partial<Actions['import']> = {}) =>
    run('import', { csv: mercury, account, sourceAccount, filename: 'demo.csv', ...extra })
  const unassigned = run('preview', { account: 1, csv: mercury })
  assert.equal(unassigned.institution, 'Mercury')
  assert.deepEqual(unassigned.sourceAccounts, [checking, credit])
  assert.equal(unassigned.rows.length, 0)
  assert.throws(() => post(1), /badCsv/)
  assert.throws(() => post(1, 'unknown'), /badCsv/)
  const bank = read(mercury, checking)
  assert.deepEqual(bank.errors, [])
  assert.deepEqual(
    bank.rows.map((r) => [r.line, r.date, r.amount, r.category]),
    [
      [2, '2026-02-02', 100000, 'sales'],
      [3, '2026-02-04', -5000, 'transfer'],
    ],
  )
  assert.deepEqual(bank.skipped, [{ line: 7, reason: 'failed' }])
  const card = read(mercury, credit)
  assert.equal(card.rows[1].description, 'Example Software')
  assert.deepEqual(card.skipped, [{ line: 6, reason: 'pending' }])
  post(1, checking)
  assert.throws(() => post(1, credit), /badCsv/)
  assert.throws(() => post(2, checking), /badCsv/)
  const nextMonth = run('preview', { account: 1, csv: mercury.replaceAll('02-', '03-') })
  assert.equal(nextMonth.sourceAccount, checking)
  const second = run('preview', { account: 2, csv: mercury, sourceAccount: credit })
  assert.deepEqual(second.routed, [{ source: checking, account: 1 }])
  const state = post(2, credit)
  assert.equal(state.entries.find((r) => r.description === 'Stripe Payout')?.note, 'Example payout')
  assert.equal(state.entries.length, 4)
  assert.equal(state.entries.filter((r) => r.mate).length, 2)
  assert.equal(financials(state, '2026').profit, 97500)
  assert.throws(() => post(2, credit), /duplicates/)
  assert.throws(() => post(1, checking, { mapping: { ...bank.mapping, mode: 'reverse' } }), /duplicates/)
  run('undo', { id: 2 })
  assert.equal(post(2, credit).entries.length, 4)
  const settled = post(2, credit, { csv: mercury.replace('Pending', 'Sent') })
  assert.equal(settled.entries.length, 5)
  assert.equal(settled.entries[0].amount, -150)
})

test('Mercury preserves UTC calendar date and uses posted USD even for foreign card purchases', () => {
  const input = [
    'Date (UTC),Description,Amount,Status,Source Account,Bank Description,Reference,Original Currency,Transaction ID',
    '2025-12-31T23:59:00.000Z,Shop,-8.75,Sent,Checking,Raw,repeat,EUR,T1',
    '01-01-2026,Shop,-8.75,Sent,Checking,Raw,repeat,EUR,T2',
    '01-02-2026,Pending,-10,Pending,Checking,,,,T3',
    '01-02-2026,Vendor,-25,Cancelled,Checking,,,,T4',
    '01-02-2026,Vendor,-25,Reversed,Checking,,,,T5',
    '01-02-2026,Vendor,-25,Sent,,,,,T6',
  ].join('\n')
  const data = read(input)
  assert.deepEqual(
    data.rows.map((r) => [r.date, r.amount, r.duplicate]),
    [
      ['2025-12-31', -875, false],
      ['2026-01-01', -875, false],
    ],
  )
  assert.deepEqual(data.errors, [
    { line: 6, error: 'status' },
    { line: 7, error: 'sourceAccount' },
  ])
  assert.equal(data.skipped.length, 2)
  assert.equal(read('Date,Description,Amount,Currency\n01/01/26,A,4,EUR').errors[0].error, 'currency')
})

test('Bank of America locates actual header and checks summary against all transactions', () => {
  const csv = [
    'Description,,Summary Amt.',
    'Beginning balance as of 02/01/2026,,"1,000.00"',
    'Total credits,,"1,200.00"',
    'Total debits,,-20.00',
    'Ending balance as of 02/28/2026,,"2,180.00"',
    '',
    'Date,Description,Amount,Running Bal.',
    '02/01/2026,Beginning balance as of 02/01/2026,,"1,000.00"',
    '02/02/2026,"Studio, Inc.","1,200.00","2,200.00"',
    '02/08/2026,Adobe,-20.00,"2,180.00"',
    '02/28/2026,Ending balance as of 02/28/2026,,"2,180.00"',
  ].join('\r\n')
  const result = read(csv)
  assert.equal(result.institution, 'Bank of America')
  assert.deepEqual(result.errors, [])
  assert.equal(result.skipped.length, 7)
  assert.deepEqual(
    result.rows.map((r) => [r.line, r.amount]),
    [
      [9, 120000],
      [10, -2000],
    ],
  )
  assert.deepEqual(read(csv.replace('debits,,-20', 'debits,,-21')).errors, [
    { line: 4, error: 'totals' },
  ])
  const card = read(
    'Posted Date,Reference Number,Payee,Address,Amount\n01/02/26,X1,Shop,Address,-25\n01/02/26,X1,Shop,Address,-25',
  )
  assert.equal(card.rows[1].duplicate, true)
})

test('Wells Fargo: keep the first transaction even in a one-line file, allow a newer header', () => {
  const row = '"01/21/2026","-120.02","*","421","Sample, Inc."'
  const data = read(row)
  assert.equal(data.institution, 'Wells Fargo')
  assert.equal(data.headerless, true)
  assert.deepEqual(
    data.rows.map((r) => [r.line, r.description, r.amount]),
    [[1, 'Sample, Inc.', -12002]],
  )
  assert.equal(read(row + '\n' + row).rows.filter((r) => !r.duplicate).length, 2)
  assert.deepEqual(read(row + '\n01/22/26,10,?,,Shop').errors, [{ line: 2, error: 'columns' }])
  const newer = read(
    'DATE,DESCRIPTION,AMOUNT,CHECK #,STATUS\n2026-01-05,X,-10,,POSTED\n2026-01-06,Y,-10,,PENDING',
  )
  assert.equal(newer.rows.length, 1)
  assert.equal(newer.skipped[0].line, 3)
})

test('Chase favors post date and accepts dangling commas, blank memos and quoted descriptions', () => {
  const bank = read(
    'Details,Posting Date,Description,Amount,Type,Balance,Check or Slip #\nDEBIT,01/02/2026,"Test, Shop",-20.00,DEBIT_CARD,180.00,,',
  )
  assert.equal(bank.institution, 'Chase')
  assert.equal(bank.rows[0].amount, -2000)
  const card = read(
    'Transaction Date,Post Date,Description,Category,Type,Amount,Memo\n12/31/25,01/02/26,Store,Food & Drink,Sale,-18,\n01/03/26,01/04/26,Online Payment,,Payment,40,',
  )
  assert.deepEqual(
    card.rows.map((r) => [r.date, r.category, r.amount]),
    [
      ['2026-01-02', 'meals', -1800],
      ['2026-01-04', 'transfer', 4000],
    ],
  )
})

test('Amex and Discover flip charges and refunds only for distinctive headers', () => {
  const amex = read(
    'Date,Description,Card Member,Account #,Amount,Extended Details,Appears On Your Statement As,Reference,Category\r\n01/31/2026,Example,Test,0000,25,"line 1\r\nline 2",Example,Id1,Restaurant-Restaurant\r\n02/02/2026,Refund,Test,0000,-10,,Example,Id2,\r\n02/30/2026,Bad,Test,0000,5,,Example,Id3,',
  )
  assert.equal(amex.institution, 'American Express')
  assert.deepEqual(
    amex.rows.map((r) => [r.line, r.amount]),
    [
      [2, -2500],
      [4, 1000],
    ],
  )
  assert.equal(amex.rows[0].category, 'meals')
  assert.deepEqual(amex.errors, [{ line: 5, error: 'date' }])
  const discover = read(
    'Trans. Date,Post Date,Description,Amount,Category\n12/31/25,01/03/26,Shop,25,Other',
  )
  assert.equal(discover.institution, 'Discover')
  assert.equal(discover.rows[0].date, '2026-01-03')
  assert.equal(discover.rows[0].amount, -2500)
  assert.equal(read('Date,Description,Amount\n01/01/26,Shop,25').rows[0].amount, 2500)
})

test('Capital One 360 reads direction separately and rejects unknown types and contradictory credits', () => {
  const data = read(
    'Account Number,Transaction Description,Transaction Date,Transaction Type,Transaction Amount,Balance\n1111,Store,01/05/26,Debit,45.67,100\n1111,Deposit,01/05/26,Credit,120,220\n1111,Other,01/05/26,Unknown,45,265\n1111,Refund,01/05/26,Credit,-45,220',
  )
  assert.equal(data.mapping.mode, 'direction')
  assert.deepEqual(
    data.rows.map((r) => r.amount),
    [-4567, 12000],
  )
  assert.deepEqual(data.errors, [
    { line: 4, error: 'direction' },
    { line: 5, error: 'direction' },
  ])
})

test('split debit/credit and signed export variants ignore balances and check numbers', () => {
  const cases: [string, string, string, number][] = [
    [
      'Citi',
      'Status,Date,Description,Debit,Credit,Member Name',
      'Cleared,01/05/26,Refund,,-25.00,Example',
      2500,
    ],
    [
      'Capital One',
      'Transaction Date,Posted Date,Card No.,Description,Category,Debit,Credit',
      '2025-12-31,2026-01-05,0000,Example,Shopping,12.45,',
      -1245,
    ],
    ['U.S. Bank', 'Date,Transaction,Name,Memo,Amount', '01/05/26,DEBIT,Example,code,-12.3400', -1234],
    ['PNC', 'Date,Description,Withdrawals,Deposits,Balance', '01/05/26,Example,20,,1234', -2000],
    [
      'TD Bank',
      'Date,Bank RTN,Account Number,Transaction Type,Description,Debit,Credit,Check Number,Account Running Balance',
      '2026-01-05,123,0000,Debit,Example,8,,123,200',
      -800,
    ],
    [
      'USAA',
      'Date,Description,Original Description,Category,Amount,Status',
      '2026-01-05,,Example,Shopping,-20,Posted',
      -2000,
    ],
    [
      'Truist',
      'Posted Date,Transaction Date,Transaction Type,Check/Serial #,Description,Amount,Daily Posted Balance',
      '01/05/26,01/03/26,Check,0001,Example,-15,250',
      -1500,
    ],
    [
      'Charles Schwab',
      'Date,Status,Type,CheckNumber,Description,Withdrawal,Deposit,RunningBalance',
      '01/05/2026 as of 01/04/2026,Posted,Deposit,,Example,,"$1,500.00","$2,000.00"',
      150000,
    ],
  ]
  for (const [institution, header, row, amount] of cases) {
    const p = read(header + '\n' + row)
    assert.equal(p.institution, institution)
    assert.deepEqual(p.errors, [], institution)
    assert.equal(p.rows[0].date, '2026-01-05')
    assert.equal(p.rows[0].amount, amount)
  }
  assert.equal(read('Date,Description,Amount\n01/01/26,A,12.3450').errors[0].error, 'amount')
  assert.equal(
    read('Status,Date,Description,Debit,Credit\nPending,01/05/26,A,40,').skipped[0].reason,
    'pending',
  )
})

test('generic files preserve manual mapping, row numbers and atomic errors', () => {
  const input =
    '\ufeffsep=;\nDate;Description;Amount\n01/01/26;"A; B";-10\n\nDate;Description;Amount\n01/02/26;Bad;7.129'
  const data = read(input)
  assert.equal(data.rows[0].line, 3)
  assert.deepEqual(data.errors, [{ line: 6, error: 'amount' }])
  assert.equal(data.skipped[1].reason, 'repeat')
  const raw = read('01/01/26,Example,12')
  assert.equal(raw.incomplete, true)
  assert.equal(raw.headerless, true)
  assert.throws(() => read('01/01/26,A,1\nDate,Description,Amount\n01/02/26,B,2'), /badCsv/)
})

test('headerless statements keep line one with a non-leading date, including a single transaction', () => {
  const first = 'D1,2025-01-01,Stripe payout,100.00'
  for (const csv of [first, first + '\nD2,2025-01-02,Stripe payout,10.00']) {
    const p = read(csv)
    assert.equal(p.headerless, true)
    const mapped = preview(
      csv,
      { mapping: null, schema: null },
      { ...p.mapping, id: 0, date: 1, description: 2, amount: 3 },
      [],
      [],
      '',
    )
    assert.equal(mapped.rows[0].line, 1)
    assert.equal(
      mapped.rows.reduce((sum, row) => sum + row.amount, 0),
      csv === first ? 10000 : 11000,
    )
  }
})
