import { createHash } from 'node:crypto'
import { matchTransfers, compatible } from '../shared/review.ts'
import type { Receipt } from '../shared/model.ts'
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
import { isCategory as validCategory, validDate, statementBalance } from '../shared/ledger.ts'
import { check, preview, savedMapping } from './import.ts'
import { normalize } from './banks.ts'
import { connect } from './schema.ts'
type StoredAccount = Account & { schema: string | null; mapping: string | null; code: string }
function label(value: unknown, max = 100) {
  check(typeof value === 'string' && value.trim() && value.trim().length <= max && !value.includes('\0'))
  return value.trim()
}
function validAmount(value: number) {
  return Number.isSafeInteger(value) && Math.abs(value) <= 999999999999
}
export function openBook(path: string, mode: Mode, key?: string) {
  const { db, persist } = connect(path, mode, key)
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
  const closed = () =>
    all<{ year: string }>('SELECT year FROM closures ORDER BY year DESC').map((r) => r.year)
  const cutoff = () => closed()[0] || ''
  const locked = (id: number) =>
    one<{ last: string | null }>('SELECT MAX(month) AS last FROM reconciled WHERE account=?', id)
      ?.last || ''
  const editable = (id: number, date: string) => check(date.slice(0, 7) > locked(id), 'locked')
  const inspect = (b: ImportData) => {
    const acc = find(b.account)
    const data = preview(
      b.csv,
      acc,
      b.mapping,
      all<Fingerprint>(
        'SELECT fingerprint,date,description,amount FROM activity WHERE account=? AND fingerprint IS NOT NULL',
        b.account,
      ),
      rules(),
      [locked(b.account), cutoff() + '-12'].sort().at(-1)!,
      b.sourceAccount,
    )
    const digest = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex')
    const route = (name: string) => digest([data.institution ?? '', normalize(name)])
    const origin = data.sourceAccount ? route(data.sourceAccount) : null
    const posted = all<{ origin: string; account: number }>(
      'SELECT DISTINCT origin,account FROM batches WHERE source=?',
      data.source,
    )
    if (data.sourceAccounts.length) {
      data.routed = data.sourceAccounts.flatMap((source) => {
        const hit = posted.find((r) => r.origin === route(source))
        return hit ? [{ source, account: hit.account }] : []
      })
      if (origin)
        data.routeConflict =
          !!one('SELECT 1 FROM batches WHERE origin=? AND account<>?', origin, b.account) ||
          posted.some((r) => r.account === b.account && r.origin !== origin)
    } else data.routeConflict = posted.some((r) => r.account !== b.account)
    // Replaying an overlapping file may fill holes left by undo. Preserve the
    // original interpretation so changing signs or dates cannot re-post it.
    const interpretation = digest(
      data.rows.map((r) => [
        r.date,
        r.description,
        r.amount,
        r.fingerprint.startsWith('id:') ? r.fingerprint : null,
      ]),
    )
    if (
      one(
        'SELECT 1 FROM batches WHERE account=? AND source=? AND interpretation<>?',
        b.account,
        data.source,
        interpretation,
      )
    )
      for (const r of data.rows) r.duplicate = true
    if (acc.configured)
      for (const r of data.rows)
        if (!r.duplicate && r.date < acc.configured)
          data.errors.push({ line: r.line, error: 'beforeStart' })
    return { data, origin, interpretation }
  }
  const state = (): Book => {
    const entries = all<Omit<Entry, 'parts' | 'asset'> & { parts: string | null; asset: string | null }>(
      'SELECT id,account,date,description,amount,category,note,batch,debit,credit,parts,asset FROM activity ORDER BY date DESC,id DESC',
    ).map<Entry>((r) => ({
      ...r,
      parts: r.parts ? JSON.parse(r.parts) : undefined,
      asset: r.asset ? JSON.parse(r.asset) : undefined,
    }))
    const index = new Map(entries.map((r) => [r.id, r]))
    for (const { id, name, entry } of all<Receipt & { entry: number }>(
      'SELECT id,name,entry FROM receipts ORDER BY id',
    )) {
      const row = index.get(entry)!
      ;(row.receipts ??= []).push({ id, name })
    }
    for (const { first, second } of all<Actions['pair']>('SELECT * FROM pairs')) {
      index.get(first)!.mate = second
      index.get(second)!.mate = first
    }
    const latest = cutoff()
    matchTransfers(entries.filter((e) => e.date.slice(0, 4) > latest))
    return {
      asOf: new Date().toISOString().slice(0, 10),
      closed: closed(),
      entries,
      openings: all<Posting>(
        "SELECT j.id,j.debit,j.credit,j.cents,f.start AS date FROM journal j JOIN funds f ON f.id=j.account WHERE category='opening' ORDER BY j.id",
      ),
      ...config(),
      accounts: all<Account>('SELECT id,name,type,opening,configured,start FROM funds ORDER BY id'),
      batches: all<Batch>('SELECT id,account,filename,created,count FROM batches ORDER BY id DESC'),
      checks: all<Check>('SELECT * FROM reconciled ORDER BY month DESC'),
      rules: rules(),
    }
  }
  // Compare the historical ledger inside the write transaction. This also protects
  // cascading deletes, inferred opening dates and retroactive rule changes.
  function frozen(year: string) {
    if (!year) return ''
    const b = state()
    const through = (date: string) => date.slice(0, 4) <= year
    return JSON.stringify([
      b.name,
      b.accounts.filter((a) => through(a.start)),
      b.openings.filter((o) => through(o.date)),
      b.entries.filter((r) => through(r.date)),
      b.checks.filter((c) => through(c.month)),
    ])
  }
  function unpair(id: number) {
    run('DELETE FROM pairs WHERE first=? OR second=?', id, id)
  }
  const actions: { [K in Action]: (input: Actions[K]) => void } = {
    closeYear({ year }) {
      check(
        typeof year === 'string' &&
          validDate(year + '-01-01') &&
          year > cutoff() &&
          year < new Date().toISOString().slice(0, 4),
        'closed',
      )
      const snapshot = state()
      check(
        !snapshot.entries.some((r) => r.date.slice(0, 4) <= year && r.category === 'pending'),
        'pending',
      )
      for (const row of snapshot.entries) {
        if (
          row.mate &&
          row.date.slice(0, 4) <= year &&
          !one('SELECT 1 FROM pairs WHERE first=? OR second=?', row.id, row.id)
        )
          run('INSERT INTO pairs VALUES(?,?)', row.id, row.mate)
      }
      run('INSERT INTO closures(year) VALUES(?)', year)
    },
    reopenYear({ year }) {
      check(year && year === cutoff(), 'closed')
      run('DELETE FROM closures WHERE year=?', year)
    },
    bulk({ ids, category }) {
      check(Array.isArray(ids) && ids.length && ids.length <= 10000 && validCategory(category))
      for (const id of ids) {
        check(
          Number.isSafeInteger(id) &&
            one('SELECT id FROM activity WHERE id=? AND parts IS NULL AND asset IS NULL', id),
          'split',
        )
        if (category !== 'transfer') unpair(id)
        run('UPDATE journal SET category=? WHERE id=?', category, id)
      }
    },
    pair({ first, second }) {
      const a = one<Entry>('SELECT * FROM activity WHERE id=?', first),
        b = one<Entry>('SELECT * FROM activity WHERE id=?', second)
      check(a && b && compatible(a, b))
      unpair(first)
      unpair(second)
      run('INSERT INTO pairs VALUES(?,?)', first, second)
    },
    setup(b) {
      run('UPDATE config SET name=?', label(b.name, 60))
    },
    account(b) {
      check(['bank', 'credit'].includes(b.type) && validAmount(b.opening))
      const name = label(b.name, 60)
      check(!one('SELECT id FROM accounts WHERE name=? AND id<>?', name, b.id ?? 0), 'duplicateAccount')
      const opening = b.type === 'credit' ? -b.opening : b.opening
      const configured = b.configured ?? null
      check(configured === null || validDate(configured))
      if (b.id) {
        const old = find(b.id)
        if (configured)
          check(
            !one('SELECT 1 FROM activity WHERE account=? AND date<?', b.id, configured),
            'beforeStart',
          )
        if (old.configured !== configured) check(!locked(b.id), 'locked')
        check(old.type === b.type)
        if (old.opening !== opening) check(!locked(b.id), 'locked')
        run('UPDATE accounts SET name=?,configured=? WHERE id=?', name, configured, b.id)
      }
      const id =
        b.id ||
        Number(
          run('INSERT INTO accounts(name,type,configured) VALUES(?,?,?)', name, b.type, configured)
            .lastInsertRowid,
        )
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
      const { data, origin, interpretation } = inspect(b)
      check(
        !data.routeConflict &&
          !data.incomplete &&
          !data.errors.length &&
          (!data.sourceAccounts.length || data.sourceAccount),
        'badCsv',
      )
      const rows = data.rows.filter((r) => !r.duplicate)
      check(rows.length, 'duplicates')
      const batch = run(
        'INSERT INTO batches(account,filename,created,count,source,origin,interpretation) VALUES(?,?,?,?,?,?,?)',
        b.account,
        label(b.filename, 255),
        new Date().toISOString(),
        rows.length,
        data.source,
        origin,
        interpretation,
      ).lastInsertRowid
      const fund = find(b.account).code
      const insert = db.prepare(
        'INSERT INTO journal(account,fund,date,description,amount,category,batch,fingerprint,note) VALUES(?,?,?,?,?,?,?,?,?)',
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
          row.note,
        )
      }
      run(
        'UPDATE accounts SET schema=?,mapping=? WHERE id=?',
        data.schema,
        savedMapping(data),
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
      const acc = find(b.account)
      const fund = acc.code
      check(validDate(b.date) && validAmount(b.amount) && b.amount)
      check(!acc.configured || b.date >= acc.configured, 'beforeStart')
      let parts = null,
        asset = null
      if (b.parts !== undefined) {
        check(Array.isArray(b.parts) && b.parts.length >= 2 && b.parts.length <= 20, 'split')
        const items = b.parts.map((p) => {
          check(
            p &&
              validCategory(p.category) &&
              !['pending', 'transfer', 'equipment'].includes(p.category) &&
              validAmount(p.amount) &&
              p.amount,
            'split',
          )
          return { category: p.category, amount: p.amount }
        })
        check(items.reduce((sum, p) => sum + p.amount, 0) === b.amount && !b.keyword, 'split')
        parts = JSON.stringify(items)
        b.category = 'split'
      } else check(validCategory(b.category))
      if (b.asset) {
        const { service, months, residual } = b.asset
        check(
          b.category === 'equipment' &&
            b.amount < 0 &&
            validDate(service) &&
            service >= b.date &&
            Number.isInteger(months) &&
            months > 0 &&
            months <= 600 &&
            validAmount(residual) &&
            residual >= 0 &&
            residual < -b.amount,
          'asset',
        )
        asset = JSON.stringify({ service, months, residual })
      }
      const description = label(b.description, 500),
        note = b.note ? label(b.note, 500) : ''
      if (b.id) {
        const old = one<Entry>('SELECT * FROM activity WHERE id=?', b.id)
        check(old)
        if (
          old.category === 'transfer' &&
          (b.category !== 'transfer' ||
            old.date !== b.date ||
            old.account !== b.account ||
            old.amount !== b.amount)
        )
          unpair(old.id)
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
          'UPDATE journal SET category=?,note=?,description=?,amount=?,date=?,account=?,fund=?,parts=?,asset=? WHERE id=?',
          b.category,
          note,
          description,
          b.amount,
          b.date,
          b.account,
          fund,
          parts,
          asset,
          b.id,
        )
      } else {
        editable(b.account, b.date)
        run(
          'INSERT INTO journal(account,fund,date,description,amount,category,note,parts,asset) VALUES(?,?,?,?,?,?,?,?,?)',
          b.account,
          fund,
          b.date,
          description,
          b.amount,
          b.category,
          note,
          parts,
          asset,
        )
      }
      const id = b.id || one<{ id: number }>('SELECT last_insert_rowid() AS id')!.id
      if (b.discard) {
        check(Array.isArray(b.discard))
        for (const file of b.discard)
          check(run('DELETE FROM receipts WHERE id=? AND entry=?', file, id).changes)
      }
      if (b.upload) {
        const name = label(b.upload.name, 180)
        check(typeof b.upload.base64 === 'string' && !/[\\/\x00-\x1f]/.test(name), 'receipt')
        const data = Buffer.from(b.upload.base64, 'base64')
        check(
          data.length <= 6 * 1024 * 1024 &&
            data.toString('base64') === b.upload.base64 &&
            ((/\.pdf$/i.test(name) && data.subarray(0, 5).toString() === '%PDF-') ||
              (/\.jpe?g$/i.test(name) && data.subarray(0, 3).toString('hex') === 'ffd8ff') ||
              (/\.png$/i.test(name) && data.subarray(0, 8).toString('hex') === '89504e470d0a1a0a')),
          'receipt',
        )
        const digest = createHash('sha256').update(data).digest('hex')
        check(!one('SELECT 1 FROM receipts WHERE entry=? AND digest=?', id, digest), 'receipt')
        run('INSERT INTO receipts(entry,name,digest,data) VALUES(?,?,?,?)', id, name, digest, data)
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
        const text = normalize(row.description)
        if (current.find((r) => text.includes(r.keyword))?.keyword === keyword)
          run('UPDATE journal SET category=? WHERE id=?', b.category, row.id)
      }
    },
    removeRule(b) {
      run('DELETE FROM rules WHERE id=?', b.id)
    },
    reconcile(b) {
      const acc = find(b.account)
      check(validDate(b.month + '-01') && validAmount(b.statement))
      check(!acc.configured || b.month >= acc.configured.slice(0, 7), 'beforeStart')
      check(b.month > locked(acc.id), 'locked')
      const rows = all<Pick<Entry, 'account' | 'date' | 'amount'>>(
        'SELECT account,date,amount FROM activity WHERE account=?',
        acc.id,
      )
      check(statementBalance(acc, rows, b.month).closing === b.statement, 'mismatch')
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
      return inspect(b as ImportData).data
    }
    check(Object.hasOwn(actions, action))
    db.exec('BEGIN IMMEDIATE')
    try {
      check(config().revision === b.revision, 'stale')
      // HTTP inputs are untrusted. Each handler validates its own fields before storing them.
      const apply = actions[action] as (payload: Actions[Action]) => void
      const year = action === 'reopenYear' ? closed()[1] || '' : cutoff(),
        before = frozen(year)
      apply(b as Actions[Action])
      check(before === frozen(year), 'closed')
      const { volume } = one<{ volume: number }>(
        'SELECT coalesce(sum(debit),0) + coalesce((SELECT sum(abs(amount)) FROM journal WHERE asset IS NOT NULL),0) AS volume FROM journal_lines',
      )!
      check(Number.isSafeInteger(volume), 'overflow')
      run('UPDATE config SET revision=revision+1')
      db.exec('COMMIT')
    } catch (error) {
      db.exec('ROLLBACK')
      throw error
    }
    persist()
    return state()
  }
  return { state, execute, db, config }
}
