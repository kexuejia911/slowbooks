import type { Identity } from './http.ts'
import { mkdirSync, existsSync } from 'node:fs'
import { resolve } from 'node:path'

import { app } from './http.ts'
import { openBook } from './book.ts'
export function start(auth: (env: NodeJS.ProcessEnv) => Identity) {
  if (existsSync('.env')) process.loadEnvFile()
  process.umask(0o077)
  const identity = auth(process.env)
  const dir = resolve(process.env.DATA_DIR || 'data')
  mkdirSync(dir, { recursive: true })
  const book = openBook(resolve(dir, 'slowbooks.sqlite'), identity.mode)
  const host = process.env.HOST || '127.0.0.1',
    port = Number(process.env.PORT || 3000)
  const server = app(book, identity).listen(port, host, () =>
    console.log('SlowBooks', identity.mode, host, port),
  )
  for (const event of ['SIGTERM', 'SIGINT']) process.on(event, () => server.close(() => book.db.close()))
}
