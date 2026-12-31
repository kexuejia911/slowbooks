import type { Identity } from '../../server/http.ts'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { randomBytes, scrypt, timingSafeEqual } from 'node:crypto'
const key = (password: string, salt: string) =>
  new Promise<Buffer>((resolve, reject) =>
    scrypt(password, salt, 64, { N: 131072, r: 8, p: 1, maxmem: 192 * 1024 * 1024 }, (error, key) =>
      error ? reject(error) : resolve(key),
    ),
  )
export async function passwordHash(password: string) {
  if (password.length < 12 || password.length > 512) throw new Error('Use 12–512 characters.')
  const salt = randomBytes(16).toString('hex')
  return salt + ':' + (await key(password, salt)).toString('hex')
}
function credentials(env: NodeJS.ProcessEnv) {
  const mode = 'local'
  if (
    !env.LOCAL_USERNAME ||
    !env.LOCAL_PASSWORD_HASH ||
    !/^\w{32}:[a-f0-9]{128}$/.test(env.LOCAL_PASSWORD_HASH)
  )
    throw new Error('Local login requires LOCAL_USERNAME and LOCAL_PASSWORD_HASH.')
  const [salt, hash] = env.LOCAL_PASSWORD_HASH.split(':')
  const sessions = new Map<string, number>(),
    attempts: number[] = []
  const session = (req: IncomingMessage) =>
    req.headers.cookie?.match(/(?:^|;\s*)slowbooks=([a-f0-9]{64})(?:;|$)/)?.[1] ?? ''
  const cookie = (value: string) =>
    'slowbooks=' +
    value +
    '; HttpOnly; Path=/; SameSite=Lax; Max-Age=' +
    (value ? 43200 : 0) +
    (env.COOKIE_SECURE === 'false' ? '' : '; Secure')
  let busy = false
  return {
    mode,
    verify(req: IncomingMessage) {
      return (sessions.get(session(req)) || 0) > Date.now()
    },
    async login(b: Record<string, unknown>, res: ServerResponse) {
      const now = Date.now()
      while (attempts[0] < now - 60000) attempts.shift()
      if (busy || attempts.length >= 6) return 'limited'
      attempts.push(now)
      if (typeof b.password !== 'string' || b.password.length > 512) return 'login'
      busy = true
      try {
        const valid = timingSafeEqual(await key(b.password, salt), Buffer.from(hash, 'hex'))
        if (!valid || b.username !== env.LOCAL_USERNAME) return 'login'
        attempts.length = 0
        for (const [id, end] of sessions) if (end <= now) sessions.delete(id)
        if (sessions.size >= 10) sessions.delete(sessions.keys().next().value!)
        const id = randomBytes(32).toString('hex')
        sessions.set(id, now + 43200000)
        res.setHeader('Set-Cookie', cookie(id))
      } finally {
        busy = false
      }
    },
    logout(req: IncomingMessage, res: ServerResponse) {
      sessions.delete(session(req))
      res.setHeader('Set-Cookie', cookie(''))
    },
  }
}

export function auth(env: NodeJS.ProcessEnv): Identity {
  const auth = credentials(env)
  return {
    mode: 'local',
    async authorize({ api, path, post, req, res, body, json }) {
      if (!api) return true

      if (post && path === '/api/login') {
        const error = await auth.login(await body(req, 4096), res)
        return error ? json(error === 'limited' ? 429 : 401, { error }) : json(200, {})
      }
      if (!auth.verify(req)) return json(401, { error: 'signin' })
      if (post && path === '/api/logout') {
        await body(req, 512)
        auth.logout(req, res)
        return json(200, {})
      }

      return true
    },
  }
}
