// SPDX-License-Identifier: Apache-2.0
import type { DatabaseSync } from 'node:sqlite'
import { readVerified, verifyLedger } from '../server/schema.ts'
import { ledgerKey, writeStorage, emptyDestination } from '../server/storage.ts'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { existsSync, mkdtempSync, linkSync, rmSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { isDeepStrictEqual } from 'node:util'

// Offline only. This file must never be included in a server image.
export function migrate(input: string, output: string, target: string, encodedKey: string) {
  if (!['local', 'cloudflare'].includes(target)) throw Error('Choose local or cloudflare')
  emptyDestination(output)
  const key = ledgerKey(encodedKey)
  const original = target === 'local' ? 'cloudflare' : 'local'
  process.umask(0o077)
  const dir = mkdtempSync(join(dirname(resolve(output)), '.migration-'))
  const temp = join(dir, 'ledger.sqlite')
  let source: DatabaseSync | undefined, dest: DatabaseSync | undefined
  try {
    source = readVerified(input, key, original).db
    dest = readVerified(input, key, original).db
    dest.exec('BEGIN IMMEDIATE')
    const trigger = dest
      .prepare("SELECT sql FROM sqlite_master WHERE type='trigger' AND name='permanent_mode'")
      .get()
    if (typeof trigger?.sql !== 'string') throw Error('Unknown schema')
    dest.exec('DROP TRIGGER permanent_mode')
    dest.prepare('UPDATE deployment SET mode=? WHERE id=1').run(target)
    dest.exec(trigger.sql)
    dest.exec('COMMIT')
    const next = target === 'local' ? 'local' : 'cloudflare'
    verifyLedger(dest, next)
    writeStorage(temp, key, dest)
    dest.close()
    dest = readVerified(temp, key, next).db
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
    emptyDestination(output)
    linkSync(temp, output)
  } finally {
    dest?.close()
    source?.close()
    rmSync(dir, { recursive: true, force: true })
  }
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [from, to, mode, confirm] = process.argv.slice(2)
  if (!from || !to || confirm !== '--offline')
    throw Error(
      'Stop the server. Usage: node tools/migrate.ts source.sqlite new.sqlite cloudflare|local --offline',
    )
  if (existsSync('.env')) process.loadEnvFile()
  migrate(from, to, mode, process.env.LEDGER_ENCRYPTION_KEY || '')
  console.log('Verified. Original retained. Target edition:', mode)
}
