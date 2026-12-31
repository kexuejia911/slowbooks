import type { Identity } from '../server/http.ts'
import type { TestContext } from 'node:test'
import type { AddressInfo } from 'node:net'
import test from 'node:test'
import assert from 'node:assert/strict'
import { generateKeyPair, SignJWT } from 'jose'
import { randomUUID } from 'node:crypto'
import { request } from 'node:http'
import { once } from 'node:events'
import { auth as cloudflare } from '../editions/cloudflare/auth.ts'
import { auth as local } from '../editions/local/auth.ts'
import { passwordHash } from '../editions/local/password.ts'
import { app } from '../server/http.ts'
import { openBook } from '../server/book.ts'
const domain = 'books.example.org'
const cf = {
  SLOWBOOKS_DOMAIN: domain,
  SLOWBOOKS_INGRESS: 'tunnel',
  CF_TEAM_DOMAIN: 'https://example.cloudflareaccess.com',
  CF_AUD: 'sample',
  CF_EMAIL: 'owner@example.com',
}
async function start(t: TestContext, identity: Identity) {
  const book = openBook(':memory:', identity.mode)
  const server = app(book, identity).listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => {
    server.closeAllConnections()
    server.close()
    book.db.close()
  })
  const port = (server.address() as AddressInfo).port
  const siteHeaders: Record<string, string> = identity.site.local
    ? { host: 'localhost:' + port }
    : { host: domain, 'x-forwarded-proto': 'https' }
  return (path: string, headers: Record<string, string> = {}, data?: unknown) =>
    new Promise<Response>((resolve, reject) => {
      const req = request(
        {
          hostname: '127.0.0.1',
          port,
          path: '/api/' + path,
          method: data ? 'POST' : 'GET',
          headers: {
            'content-type': 'application/json',
            'x-slowbooks': '1',
            ...siteHeaders,
            ...headers,
          },
        },
        async (res) => {
          const chunks = []
          for await (const chunk of res) chunks.push(chunk)
          const headers = new Headers()
          for (let i = 0; i < res.rawHeaders.length; i += 2)
            headers.append(res.rawHeaders[i], res.rawHeaders[i + 1])
          resolve(new Response(Buffer.concat(chunks), { status: res.statusCode, headers }))
        },
      )
      req.on('error', reject)
      req.end(JSON.stringify(data))
    })
}
test('no implicit authentication fallback', () => {
  assert.throws(() => cloudflare({ LOCAL_USERNAME: 'user' }))
  assert.throws(() => local(cf))
})
test('Access accepts only signed, current tokens for this team, app and owner', async (t) => {
  const { privateKey, publicKey } = await generateKeyPair('RS256')
  const call = await start(t, cloudflare(cf, publicKey))
  assert.equal((await call('session', { 'x-forwarded-proto': 'http' })).status, 421)
  assert.equal((await call('session', { 'cf-visitor': '{"scheme":"http"}' })).status, 421)
  const token = async (overrides = {}) => ({
    'cf-access-jwt-assertion': await new SignJWT({
      email: cf.CF_EMAIL,
      aud: [cf.CF_AUD],
      iss: cf.CF_TEAM_DOMAIN,
      exp: Math.floor(Date.now() / 1000) + 60,
      ...overrides,
    })
      .setProtectedHeader({ alg: 'RS256' })
      .sign(privateKey),
  })
  assert.equal((await call('state', await token())).status, 200)
  for (const override of [
    { email: 'other@example.com' },
    { aud: 'other' },
    { iss: 'other' },
    { exp: 0 },
    { exp: undefined },
    { nbf: 9000000000 },
  ])
    assert.equal((await call('state', await token(override))).status, 403)
  assert.equal(
    (await call('state', { 'cf-access-authenticated-user-email': cf.CF_EMAIL })).status,
    403,
  )
  assert.equal((await call('login', {}, {})).status, 403)
  for (const endpoint of ['receipt/1', 'audit/0', 'session'])
    assert.equal((await call(endpoint)).status, 403)
  assert.equal((await call('audit/0', await token())).status, 200)
})
test('local sign-in, cookie lifetime, cross-site request protection and logout', async (t) => {
  const password = randomUUID(),
    username = 'example'
  const call = await start(
    t,
    local({
      SLOWBOOKS_DOMAIN: domain,
      SLOWBOOKS_INGRESS: 'caddy',
      LOCAL_USERNAME: username,
      LOCAL_PASSWORD_HASH: await passwordHash(password),
    }),
  )
  assert.equal((await call('state')).status, 401)
  assert.equal((await call('login', {}, { username, password: 'wrong' })).status, 401)
  for (const headers of [
    { host: 'other.example.org' },
    { host: domain + ':80' },
    { 'x-forwarded-proto': 'http' },
    { 'x-forwarded-proto': '' },
    { 'x-forwarded-proto': 'https, http' },
    { origin: 'http://' + domain },
    { origin: 'https://other.example.org' },
  ] as Record<string, string>[]) {
    assert.equal((await call('login', headers, { username, password })).status, 421)
  }
  const r = await call('login', {}, { username, password })
  const cookie = r.headers.get('set-cookie')
  assert.ok(cookie)
  assert.match(cookie, /HttpOnly.*SameSite=Lax.*Secure/)
  assert.equal((await call('state', { cookie })).status, 200)
  assert.equal(
    (await call('setup', { cookie, 'x-slowbooks': '' }, { name: 'bad', revision: 0 })).status,
    400,
  )
  for (const endpoint of ['receipt/1', 'audit/0', 'session'])
    assert.equal((await call(endpoint)).status, 401)
  assert.equal(
    (await call('account', { cookie }, { revision: 0, name: 'Bank', type: 'bank', opening: 0 }))
      .status,
    200,
  )
  const data = Buffer.from('%PDF-1.4 sample')
  const response = await call(
    'entry',
    { cookie },
    {
      revision: 1,
      date: '2024-01-02',
      account: 1,
      description: 'sample',
      category: 'fees',
      amount: -123,
      upload: { name: '样本.pdf', base64: data.toString('base64') },
    },
  )
  assert.equal(response.status, 200)
  assert.ok(!(await response.text()).includes(data.toString('base64')))
  const file = await call('receipt/1', { cookie })
  assert.match(file.headers.get('content-disposition')!, /^attachment;/)
  assert.deepEqual(Buffer.from(await file.arrayBuffer()), data)
  const check = await call('session', { cookie })
  assert.deepEqual(await check.json(), { revision: 2 })
  assert.equal(check.headers.get('cache-control'), 'no-store')
  const history = await call('audit/0', { cookie })
  assert.match(await history.text(), /receipts/)
  assert.equal((await call('logout', { cookie }, {})).status, 200)
  assert.equal((await call('receipt/1', { cookie })).status, 401)
  assert.equal((await call('state', { cookie })).status, 401)
  assert.equal((await call('session', { cookie })).status, 401)
})

test('only the password edition can opt into literal localhost HTTP', async (t) => {
  const password = randomUUID()
  const credentials = { LOCAL_USERNAME: 'demo', LOCAL_PASSWORD_HASH: await passwordHash(password) }
  const loopback = { SLOWBOOKS_DOMAIN: 'localhost', SLOWBOOKS_INGRESS: 'localhost' }
  assert.throws(() => cloudflare({ ...cf, ...loopback }))
  assert.throws(() => cloudflare({ ...cf, SLOWBOOKS_COMPOSE_INGRESS: 'caddy' }))
  assert.throws(() => local({ ...credentials, ...cf }))
  assert.throws(() => local({ ...credentials, ...loopback, SLOWBOOKS_DOMAIN: domain }))
  assert.throws(() => local({ ...credentials, ...loopback, COOKIE_SECURE: 'false' }))
  for (const host of [
    '',
    '127.0.0.1',
    '10.0.0.1',
    'localhost',
    'x.localhost',
    '::1',
    'http://host.example',
    'bad/.org',
    'bad-.org',
    domain + ':443',
  ]) {
    assert.throws(() =>
      local({ ...credentials, SLOWBOOKS_DOMAIN: host, SLOWBOOKS_INGRESS: 'caddy' }),
    )
  }
  const call = await start(t, local({ ...credentials, ...loopback }))
  for (const host of ['127.0.0.1', 'localhost.example.com', 'localhost:1', domain])
    assert.equal((await call('state', { host })).status, 421)
  assert.equal((await call('state', { 'x-forwarded-proto': 'http' })).status, 421)
  const r = await call('login', {}, { username: 'demo', password })
  assert.equal(r.status, 200)
  assert.doesNotMatch(r.headers.get('set-cookie')!, /Secure/)
  assert.equal(r.headers.get('strict-transport-security'), null)
})
