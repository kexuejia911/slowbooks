import { createServer } from 'node:http'
import { readFile } from 'node:fs/promises'
import { check } from './import.js'
async function body(req, max) {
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
    return JSON.parse(Buffer.concat(chunks).toString())
  } catch {
    check(false)
  }
}
const types = {
  js: 'text/javascript',
  css: 'text/css',
  woff2: 'font/woff2',
  html: 'text/html',
  svg: 'image/svg+xml',
}
export function app(book, auth) {
  return createServer(async (req, res) => {
    res.setHeader('Cache-Control', 'no-store')
    res.setHeader('X-Content-Type-Options', 'nosniff')
    res.setHeader('Referrer-Policy', 'no-referrer')
    res.setHeader(
      'Content-Security-Policy',
      "default-src 'self'; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'; object-src 'none'",
    )
    const json = (status, value) => {
      res.writeHead(status, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify(value))
    }
    try {
      const path = req.url.split('?')[0]
      const post = req.method === 'POST'
      const api = path.startsWith('/api/')
      if (!(await auth.authorize({ api, path, post, req, res, body, json }))) return
      if (!api) {
        if (req.method !== 'GET' || !/^\/(?:assets\/[\w.-]+|logo.svg)?$/.test(path)) return json(404, {})
        const file = path === '/' ? '/index.html' : path
        const data = await readFile(new URL('../dist' + file, import.meta.url))
        res.writeHead(200, { 'Content-Type': types[file.split('.').pop()] })
        return res.end(data)
      }
      if (path === '/api/state' && req.method === 'GET')
        return json(200, { ...book.state(), mode: auth.mode })
      if (!post) return json(404, {})
      return json(200, book.execute(path.slice(5), await body(req, 16000000)))
    } catch (err) {
      if (err.status === 400) return json(400, { error: err.code })
      if (err.code === 'ENOENT') return json(404, {})
      console.error('Request failed', err.code || err.name)
      json(500, { error: 'server' })
    }
  })
}
