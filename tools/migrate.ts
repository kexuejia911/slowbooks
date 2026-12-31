// SPDX-License-Identifier: Apache-2.0
import { DatabaseSync } from 'node:sqlite'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { existsSync, mkdtempSync, linkSync, rmSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { isDeepStrictEqual } from 'node:util'

// Offline only. This file must never be included in a server image.
export function migrate(input: string, output: string, target: string) {
  if (!['local', 'cloudflare'].includes(target)) throw Error('Choose local or cloudflare')
  if (existsSync(output)) throw Error('Destination already exists')
  process.umask(0o077)
  const dir = mkdtempSync(join(dirname(resolve(output)), '.migration-'))
  const temp = join(dir, 'ledger.sqlite')
  const source = new DatabaseSync(input, { readOnly: true })
  let dest
  try {
    if (source.prepare('PRAGMA user_version').get()?.user_version !== 2)
      throw Error('Unsupported ledger format')
    const original = source.prepare('SELECT mode FROM deployment WHERE id=1').get()?.mode
    if (
      typeof original !== 'string' ||
      !['cloudflare', 'local'].includes(original) ||
      original === target
    )
      throw Error('Unexpected source edition')
    source.prepare('VACUUM INTO ?').run(temp)
    dest = new DatabaseSync(temp)
    dest.exec('PRAGMA journal_mode=DELETE; BEGIN IMMEDIATE')
    const trigger = dest
      .prepare("SELECT sql FROM sqlite_master WHERE type='trigger' AND name='permanent_mode'")
      .get()
    if (typeof trigger?.sql !== 'string') throw Error('Unknown schema')
    dest.exec('DROP TRIGGER permanent_mode')
    dest.prepare('UPDATE deployment SET mode=? WHERE id=1').run(target)
    dest.exec(trigger.sql)
    dest.exec('COMMIT')
    if (
      dest.prepare('PRAGMA integrity_check').get()?.integrity_check !== 'ok' ||
      dest.prepare('PRAGMA foreign_key_check').all().length ||
      dest.prepare('SELECT mode FROM deployment WHERE id=1').get()?.mode !== target
    )
      throw Error('Integrity check failed')
    for (const table of [
      'config',
      'accounts',
      'journal',
      'batches',
      'rules',
      'reconciled',
      'closures',
      'pairs',
      'receipts',
      'audit',
      'sqlite_sequence',
    ]) {
      const rows = (db: DatabaseSync) =>
        db.prepare('SELECT * FROM ' + table + ' ORDER BY rowid').iterate()
      const copy = rows(dest)
      for (const row of rows(source))
        if (!isDeepStrictEqual(row, copy.next().value)) throw Error('Verification failed: ' + table)
      if (!copy.next().done) throw Error('Row count mismatch')
    }
    dest.close()
    dest = null
    linkSync(temp, output)
  } finally {
    if (dest) dest.close()
    source.close()
    rmSync(dir, { recursive: true, force: true })
  }
}
if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [from, to, mode, confirm] = process.argv.slice(2)
  if (!from || !to || confirm !== '--offline')
    throw Error(
      'Stop the server. Usage: node tools/migrate.ts source.sqlite new.sqlite cloudflare|local --offline',
    )
  migrate(from, to, mode)
  console.log('Verified. Original retained. Target edition:', mode)
}
