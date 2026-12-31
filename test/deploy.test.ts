import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { zipSync, strToU8 } from 'fflate'
import { spawnSync } from 'node:child_process'
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test, { type TestContext } from 'node:test'

const fakeKey = Buffer.alloc(32, 1).toString('base64')
const fakeHash = '1'.repeat(32) + ':' + '2'.repeat(128)

// Give each run a disposable checkout. Never touch Docker, GitHub or a real .env.
function fixture(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), 'slowbooks wizard '))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const path = (name: string) => join(dir, name)
  for (const name of [
    'deploy.sh',
    'dependencies.sh',
    'recovery.sh',
    'backup-settings.sh',
    'upgrade.sh',
    'compose.yaml',
    'compose.local.yaml',
    'compose.localhost.yaml',
    'compose.tunnel.yaml',
    'compose.caddy.yaml',
    'Dockerfile',
    'editions/local/start.ts',
    'editions/local/password.ts',
    'editions/cloudflare/start.ts',
  ]) {
    mkdirSync(join(path(name), '..'), { recursive: true })
    copyFileSync(name, path(name))
  }
  function stub(name: string, body: string) {
    writeFileSync(path(name), '#!/bin/sh\n' + body + '\n', { mode: 0o700 })
  }
  stub(
    'docker',
    `
echo "$*" >> calls
if [ "$1" = "--context" ]; then shift 2; fi
case "$*" in
  'context show') echo "\${CONTEXT:-default}" ;;
  'context ls '*) echo "$CONTEXTS" ;;
  'info --format {{.ID}}') echo "\${ENGINE:-fixture-engine}" ;;
  'info'|'compose version'|'buildx version') ;;
  'volume ls '*) echo "$VOLUMES" ;;
  'run '*'--input-type=module-typescript'*) cat > stdin; echo 'LOCAL_PASSWORD_HASH=${fakeHash}' ;;
  'run '*'randomBytes(32)'*)
    if [ -e generated ]; then echo '${fakeBackupKey}'; else touch generated; echo '${fakeKey}'; fi ;;
  'compose -p '*'build slowbooks') ;;
  'compose -p '*'stop') ;;
  'compose -p '*'verify-export '*) exit "\${VERIFY_STATUS:-0}" ;;
  'compose -p '*' cp slowbooks:/app/data/slowbooks.sqlite '*) for arg do :; done; echo test > "$arg" ;;
  'run --rm -i slowbooks:'*'server/recovery.ts list '*) cat > list-input; printf '%s\\n' "$LIST"; exit "\${LIST_STATUS:-0}" ;;
  'run --rm --network none -v '*'/source:ro'*) printf '%s\\n' "$LIST" ;;
  'compose -p '*'run --rm --no-deps -T '*)
    cp "$SLOWBOOKS_ENV_FILE" staged
    case "$*" in *'/source:ro'*) ;; *) cat > restore-input ;; esac
    exit "\${RESTORE_STATUS:-0}" ;;
  'compose -p '*'up -d --build --wait --wait-timeout 120') exit "$BUILD_STATUS" ;;
  'compose -p slowbooks '*'exec -T slowbooks node server/health.ts cloudflare tunnel') exit "\${TUNNEL_STATUS:-0}" ;;
  *) exit 2 ;;
esac`,
  )
  stub('curl', 'echo "$*" >> calls; echo "$HTTP_STATUS"')
  stub('sleep', 'exit 0')
  function run(lines: string[], overrides: Record<string, string> = {}, language = '1') {
    const result = spawnSync('bash', ['deploy.sh'], {
      cwd: dir,
      env: {
        HOME: dir,
        PATH: dir + ':' + process.env.PATH,
        LANG: process.env.LANG || 'en_US.UTF-8',
        HTTP_STATUS: '403',
        BUILD_STATUS: '0',
        ...overrides,
      },
      input: [language, overrides.CHOICE ?? '', ...lines].join('\n') + '\n',
      encoding: 'utf8',
      timeout: 10000,
    })
    if (result.error) throw result.error
    const log = result.stdout + result.stderr
    assert(!log.includes(fakeKey) && !log.includes(fakeHash))
    return { status: result.status, log }
  }
  const read = (name: string) => readFileSync(path(name), 'utf8')
  return { run, path, read }
}

test('wizard defaults to Access, validates inputs and keeps the same key on retry', (t) => {
  const { run, read, path } = fixture(t)
  const first = run(
    [
      '',
      '',
      '99999',
      '2',
      'localhost',
      '127.0.0.1',
      'books.example.org',
      'bad',
      'https://team.cloudflareaccess.com/',
      'bad value',
      'sample-aud',
      'bad',
      'owner+test@example.org',
      '',
      'y',
    ],
    { BUILD_STATUS: '1' },
  )
  assert.equal(first.status, 1)
  assert.match(first.log, /配置已保留/)
  assert(!existsSync(path('.slowbooks-docker')))
  const saved = read('.env')
  assert.equal(statSync(path('.env')).mode & 0o777, 0o600)
  assert(saved.includes('LEDGER_ENCRYPTION_KEY=' + fakeKey))
  assert(
    saved.includes(
      'CF_TEAM_DOMAIN=https://team.cloudflareaccess.com\nCF_AUD=sample-aud\nCF_EMAIL=owner+test@example.org',
    ),
  )
  assert(saved.includes('BACKUP_REMOTE=off') && !saved.includes('LOCAL_'))
  const retry = run(['', 'y'], {}, '2')
  assert.match(retry.log, /Found a previous setup/)
  assert.doesNotMatch(retry.log, /Sign-in method \[1|Access option \[1/)
  assert.doesNotMatch(retry.log.split('[1/2] ')[1], /\p{Script=Han}/u)
  assert.doesNotMatch(saved, /\p{Script=Han}|LANGUAGE/iu)
  assert.equal(retry.status, 0, retry.log)
  assert.match(retry.log, /returned 403/)
  assert.match(read('calls'), /compose.caddy.yaml/)
  assert.match(
    read('calls'),
    /--resolve books.example.org:443:127.0.0.1 .*https:\/\/books.example.org/,
  )
  assert(!existsSync(path('.env.tunnel')))
  assert.equal(read('.env'), saved)
  assert.equal(read('calls').match(/randomBytes/g)?.length, 1)
})

test('wizard hashes matching local passwords through stdin and verifies HTTP 401', (t) => {
  const { run, read } = fixture(t)
  const password = 'demo $example ! \\ '
  const result = run(
    [
      '2',
      '',
      '2',
      '99999',
      '39862',
      'bad name',
      'demo',
      'short',
      password,
      'wrong',
      password,
      password,
      '',
      'y',
    ],
    { HTTP_STATUS: '401' },
  )
  assert.equal(result.status, 0, result.log)
  assert.match(result.log, /两次密码不同/)
  assert.match(result.log, /http:\/\/localhost:39862/)
  assert.equal(read('stdin'), password)
  assert(!(read('.env') + read('calls') + result.log).includes(password))
  assert.match(read('calls'), /-f compose\.local\.yaml -f compose\.localhost\.yaml up -d --build/)
  assert(read('.env').includes('LOCAL_PASSWORD_HASH=' + fakeHash))
  assert(read('.env').includes('SLOWBOOKS_DOMAIN=localhost') && !read('.env').includes('CF_'))
  const bad = run(['', 'y'], { HTTP_STATUS: '200', VOLUMES: 'slowbooks_ledger' })
  assert.equal(bad.status, 1)
  assert.match(bad.log, /检查未得到/)
})

test('wizard refuses to overwrite manual config, replace missing keys or deploy after cancellation', (t) => {
  const { run, read, path } = fixture(t)
  assert.equal(
    run([
      '',
      '',
      '2',
      'books.example.org',
      'demo.cloudflareaccess.com',
      'aud',
      'test@example.com',
      '',
      'n',
    ]).status,
    0,
  )
  assert.equal(run(['', 'y'], { VOLUMES: 'slowbooks_snapshots' }).status, 1)
  assert(!existsSync(path('.env')))
  for (const original of ['MANUAL=1\n', '# SlowBooks wizard: local\n']) {
    writeFileSync(path('.env'), original)
    assert.equal(run(['', 'y']).status, 1)
    assert.equal(read('.env'), original)
  }
  assert.doesNotMatch(read('calls'), /up -d|randomBytes/)
})

test('language selection comes before setup and retries invalid choices', (t) => {
  const { run, path } = fixture(t)
  const result = run(
    [
      '1',
      '',
      '2',
      'books.example.org',
      'team.cloudflareaccess.com',
      'test-aud',
      'user@example.com',
      '',
      'n',
    ],
    {},
    '9\n2',
  )
  assert.equal(result.status, 0)
  assert.match(result.log, /^SlowBooks.*请选择语言 \/ Choose a language/)
  assert.match(result.log, /Enter 1 or 2\.[\s\S]*Setup[\s\S]*Canceled\./)
  assert(!existsSync(path('.env')))
})

test('installer verifies the selected release before extracting and refuses an existing directory', (t) => {
  const { path } = fixture(t)
  const root = 'slowbooks-0.1.0-local'
  const zip = zipSync({
    [root]: {
      'deploy.sh': readFileSync('deploy.sh'),
      'dependencies.sh': readFileSync('dependencies.sh'),
      'backup-settings.sh': readFileSync('backup-settings.sh'),
      Dockerfile: readFileSync('Dockerfile'),
      'compose.yaml': readFileSync('compose.local.yaml'),
      'compose.localhost.yaml': readFileSync('compose.localhost.yaml'),
      'compose.caddy.yaml': readFileSync('compose.caddy.yaml'),
      'editions/local/start.ts': strToU8(''),
      'editions/local/password.ts': readFileSync('editions/local/password.ts'),
    },
  })
  const digest = createHash('sha256').update(zip).digest('hex')
  const installer = readFileSync('tools/install.sh', 'utf8')
    .replace('@VERSION@', '0.1.0')
    .replace('# @DEPENDENCIES@', () => readFileSync('dependencies.sh', 'utf8'))
    .replace('@LOCAL@', digest)
  writeFileSync(path('install.sh'), installer)
  const install = (language = '1') =>
    spawnSync('bash', ['install.sh'], {
      cwd: path('.'),
      env: { PATH: path('.') + ':' + process.env.PATH, HTTP_STATUS: '401', BUILD_STATUS: '0' },
      input: language + '\n2\n\n\n2\n39864\ndemo\nexample-password\nexample-password\n\ny\n',
      encoding: 'utf8',
      timeout: 5000,
    })
  writeFileSync(path(root + '.zip'), 'corrupt')
  assert.match(install().stderr, /校验失败/)
  assert(!existsSync(path('slowbooks')))
  writeFileSync(path(root + '.zip'), zip)
  const result = install('2')
  assert.equal(result.status, 0, result.stderr)
  assert.equal(result.stdout.match(/Choose a language/g)?.length, 1)
  assert.equal(result.stdout.match(/Sign-in method \[1\]/g)?.length, 1)
  assert.equal(result.stdout.match(/Access option \[1\]/g)?.length, 1)
  assert.match(result.stdout, /Caddy.*\n.*localhost/)
  assert.doesNotMatch(result.stdout, /edition|Cloudflare Tunnel|slowbooks-0\.1\.0-local/i)
  assert.match(result.stdout, /SlowBooks is running/)
  assert.doesNotMatch(result.stdout.split('[1/2] ')[1], /\p{Script=Han}/u)
  assert.doesNotMatch(readFileSync(path('slowbooks/.env'), 'utf8'), /\p{Script=Han}|LANGUAGE/iu)
  assert.ok(statSync(path('slowbooks/deploy.sh')).mode & 0o004)
  assert.match(install().stderr, /已存在/)
})

test('Tunnel uses a private separate token file and checks readiness on retries', (t) => {
  const { run, read, path } = fixture(t)
  const token = 'example'.repeat(8) + '=='
  const input = [
    '',
    '',
    '',
    'books.example.org',
    'oops',
    token,
    'team.cloudflareaccess.com',
    'aud',
    'owner@example.org',
    '',
    'y',
  ]
  const first = run(input, { TUNNEL_STATUS: '1' })
  assert.equal(first.status, 1, first.log)
  assert.match(first.log, /Tunnel 尚未连通/)
  assert.equal(statSync(path('.env.tunnel')).mode & 0o777, 0o600)
  assert.equal(read('.env.tunnel'), 'TUNNEL_TOKEN=' + token + '\n')
  assert(!(first.log + read('calls') + read('.env')).includes(token))
  assert.match(read('.env'), /COMPOSE_FILE=compose.yaml:compose.tunnel.yaml/)
  const next = run(['', 'y'], {}, '2')
  assert.equal(next.status, 0, next.log)
  assert.match(next.log, /https:\/\/books.example.org/)
  assert(!next.log.includes(token))
  assert.doesNotMatch(read('calls'), /compose.caddy.yaml|--resolve/)
  writeFileSync(path('.env.tunnel'), '')
  assert.equal(run(['', 'y']).status, 1)
})

test('password edition always provisions Caddy on a domain and never falls back to HTTP', (t) => {
  const { run, read } = fixture(t)
  const result = run(
    [
      '2',
      '',
      '',
      'localhost',
      '192.168.1.1',
      'http://books.example.org',
      'bad.localhost',
      'localhost.example.com',
      'demo',
      'example-password',
      'example-password',
      '',
      'y',
    ],
    { HTTP_STATUS: '401' },
    '2',
  )
  assert.equal(result.status, 0, result.log)
  assert.equal(result.log.match(/Invalid hostname/g)?.length, 4)
  assert.match(read('.env'), /COMPOSE_FILE=compose.local.yaml:compose.caddy.yaml/)
  assert.match(read('calls'), /https:\/\/localhost.example.com\/api\/session/)
  assert.doesNotMatch(read('calls'), /http:\/\/|--insecure|compose.tunnel.yaml/)
  assert.equal(run(['', 'y'], { HTTP_STATUS: '000', VOLUMES: 'slowbooks_ledger' }).status, 1)
})

test('password helper runs without a host mount or the application source', (t) => {
  const { path, read } = fixture(t)
  const result = spawnSync(
    process.execPath,
    ['--input-type=module-typescript', '-e', read('editions/local/password.ts')],
    {
      cwd: path('.'),
      input: 'example-password',
      encoding: 'utf8',
      env: {},
    },
  )
  assert.equal(result.status, 0, result.stderr)
  assert.match(result.stdout, /^LOCAL_PASSWORD_HASH=[0-9a-f]{32}:[0-9a-f]{128}\n$/)
})

test('one installer downloads only the Access package by default and keeps its login fixed', (t) => {
  const { path, read } = fixture(t)
  const root = 'slowbooks-0.1.0-cloudflare'
  const zip = zipSync({
    [root]: {
      'deploy.sh': readFileSync('deploy.sh'),
      'dependencies.sh': readFileSync('dependencies.sh'),
      'backup-settings.sh': readFileSync('backup-settings.sh'),
      Dockerfile: readFileSync('Dockerfile'),
      'compose.yaml': readFileSync('compose.yaml'),
      'compose.caddy.yaml': readFileSync('compose.caddy.yaml'),
      'compose.tunnel.yaml': readFileSync('compose.tunnel.yaml'),
      'editions/cloudflare/start.ts': strToU8(''),
    },
  })
  writeFileSync(path('download.zip'), zip)
  writeFileSync(
    path('install.sh'),
    readFileSync('tools/install.sh', 'utf8')
      .replace('@VERSION@', '0.1.0')
      .replace('# @DEPENDENCIES@', () => readFileSync('dependencies.sh', 'utf8'))
      .replace('@CLOUDFLARE@', createHash('sha256').update(zip).digest('hex')),
  )
  writeFileSync(
    path('curl'),
    `#!/bin/sh
while [ "$#" -gt 0 ]; do
  if [ "$1" = -o ]; then
    echo "$3" >> downloads
    cp download.zip "$2"
    exit 0
  fi
  shift
done
exit 1
`,
  )
  const token = 'example'.repeat(8)
  const install = (lines: string[]) =>
    spawnSync('bash', ['install.sh'], {
      cwd: path('.'),
      env: { PATH: path('.') + ':' + process.env.PATH, BUILD_STATUS: '0', LANG: process.env.LANG },
      input: lines.join('\n') + '\n',
      encoding: 'utf8',
      timeout: 5000,
    })
  assert.equal(install(['1', 'q']).status, 0)
  assert(!existsSync(path('downloads')))
  const result = install([
    '1',
    '9',
    '',
    '',
    '',
    '',
    'books.example.org',
    token,
    'team.cloudflareaccess.com',
    'aud',
    'owner@example.org',
    '',
    'y',
  ])
  assert.equal(result.status, 0, result.stderr)
  assert.equal(
    read('downloads'),
    'https://github.com/kexuejia911/slowbooks/releases/download/v0.1.0/' + root + '.zip\n',
  )
  assert.equal(result.stdout.match(/请选择语言/g)?.length, 1)
  assert.match(result.stdout, /Cloudflare Tunnel[\s\S]*Caddy/)
  assert.doesNotMatch(result.stdout, /下载版本|localhost|slowbooks-0\.1\.0-cloudflare/)
  assert(!result.stdout.includes(token))
  assert.match(read('slowbooks/.env'), /^# SlowBooks wizard: cloudflare/)
  assert(!existsSync(path('slowbooks/editions/local')))
  assert.equal(install(['2', '2']).status, 1)
  assert.equal(read('downloads').trim().split('\n').length, 1)
})

const fakeBackupKey = Buffer.alloc(32, 2).toString('base64')
const original = `# SlowBooks wizard: local
COMPOSE_FILE=compose.local.yaml:compose.localhost.yaml
SLOWBOOKS_DOMAIN=localhost
SLOWBOOKS_INGRESS=localhost
SLOWBOOKS_PORT=39862
LEDGER_ENCRYPTION_KEY=${fakeKey}
LOCAL_USERNAME=demo
LOCAL_PASSWORD_HASH=${fakeHash}
BACKUP_REMOTE=s3
BACKUP_ENCRYPTION_KEY=${fakeBackupKey}
`
const localAccess = ['2', '39862', 'demo', 'example-password', 'example-password']
for (const provider of ['s3', 'r2']) {
  test('wizard restores selected ' + provider + ' object with temporary read credentials', (t) => {
    const { run, read, path } = fixture(t)
    const file = path('offline config')
    writeFileSync(file, original + 'DUMMY=$(touch unsafe)\n')
    const credentials = [
      'fixture-reader',
      'demo-secret',
      ...(provider === 's3' ? ['demo-token'] : []),
    ]
    const inputs = [
      '2',
      '2',
      provider === 's3' ? '3' : '2',
      file,
      ...localAccess,
      'sample-bucket',
      '',
      ...(provider === 's3' ? ['us-west-2'] : ['ab'.repeat(16), 'eu']),
      ...credentials,
      'n',
      '11',
      'y',
    ]
    const result = run(
      inputs,
      {
        HTTP_STATUS: '401',
        LIST: Array.from(
          { length: 12 },
          (_, i) => '2026-10-' + (30 - i) + '.sqlite.enc "tag' + i + '"',
        ).join('\n'),
      },
      '2',
    )
    assert.equal(result.status, 0, result.log)
    assert.match(result.log, /Restored to project slowbooks-/)
    assert.doesNotMatch(result.log.split('[1/2] ')[1], /\p{Script=Han}/u)
    assert.match(read('calls'), /restore local 2026-10-20.sqlite.enc "tag10"/)
    assert.match(read('list-input'), new RegExp('^' + provider + '\\nsample-bucket\\nslowbooks'))
    assert.equal(read('restore-input'), read('list-input'))
    assert.ok(!existsSync(path('unsafe')))
    assert.ok(read('staged').includes(fakeBackupKey))
    assert.ok(read('.env').includes('LEDGER_ENCRYPTION_KEY=' + fakeKey))
    assert.match(read('.env'), /BACKUP_REMOTE=off\nCOMPOSE_PROJECT_NAME=slowbooks-/)
    assert.doesNotMatch(read('calls'), /randomBytes\(32\)| stop\n/)
    for (const value of [...credentials, fakeBackupKey])
      assert.ok(!(read('calls') + read('.env') + result.log).includes(value))
  })
}

test('same-host recovery preserves the original until verified and reuses its new project on retry', (t) => {
  const { run, read, path } = fixture(t)
  writeFileSync(path('.env'), original)
  const settings = {
    HTTP_STATUS: '401',
    VOLUMES: 'slowbooks_ledger\nslowbooks_snapshots',
    LIST: 'latest.sqlite\nslowbooks-2026-01-03.sqlite',
  }
  for (const failure of [{ RESTORE_STATUS: '1' }, { RESTORE_STATUS: '' }]) {
    const result = run(['2', '4', '2', failure.RESTORE_STATUS ? 'y' : 'n'], {
      ...settings,
      ...failure,
    })
    assert.equal(result.status, failure.RESTORE_STATUS ? 1 : 0, result.log)
    assert.equal(read('.env'), original)
    assert.doesNotMatch(read('calls'), / stop\n| up -d/)
  }
  const result = run(['2', '4', '2', 'y'], settings)
  assert.equal(result.status, 0, result.log)
  assert.match(
    read('calls'),
    /slowbooks_snapshots:\/source:ro slowbooks node server\/backup.ts \/source\/slowbooks-2026-01-03.sqlite/,
  )
  assert.equal(read(result.log.match(/\.env\.previous\.\w+/)![0]), original)
  const project = read('.env').match(/COMPOSE_PROJECT_NAME=(slowbooks-\S+)/)![1]
  assert.doesNotMatch(read('.env'), /BACKUP_REMOTE=s3/)
  assert.match(read('calls'), /compose -p slowbooks .* stop\n/)
  const retry = run(['', 'y'], { ...settings, VOLUMES: project + '_ledger' })
  assert.equal(retry.status, 0, retry.log)
  assert.equal(
    read('calls')
      .split('\n')
      .filter((line) => line.includes('-p ' + project + ' ') && line.includes('up -d')).length,
    2,
  )
})

test('server move stops before exporting, imports the verified file and never generates a replacement key', (t) => {
  const { run, read, path } = fixture(t)
  writeFileSync(path('.env'), original)
  const exported = run(['3', 'y'], { VOLUMES: 'slowbooks_ledger' })
  assert.equal(exported.status, 0, exported.log)
  assert.match(
    read('calls'),
    / stop\n.*verify-export local\n.* cp slowbooks:\/app\/data\/slowbooks.sqlite/,
  )
  assert.doesNotMatch(read('calls'), / up -d| start\n/)
  const file = exported.log.match(/已导出 (.+?ledger\.sqlite)/)![1]
  assert.equal(statSync(file).mode & 0o777, 0o600)
  const target = fixture(t)
  const imported = target.run(['2', '3', file, '', fakeKey, ...localAccess, 'y'], {
    HTTP_STATUS: '401',
  })
  assert.equal(imported.status, 0, imported.log)
  assert.equal(target.read('restore-input'), 'test\n')
  assert.doesNotMatch(target.read('calls'), /randomBytes\(32\)/)
  assert.ok(target.read('.env').includes(fakeKey))
})

test('failed cloud list or empty bucket never starts a new ledger or stops the old one', (t) => {
  const { run, read, path } = fixture(t)
  writeFileSync(path('.env'), original)
  for (const LIST_STATUS of ['1', '0']) {
    const result = run(['2', '3', 'demo-bucket', '', 'us-east-1', 'reader', 'secret', ''], {
      VOLUMES: 'slowbooks_ledger',
      LIST_STATUS,
    })
    assert.equal(result.status, 1, result.log)
    assert.match(result.log, /读取清单失败|未找到备份/)
    assert.equal(read('.env'), original)
    assert.doesNotMatch(read('calls'), / stop\n| up -d|restore local/)
  }
})

test('saved bucket settings need one confirmation, and missing restored volumes block empty startup', (t) => {
  const { run, read, path } = fixture(t)
  writeFileSync(
    path('.env'),
    original +
      'BACKUP_BUCKET=demo-bucket\nBACKUP_REGION=us-east-2\nBACKUP_ACCESS_KEY_ID=reader\nBACKUP_SECRET_ACCESS_KEY=demo-secret\n',
  )
  const result = run(['2', '3', '', '', 'y'], {
    HTTP_STATUS: '401',
    VOLUMES: 'slowbooks_ledger',
    LIST: '2026-09-02.sqlite.enc "tag"',
  })
  assert.equal(result.status, 0, result.log)
  assert.match(result.log, /使用原凭据/)
  assert.ok(read('restore-input').includes('demo-secret'))
  assert.ok(!(result.log + read('calls')).includes('demo-secret'))
  const failed = run(['1', 'y'])
  assert.equal(failed.status, 1)
  assert.match(failed.log, /找不到账本卷/)
  assert.equal(read('calls').match(/up -d/g)?.length, 1)
})

test('encrypted file restore uses both keys and fails closed before creating a new configuration', (t) => {
  const { run, read, path } = fixture(t)
  writeFileSync(path('sample.sqlite.enc'), 'test-ciphertext')
  const lines = [
    '1',
    '2',
    '1',
    'sample.sqlite.enc',
    '',
    fakeKey,
    fakeBackupKey,
    '2',
    'books.example.org',
    'team.cloudflareaccess.com',
    'demo-aud',
    'owner@example.org',
    'y',
  ]
  const failed = run(lines, { RESTORE_STATUS: '1' })
  assert.equal(failed.status, 1, failed.log)
  assert.match(failed.log, /恢复失败/)
  assert.equal(read('restore-input'), 'test-ciphertext')
  assert.ok(read('staged').includes(fakeBackupKey))
  assert.ok(!existsSync(path('.env')))
  assert.doesNotMatch(read('calls'), /up -d|randomBytes/)
  const success = run(lines)
  assert.equal(success.status, 0, success.log)
  assert.ok(read('.env').includes('BACKUP_REMOTE=off'))
  assert.ok(!(success.log + failed.log + read('.env') + read('calls')).includes(fakeBackupKey))
})

for (const provider of ['r2', 's3']) {
  test(
    'new installation explicitly enables ' +
      provider +
      ' with separate keys and private credentials',
    (t) => {
      const { run, read, path } = fixture(t)
      const region = provider === 's3' ? ['bogus', 'us-west-2'] : ['bad-id', 'ab'.repeat(16), 'eu']
      const credentials = [
        'fixture-writer',
        'example+secret/123=',
        ...(provider === 's3' ? ['demo-session+token='] : []),
      ]
      const input = [
        '2',
        '',
        ...localAccess,
        provider === 's3' ? '3' : '2',
        '../bad',
        'bad..bucket',
        'test-bucket',
        'bad/../prefix',
        'demo/books/',
        ...region,
        ...credentials,
      ]
      const canceled = run([...input, 'n'])
      assert.equal(canceled.status, 0, canceled.log)
      assert.ok(!existsSync(path('.env')))
      assert.doesNotMatch(read('calls'), /up -d/)
      rmSync(path('generated'))
      const success = run([...input, 'y'], { HTTP_STATUS: '401' }, '2')
      assert.equal(success.status, 0, success.log)
      const saved = read('.env')
      assert.equal(statSync(path('.env')).mode & 0o777, 0o600)
      assert.ok(
        saved.includes(
          'BACKUP_REMOTE=' + provider + '\nBACKUP_BUCKET=test-bucket\nBACKUP_PREFIX=demo/books\n',
        ),
      )
      assert.ok(saved.includes('BACKUP_ENCRYPTION_KEY=' + fakeKey))
      assert.ok(saved.includes('LEDGER_ENCRYPTION_KEY=' + fakeBackupKey))
      assert.ok(
        saved.includes(provider === 's3' ? 'BACKUP_REGION=us-west-2' : 'BACKUP_R2_JURISDICTION=eu'),
      )
      for (const value of [...credentials, fakeBackupKey]) {
        assert.ok(saved.includes(value))
        assert.ok(!(success.log + canceled.log + read('calls')).includes(value))
      }
      assert.match(success.log, /Off-site backups enabled/)
      assert.doesNotMatch(success.log.split('[1/2] ')[1], /\p{Script=Han}/u)
    },
  )
}

test('backup management preserves keys, switches providers and disables uploads only after confirmation', (t) => {
  const { run, path, read } = fixture(t)
  const env =
    original +
    'BACKUP_BUCKET=sample-bucket\nBACKUP_REGION=us-west-2\nBACKUP_SECRET_ACCESS_KEY=old-secret\nBACKUP_ACCESS_KEY_ID=old-id\n'
  writeFileSync(path('.env'), env)
  const options = { VOLUMES: 'slowbooks_ledger', HTTP_STATUS: '401' }
  assert.equal(run(['4', '1', 'n'], options).status, 0)
  assert.equal(read('.env'), env)
  const reuse = run(['4', '3', '', '', '', '', 'y'], options)
  assert.equal(reuse.status, 0, reuse.log)
  assert.ok(read('.env').includes('BACKUP_SECRET_ACCESS_KEY=old-secret'))
  const result = run(
    ['4', '2', 'example-bucket', '', 'ab'.repeat(16), '', 'example-id', 'new-secret', 'y'],
    options,
  )
  assert.equal(result.status, 0, result.log)
  assert.match(read('.env'), /BACKUP_REMOTE=r2/)
  assert.ok(read('.env').includes('BACKUP_ENCRYPTION_KEY=' + fakeBackupKey))
  assert.ok(!read('.env').includes('old-secret'))
  const disabled = run(['4', '1', 'y'], options)
  assert.equal(disabled.status, 0, disabled.log)
  assert.ok(read('.env').includes('BACKUP_REMOTE=off'))
  assert.ok(!read('.env').includes('new-secret'))
  assert.ok(read('.env').includes('BACKUP_ENCRYPTION_KEY=' + fakeBackupKey))
  assert.ok(read('.env').includes('LEDGER_ENCRYPTION_KEY=' + fakeKey))
  assert.doesNotMatch(result.log + reuse.log + read('calls'), /old-secret|new-secret|randomBytes/)
})

test('a source checkout cannot be replaced by the release upgrade shortcut', (t) => {
  const { path, read } = fixture(t)
  writeFileSync(path('.env'), original)
  const result = spawnSync('bash', ['deploy.sh', '--upgrade'], {
    cwd: path('.'),
    env: { PATH: path('.') + ':' + process.env.PATH },
    encoding: 'utf8',
  })
  assert.equal(result.status, 1)
  assert.match(result.stderr, /正式发行包/)
  assert.ok(!existsSync(path('calls')))
  assert.equal(read('.env'), original)
})

test('a restored ledger cannot reuse its ledger key for off-site encryption', (t) => {
  const { path, read, run } = fixture(t)
  const local = original
    .replace('BACKUP_REMOTE=s3', 'BACKUP_REMOTE=off')
    .replace('BACKUP_ENCRYPTION_KEY=' + fakeBackupKey, '')
  writeFileSync(path('.env'), local)
  const result = run(
    ['4', '3', 'example-bucket', '', 'us-east-2', 'demo-writer', 'demo-secret', '', fakeKey],
    { VOLUMES: 'slowbooks_ledger' },
  )
  assert.equal(result.status, 1, result.log)
  assert.equal(read('.env'), local)
  assert.match(result.log, /独立的 32 字节/)
  assert.doesNotMatch(read('calls'), /up -d|demo-secret/)
})

test('remember only successful deployments and check the original volume before restarting', (t) => {
  const { run, read, path } = fixture(t)
  const settings = {
    HTTP_STATUS: '401',
    CONTEXT: 'default',
    CONTEXTS: 'default unix:///a\ncolima unix:///b',
  }
  const first = run(['2', '', ...localAccess, '', 'y'], { ...settings, CHOICE: '2' })
  assert.equal(first.status, 0, first.log)
  assert.equal(read('.slowbooks-docker'), 'colima fixture-engine\n')
  assert.equal(statSync(path('.slowbooks-docker')).mode & 0o777, 0o600)
  assert.ok(!read('.env').includes('colima'))

  const missing = run(['1', 'y'], settings)
  assert.equal(missing.status, 1, missing.log)
  assert.match(missing.log, /上次成功部署使用的 Docker 环境  colima[\s\S]*\[2\][\s\S]*找不到账本卷/)
  assert.match(read('calls'), /--context colima volume ls/)
  assert.equal(read('calls').match(/up -d/g)?.length, 1)

  const retry = { ...settings, VOLUMES: 'slowbooks_ledger' }
  const success = run(['', 'y'], retry, '2')
  assert.equal(success.status, 0, success.log)
  assert.match(success.log, /Using Docker context for this run  colima/)
  assert.equal(read('calls').match(/--context colima compose .* up -d/g)?.length, 2)

  const switched = { ...retry, CHOICE: '1' }
  assert.equal(run(['', 'n'], switched).status, 0)
  assert.equal(run(['', 'y'], { ...switched, HTTP_STATUS: '200' }).status, 1)
  assert.equal(read('.slowbooks-docker'), 'colima fixture-engine\n')
  assert.equal(run(['', 'y'], switched).status, 0)
  assert.equal(read('.slowbooks-docker'), 'default fixture-engine\n')
})
