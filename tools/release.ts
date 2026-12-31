import { minimumNode } from '../server/runtime.ts'
import { build } from 'vite'
import { execFileSync } from 'node:child_process'
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { strToU8, zipSync } from 'fflate'
const read = (path: string) => new Uint8Array(readFileSync(path))
const { version, license, engines } = JSON.parse(readFileSync('package.json', 'utf8'))
if (engines.node !== '>=' + minimumNode) throw Error('Node.js version mismatch in package.json')
const dir = 'release/v' + version + '/'
mkdirSync(dir, { recursive: true })
const checks: string[] = []
function output(name: string, bytes: Uint8Array) {
  writeFileSync(dir + name, bytes)
  checks.push(createHash('sha256').update(bytes).digest('hex') + '  ' + name)
}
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
    'README.md',
    'examples/bank.csv',
    'examples/mercury.csv',
    'examples/credit.csv',
    'shared/ledger.ts',
    'shared/model.ts',
    'shared/review.ts',
    'server/backup.ts',
    'server/remote.ts',
    'shared/accounting.ts',
    'server/schema.ts',
    'server/runtime.ts',
    'server/storage.ts',
    'server/http.ts',
    'server/index.ts',
    'server/import.ts',
    'server/banks.ts',
    'server/book.ts',
    'editions/' + edition + '/auth.ts',
    'editions/' + edition + '/start.ts',
  ])
    add(path)
  if (!cf) add('editions/local/password.ts')
  for (const root of [
    'dist',
    'node_modules/aws4fetch',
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
  if (cf && Object.keys(files).some((p) => p.startsWith('dist/assets/local-')))
    throw Error('Unexpected local login bundle')
  files['.env.example'] = read(cf ? '.env.example' : '.env.local.example')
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
    readFileSync(cf ? 'compose.yaml' : 'compose.local.yaml', 'utf8').replace(/^      target: .*\n/m, ''),
  )
  files['.dockerignore'] = strToU8(
    '*\n!dist/\n!editions/\n!server/\n!shared/\n!node_modules/\n!package.json\n!LICENSE\n!NOTICE\n!licenses/\n',
  )
  files['Dockerfile'] = strToU8(`FROM node:${minimumNode}-alpine
WORKDIR /app
ENV HOST=0.0.0.0 PORT=3000 NODE_ENV=production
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
  output(root + '.zip', zipSync({ [root]: files }))
}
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
output('slowbooks-migrate-' + version + '.mjs', strToU8(migration + '\n/*\n' + notice + terms + '*/\n'))
writeFileSync(dir + 'SHA256SUMS', checks.join('\n') + '\n')
console.log('Release files:', dir)
