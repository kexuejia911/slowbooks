import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import { readFile } from 'node:fs/promises'
import { check } from './validation.ts'
import type { snapshots } from './backup.ts'
import type { openBook } from './book.ts'
import type { Mode, Requests } from '../shared/model.ts'
export interface Identity {
  mode: Mode
  site: ReturnType<typeof import('./site.ts').site>
  authorize(ctx: {
    api: boolean
    path: string
    post: boolean
    req: IncomingMessage
    res: ServerResponse
    body: typeof body
    json: (status: number, value: unknown) => void
  }): Promise<boolean | void>
}

async function body(req: IncomingMessage, max: number): Promise<Record<string, unknown>> {
  check(
    req.headers['content-type']?.split(';')[0] === 'application/json' &&
      req.headers['x-slowbooks'] === '1',
    'invalid',
  )
  check(!req.headers['sec-fetch-site'] || req.headers['sec-fetch-site'] === 'same-origin')
  const chunks = []
  let size = 0
  for await (const chunk of req) {
    size += chunk.length
    check(size <= max, 'size')
    chunks.push(chunk)
  }
  try {
    const data: unknown = JSON.parse(Buffer.concat(chunks).toString())
    check(data && typeof data === 'object' && !Array.isArray(data))
    return data as Record<string, unknown>
  } catch {
    check(false)
  }
}
const types: Record<string, string> = {
  js: 'text/javascript',
  css: 'text/css',
  woff2: 'font/woff2',
  html: 'text/html',
  svg: 'image/svg+xml',
  png: 'image/png',
}
export function app(
  book: ReturnType<typeof openBook>,
  auth: Identity,
  backups?: ReturnType<typeof snapshots>,
) {
  return createServer(async (req, res) => {
    res.setHeader('Cache-Control', 'no-store')
    res.setHeader('X-Content-Type-Options', 'nosniff')
    res.setHeader('Referrer-Policy', 'no-referrer')
    res.setHeader(
      'Content-Security-Policy',
      "default-src 'self'; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'; object-src 'none'",
    )
    const json = (status: number, value: unknown) => {
      res.writeHead(status, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify(value))
    }
    try {
      if (!auth.site.accepts(req)) return json(421, { error: 'site' })
      if (!auth.site.local) res.setHeader('Strict-Transport-Security', 'max-age=31536000')
      const path = (req.url || '').split('?')[0]
      const post = req.method === 'POST'
      const api = path.startsWith('/api/')
      if (!(await auth.authorize({ api, path, post, req, res, body, json }))) return
      if (!api) {
        if (req.method !== 'GET' || !/^\/(?:assets\/[\w.-]+|logo\.svg)?$/.test(path))
          return json(404, {})
        const file = path === '/' ? '/index.html' : path
        const data = await readFile(new URL('../dist' + file, import.meta.url))
        res.writeHead(200, { 'Content-Type': types[file.split('.').pop()!] })
        return res.end(data)
      }
      if (path === '/api/session' && req.method === 'GET')
        return json(200, { revision: book.config().revision })
      if (path === '/api/state' && req.method === 'GET')
        return json(200, { ...book.state(), mode: auth.mode })
      if (req.method === 'GET' && /^\/api\/receipt\/\d+$/.test(path)) {
        const file = book.db
          .prepare('SELECT name,data FROM receipts WHERE id=?')
          .get(Number(path.split('/').at(-1)))
        if (!file || !(file.data instanceof Uint8Array)) return json(404, {})
        res.writeHead(200, {
          'Content-Type': 'application/octet-stream',
          'Content-Disposition':
            "attachment; filename*=UTF-8''" +
            encodeURIComponent(String(file.name)).replaceAll("'", '%27'),
        })
        return res.end(file.data)
      }
      if (req.method === 'GET' && /^\/api\/audit\/\d+$/.test(path)) {
        const cursor = Number(path.split('/').at(-1)) || Number.MAX_SAFE_INTEGER
        return json(200, {
          backup: backups?.status,
          rows: book.db.prepare('SELECT * FROM audit WHERE id<? ORDER BY id DESC LIMIT 51').all(cursor),
        })
      }
      if (!post) return json(404, {})
      return json(
        200,
        book.execute(
          path.slice(5) as keyof Requests,
          (await body(req, 16000000)) as unknown as Requests[keyof Requests] & { revision: number },
        ),
      )
    } catch (error) {
      const err = error as NodeJS.ErrnoException & { status?: number }
      if (err.status === 400) return json(400, { error: err.code })
      if (err.code === 'ENOENT') return json(404, {})
      console.error('Request failed', err.code || err.name)
      json(500, { error: 'server' })
    }
  })
}
