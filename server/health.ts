import { get } from 'node:http'

// Run inside the origin container. No public health route or credentials.
const [edition, target] = process.argv.slice(2)
const local = process.env.SLOWBOOKS_INGRESS === 'localhost'
const tunnel = target === 'tunnel'
const host = local ? 'localhost:' + process.env.SLOWBOOKS_PORT : process.env.SLOWBOOKS_DOMAIN!
const expected = tunnel ? 200 : edition === 'cloudflare' ? 403 : 401
const request = get(
  {
    hostname: '127.0.0.1',
    port: tunnel ? 2000 : 3000,
    path: tunnel ? '/ready' : '/api/session',
    headers: tunnel ? {} : { host, ...(local ? {} : { 'x-forwarded-proto': 'https' }) },
    signal: AbortSignal.timeout(3000),
  },
  (res) => {
    res.resume()
    if (res.statusCode !== expected) process.exitCode = 1
  },
)
request.on('error', () => {
  process.exitCode = 1
})
