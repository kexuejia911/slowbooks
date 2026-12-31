import { backup, DatabaseSync } from 'node:sqlite'
import { createHash, randomUUID } from 'node:crypto'
import {
  mkdirSync,
  existsSync,
  readdirSync,
  renameSync,
  unlinkSync,
  copyFileSync,
  constants,
  linkSync,
} from 'node:fs'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { decryptSnapshot, type remoteBackups } from './remote.ts'
import type { Mode } from '../shared/model.ts'

export function verify(file: string, mode: Mode) {
  const copy = new DatabaseSync(file, { readOnly: true })
  try {
    if (
      !['local', 'cloudflare'].includes(mode) ||
      copy.prepare('PRAGMA user_version').get()?.user_version !== 2 ||
      copy.prepare('SELECT mode FROM deployment WHERE id=1').get()?.mode !== mode ||
      copy.prepare('PRAGMA integrity_check').get()?.integrity_check !== 'ok' ||
      copy.prepare('PRAGMA foreign_key_check').get() ||
      copy.prepare('SELECT id FROM journal_lines GROUP BY id HAVING sum(debit)<>sum(credit)').get() ||
      copy
        .prepare(
          "SELECT id FROM journal WHERE category='split' AND amount IS NOT (SELECT sum(json_extract(value,'$.amount')) FROM json_each(parts))",
        )
        .get()
    )
      throw Error('Ledger verification failed')
    for (const file of copy.prepare('SELECT data,digest FROM receipts').iterate()) {
      if (
        !(file.data instanceof Uint8Array) ||
        createHash('sha256').update(file.data).digest('hex') !== file.digest
      )
        throw Error('Receipt verification failed')
    }
    return Number(copy.prepare('SELECT revision FROM config WHERE id=1').get()!.revision)
  } finally {
    copy.close()
  }
}

// Restore into a clean location only. A stale WAL must never be replayed onto a copy.
function destination(output: string) {
  if (['', '-wal', '-shm', '-journal'].some((ext) => existsSync(output + ext)))
    throw Error('Destination already exists')
  return output + '.' + randomUUID()
}
export async function restoreEncrypted(input: string, output: string, mode: Mode, key?: string) {
  const temp = destination(output)
  try {
    await decryptSnapshot(input, temp, key)
    verify(temp, mode)
    linkSync(temp, output)
  } finally {
    if (existsSync(temp)) unlinkSync(temp)
  }
}
export function restore(input: string, output: string, mode: Mode) {
  const temp = destination(output)
  copyFileSync(input, temp, constants.COPYFILE_EXCL)
  try {
    verify(temp, mode)
    linkSync(temp, output)
  } finally {
    unlinkSync(temp)
  }
}

export function snapshots(
  db: DatabaseSync,
  mode: Mode,
  dir: string,
  remote?: ReturnType<typeof remoteBackups>,
) {
  const status = { verified: '', revision: 0, failed: false, remote: remote?.status }
  let active: Promise<void> | undefined
  async function write() {
    const temp = join(dir, '.pending-' + randomUUID())
    try {
      mkdirSync(dir, { recursive: true, mode: 0o700 })
      await backup(db, temp)
      const dbCopy = new DatabaseSync(temp)
      try {
        dbCopy.exec('PRAGMA journal_mode=DELETE')
      } finally {
        dbCopy.close()
      }
      const revision = verify(temp, mode)
      const date = new Date().toISOString()
      const latest = join(dir, 'latest.sqlite')
      renameSync(temp, latest)
      const daily = join(dir, 'slowbooks-' + date.slice(0, 10) + '.sqlite')
      if (!existsSync(daily)) linkSync(latest, daily)
      const files = readdirSync(dir)
        .filter((f) => /^slowbooks-\d{4}-\d\d-\d\d\.sqlite$/.test(f))
        .sort()
      for (const f of files.slice(0, -30)) unlinkSync(join(dir, f))
      Object.assign(status, { verified: date, revision, failed: false })
      remote?.queue({ file: latest, revision, verified: date })
    } catch {
      status.failed = true
      console.error('Backup or verification failed')
      try {
        if (existsSync(temp)) unlinkSync(temp)
      } catch {
        console.error('Backup cleanup failed')
      }
    }
  }
  function save() {
    return (active ??= write().finally(() => {
      active = undefined
    }))
  }
  return { save, status, finish: () => active }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  process.umask(0o077)
  const [input, output, mode] = process.argv.slice(2)
  if (!input || !output || !['cloudflare', 'local'].includes(mode))
    throw Error('Usage: node server/backup.ts snapshot.sqlite new.sqlite cloudflare|local')
  if (input.endsWith('.enc')) {
    if (existsSync('.env')) process.loadEnvFile()
    await restoreEncrypted(input, output, mode as Mode, process.env.BACKUP_ENCRYPTION_KEY)
  } else restore(input, output, mode as Mode)
  console.log('Verified and restored into a new file.')
}
