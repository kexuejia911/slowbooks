import { DatabaseSync } from 'node:sqlite'
import { categories, validDate, balance } from '../shared/ledger.js'
import { check, preview, classify } from './import.js'

function label(value, max = 100) {
  check(typeof value === 'string' && value.trim() && value.trim().length <= max && !value.includes('\0'))
  return value.trim()
}
function validAmount(value) {
  return Number.isSafeInteger(value) && Math.abs(value) <= 999999999999
}
const validCategory = (value) => typeof value === 'string' && Object.hasOwn(categories, value)

export function openBook(path, mode) {
  check(mode === 'cloudflare' || mode === 'local')
  const db = new DatabaseSync(path)
  // Bind the authentication mode to the ledger before serving any requests.
  db.exec('PRAGMA busy_timeout=5000; BEGIN IMMEDIATE')
  try {
    const existing = db
      .prepare("SELECT count(*) AS n FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'")
      .get().n
    if (!existing) {
      db.exec(`CREATE TABLE deployment (id INTEGER PRIMARY KEY CHECK (id=1), mode TEXT NOT NULL CHECK(mode IN ('cloudflare','local')));
        CREATE TRIGGER permanent_mode BEFORE UPDATE ON deployment BEGIN SELECT RAISE(ABORT,'Immutable mode'); END;
        CREATE TRIGGER permanent_row BEFORE DELETE ON deployment BEGIN SELECT RAISE(ABORT,'Immutable mode'); END;`)
      db.prepare('INSERT INTO deployment VALUES(1,?)').run(mode)
    }
    if (db.prepare('SELECT mode FROM deployment WHERE id=1').get()?.mode !== mode)
      throw new Error('Authentication mode does not match this ledger. Use the original release.')
    db.exec('COMMIT')
  } catch (error) {
    db.exec('ROLLBACK')
    db.close()
    throw error
  }
  db.exec(`PRAGMA foreign_keys=ON;
    PRAGMA journal_mode=WAL;
    CREATE TABLE IF NOT EXISTS config (id INTEGER PRIMARY KEY, name TEXT, revision INTEGER);
    INSERT OR IGNORE INTO config VALUES(1,'',0);
    CREATE TABLE IF NOT EXISTS accounts (id INTEGER PRIMARY KEY, name TEXT NOT NULL UNIQUE COLLATE NOCASE, type TEXT, opening INTEGER, schema TEXT, mapping TEXT);
    CREATE TABLE IF NOT EXISTS batches (id INTEGER PRIMARY KEY AUTOINCREMENT, account INTEGER REFERENCES accounts(id), filename TEXT, created TEXT, count INTEGER, source TEXT, UNIQUE(account,source));
    CREATE TABLE IF NOT EXISTS entries (id INTEGER PRIMARY KEY AUTOINCREMENT, account INTEGER REFERENCES accounts(id), date TEXT, description TEXT, amount INTEGER, category TEXT, note TEXT DEFAULT '', batch INTEGER REFERENCES batches(id) ON DELETE CASCADE, fingerprint TEXT, UNIQUE(account,fingerprint));
    CREATE TABLE IF NOT EXISTS reconciled (account INTEGER REFERENCES accounts(id), month TEXT, statement INTEGER, PRIMARY KEY(account,month));
    CREATE TABLE IF NOT EXISTS rules (id INTEGER PRIMARY KEY AUTOINCREMENT, keyword TEXT UNIQUE, category TEXT);
    CREATE INDEX IF NOT EXISTS by_date ON entries(date DESC,id DESC);`)
  const one = (sql, ...args) => db.prepare(sql).get(...args)
  const all = (sql, ...args) => db.prepare(sql).all(...args)
  const run = (sql, ...args) => db.prepare(sql).run(...args)
  const config = () => one('SELECT name,revision FROM config')
  const rules = () => all('SELECT * FROM rules ORDER BY length(keyword) DESC,id DESC')
  const find = (id) => {
    check(Number.isInteger(id))
    const acc = one('SELECT * FROM accounts WHERE id=?', id)
    check(acc, 'account')
    return acc
  }
  const locked = (id) => one('SELECT MAX(month) AS last FROM reconciled WHERE account=?', id).last || ''
  const editable = (id, date) => check(date.slice(0, 7) > locked(id), 'locked')
  const inspect = (b) => {
    const data = preview(
      b.csv,
      find(b.account),
      b.mapping,
      all(
        'SELECT fingerprint,date,description,amount FROM entries WHERE account=? AND fingerprint IS NOT NULL',
        b.account,
      ),
      rules(),
      locked(b.account),
    )
    if (one('SELECT id FROM batches WHERE account=? AND source=?', b.account, data.source))
      for (const r of data.rows) r.duplicate = true
    return data
  }
  const state = () => ({
    ...config(),
    accounts: all('SELECT id,name,type,opening FROM accounts'),
    entries: all(
      'SELECT id,account,date,description,amount,category,note,batch FROM entries ORDER BY date DESC,id DESC',
    ),
    batches: all('SELECT id,account,filename,created,count FROM batches ORDER BY id DESC'),
    checks: all('SELECT * FROM reconciled ORDER BY month DESC'),
    rules: rules(),
  })

  const actions = {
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
        run('UPDATE accounts SET opening=?, name=? WHERE id=?', opening, name, b.id)
      } else run('INSERT INTO accounts(name,type,opening) VALUES(?,?,?)', name, b.type, opening)
    },
    removeAccount(b) {
      find(b.id)
      check(!locked(b.id) && !one('SELECT id FROM entries WHERE account=?', b.id), 'notEmpty')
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
      const insert = db.prepare(
        'INSERT INTO entries(account,date,description,amount,category,batch,fingerprint) VALUES(?,?,?,?,?,?,?)',
      )
      for (const row of rows) {
        const category = b.overrides?.[row.line] ?? row.category
        check(validCategory(category))
        insert.run(b.account, row.date, row.description, row.amount, category, batch, row.fingerprint)
      }
      run(
        'UPDATE accounts SET schema=?,mapping=? WHERE id=?',
        data.schema,
        JSON.stringify(data.mapping),
        b.account,
      )
    },
    undo(b) {
      const batch = one('SELECT * FROM batches WHERE id=?', b.id)
      check(batch)
      for (const row of all('SELECT date FROM entries WHERE batch=?', b.id))
        editable(batch.account, row.date)
      run('DELETE FROM batches WHERE id=?', b.id)
    },
    entry(b) {
      find(b.account)
      check(validDate(b.date) && validAmount(b.amount) && b.amount && validCategory(b.category))
      const description = label(b.description, 500),
        note = b.note ? label(b.note, 500) : ''
      if (b.id) {
        const old = one('SELECT * FROM entries WHERE id=?', b.id)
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
          'UPDATE entries SET category=?,note=?,description=?,amount=?,date=?,account=? WHERE id=?',
          b.category,
          note,
          description,
          b.amount,
          b.date,
          b.account,
          b.id,
        )
      } else {
        editable(b.account, b.date)
        run(
          'INSERT INTO entries(account,date,description,amount,category,note) VALUES(?,?,?,?,?,?)',
          b.account,
          b.date,
          description,
          b.amount,
          b.category,
          note,
        )
      }
      if (b.keyword) actions.rule(b)
    },
    removeEntry(b) {
      const row = one('SELECT * FROM entries WHERE id=?', b.id)
      check(row && !row.batch)
      editable(row.account, row.date)
      run('DELETE FROM entries WHERE id=?', b.id)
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
      for (const row of all("SELECT id,description FROM entries WHERE category='pending'")) {
        const category = classify(row.description, current)
        if (category !== 'pending') run('UPDATE entries SET category=? WHERE id=?', category, row.id)
      }
    },
    removeRule(b) {
      run('DELETE FROM rules WHERE id=?', b.id)
    },
    reconcile(b) {
      const acc = find(b.account)
      check(validDate(b.month + '-01') && validAmount(b.statement))
      check(b.month > locked(acc.id), 'locked')
      const rows = all('SELECT account,date,amount FROM entries WHERE account=?', acc.id)
      check(balance(acc, rows, b.month).closing === b.statement, 'mismatch')
      run('INSERT INTO reconciled VALUES(?,?,?)', acc.id, b.month, b.statement)
    },
    reopen(b) {
      check(locked(find(b.account).id) === b.month, 'latest')
      run('DELETE FROM reconciled WHERE account=? AND month=?', b.account, b.month)
    },
  }
  function execute(action, b) {
    check(b && typeof b === 'object')
    check(config().revision === b.revision, 'stale')
    if (action === 'preview') return inspect(b)
    check(Object.hasOwn(actions, action))
    db.exec('BEGIN IMMEDIATE')
    try {
      actions[action](b)
      const { volume } = one(
        'SELECT coalesce(sum(abs(amount)),0) + (SELECT coalesce(sum(abs(opening)),0) FROM accounts) AS volume FROM entries',
      )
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
