import type { IncomingMessage } from 'node:http'
import type { Mode } from '../shared/model.ts'

// Only the proxy shares the origin's network namespace. It must connect over
// loopback and report the original scheme. Never infer a site from a request.
export function site(env: NodeJS.ProcessEnv, mode: Mode) {
  const domain = env.SLOWBOOKS_DOMAIN || ''
  const ingress = env.SLOWBOOKS_INGRESS
  if (env.SLOWBOOKS_COMPOSE_INGRESS && env.SLOWBOOKS_COMPOSE_INGRESS !== ingress)
    throw Error('SLOWBOOKS_INGRESS does not match the selected Compose files.')
  const local = domain === 'localhost'
  if (local) {
    if (mode !== 'local' || ingress !== 'localhost')
      throw Error('Only the local edition supports localhost over HTTP.')
  } else {
    if (
      domain.length > 253 ||
      !/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/.test(domain) ||
      domain.endsWith('.localhost')
    )
      throw Error('Set SLOWBOOKS_DOMAIN to the public hostname without scheme, port or path.')
    if (ingress !== 'caddy' && !(mode === 'cloudflare' && ingress === 'tunnel'))
      throw Error('Select an HTTPS ingress supported by this edition.')
  }
  if (env.COOKIE_SECURE !== undefined)
    throw Error('Remove COOKIE_SECURE. Cookie security follows the configured site.')
  const port = env.SLOWBOOKS_PORT
  if (local && port && (!/^[1-9]\d{3,4}$/.test(port) || +port < 1024 || +port > 65535))
    throw Error('Invalid SLOWBOOKS_PORT.')
  return {
    local,
    accepts(req: IncomingMessage) {
      const host = req.headers.host?.toLowerCase()
      const proto = req.headers['x-forwarded-proto']
      const origin = req.headers.origin
      if (local) {
        if (host !== 'localhost:' + (port || req.socket.localPort)) return false
        if (proto !== undefined || req.headers.forwarded || req.headers['x-forwarded-host'])
          return false
        return origin === undefined || origin === 'http://' + host
      }
      if (host !== domain && host !== domain + ':443') return false
      if (req.socket.remoteAddress !== '127.0.0.1' || proto !== 'https') return false
      if (origin !== undefined && origin !== 'https://' + domain) return false
      // In Access + Caddy mode the browser-to-edge scheme can differ from
      // the TLS connection between Cloudflare and Caddy.
      const visitor = req.headers['cf-visitor']
      if (mode === 'cloudflare' && visitor !== undefined) {
        try {
          if (typeof visitor !== 'string' || JSON.parse(visitor)?.scheme !== 'https') return false
        } catch {
          return false
        }
      }
      return true
    },
  }
}
