import { test, type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, readdirSync, readFileSync, writeFileSync, existsSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { randomBytes, createHash } from 'node:crypto'
import { recoveryBucket } from '../server/recovery.ts'
import { remoteBackups } from '../server/remote.ts'
import { snapshots, restoreEncrypted, verify } from '../server/backup.ts'
import { openBook } from '../server/book.ts'

const localKey = randomBytes(32).toString('base64')
const key = randomBytes(32).toString('base64')
const settings = {
  BACKUP_REMOTE: 's3',
  BACKUP_ACCESS_KEY_ID: 'test-id',
  BACKUP_SECRET_ACCESS_KEY: 'test-secret',
  BACKUP_ENCRYPTION_KEY: key,
  BACKUP_BUCKET: 'sample-bucket',
  BACKUP_REGION: 'us-west-2',
  BACKUP_PREFIX: 'example/books/',
  BACKUP_R2_ACCOUNT_ID: 'ab'.repeat(16),
}

function setup(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), 'slowbooks-test-'))
  const book = openBook(':memory:', 'local')
  book.execute('setup', { name: 'Private Example LLC', revision: 0 })
  t.after(() => {
    book.db.close()
    rmSync(dir, { recursive: true, force: true })
  })
  return { dir, book }
}

test('off by default, no ambient credentials, invalid remote settings never disable local snapshots', async (t) => {
  const { dir, book } = setup(t)
  assert.equal(remoteBackups({}, 'local'), undefined)
  assert.equal(remoteBackups({ ...settings, BACKUP_REMOTE: 'off' }, 'local'), undefined)
  let calls = 0
  for (const overrides of [
    { BACKUP_REMOTE: 'other' },
    { BACKUP_REGION: 'x@invalid.org' },
    { BACKUP_BUCKET: '../bucket' },
    { BACKUP_ENCRYPTION_KEY: '' },
    { LEDGER_ENCRYPTION_KEY: key },
    { BACKUP_PREFIX: 'a/../b' },
    { BACKUP_SECRET_ACCESS_KEY: '' },
    { BACKUP_REMOTE: 'r2', BACKUP_R2_ACCOUNT_ID: 'invalid' },
    { BACKUP_REMOTE: 'r2', BACKUP_R2_JURISDICTION: '../host' },
  ]) {
    const target = remoteBackups({ ...settings, ...overrides }, 'local', async () => {
      calls++
      return new Response()
    })!
    const local = snapshots(book.db, 'local', dir, localKey, target)
    await local.save()
    assert.equal(local.status.remote?.state, 'configuration')
    assert.equal(local.status.failed, false)
  }
  assert.equal(calls, 0)
  assert.equal(verify(join(dir, 'latest.sqlite'), 'local', localKey), 1)
})

for (const provider of ['s3', 'r2']) {
  test(provider + ' signs only encrypted bytes and restores the same verified database', async (t) => {
    const { dir, book } = setup(t)
    book.execute('account', { revision: 1, name: 'Bank', opening: 0, type: 'bank' })
    const upload = {
      name: 'example.pdf',
      base64: Buffer.concat([Buffer.from('%PDF-1.4'), randomBytes(256000)]).toString('base64'),
    }
    book.execute('entry', {
      revision: 2,
      account: 1,
      amount: 450,
      date: '2025-01-01',
      description: 'Private sale',
      category: 'sales',
      note: '',
      upload,
    })
    const captured: { request: Request; bytes: Buffer }[] = []
    const target = remoteBackups(
      {
        ...settings,
        BACKUP_REMOTE: provider,
        BACKUP_SESSION_TOKEN: provider === 's3' ? 'test-session' : '',
      },
      'local',
      async (request) => {
        captured.push({ request, bytes: Buffer.from(await request.arrayBuffer()) })
        return new Response(null, { status: 200 })
      },
    )!
    const local = snapshots(book.db, 'local', dir, localKey, target)
    await local.save()
    await target.finish()
    assert.equal(target.status.state, 'ok')
    assert.equal(target.status.revision, 3)
    assert.equal(captured.length, 1)
    const { request, bytes } = captured[0]
    const host =
      provider === 's3'
        ? 's3.us-west-2.amazonaws.com'
        : settings.BACKUP_R2_ACCOUNT_ID + '.r2.cloudflarestorage.com'
    assert.equal(
      request.url,
      'https://' +
        host +
        '/sample-bucket/example/books/local/' +
        local.status.verified.slice(0, 10) +
        '.sqlite.enc',
    )
    assert.equal(request.method, 'PUT')
    assert.equal(request.redirect, 'error')
    assert.equal(
      request.headers.get('x-amz-content-sha256'),
      createHash('sha256').update(bytes).digest('hex'),
    )
    assert.match(
      request.headers.get('authorization')!,
      provider === 's3' ? /\/us-west-2\/s3\/aws4_request/ : /\/auto\/s3\/aws4_request/,
    )
    assert.equal(request.headers.get('x-amz-security-token'), provider === 's3' ? 'test-session' : null)
    assert.ok(!bytes.includes('Private Example LLC') && !bytes.includes('SQLite format 3'))
    assert.ok(!readdirSync(dir).some((x) => x.endsWith('.enc')))
    for (const value of Object.values(settings))
      assert.ok(!JSON.stringify(local.status).includes(value) || value === provider)
    const file = join(dir, 'remote.enc'),
      dest = join(dir, 'restored.sqlite')
    writeFileSync(file, bytes)
    await assert.rejects(
      restoreEncrypted(file, dest, 'local', localKey, randomBytes(32).toString('base64')),
    )
    await assert.rejects(restoreEncrypted(file, dest, 'cloudflare', localKey, key), /verification/)
    assert.ok(!existsSync(dest))
    await restoreEncrypted(file, dest, 'local', localKey, key)
    assert.deepEqual(readFileSync(dest), readFileSync(join(dir, 'latest.sqlite')))
    await assert.rejects(restoreEncrypted(file, dest, 'local', localKey, key), /already exists/)
    bytes[100] ^= 1
    writeFileSync(file, bytes)
    await assert.rejects(restoreEncrypted(file, dest + '-bad', 'local', localKey, key))
    assert.ok(!readdirSync(dir).some((x) => x.startsWith('restored.sqlite-')))
  })
}

test('a failed PUT is retried without a new write, and pending uploads coalesce while local backups advance', async (t) => {
  const { dir, book } = setup(t)
  let now = 100000,
    attempt = 0
  let markStarted!: () => void, resume!: () => void
  const started = new Promise<void>((resolve) => {
    markStarted = resolve
  })
  const release = new Promise<void>((resolve) => {
    resume = resolve
  })
  const bytes: Buffer[] = []
  const target = remoteBackups(
    settings,
    'local',
    async (request) => {
      attempt++
      if (attempt === 1) return new Response('not logged', { status: 403 })
      if (attempt === 2) {
        markStarted()
        await release
      }
      bytes.push(Buffer.from(await request.arrayBuffer()))
      return new Response(null, { status: 200 })
    },
    () => now,
  )!
  const local = snapshots(book.db, 'local', dir, localKey, target)
  await local.save()
  await target.finish()
  assert.equal(local.status.failed, false)
  assert.equal(target.status.state, 'failed')
  assert.equal(target.status.revision, 0)
  target.retry()
  assert.equal(attempt, 1)
  now += 60000
  target.retry()
  await started
  for (const revision of [1, 2]) {
    book.execute('setup', { name: 'Example ' + revision, revision })
    await local.save()
  }
  assert.equal(local.status.revision, 3)
  resume()
  await target.finish()
  assert.equal(attempt, 3)
  assert.equal(target.status.revision, 3)
  assert.equal(target.status.state, 'ok')
  for (const [i, buffer] of bytes.entries()) {
    const file = join(dir, 'cloud-' + i + '.enc'),
      dest = file + '.sqlite'
    writeFileSync(file, buffer)
    await restoreEncrypted(file, dest, 'local', localKey, key)
    assert.equal(verify(dest, 'local', localKey), i === 0 ? 1 : 3)
  }
})

test('R2 jurisdiction endpoint is independent of login edition, invalid local backups never upload', async (t) => {
  const { dir, book } = setup(t)
  const urls: string[] = []
  const target = remoteBackups(
    { ...settings, BACKUP_REMOTE: 'r2', BACKUP_R2_JURISDICTION: 'us' },
    'cloudflare',
    async (request) => {
      urls.push(request.url)
      await request.arrayBuffer()
      return new Response(null, { status: 200 })
    },
  )!
  const invalid = snapshots(book.db, 'cloudflare', dir, localKey, target)
  await invalid.save()
  assert.equal(invalid.status.failed, true)
  assert.equal(urls.length, 0)
  const cloud = openBook(':memory:', 'cloudflare')
  t.after(() => cloud.db.close())
  cloud.execute('setup', { name: 'Sample LLC', revision: 0 })
  const local = snapshots(cloud.db, 'cloudflare', dir, localKey, target)
  await local.save()
  await target.finish()
  assert.deepEqual(urls, [
    'https://' +
      settings.BACKUP_R2_ACCOUNT_ID +
      '.us.r2.cloudflarestorage.com/sample-bucket/example/books/cloudflare/' +
      local.status.verified.slice(0, 10) +
      '.sqlite.enc',
  ])
})

for (const provider of ['r2', 's3']) {
  test(
    provider +
      ' recovery lists the edition prefix across pages and restores the selected ciphertext',
    async (t) => {
      const { dir, book } = setup(t)
      const env = {
        ...settings,
        BACKUP_REMOTE: provider,
        BACKUP_R2_JURISDICTION: 'eu',
        BACKUP_SESSION_TOKEN: 'fixture-token',
      }
      let encrypted: ArrayBuffer | undefined
      const remote = remoteBackups(env, 'local', async (request) => {
        encrypted = await request.arrayBuffer()
        return new Response()
      })!
      const local = snapshots(book.db, 'local', dir, localKey, remote)
      await local.save()
      await remote.finish()
      assert.ok(encrypted)
      const prefix = 'example/books/local/'
      const name = '2026-02-12.sqlite.enc'
      const tag = '"etag-1"'
      const contents = (key: string) =>
        '<Contents><Key>' + key + '</Key><ETag>&quot;etag-1&quot;</ETag></Contents>'
      const requests: Request[] = []
      const bucket = recoveryBucket(env, 'local', async (request) => {
        requests.push(request)
        const target = new URL(request.url)
        if (!target.search) return new Response(encrypted)
        const more = target.searchParams.has('continuation-token')
        return new Response(
          '<ListBucketResult xmlns="http://s3.amazonaws.com/doc/2006-03-01/">' +
            (more
              ? contents(prefix + name) + '<IsTruncated>false</IsTruncated>'
              : contents(prefix + '2025-01-01.sqlite.enc') +
                contents(prefix + 'extra/' + name) +
                contents('example/books/cloudflare/' + name) +
                contents(prefix + '../' + name) +
                contents(prefix + 'latest.sqlite') +
                '<IsTruncated>true</IsTruncated><NextContinuationToken>ab+/=&amp;xyz</NextContinuationToken>') +
            '</ListBucketResult>',
        )
      })
      assert.deepEqual(await bucket.list(), [
        { name, tag },
        { name: '2025-01-01.sqlite.enc', tag },
      ])
      const output = join(dir, 'new.sqlite')
      await assert.rejects(bucket.restore('../' + name, tag, output, localKey, key))
      await bucket.restore(name, tag, output, localKey, key)
      await assert.rejects(bucket.restore(name, tag, output, localKey, key), /already exists/)
      assert.equal(verify(output, 'local', localKey), 1)
      assert.equal(requests.length, 3)
      for (const [i, request] of requests.entries()) {
        const url = new URL(request.url)
        assert.equal(request.method, 'GET')
        assert.equal(request.redirect, 'error')
        assert.match(request.headers.get('authorization')!, /AWS4-HMAC-SHA256/)
        assert.equal(request.headers.get('x-amz-security-token'), 'fixture-token')
        assert.equal(
          url.host,
          provider === 's3'
            ? 's3.us-west-2.amazonaws.com'
            : settings.BACKUP_R2_ACCOUNT_ID + '.eu.r2.cloudflarestorage.com',
        )
        if (i < 2) {
          assert.equal(url.pathname, '/sample-bucket')
          assert.equal(url.searchParams.get('prefix'), prefix)
          assert.equal(url.searchParams.get('list-type'), '2')
          assert.equal(url.searchParams.get('continuation-token'), i === 0 ? null : 'ab+/=&xyz')
        } else {
          assert.equal(url.pathname, '/sample-bucket/' + prefix + name)
          assert.equal(request.headers.get('if-match'), tag)
        }
      }
    },
  )
}

test('recovery rejects incomplete, malformed or looping pages and never installs a changed or invalid object', async (t) => {
  const { dir } = setup(t)
  for (const xml of [
    '<Bad/>',
    '<ListBucketResult>',
    '<ListBucketResult><IsTruncated>true</IsTruncated><NextContinuationToken>loop</NextContinuationToken></ListBucketResult>',
    '<!DOCTYPE x><ListBucketResult><IsTruncated>false</IsTruncated></ListBucketResult>',
  ]) {
    await assert.rejects(recoveryBucket(settings, 'local', async () => new Response(xml)).list())
  }
  const output = join(dir, 'missing.sqlite')
  for (const status of [403, 412, 200]) {
    const bucket = recoveryBucket(settings, 'local', async () => new Response('test', { status }))
    await assert.rejects(bucket.restore('2026-02-02.sqlite.enc', '"tag"', output, localKey, key))
    assert.ok(!existsSync(output))
  }
})
