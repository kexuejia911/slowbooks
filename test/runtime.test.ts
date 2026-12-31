import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import test from 'node:test'
import { minimumNode, nodeRange, supportsNode } from '../server/runtime.ts'

test('Node version floor matches the package, lockfile and Docker stages', () => {
  const pkg = JSON.parse(readFileSync('package.json', 'utf8'))
  const lock = JSON.parse(readFileSync('package-lock.json', 'utf8'))
  assert.equal(pkg.engines.node, nodeRange)
  assert.equal(lock.packages[''].engines.node, pkg.engines.node)
  const images = readFileSync('Dockerfile', 'utf8').match(/^FROM node:\S+/gm)
  assert.ok(images?.length)
  for (const image of images) assert.equal(image, 'FROM node:' + minimumNode + '-alpine')
  for (const version of [
    '22.24.0',
    '24.9.0',
    '24.16.0',
    '24.23.99',
    '24.24.0-rc.1',
    '25.0.0',
    '26.0.0',
    '26.13.1',
    '26.15.0',
    '26.15.1-rc.1',
    '26.16.0-rc.1',
    '27.0.0-alpha.0.3.0',
  ])
    assert.equal(supportsNode(version), false, version)
  for (const version of ['24.24.0', '24.24.1', '24.25.0', '26.15.1', '26.15.2', '26.16.0'])
    assert.equal(supportsNode(version), true, version)
})

for (const version of ['24.16.0', '26.15.0']) {
  test(`both servers and offline tools reject Node ${version} before opening a ledger`, (t) => {
    const dir = mkdtempSync(join(tmpdir(), 'slowbooks-node-'))
    t.after(() => rmSync(dir, { recursive: true, force: true }))
    const preload = `Object.defineProperty(process.versions, 'node', { value: '${version}' })`
    for (const entry of [
      'editions/cloudflare/start.ts',
      'editions/local/start.ts',
      'server/backup.ts',
      'tools/migrate.ts',
    ]) {
      const args = ['--import', 'data:text/javascript,' + encodeURIComponent(preload), resolve(entry)]
      const result = spawnSync(process.execPath, args, { cwd: dir, env: {}, encoding: 'utf8' })
      assert.equal(result.status, 1, entry)
      assert.ok(result.stderr.includes('SlowBooks requires Node.js ' + nodeRange), entry)
    }
    assert.deepEqual(readdirSync(dir), [])
  })
}
