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
 configured TEXT, created TEXT NOT NULL DEFAULT (date('now')), type TEXT NOT NULL CHECK(type IN ('bank','credit')), schema TEXT, mapping TEXT,
 code TEXT AS ((CASE type WHEN 'bank' THEN '1000-' ELSE '2000-' END) || id) STORED,
 UNIQUE(id,code)
) STRICT;
CREATE TABLE batches (id INTEGER PRIMARY KEY AUTOINCREMENT, account INTEGER NOT NULL REFERENCES accounts(id),
 filename TEXT NOT NULL, created TEXT NOT NULL, count INTEGER NOT NULL, source TEXT NOT NULL,
 UNIQUE(account,source), UNIQUE(id,account)) STRICT;
CREATE TABLE journal (
 id INTEGER PRIMARY KEY AUTOINCREMENT, account INTEGER NOT NULL, fund TEXT NOT NULL,
 date TEXT, description TEXT NOT NULL DEFAULT '', amount INTEGER NOT NULL CHECK(amount<>0 AND abs(amount)<=999999999999),
 parts TEXT, asset TEXT, category TEXT NOT NULL, note TEXT NOT NULL DEFAULT '', batch INTEGER, fingerprint TEXT,
 contra TEXT AS (CASE category ${contra} END) VIRTUAL NOT NULL,
 debit TEXT AS (CASE WHEN amount>0 THEN fund ELSE contra END) STORED NOT NULL,
 credit TEXT AS (CASE WHEN amount>0 THEN contra ELSE fund END) STORED NOT NULL,
 cents INTEGER AS (abs(amount)) STORED NOT NULL,
 CHECK(debit<>credit),
 CHECK((category='split')=(parts IS NOT NULL)),
 CHECK(parts IS NULL OR (json_valid(parts) AND json_array_length(parts) BETWEEN 2 AND 20)),
 CHECK(asset IS NULL OR (category='equipment' AND amount<0 AND json_valid(asset))),
 CHECK((category='opening' AND date IS NULL AND batch IS NULL) OR (category<>'opening' AND date IS NOT NULL)),
 FOREIGN KEY(account,fund) REFERENCES accounts(id,code),
 FOREIGN KEY(batch,account) REFERENCES batches(id,account) ON DELETE CASCADE,
 UNIQUE(account,fingerprint)
) STRICT;
CREATE UNIQUE INDEX single_opening ON journal(account) WHERE category='opening';
CREATE INDEX by_account ON journal(account,date);
CREATE INDEX by_date ON journal(date DESC,id DESC);
CREATE VIEW funds AS SELECT a.*,coalesce(a.configured,
 (SELECT min(month)||'-01' FROM (SELECT substr(date,1,7) AS month FROM journal WHERE account=a.id UNION ALL SELECT month FROM reconciled WHERE account=a.id)),a.created) AS start, coalesce(j.amount,0) AS opening FROM accounts a LEFT JOIN journal j ON j.account=a.id AND j.category='opening';
CREATE VIEW activity AS SELECT * FROM journal WHERE date IS NOT NULL;
CREATE VIEW journal_lines AS
 WITH postings AS (
 SELECT j.id,coalesce(j.date,a.start) AS date,j.fund AS fund,j.contra,j.amount FROM journal j JOIN funds a ON j.account=a.id
 UNION ALL SELECT j.id,j.date,'1810',CASE json_extract(p.value,'$.category') ${contra} END,json_extract(p.value,'$.amount') FROM journal j,json_each(j.parts) p)
 SELECT id,date,fund AS code,max(amount,0) AS debit,max(-amount,0) AS credit FROM postings
 UNION ALL SELECT id,date,contra AS code,max(-amount,0),max(amount,0) FROM postings;
CREATE TABLE reconciled (account INTEGER REFERENCES accounts(id), month TEXT, statement INTEGER NOT NULL, PRIMARY KEY(account,month)) STRICT;
CREATE TABLE rules (id INTEGER PRIMARY KEY AUTOINCREMENT, keyword TEXT NOT NULL UNIQUE, category TEXT NOT NULL) STRICT;
CREATE TABLE closures(year TEXT PRIMARY KEY, created TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP) STRICT;
CREATE TABLE pairs(first INTEGER PRIMARY KEY REFERENCES journal(id) ON DELETE CASCADE, second INTEGER NOT NULL UNIQUE REFERENCES journal(id) ON DELETE CASCADE) STRICT;
CREATE TABLE receipts(id INTEGER PRIMARY KEY AUTOINCREMENT,entry INTEGER NOT NULL REFERENCES journal(id) ON DELETE CASCADE,name TEXT NOT NULL,digest TEXT NOT NULL,data BLOB NOT NULL,UNIQUE(entry,digest)) STRICT;
CREATE INDEX receipt_entry ON receipts(entry);
CREATE TABLE audit(id INTEGER PRIMARY KEY,created TEXT DEFAULT CURRENT_TIMESTAMP, revision INTEGER, entity TEXT, operation TEXT, previous TEXT, current TEXT) STRICT;
CREATE TRIGGER audit_no_update BEFORE UPDATE ON audit BEGIN SELECT RAISE(ABORT,'Immutable history'); END;
CREATE TRIGGER audit_no_delete BEFORE DELETE ON audit BEGIN SELECT RAISE(ABORT,'Immutable history'); END;
PRAGMA user_version=2;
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
      // Write history in the same transaction, including cascaded deletes, without copying receipt bytes.
      for (const [table, keys] of Object.entries({
        config: 'name',
        accounts: 'id name type configured created',
        batches: 'id account filename count',
        journal: 'id account date description amount category note parts asset batch',
        rules: 'id keyword category',
        reconciled: 'account month statement',
        closures: 'year',
        pairs: 'first second',
        receipts: 'id entry name digest',
      })) {
        const record = (side: string) =>
          'json_object(' +
          keys
            .split(' ')
            .map((k) => "'" + k + "'," + side + '.' + k)
            .join(',') +
          ')'
        for (const op of ['INSERT', 'UPDATE', 'DELETE']) {
          const before = op === 'INSERT' ? 'NULL' : record('OLD')
          const after = op === 'DELETE' ? 'NULL' : record('NEW')
          db.exec(
            'CREATE TRIGGER log_' +
              table +
              '_' +
              op +
              ' AFTER ' +
              op +
              ' ON ' +
              table +
              ' WHEN ' +
              before +
              ' IS NOT ' +
              after +
              " BEGIN INSERT INTO audit(revision,entity,operation,previous,current) SELECT revision+1,'" +
              table +
              "','" +
              op +
              "'," +
              before +
              ',' +
              after +
              ' FROM config; END;',
          )
        }
      }
      db.prepare('INSERT INTO deployment VALUES(1,?)').run(mode)
    } else if (db.prepare('PRAGMA user_version').get()?.user_version !== 2) {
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
