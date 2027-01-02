import { minimumNode, nodeRange } from '../server/runtime.ts'
import { build } from 'vite'
import { execFileSync } from 'node:child_process'
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { strToU8, zipSync } from 'fflate'
const read = (path: string) => new Uint8Array(readFileSync(path))
const { version, license, engines } = JSON.parse(readFileSync('package.json', 'utf8'))
if (engines.node !== nodeRange) throw Error('Node.js version mismatch in package.json')
// Use the same patched base for both source builds and both release ZIPs.
const dockerfile = readFileSync('Dockerfile', 'utf8').replaceAll('\r\n', '\n')
const boundary = dockerfile.indexOf('\nFROM runtime AS build\n')
if (boundary < 0 || !dockerfile.startsWith(`FROM node:${minimumNode}-alpine AS runtime\n`))
  throw Error('Expected a shared Docker runtime stage')
const runtime = dockerfile.slice(0, boundary).trimEnd()
const format = readFileSync('server/schema.ts', 'utf8').match(/PRAGMA user_version=(\d+);/)?.[1]
if (!format) throw Error('Missing ledger format for release metadata')
const dir = 'release/v' + version + '/'
mkdirSync(dir, { recursive: true })
const checks: string[] = []
function output(name: string, bytes: Uint8Array) {
  writeFileSync(dir + name, bytes)
  const digest = createHash('sha256').update(bytes).digest('hex')
  checks.push(digest + '  ' + name)
  return digest
}
let installer = readFileSync('tools/install.sh', 'utf8')
  .replace('@VERSION@', version)
  .replace('# @DEPENDENCIES@', () => readFileSync('dependencies.sh', 'utf8'))
for (const edition of ['local', 'cloudflare']) {
  const cf = edition === 'cloudflare'
  execFileSync('npm', ['run', cf ? 'build' : 'build:local'], { stdio: 'inherit' })
  const files: Record<string, Uint8Array> = {}
  const add = (name: string) => {
    files[name] = read(name)
  }
  for (const path of [
    'LICENSE',
    'NOTICE',
    'docs/overview.png',
    'docs/deployment.md',
    'docs/deployment.en.md',
    'docs/usage.md',
    'docs/usage.en.md',
    'docs/backup.md',
    'docs/backup.en.md',
    'README.md',
    'README.en.md',
    'deploy.sh',
    'dependencies.sh',
    'recovery.sh',
    'backup-settings.sh',
    'upgrade.sh',
    'examples/bank.csv',
    'examples/mercury.csv',
    'examples/credit.csv',
    'shared/ledger.ts',
    'shared/model.ts',
    'shared/review.ts',
    'server/backup.ts',
    'server/remote.ts',
    'server/recovery.ts',
    'shared/accounting.ts',
    'server/schema.ts',
    'server/runtime.ts',
    'server/storage.ts',
    'server/http.ts',
    'server/site.ts',
    'server/health.ts',
    'Dockerfile.caddy',
    'compose.caddy.yaml',
    cf ? 'compose.tunnel.yaml' : 'compose.localhost.yaml',
    'server/index.ts',
    'server/import.ts',
    'server/banks.ts',
    'server/book.ts',
    'server/validation.ts',
    'editions/' + edition + '/auth.ts',
    'editions/' + edition + '/start.ts',
  ])
    add(path)
  if (!cf) add('editions/local/password.ts')
  for (const root of [
    'dist',
    'node_modules/aws4fetch',
    'node_modules/saxes',
    'node_modules/xmlchars',
    'node_modules/csv-parse',
    ...(cf ? ['node_modules/jose'] : []),
  ]) {
    for (const file of readdirSync(root, { recursive: true, withFileTypes: true }))
      if (file.isFile()) add(file.parentPath + '/' + file.name)
  }
  for (const pkg of [
    'react',
    'react-dom',
    'scheduler',
    'lucide-react',
    'fflate',
    '@zip.js/zip.js',
    '@fontsource-variable/inter',
  ]) {
    files['licenses/' + pkg.replace('/', '-') + '.txt'] = read('node_modules/' + pkg + '/LICENSE')
  }
  const paths = Object.keys(files)
  const hasPasswordPage = paths.some((p) => p.startsWith('dist/assets/local-'))
  const hasAccessLibrary = paths.some((p) => p.startsWith('node_modules/jose/'))
  if (
    hasPasswordPage !== !cf ||
    hasAccessLibrary !== cf ||
    paths.some((p) => p.startsWith('editions/') && !p.startsWith('editions/' + edition + '/')) ||
    paths.some((p) => p.startsWith('tools/'))
  )
    throw Error('Unexpected authentication or tooling files in ' + edition + ' package')
  files['release.txt'] = strToU8(version + ' ' + edition + ' ' + format + '\n')
  files['.env.example'] = cf
    ? read('.env.example')
    : strToU8(
        readFileSync('.env.local.example', 'utf8')
          .replace(/^# Self-managed login.*/m, '# Self-managed login.')
          .replace('COMPOSE_FILE=compose.local.yaml:', 'COMPOSE_FILE=compose.yaml:'),
      )
  files['package.json'] = strToU8(
    JSON.stringify({
      name: 'slowbooks-' + edition,
      version,
      license,
      engines,
      type: 'module',
      scripts: { start: 'node editions/' + edition + '/start.ts' },
    }),
  )
  files['compose.yaml'] = strToU8(
    readFileSync(cf ? 'compose.yaml' : 'compose.local.yaml', 'utf8').replace(
      /^      target: .*\n/m,
      '',
    ),
  )
  files['.dockerignore'] = strToU8(
    '*\n!dist/\n!editions/\n!server/\n!shared/\n!node_modules/\n!package.json\n!LICENSE\n!NOTICE\n!licenses/\n',
  )
  files['Dockerfile'] = strToU8(`${runtime}
WORKDIR /app
ENV SLOWBOOKS_CONTAINER=1 NODE_ENV=production
COPY package.json LICENSE NOTICE ./
COPY licenses ./licenses
COPY dist ./dist
COPY editions ./editions
COPY server ./server
COPY shared ./shared
COPY node_modules ./node_modules
RUN mkdir /app/data /app/backups && chown node:node /app/data /app/backups
USER node
EXPOSE 3000
CMD ["node","editions/${edition}/start.ts"]
`)
  const root = 'slowbooks-' + version + '-' + edition
  const digest = output(root + '.zip', zipSync({ [root]: files }))
  installer = installer.replace('@' + edition.toUpperCase() + '@', digest)
}
output('install.sh', strToU8(installer))
// The standalone migration tool ships separately from the ZIP archives.
const bundle = await build({
  configFile: false,
  publicDir: false,
  build: { ssr: 'tools/migrate.ts', target: 'node24', write: false, minify: false },
})
if (!('output' in bundle) || bundle.output.length !== 1 || bundle.output[0].type !== 'chunk')
  throw Error('Expected a standalone migration module')
const migration = bundle.output[0].code
const notice = readFileSync('NOTICE', 'utf8')
const terms = readFileSync('LICENSE', 'utf8')
output(
  'slowbooks-migrate-' + version + '.mjs',
  strToU8(migration + '\n/*\n' + notice + terms + '*/\n'),
)
writeFileSync(dir + 'SHA256SUMS', checks.join('\n') + '\n')
console.log('Release files:', dir)
