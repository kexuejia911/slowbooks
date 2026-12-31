import { backup, DatabaseSync } from 'node:sqlite'
import { randomUUID } from 'node:crypto'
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

import { emptyDestination, ledgerKey, writeStorage } from './storage.ts'
import { readVerified } from './schema.ts'

export function verify(file: string, mode: Mode, encodedKey: string) {
  const { db, revision } = readVerified(file, ledgerKey(encodedKey), mode)
  db.close()
  return revision
}

function destination(output: string) {
  emptyDestination(output)
  return output + '.' + randomUUID()
}
export async function restoreEncrypted(
  input: string,
  output: string,
  mode: Mode,
  encodedKey: string,
  key?: string,
) {
  const temp = destination(output)
  try {
    await decryptSnapshot(input, temp, key)
    verify(temp, mode, encodedKey)
    emptyDestination(output)
    linkSync(temp, output)
  } finally {
    if (existsSync(temp)) unlinkSync(temp)
  }
}
export function restore(input: string, output: string, mode: Mode, encodedKey: string) {
  const temp = destination(output)
  try {
    copyFileSync(input, temp, constants.COPYFILE_EXCL)
    verify(temp, mode, encodedKey)
    emptyDestination(output)
    linkSync(temp, output)
  } finally {
    if (existsSync(temp)) unlinkSync(temp)
  }
}

export function snapshots(
  source: DatabaseSync | string,
  mode: Mode,
  dir: string,
  encodedKey: string,
  remote?: ReturnType<typeof remoteBackups>,
) {
  const status = { verified: '', revision: 0, failed: false, remote: remote?.status }
  let active: Promise<void> | undefined
  async function write() {
    const temp = join(dir, '.pending-' + randomUUID())
    try {
      mkdirSync(dir, { recursive: true, mode: 0o700 })
      // Copy the committed encrypted container online. Never materialize a
      // plaintext SQLite file, even transiently during verification.
      if (typeof source === 'string') {
        const disk = new DatabaseSync(source, { readOnly: true })
        try {
          await backup(disk, temp)
        } finally {
          disk.close()
        }
      } else writeStorage(temp, ledgerKey(encodedKey), source)
      const revision = verify(temp, mode, encodedKey)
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
  if (existsSync('.env')) process.loadEnvFile()
  const key = process.env.LEDGER_ENCRYPTION_KEY || ''
  if (input.endsWith('.enc')) {
    await restoreEncrypted(input, output, mode as Mode, key, process.env.BACKUP_ENCRYPTION_KEY)
  } else restore(input, output, mode as Mode, key)
  console.log('Verified and restored into a new file.')
}
