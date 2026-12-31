import type { Identity } from '../server/http.ts'
import type { TestContext } from 'node:test'
import type { AddressInfo } from 'node:net'
import test from 'node:test'
import assert from 'node:assert/strict'
import { generateKeyPair, SignJWT } from 'jose'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { auth as cloudflare } from '../editions/cloudflare/auth.ts'
import { auth as local, passwordHash } from '../editions/local/auth.ts'
import { app } from '../server/http.ts'
import { openBook } from '../server/book.ts'
const cf = {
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
  return (path: string, headers: Record<string, string> = {}, data?: unknown) =>
    fetch('http://127.0.0.1:' + (server.address() as AddressInfo).port + '/api/' + path, {
      method: data ? 'POST' : 'GET',
      headers: { 'content-type': 'application/json', 'x-slowbooks': '1', ...headers },
      body: JSON.stringify(data),
    })
}
test('no implicit authentication fallback', () => {
  assert.throws(() => cloudflare({ LOCAL_USERNAME: 'user' }))
  assert.throws(() => local(cf))
})
test('Access accepts only signed, current tokens for this team, app and owner', async (t) => {
  const { privateKey, publicKey } = await generateKeyPair('RS256')
  const call = await start(t, cloudflare(cf, publicKey))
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
  assert.equal((await call('state', { 'cf-access-authenticated-user-email': cf.CF_EMAIL })).status, 403)
  assert.equal((await call('login', {}, {})).status, 403)
})
test('local sign-in, cookie lifetime, cross-site request protection and logout', async (t) => {
  const password = randomUUID(),
    username = 'example'
  const call = await start(
    t,
    local({ LOCAL_USERNAME: username, LOCAL_PASSWORD_HASH: await passwordHash(password) }),
  )
  assert.equal((await call('state')).status, 401)
  assert.equal((await call('login', {}, { username, password: 'wrong' })).status, 401)
  const r = await call('login', {}, { username, password })
  const cookie = r.headers.get('set-cookie')
  assert.ok(cookie)
  assert.match(cookie, /HttpOnly.*SameSite=Lax.*Secure/)
  assert.equal((await call('state', { cookie })).status, 200)
  assert.equal(
    (await call('setup', { cookie, 'x-slowbooks': '' }, { name: 'bad', revision: 0 })).status,
    400,
  )
  assert.equal((await call('logout', { cookie }, {})).status, 200)
  assert.equal((await call('state', { cookie })).status, 401)
})
