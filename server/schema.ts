import { DatabaseSync } from 'node:sqlite'
import type { Mode } from '../shared/model.ts'
import { offsets } from '../shared/accounting.ts'

// Double-entry pair per source row. Both legs have the same positive cent amount by
// construction. SQLite recomputes the two sides on every edit or reclassification.
const contra = Object.entries(offsets)
  .map(([key, code]) => "WHEN '" + key + "' THEN '" + code + "'")
  .join(' ')
const schema = `
CREATE TABLE deployment (id INTEGER PRIMARY KEY CHECK (id=1), mode TEXT NOT NULL CHECK(mode IN ('cloudflare','local')));
CREATE TRIGGER permanent_mode BEFORE UPDATE ON deployment BEGIN SELECT RAISE(ABORT,'Immutable mode'); END;
CREATE TRIGGER permanent_row BEFORE DELETE ON deployment BEGIN SELECT RAISE(ABORT,'Immutable mode'); END;
CREATE TABLE config (id INTEGER PRIMARY KEY, name TEXT NOT NULL, revision INTEGER NOT NULL) STRICT;
INSERT INTO config VALUES(1,'',0);
CREATE TABLE accounts (
 id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL UNIQUE COLLATE NOCASE,
 type TEXT NOT NULL CHECK(type IN ('bank','credit')), schema TEXT, mapping TEXT,
 code TEXT AS ((CASE type WHEN 'bank' THEN '1000-' ELSE '2000-' END) || id) STORED,
 UNIQUE(id,code)
) STRICT;
CREATE TABLE batches (id INTEGER PRIMARY KEY AUTOINCREMENT, account INTEGER NOT NULL REFERENCES accounts(id),
 filename TEXT NOT NULL, created TEXT NOT NULL, count INTEGER NOT NULL, source TEXT NOT NULL,
 UNIQUE(account,source), UNIQUE(id,account)) STRICT;
CREATE TABLE journal (
 id INTEGER PRIMARY KEY AUTOINCREMENT, account INTEGER NOT NULL, fund TEXT NOT NULL,
 date TEXT, description TEXT NOT NULL DEFAULT '', amount INTEGER NOT NULL CHECK(amount<>0 AND abs(amount)<=999999999999),
 category TEXT NOT NULL, note TEXT NOT NULL DEFAULT '', batch INTEGER, fingerprint TEXT,
 contra TEXT AS (CASE category ${contra} END) VIRTUAL NOT NULL,
 debit TEXT AS (CASE WHEN amount>0 THEN fund ELSE contra END) STORED NOT NULL,
 credit TEXT AS (CASE WHEN amount>0 THEN contra ELSE fund END) STORED NOT NULL,
 cents INTEGER AS (abs(amount)) STORED NOT NULL,
 CHECK(debit<>credit),
 CHECK((category='opening' AND date IS NULL AND batch IS NULL) OR (category<>'opening' AND date IS NOT NULL)),
 FOREIGN KEY(account,fund) REFERENCES accounts(id,code),
 FOREIGN KEY(batch,account) REFERENCES batches(id,account) ON DELETE CASCADE,
 UNIQUE(account,fingerprint)
) STRICT;
CREATE UNIQUE INDEX single_opening ON journal(account) WHERE category='opening';
CREATE INDEX by_date ON journal(date DESC,id DESC);
CREATE VIEW funds AS SELECT a.*, coalesce(j.amount,0) AS opening FROM accounts a LEFT JOIN journal j ON j.account=a.id AND j.category='opening';
CREATE VIEW activity AS SELECT * FROM journal WHERE date IS NOT NULL;
CREATE VIEW journal_lines AS
 SELECT id,date,debit AS code,cents AS debit,0 AS credit FROM journal
 UNION ALL SELECT id,date,credit AS code,0 AS debit,cents AS credit FROM journal;
CREATE TABLE reconciled (account INTEGER REFERENCES accounts(id), month TEXT, statement INTEGER NOT NULL, PRIMARY KEY(account,month)) STRICT;
CREATE TABLE rules (id INTEGER PRIMARY KEY AUTOINCREMENT, keyword TEXT NOT NULL UNIQUE, category TEXT NOT NULL) STRICT;
PRAGMA user_version=1;
`
export function connect(path: string, mode: Mode) {
  if (mode !== 'cloudflare' && mode !== 'local') throw Error('Invalid edition')
  const db = new DatabaseSync(path)
  try {
    db.exec('PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000; BEGIN IMMEDIATE')
    const existing = db
      .prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'")
      .get()
    if (!existing) {
      db.exec(schema)
      db.prepare('INSERT INTO deployment VALUES(1,?)').run(mode)
    } else if (db.prepare('PRAGMA user_version').get()?.user_version !== 1) {
      throw Error('Unsupported ledger format. Use a fresh data directory.')
    }
    if (db.prepare('SELECT mode FROM deployment WHERE id=1').get()?.mode !== mode)
      throw Error('Authentication mode does not match this ledger. Use the original release.')
    db.exec('COMMIT; PRAGMA journal_mode=WAL')
    return db
  } catch (error) {
    db.close()
    throw error
  }
}
