import type { Identity } from './http.ts'
import { mkdirSync, existsSync } from 'node:fs'
import { resolve } from 'node:path'

import { remoteBackups } from './remote.ts'
import { snapshots } from './backup.ts'
import { app } from './http.ts'
import { openBook } from './book.ts'
export function start(auth: (env: NodeJS.ProcessEnv) => Identity) {
  if (existsSync('.env')) process.loadEnvFile()
  process.umask(0o077)
  const identity = auth(process.env)
  const container = process.env.SLOWBOOKS_CONTAINER === '1'
  const host = container && identity.site.local ? '0.0.0.0' : '127.0.0.1'
  const port = Number(container ? 3000 : process.env.SLOWBOOKS_PORT || 3000)
  const dir = resolve(process.env.DATA_DIR || 'data')
  mkdirSync(dir, { recursive: true })
  const key = process.env.LEDGER_ENCRYPTION_KEY || ''
  const file = resolve(dir, 'slowbooks.sqlite')
  const book = openBook(file, identity.mode, key)
  const remote = remoteBackups(process.env, identity.mode)
  const backups = snapshots(
    file,
    identity.mode,
    resolve(process.env.BACKUP_DIR || resolve(dir, 'backups')),
    key,
    remote,
  )
  const tick = () => {
    const rev = book.config().revision
    if (
      rev &&
      (rev !== backups.status.revision ||
        backups.status.verified.slice(0, 10) !== new Date().toISOString().slice(0, 10))
    )
      return backups.save()
    remote?.retry()
  }
  void tick()
  const timer = setInterval(tick, 30000)
  const server = app(book, identity, backups).listen(port, host, () =>
    console.log('SlowBooks', identity.mode, host, port),
  )
  for (const event of ['SIGTERM', 'SIGINT'])
    process.on(event, () =>
      server.close(async () => {
        clearInterval(timer)
        await backups.finish()
        await tick()
        book.db.close()
        await remote?.finish()
      }),
    )
}
