import { AwsClient } from 'aws4fetch'
import { createCipheriv, createDecipheriv, createHash, randomBytes, randomUUID } from 'node:crypto'
import { createReadStream, createWriteStream, openAsBlob, openSync } from 'node:fs'
import { open, unlink } from 'node:fs/promises'
import { pipeline } from 'node:stream/promises'
import type { Mode, RemoteStatus } from '../shared/model.ts'

const magic = Buffer.from('SLOWBK01')
const ivLength = 12
const tagLength = 16

function keyBytes(text?: string) {
  const key = Buffer.from(text || '', 'base64')
  if (key.length !== 32 || key.toString('base64') !== text) throw Error('Invalid BACKUP_ENCRYPTION_KEY')
  return key
}

// File layout: format marker, nonce, encrypted SQLite file, authentication tag.
// Pin the verified inode before yielding. A newer local snapshot can replace latest.sqlite.
async function encrypt(input: string, output: string, key: Buffer) {
  const iv = randomBytes(ivLength)
  const cipher = createCipheriv('aes-256-gcm', key, iv)
  cipher.setAAD(magic)
  const hash = createHash('sha256')
  const source = createReadStream(input, { fd: openSync(input, 'r') })
  await pipeline(
    source,
    cipher,
    async function* frame(chunks) {
      const header = Buffer.concat([magic, iv])
      hash.update(header)
      yield header
      for await (const chunk of chunks) {
        hash.update(chunk)
        yield chunk
      }
      const tag = cipher.getAuthTag()
      hash.update(tag)
      yield tag
    },
    createWriteStream(output, { flags: 'wx', mode: 0o600 }),
  )
  return hash.digest('hex')
}

// Called only by the offline restore tool. Output is a private staging file.
export async function decryptSnapshot(input: string, temp: string, encodedKey?: string) {
  const key = keyBytes(encodedKey)
  const file = await open(input, 'r')
  try {
    const size = (await file.stat()).size
    const header = Buffer.alloc(magic.length + ivLength)
    const tag = Buffer.alloc(tagLength)
    if (
      size <= header.length + tagLength ||
      (await file.read(header, 0, header.length, 0)).bytesRead !== header.length ||
      !header.subarray(0, magic.length).equals(magic) ||
      (await file.read(tag, 0, tagLength, size - tagLength)).bytesRead !== tagLength
    )
      throw Error('Invalid encrypted backup')
    const cipher = createDecipheriv('aes-256-gcm', key, header.subarray(magic.length))
    cipher.setAAD(magic)
    cipher.setAuthTag(tag)
    await pipeline(
      file.createReadStream({ start: header.length, end: size - tagLength - 1, autoClose: false }),
      cipher,
      createWriteStream(temp, { flags: 'wx', mode: 0o600 }),
    )
  } finally {
    await file.close()
  }
}

type Upload = (request: Request) => Promise<Response>
export function bucketClient(env: NodeJS.ProcessEnv, mode: Mode) {
  const s3 = env.BACKUP_REMOTE === 's3'
  const region = s3 ? env.BACKUP_REGION : 'auto'
  const jurisdiction = env.BACKUP_R2_JURISDICTION || ''
  const id = env.BACKUP_R2_ACCOUNT_ID
  const bucket = env.BACKUP_BUCKET
  const prefix = (env.BACKUP_PREFIX || 'slowbooks').replace(/\/$/, '')
  const accessKeyId = env.BACKUP_ACCESS_KEY_ID
  const secretAccessKey = env.BACKUP_SECRET_ACCESS_KEY
  if (
    (!s3 && env.BACKUP_REMOTE !== 'r2') ||
    !region ||
    (s3 && !/^[a-z]{2}(?:-[a-z0-9]+)+-\d+$/.test(region)) ||
    (!s3 &&
      (!['', 'eu', 'us', 'fedramp'].includes(jurisdiction) || !id || !/^[a-f0-9]{32}$/i.test(id))) ||
    !bucket ||
    !/^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$/.test(bucket) ||
    bucket.includes('..') ||
    prefix.length > 800 ||
    prefix.split('/').some((s) => !/^[-A-Za-z0-9_][-.A-Za-z0-9_]*$/.test(s)) ||
    !['cloudflare', 'local'].includes(mode) ||
    !accessKeyId?.trim() ||
    !secretAccessKey?.trim()
  )
    throw Error('Invalid remote backup configuration')
  const host = s3
    ? 's3.' + region + '.amazonaws.com' + (region.startsWith('cn-') ? '.cn' : '')
    : [id, jurisdiction, 'r2.cloudflarestorage.com'].filter(Boolean).join('.')
  const url = 'https://' + host + '/' + bucket
  const client = new AwsClient({
    service: 's3',
    region,
    accessKeyId,
    secretAccessKey,
    sessionToken: env.BACKUP_SESSION_TOKEN || undefined,
  })
  return { client, url, prefix: prefix + '/' + mode + '/' }
}

function configure(env: NodeJS.ProcessEnv, mode: Mode, send: Upload) {
  const { client, url, prefix } = bucketClient(env, mode)
  const root = url + '/' + prefix
  if (env.LEDGER_ENCRYPTION_KEY === env.BACKUP_ENCRYPTION_KEY)
    throw Error('Invalid remote backup configuration')
  const key = keyBytes(env.BACKUP_ENCRYPTION_KEY)
  return async (file: string, day: string) => {
    const encrypted = file + '.' + randomUUID() + '.enc'
    try {
      const digest = await encrypt(file, encrypted, key)
      const body = await openAsBlob(encrypted)
      const request = await client.sign(root + day + '.sqlite.enc', {
        method: 'PUT',
        redirect: 'error',
        signal: AbortSignal.timeout(120000),
        headers: { 'x-amz-content-sha256': digest, 'content-type': 'application/octet-stream' },
        body,
      })
      const response = await send(request)
      await response.body?.cancel()
      if (response.status !== 200) throw Error('Remote PUT failed')
    } finally {
      await unlink(encrypted).catch(() => {})
    }
  }
}

interface Pending {
  file: string
  verified: string
  revision: number
}
export function remoteBackups(env: NodeJS.ProcessEnv, mode: Mode, send: Upload = fetch, now = Date.now) {
  if (!env.BACKUP_REMOTE || env.BACKUP_REMOTE === 'off') return
  const status: RemoteStatus = {
    provider: env.BACKUP_REMOTE === 's3' ? 's3' : env.BACKUP_REMOTE === 'r2' ? 'r2' : null,
    state: 'waiting',
    uploaded: '',
    revision: 0,
  }
  let upload: ReturnType<typeof configure>
  try {
    upload = configure(env, mode, send)
  } catch {
    console.error('Invalid remote backup configuration. Local backups remain enabled.')
    status.state = 'configuration'
    return { status, queue: () => {}, retry: () => {}, finish: async () => {} }
  }
  let pending: Pending | undefined, active: Promise<void> | undefined
  let retryAt = 0,
    delay = 60000
  async function drain() {
    while (pending) {
      const next: Pending = pending
      pending = undefined
      status.state = 'uploading'
      try {
        await upload(next.file, next.verified.slice(0, 10))
        status.uploaded = new Date(now()).toISOString()
        status.revision = next.revision
        status.state = 'ok'
        retryAt = 0
        delay = 60000
      } catch {
        // Keep only the newest verified snapshot, even while the network is down.
        pending ??= next
        status.state = 'failed'
        retryAt = now() + delay
        delay = Math.min(delay * 2, 3600000)
        console.error('Remote backup failed. Will retry automatically.')
        return
      }
    }
  }
  function retry() {
    if (!active && pending && now() >= retryAt)
      active = drain().finally(() => {
        active = undefined
      })
  }
  return {
    status,
    queue(snapshot: Pending) {
      pending = snapshot
      retry()
    },
    retry,
    finish: async () => {
      await active
    },
  }
}
