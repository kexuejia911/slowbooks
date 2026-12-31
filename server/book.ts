import type { SQLInputValue } from 'node:sqlite'
import type {
  Book,
  Account,
  Entry,
  Actions,
  Action,
  Batch,
  Check,
  Rule,
  Posting,
  Mode,
  ImportData,
  Fingerprint,
  Requests,
  Preview,
} from '../shared/model.ts'
import { isCategory as validCategory, validDate, balance } from '../shared/ledger.ts'
import { check, preview, classify } from './import.ts'
import { connect } from './schema.ts'
type StoredAccount = Account & { schema: string | null; mapping: string | null; code: string }
function label(value: unknown, max = 100) {
  check(typeof value === 'string' && value.trim() && value.trim().length <= max && !value.includes('\0'))
  return value.trim()
}
function validAmount(value: number) {
  return Number.isSafeInteger(value) && Math.abs(value) <= 999999999999
}
export function openBook(path: string, mode: Mode) {
  const db = connect(path, mode)
  const one = <T>(sql: string, ...args: SQLInputValue[]) => db.prepare(sql).get(...args) as T | undefined
  const all = <T>(sql: string, ...args: SQLInputValue[]) => db.prepare(sql).all(...args) as T[]
  const run = (sql: string, ...args: SQLInputValue[]) => db.prepare(sql).run(...args)
  const config = () => one<Pick<Book, 'name' | 'revision'>>('SELECT name,revision FROM config')!
  const rules = () => all<Rule>('SELECT * FROM rules ORDER BY length(keyword) DESC,id DESC')
  const find = (id: number) => {
    check(Number.isInteger(id))
    const acc = one<StoredAccount>('SELECT * FROM funds WHERE id=?', id)
    check(acc, 'account')
    return acc
  }
  const locked = (id: number) =>
    one<{ last: string | null }>('SELECT MAX(month) AS last FROM reconciled WHERE account=?', id)
      ?.last || ''
  const editable = (id: number, date: string) => check(date.slice(0, 7) > locked(id), 'locked')
  const inspect = (b: ImportData) => {
    const data = preview(
      b.csv,
      find(b.account),
      b.mapping,
      all<Fingerprint>(
        'SELECT fingerprint,date,description,amount FROM activity WHERE account=? AND fingerprint IS NOT NULL',
        b.account,
      ),
      rules(),
      locked(b.account),
    )
    if (one('SELECT id FROM batches WHERE account=? AND source=?', b.account, data.source))
      for (const r of data.rows) r.duplicate = true
    return data
  }
  const state = (): Book => ({
    openings: all<Posting>(
      "SELECT id,debit,credit,cents FROM journal WHERE category='opening' ORDER BY id",
    ),
    ...config(),
    accounts: all<Account>('SELECT id,name,type,opening FROM funds ORDER BY id'),
    entries: all<Entry>(
      'SELECT id,account,date,description,amount,category,note,batch,debit,credit FROM activity ORDER BY date DESC,id DESC',
    ),
    batches: all<Batch>('SELECT id,account,filename,created,count FROM batches ORDER BY id DESC'),
    checks: all<Check>('SELECT * FROM reconciled ORDER BY month DESC'),
    rules: rules(),
  })

  const actions: { [K in Action]: (input: Actions[K]) => void } = {
    setup(b) {
      run('UPDATE config SET name=?', label(b.name, 60))
    },
    account(b) {
      check(['bank', 'credit'].includes(b.type) && validAmount(b.opening))
      const name = label(b.name, 60)
      check(!one('SELECT id FROM accounts WHERE name=? AND id<>?', name, b.id ?? 0), 'duplicateAccount')
      const opening = b.type === 'credit' ? -b.opening : b.opening
      if (b.id) {
        const old = find(b.id)
        check(old.type === b.type)
        if (old.opening !== opening) check(!locked(b.id), 'locked')
        run('UPDATE accounts SET name=? WHERE id=?', name, b.id)
      }
      const id =
        b.id || Number(run('INSERT INTO accounts(name,type) VALUES(?,?)', name, b.type).lastInsertRowid)
      if (opening)
        run(
          `INSERT INTO journal(account,fund,category,amount) VALUES(?,?,'opening',?)
        ON CONFLICT(account) WHERE category='opening' DO UPDATE SET amount=excluded.amount`,
          id,
          find(id).code,
          opening,
        )
      else run("DELETE FROM journal WHERE account=? AND category='opening'", id)
    },
    removeAccount(b) {
      find(b.id)
      check(!locked(b.id) && !one('SELECT id FROM activity WHERE account=?', b.id), 'notEmpty')
      run("DELETE FROM journal WHERE account=? AND category='opening'", b.id)
      run('DELETE FROM accounts WHERE id=?', b.id)
    },
    import(b) {
      const data = inspect(b)
      check(!data.incomplete && !data.errors.length, 'badCsv')
      const rows = data.rows.filter((r) => !r.duplicate)
      check(rows.length, 'duplicates')
      const batch = run(
        'INSERT INTO batches(account,filename,created,count,source) VALUES(?,?,?,?,?)',
        b.account,
        label(b.filename, 255),
        new Date().toISOString(),
        rows.length,
        data.source,
      ).lastInsertRowid
      const fund = find(b.account).code
      const insert = db.prepare(
        'INSERT INTO journal(account,fund,date,description,amount,category,batch,fingerprint) VALUES(?,?,?,?,?,?,?,?)',
      )
      for (const row of rows) {
        const category = b.overrides?.[row.line] ?? row.category
        check(validCategory(category))
        insert.run(
          b.account,
          fund,
          row.date,
          row.description,
          row.amount,
          category,
          batch,
          row.fingerprint,
        )
      }
      run(
        'UPDATE accounts SET schema=?,mapping=? WHERE id=?',
        data.schema,
        JSON.stringify(data.mapping),
        b.account,
      )
    },
    undo(b) {
      const batch = one<Batch>('SELECT * FROM batches WHERE id=?', b.id)
      check(batch)
      for (const row of all<{ date: string }>('SELECT date FROM activity WHERE batch=?', b.id))
        editable(batch.account, row.date)
      run('DELETE FROM batches WHERE id=?', b.id)
    },
    entry(b) {
      const fund = find(b.account).code
      check(validDate(b.date) && validAmount(b.amount) && b.amount && validCategory(b.category))
      const description = label(b.description, 500),
        note = b.note ? label(b.note, 500) : ''
      if (b.id) {
        const old = one<Entry>('SELECT * FROM activity WHERE id=?', b.id)
        check(old)
        if (old.batch || old.date.slice(0, 7) <= locked(old.account)) {
          check(
            old.date === b.date &&
              old.description === description &&
              old.amount === b.amount &&
              old.account === b.account,
            'locked',
          )
        } else editable(b.account, b.date)
        run(
          'UPDATE journal SET category=?,note=?,description=?,amount=?,date=?,account=?,fund=? WHERE id=?',
          b.category,
          note,
          description,
          b.amount,
          b.date,
          b.account,
          fund,
          b.id,
        )
      } else {
        editable(b.account, b.date)
        run(
          'INSERT INTO journal(account,fund,date,description,amount,category,note) VALUES(?,?,?,?,?,?,?)',
          b.account,
          fund,
          b.date,
          description,
          b.amount,
          b.category,
          note,
        )
      }
      if (b.keyword) actions.rule({ keyword: b.keyword, category: b.category })
    },
    removeEntry(b) {
      const row = one<Entry>('SELECT * FROM activity WHERE id=?', b.id)
      check(row && !row.batch)
      editable(row.account, row.date)
      run('DELETE FROM journal WHERE id=?', b.id)
    },
    rule(b) {
      const keyword = label(b.keyword, 120).toLowerCase().replace(/\s+/g, ' ')
      check(validCategory(b.category) && b.category !== 'pending')
      run(
        'INSERT INTO rules(keyword,category) VALUES(?,?) ON CONFLICT(keyword) DO UPDATE SET category=excluded.category',
        keyword,
        b.category,
      )
      const current = rules()
      for (const row of all<Pick<Entry, 'id' | 'description'>>(
        "SELECT id,description FROM activity WHERE category='pending'",
      )) {
        const category = classify(row.description, current)
        if (category !== 'pending') run('UPDATE journal SET category=? WHERE id=?', category, row.id)
      }
    },
    removeRule(b) {
      run('DELETE FROM rules WHERE id=?', b.id)
    },
    reconcile(b) {
      const acc = find(b.account)
      check(validDate(b.month + '-01') && validAmount(b.statement))
      check(b.month > locked(acc.id), 'locked')
      const rows = all<Pick<Entry, 'account' | 'date' | 'amount'>>(
        'SELECT account,date,amount FROM activity WHERE account=?',
        acc.id,
      )
      check(balance(acc, rows, b.month).closing === b.statement, 'mismatch')
      run('INSERT INTO reconciled VALUES(?,?,?)', acc.id, b.month, b.statement)
    },
    reopen(b) {
      check(locked(find(b.account).id) === b.month, 'latest')
      run('DELETE FROM reconciled WHERE account=? AND month=?', b.account, b.month)
    },
  }
  function execute<K extends keyof Requests>(
    action: K,
    b: Requests[K] & { revision: number },
  ): K extends 'preview' ? Preview : Book
  function execute(
    action: keyof Requests,
    b: Requests[keyof Requests] & { revision: number },
  ): Preview | Book {
    check(b && typeof b === 'object')
    if (action === 'preview') {
      check(config().revision === b.revision, 'stale')
      return inspect(b as ImportData)
    }
    check(Object.hasOwn(actions, action))
    db.exec('BEGIN IMMEDIATE')
    try {
      check(config().revision === b.revision, 'stale')
      // HTTP inputs are untrusted. Each handler validates its own fields before storing them.
      const apply = actions[action] as (payload: Actions[Action]) => void
      apply(b as Actions[Action])
      const { volume } = one<{ volume: number }>('SELECT coalesce(sum(cents),0) AS volume FROM journal')!
      check(Number.isSafeInteger(volume), 'overflow')
      run('UPDATE config SET revision=revision+1')
      db.exec('COMMIT')
    } catch (error) {
      db.exec('ROLLBACK')
      throw error
    }
    return state()
  }
  return { state, execute, db }
}
