import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test, { type TestContext } from 'node:test'
import { strToU8, zipSync } from 'fflate'

const key = Buffer.alloc(32, 3).toString('base64')
function installation(t: TestContext, edition = 'local') {
  const root = mkdtempSync(join(tmpdir(), 'wizard upgrades '))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const path = (name: string) => join(root, name)
  const read = (name: string) => readFileSync(path(name), 'utf8')
  const tunnel = edition === 'cloudflare'
  const overlay = tunnel ? 'compose.tunnel.yaml' : 'compose.localhost.yaml'
  const env = `# SlowBooks wizard: ${edition}
COMPOSE_PROJECT_NAME=slowbooks-restored
COMPOSE_FILE=compose.yaml:${overlay}
SLOWBOOKS_DOMAIN=${tunnel ? 'books.example.org' : 'localhost'}
SLOWBOOKS_INGRESS=${tunnel ? 'tunnel' : 'localhost'}
SLOWBOOKS_PORT=3000
LEDGER_ENCRYPTION_KEY=${key}
BACKUP_REMOTE=r2
BACKUP_SECRET_ACCESS_KEY=fixture-secret
`
  mkdirSync(path('app/editions/' + edition), { recursive: true })
  const files: Record<string, Uint8Array> = {}
  for (const name of [
    'deploy.sh',
    'dependencies.sh',
    'upgrade.sh',
    'backup-settings.sh',
    'recovery.sh',
    'Dockerfile',
    '.dockerignore',
    'editions/' + edition + '/start.ts',
    overlay,
    'compose.yaml',
  ]) {
    const src = name === 'compose.yaml' && !tunnel ? 'compose.local.yaml' : name
    files[name] = readFileSync(src)
    copyFileSync(src, path('app/' + name))
  }
  writeFileSync(path('app/release.txt'), '0.9.0 ' + edition + ' 3\n')
  writeFileSync(path('app/.env'), env)
  writeFileSync(path('app/.slowbooks-docker'), 'colima fixture-engine\n')
  if (tunnel) writeFileSync(path('app/.env.tunnel'), 'TUNNEL_TOKEN=' + 'test'.repeat(10) + '\n')
  function command(name: string, body: string) {
    writeFileSync(path(name), '#!/bin/sh\necho "$*" >> "$HOME/calls"\n' + body + '\n', {
      mode: 0o700,
    })
  }
  command(
    'curl',
    `
 while [ "$#" -gt 0 ]; do
   if [ "$1" = -o ]; then
     case "$3" in
       */latest/download/SHA256SUMS) cp "$HOME/manifest" "$2" ;;
       */download/v*/*zip) cp "$HOME/archive" "$2" ;;
       *) echo 401 ;;
     esac
     exit 0
   fi
   shift
 done
 exit 1`,
  )
  command(
    'docker',
    `
 if [ "$1" = "--context" ]; then [ "$2" = colima ] || exit 2; shift 2; fi
 case "$*" in
   'context show') echo default ;;
   'context ls '*) echo 'colima unix:///example.sock' ;;
   'info --format {{.ID}}') echo fixture-engine ;;
   'buildx version'|'compose version'|'info'|'image tag '*|'image rm '*|'container rm '*) ;;
   'volume ls '*) echo slowbooks-restored_ledger ;;
   'compose -p slowbooks-restored '*'ps -q slowbooks') echo demo ;;
   'create --network none '*) echo probe ;;
   'inspect --format '*' probe')
     if [ -n "$MISMATCH" ]; then echo "sha256:${'b'.repeat(64)}"; else echo "sha256:${'a'.repeat(64)}"; fi ;;
   'inspect --format '*) echo "sha256:${'a'.repeat(64)} slowbooks:${edition}" ;;
   'compose -p slowbooks-restored '*' build') exit "\${BUILD:-0}" ;;
   'compose -p slowbooks-restored '*' pull cloudflared'|'compose -p slowbooks-restored '*' stop') ;;
   'run --rm --network none '*'verify-export '*) exit "\${VERIFY:-0}" ;;
   'compose -p slowbooks-restored '*' cp slowbooks:/app/data/slowbooks.sqlite '*) for arg do :; done; echo sample > "$arg" ;;
   'run --rm -i --network none '*) grep -q sample || exit 1; exit "\${NEW_VERIFY:-0}" ;;
   'compose -p slowbooks-restored '*' up -d --no-build '*)
      if grep -q '^0.9.0 ' release.txt; then echo rollback >> "$HOME/calls"; exit 0; fi
      exit "\${UP:-0}" ;;
   'compose -p slowbooks-restored '*'exec -T slowbooks node server/health.ts cloudflare tunnel') ;;
   *) exit 2 ;;
 esac`,
  )
  function run(
    version = '0.10.0',
    status: Record<string, string> = {},
    format = '3',
    answer = 'y',
    metadata = edition,
  ) {
    const name = 'slowbooks-' + version + '-' + edition
    const archive = zipSync({
      [name]: { ...files, 'release.txt': strToU8(version + ' ' + metadata + ' ' + format + '\n') },
    })
    writeFileSync(
      path('manifest'),
      createHash('sha256').update(archive).digest('hex') + '  ' + name + '.zip\n',
    )
    writeFileSync(path('archive'), status.CORRUPT ? 'invalid' : archive)
    const result = spawnSync(
      'bash',
      status.DIRECT ? ['app/deploy.sh', '--upgrade', '--lang=en'] : ['app/deploy.sh'],
      {
        cwd: root,
        env: { HOME: root, PATH: root + ':' + process.env.PATH, LANG: process.env.LANG, ...status },
        input: (status.DIRECT ? '\n' : '2\n\n5\n') + answer + '\n',
        encoding: 'utf8',
        timeout: 10000,
      },
    )
    if (result.error) throw result.error
    const log = result.stdout + result.stderr
    assert.equal(read('app/.env'), env)
    assert.equal(read('app/.slowbooks-docker'), 'colima fixture-engine\n')
    assert.ok(!existsSync(path('app.upgrade-lock')))
    assert.ok(
      !(log + read('calls')).includes('fixture-secret') && !(log + read('calls')).includes(key),
    )
    return { status: result.status, log }
  }
  return { run, read, path, env, root }
}

for (const edition of ['cloudflare', 'local']) {
  test(
    edition +
      ' stable release upgrade preserves the restored project, private configuration, and a verified fallback',
    (t) => {
      const { run, read, root, path, env } = installation(t, edition)
      const result = run('0.10.0', edition === 'local' ? { DIRECT: '1' } : {})
      assert.equal(result.status, 0, result.log)
      assert.match(result.log, /Upgraded to v0.10.0/)
      assert.match(result.log, /Last successful deployment  colima[\s\S]*Docker for this run \[2\]/)
      assert.match(read('calls'), /--context colima compose .* up -d --no-build/)
      assert.equal(read('app/release.txt'), '0.10.0 ' + edition + ' 3\n')
      assert.equal(statSync(path('app/.env')).mode & 0o777, 0o600)
      assert.match(
        read('calls'),
        new RegExp('/download/v0.10.0/slowbooks-0.10.0-' + edition + '.zip'),
      )
      assert.match(
        read('calls'),
        / build\n[\s\S]* stop\n.*verify-export [^\n]+\n.* cp slowbooks:[\s\S]*server\/backup.ts[\s\S]*up -d --no-build/,
      )
      assert.doesNotMatch(read('calls'), /^rollback$|down -v/m)
      const stage = readdirSync(root).find((n) => n.startsWith('.slowbooks-upgrade.'))!
      assert.equal(read(stage + '/ledger.sqlite'), 'sample\n')
      assert.equal(read(stage + '/previous/.env'), env)
      if (edition === 'cloudflare')
        assert.equal(read('app/.env.tunnel'), read(stage + '/previous/.env.tunnel'))
    },
  )
}

for (const error of ['CORRUPT', 'MISMATCH', 'BUILD', 'VERIFY', 'NEW_VERIFY', 'UP']) {
  test('upgrade failure at ' + error + ' leaves original installation intact', (t) => {
    const { run, read } = installation(t)
    const result = run('0.10.0', { [error]: '1' })
    assert.equal(result.status, 1, result.log)
    assert.equal(read('app/release.txt'), '0.9.0 local 3\n')
    if (['CORRUPT', 'MISMATCH', 'BUILD'].includes(error))
      assert.doesNotMatch(read('calls'), / stop\n| up -d/)
    else assert.match(read('calls'), /image tag .*slowbooks:local[\s\S]*\nrollback\n/)
  })
}
test('upgrader rejects downgrade, mismatched formats and sign-in methods before shutdown, and respects cancellation', (t) => {
  const { run, read } = installation(t)
  assert.equal(run('0.9.0').status, 0)
  assert.equal(run('0.2.0').status, 0)
  assert.equal(run('1.0.0', {}, '4').status, 1)
  assert.equal(run('1.0.0', {}, '3', 'y', 'cloudflare').status, 1)
  assert.equal(run('1.0.0', {}, '3', 'n').status, 0)
  assert.doesNotMatch(read('calls'), / stop\n| build\n| up -d/)
})
