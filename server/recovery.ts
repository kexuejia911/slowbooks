// One-shot commands for the deployment wizard. No HTTP routes or stored read credentials.
import { createWriteStream, existsSync } from 'node:fs'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { Readable } from 'node:stream'
import type { ReadableStream } from 'node:stream/web'
import { pipeline } from 'node:stream/promises'
import { pathToFileURL } from 'node:url'
import { SaxesParser } from 'saxes'
import type { Mode } from '../shared/model.ts'
import { restoreEncrypted, verify } from './backup.ts'
import { bucketClient } from './remote.ts'
import { emptyDestination } from './storage.ts'

const filename = /^\d{4}-\d{2}-\d{2}\.sqlite\.enc$/
const etag = /^"[a-zA-Z0-9._:-]{1,256}"$/

function parsePage(xml: string, prefix: string, files: Map<string, string>) {
  const parser = new SaxesParser()
  const stack: string[] = []
  let text = '',
    key = '',
    tag = '',
    truncated = '',
    token = ''
  parser.on('doctype', () => {
    throw Error('Unexpected document type')
  })
  parser.on('opentag', ({ name }) => {
    stack.push(name)
    if (stack.length === 1 && name !== 'ListBucketResult') throw Error('Unexpected response')
    if (name === 'Contents') key = tag = ''
    text = ''
  })
  parser.on('text', (value) => {
    text += value
  })
  parser.on('closetag', () => {
    const path = stack.slice(1).join('/')
    stack.pop()
    if (path === 'IsTruncated') truncated = text
    if (path === 'NextContinuationToken') token = text
    if (path === 'Contents/Key') key = text
    if (path === 'Contents/ETag') tag = text
    if (path === 'Contents' && key.startsWith(prefix)) {
      const name = key.slice(prefix.length)
      if (filename.test(name)) {
        if (!etag.test(tag)) throw Error('Missing object identifier')
        files.set(name, tag)
      }
    }
  })
  parser.write(xml).close()
  if (truncated === 'false') return ''
  if (truncated !== 'true' || !token) throw Error('Incomplete listing')
  return token
}

export function recoveryBucket(
  env: NodeJS.ProcessEnv,
  mode: Mode,
  send: (request: Request) => Promise<Response> = fetch,
) {
  const { client, url, prefix } = bucketClient(env, mode)
  async function get(target: string, tag?: string) {
    const request = await client.sign(target, {
      method: 'GET',
      redirect: 'error',
      signal: AbortSignal.timeout(120000),
      headers: tag ? { 'if-match': tag } : {},
    })
    const response = await send(request)
    if (response.status !== 200 || !response.body) {
      await response.body?.cancel()
      throw Error('Backup request failed')
    }
    return response
  }
  return {
    async list() {
      const files = new Map<string, string>()
      const seen = new Set<string>()
      let token = ''
      do {
        if (seen.has(token)) throw Error('Repeated continuation token')
        seen.add(token)
        const query = new URLSearchParams({ 'list-type': '2', prefix })
        if (token) query.set('continuation-token', token)
        const response = await get(url + '?' + query)
        token = parsePage(await response.text(), prefix, files)
      } while (token)
      return [...files.keys()]
        .sort()
        .reverse()
        .map((name) => ({ name, tag: files.get(name)! }))
    },
    async restore(name: string, tag: string, output: string, ledgerKey: string, backupKey: string) {
      if (!filename.test(name) || !etag.test(tag)) throw Error('Invalid selection')
      emptyDestination(output)
      const dir = await mkdtemp(join(tmpdir(), 'slowbooks-'))
      try {
        // Today's file may have been replaced since the user selected it.
        const response = await get(url + '/' + prefix + name, tag)
        const temp = join(dir, 'snapshot.enc')
        await pipeline(
          Readable.fromWeb(response.body as ReadableStream<Uint8Array>),
          createWriteStream(temp, { flags: 'wx', mode: 0o600 }),
        )
        await restoreEncrypted(temp, output, mode, ledgerKey, backupKey)
      } finally {
        await rm(dir, { recursive: true, force: true })
      }
    },
  }
}

async function main() {
  process.umask(0o077)
  const [action, mode, name, tag] = process.argv.slice(2)
  if (mode !== 'cloudflare' && mode !== 'local') throw Error('Invalid mode')
  const ledger = '/app/data/slowbooks.sqlite'
  const key = process.env.LEDGER_ENCRYPTION_KEY || ''
  if (action === 'verify-export') {
    if (['-wal', '-journal', '-shm'].some((suffix) => existsSync(ledger + suffix)))
      throw Error('Unclean shutdown')
    verify(ledger, mode, key)
    return
  }
  // The wizard sends these nine fields over stdin, never via argv or Compose.
  let data = ''
  process.stdin.setEncoding('utf8')
  for await (const part of process.stdin) data += part
  const fields = data.split('\n')
  if (fields.length !== 10) throw Error('Invalid credentials')
  const bucket = recoveryBucket(
    {
      BACKUP_REMOTE: fields[0],
      BACKUP_BUCKET: fields[1],
      BACKUP_PREFIX: fields[2],
      BACKUP_REGION: fields[3],
      BACKUP_R2_ACCOUNT_ID: fields[4],
      BACKUP_R2_JURISDICTION: fields[5],
      BACKUP_ACCESS_KEY_ID: fields[6],
      BACKUP_SECRET_ACCESS_KEY: fields[7],
      BACKUP_SESSION_TOKEN: fields[8],
    },
    mode,
  )
  if (action === 'list') {
    for (const file of await bucket.list()) console.log(file.name, file.tag)
  } else if (action === 'restore') {
    await bucket.restore(name, tag, ledger, key, process.env.BACKUP_ENCRYPTION_KEY || '')
  } else throw Error('Invalid command')
}
if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  await main().catch(() => {
    process.exitCode = 1
  })
}
