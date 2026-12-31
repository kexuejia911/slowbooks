import './runtime.ts'
import { createCipheriv, createDecipheriv, randomBytes, randomUUID } from 'node:crypto'
import { closeSync, existsSync, linkSync, openSync, unlinkSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'

// Only ciphertext is ever bound to a disk-backed connection. SQLite commits the
// encrypted image atomically, including on power loss. The last nonce is also a
// compare-and-swap token, so a second process cannot overwrite a newer image.
const table =
  'CREATE TABLE sealed (id INTEGER PRIMARY KEY CHECK(id=1), nonce BLOB NOT NULL, data BLOB NOT NULL, tag BLOB NOT NULL) STRICT'
const context = Buffer.from('SlowBooks ledger v3')

export function ledgerKey(encoded?: string) {
  const key = Buffer.from(encoded || '', 'base64')
  if (key.length !== 32 || key.toString('base64') !== encoded)
    throw Error('Configure LEDGER_ENCRYPTION_KEY with a random 32-byte base64 key.')
  return key
}

export function emptyDestination(file: string) {
  if (['', '-wal', '-shm', '-journal'].some((ext) => existsSync(file + ext)))
    throw Error('Destination already exists')
}

function checkContainer(disk: DatabaseSync) {
  disk.exec('PRAGMA trusted_schema=OFF; PRAGMA temp_store=MEMORY')
  const schema = disk.prepare('SELECT sql FROM sqlite_schema').all()
  if (schema.length !== 1 || schema[0].sql !== table)
    throw Error('Unsupported ledger format. Use a fresh data directory.')
}

export function readStorage(file: string, key: Buffer) {
  const disk = new DatabaseSync(file, { readOnly: true })
  try {
    checkContainer(disk)
    if (disk.prepare('PRAGMA integrity_check').get()?.integrity_check !== 'ok')
      throw Error('Storage verification failed')
    const row = disk.prepare('SELECT nonce,data,tag FROM sealed WHERE id=1').get()
    if (
      !row ||
      !(row.nonce instanceof Uint8Array) ||
      row.nonce.length !== 12 ||
      !(row.data instanceof Uint8Array) ||
      !(row.tag instanceof Uint8Array) ||
      row.tag.length !== 16
    )
      throw Error('Storage verification failed')
    const cipher = createDecipheriv('aes-256-gcm', key, row.nonce)
    cipher.setAAD(context)
    cipher.setAuthTag(row.tag)
    const image = cipher.update(row.data)
    cipher.final()
    return { image, nonce: row.nonce }
  } finally {
    disk.close()
  }
}

export function writeStorage(file: string, key: Buffer, db: DatabaseSync, previous?: Uint8Array) {
  const nonce = randomBytes(12)
  const cipher = createCipheriv('aes-256-gcm', key, nonce)
  cipher.setAAD(context)
  const data = cipher.update(db.serialize())
  cipher.final()
  const tag = cipher.getAuthTag()
  if (previous) {
    if (!existsSync(file)) throw Error('Missing ledger')
    const disk = new DatabaseSync(file)
    try {
      checkContainer(disk)
      disk.exec('PRAGMA synchronous=FULL; PRAGMA busy_timeout=5000')
      const result = disk
        .prepare('UPDATE sealed SET nonce=?,data=?,tag=? WHERE id=1 AND nonce=?')
        .run(nonce, data, tag, previous)
      if (!result.changes) throw Object.assign(Error('stale'), { code: 'stale', status: 400 })
    } finally {
      disk.close()
    }
  } else {
    emptyDestination(file)
    const temp = file + '.' + randomUUID()
    closeSync(openSync(temp, 'wx', 0o600))
    try {
      const disk = new DatabaseSync(temp)
      try {
        disk.exec('PRAGMA synchronous=FULL; BEGIN; ' + table)
        disk.prepare('INSERT INTO sealed VALUES(1,?,?,?)').run(nonce, data, tag)
        disk.exec('COMMIT')
      } finally {
        disk.close()
      }
      emptyDestination(file)
      linkSync(temp, file)
    } finally {
      unlinkSync(temp)
    }
  }
  return nonce
}
