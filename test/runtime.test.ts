import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import test from 'node:test'
import { minimumNode, supportsNode } from '../server/runtime.ts'

test('Node version floor matches the package, lockfile and Docker stages', () => {
  const pkg = JSON.parse(readFileSync('package.json', 'utf8'))
  const lock = JSON.parse(readFileSync('package-lock.json', 'utf8'))
  assert.equal(pkg.engines.node, '>=' + minimumNode)
  assert.equal(lock.packages[''].engines.node, pkg.engines.node)
  const images = readFileSync('Dockerfile', 'utf8').match(/^FROM node:\S+/gm)
  assert.ok(images?.length)
  for (const image of images) assert.equal(image, 'FROM node:' + minimumNode + '-alpine')
  for (const version of ['22.24.0', '24.9.0', '24.16.0', '24.23.99', '24.24.0-rc.1'])
    assert.equal(supportsNode(version), false, version)
  for (const version of ['24.24.0', '24.24.1', '24.25.0', '26.0.0'])
    assert.equal(supportsNode(version), true, version)
})

test('both servers and offline tools reject older Node before opening a ledger', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'slowbooks-node-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const preload = "Object.defineProperty(process.versions, 'node', { value: '24.16.0' })"
  for (const entry of [
    'editions/cloudflare/start.ts',
    'editions/local/start.ts',
    'server/backup.ts',
    'tools/migrate.ts',
  ]) {
    const args = ['--import', 'data:text/javascript,' + encodeURIComponent(preload), resolve(entry)]
    const result = spawnSync(process.execPath, args, { cwd: dir, env: {}, encoding: 'utf8' })
    assert.equal(result.status, 1, entry)
    assert.ok(result.stderr.includes('SlowBooks requires Node.js >=' + minimumNode), entry)
  }
  assert.deepEqual(readdirSync(dir), [])
})
