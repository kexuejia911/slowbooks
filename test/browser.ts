import { remoteBackups } from '../server/remote.ts'
import { snapshots } from '../server/backup.ts'
import { readFileSync, mkdtempSync, rmSync } from 'node:fs'
import { unzipSync } from 'fflate'
import type { AddressInfo } from 'node:net'
// npm run build:local && BROWSER_PATH=/path/to/chromium node test/browser.ts
import { chromium } from 'playwright-core'
import { randomUUID, randomBytes } from 'node:crypto'
import { once } from 'node:events'
import { strict as assert } from 'node:assert'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { auth, passwordHash } from '../editions/local/auth.ts'
import { openBook } from '../server/book.ts'
import { app } from '../server/http.ts'
const password = randomUUID()
const book = openBook(':memory:', 'local')
const snapshotDir = mkdtempSync(join(tmpdir(), 'slowbooks-browser-'))
const remote = remoteBackups(
  {
    BACKUP_REMOTE: 'r2',
    BACKUP_BUCKET: 'sample-bucket',
    BACKUP_R2_ACCOUNT_ID: 'a'.repeat(32),
    BACKUP_ACCESS_KEY_ID: 'example',
    BACKUP_SECRET_ACCESS_KEY: 'example',
    BACKUP_ENCRYPTION_KEY: randomBytes(32).toString('base64'),
  },
  'local',
  async (request) => {
    await request.arrayBuffer()
    return new Response(null, { status: 200 })
  },
)!
const backups = snapshots(book.db, 'local', snapshotDir, remote)
const server = app(
  book,
  auth({
    LOCAL_USERNAME: 'demo',
    LOCAL_PASSWORD_HASH: await passwordHash(password),
    COOKIE_SECURE: 'false',
  }),
  backups,
)
server.listen(0, '127.0.0.1')
await once(server, 'listening')
let browser
try {
  browser = await chromium.launch({ executablePath: process.env.BROWSER_PATH, headless: true })
  const page = await browser.newPage({ viewport: { width: 1440, height: 1030 } })
  const errors: string[] = []
  page.on('pageerror', (e) => {
    errors.push(e.message)
    console.error(e)
  })
  page.setDefaultTimeout(5500)
  const btn = (name: string) => page.getByRole('button', { name, exact: true }).first().click()
  const shot = async (n: string) => {
    await page.evaluate(() => document.fonts.ready)
    await page.screenshot({
      path: join(tmpdir(), 'sb-' + n + '.png'),
      fullPage: true,
      animations: 'disabled',
    })
  }
  await page.goto('http://127.0.0.1:' + (server.address() as AddressInfo).port)
  await page.locator('[name=username]').fill('demo')
  await page.locator('[name=password]').fill(password)
  await btn('登录')
  await page.locator('.bars').waitFor()
  await shot('zh')
  await page.locator('.lang').click()
  await page.getByText('Total income').waitFor()
  await page.setViewportSize({ width: 390, height: 844 })
  await shot('mobile')
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 390)
  await page.setViewportSize({ width: 1280, height: 900 })
  await btn('Import CSV')
  await page.getByRole('textbox').fill('Sample LLC')
  await btn('Create book')
  await page.getByPlaceholder('Chase • 1234').fill('Chase')
  await btn('Save & import')
  await page.locator('input[type=file]').setInputFiles('examples/bank.csv')
  await page.getByText('Confirm import (4)').waitFor()
  await shot('import')
  await btn('Confirm import (4)')
  await page.getByText('Cloud Studio', { exact: true }).click()
  await page.getByRole('dialog').getByLabel('Category').selectOption('software')
  await page.getByRole('checkbox').check()
  await btn('Save')
  await page.getByRole('dialog').waitFor({ state: 'hidden' })
  await btn('Reconcile')
  await page.getByPlaceholder('0.00').fill('2548')
  await page.locator('section button.primary').click()
  await page.getByText('Reopen', { exact: true }).waitFor()
  await btn('Reports')
  const downloaded = page.waitForEvent('download')
  await btn('Export accountant ZIP')
  assert.match((await downloaded).suggestedFilename(), /2026.zip/)
  await btn('Overview')
  await btn('Import CSV')
  await page.locator('input[type=file]').setInputFiles('examples/bank.csv')
  await page.getByText(/4 duplicates skipped/).waitFor()
  assert.equal(book.state().entries.length, 4)
  assert.equal(book.state().checks.length, 1)
  assert.equal(book.state().rules.length, 1)
  await btn('New account')
  await page.getByPlaceholder('Chase • 1234').fill('Amex')
  await page.getByRole('dialog').getByRole('combobox').selectOption('credit')
  await page.getByLabel(/Opening debt/).fill('500')
  await btn('Save & import')
  await page.locator('input[type=file]').setInputFiles('examples/credit.csv')
  await btn('Confirm import (4)')
  await page.getByText('Staples Refund', { exact: true }).waitFor()
  await btn('Reconcile')
  await page.locator('section select').selectOption('2')
  await page.getByPlaceholder('0.00').fill('139.99')
  await shot('card')
  assert.equal(book.state().accounts[1].opening, -50000)
  await page.locator('section button.primary').click()
  await page.getByText('Reopen', { exact: true }).waitFor()
  await btn('Overview')
  await page.getByText('$2,908.01', { exact: true }).waitFor()
  assert.equal(book.state().entries.length, 8)
  assert.equal(book.state().checks.length, 2)
  await btn('Reports')
  await btn('Balance sheet')
  await page.getByText('Assets = liabilities + equity').waitFor()
  await shot('sheet')
  await btn('Trial balance')
  await page.getByText('Balanced', { exact: true }).waitFor()
  await shot('trial')
  await btn('Software')
  await page.getByText('Adobe Creative Cloud', { exact: true }).waitFor()
  await btn('Journal')
  assert.equal(await page.locator('.gl-table tbody tr').count(), 9)
  await btn('Chart of accounts')
  await page.getByText('Retained earnings').waitFor()
  await btn('Year-end')
  await shot('review')
  await btn('Transactions')
  await page.getByText('Stripe Payout', { exact: true }).click()
  await btn('Split amount')
  await page.getByLabel('Amount 1', { exact: true }).fill('3230')
  await btn('Fill difference −$30.00')
  await page.locator('dialog summary').click()
  await page.locator('dialog input[type=file]').setInputFiles({
    name: 'invoice.pdf',
    mimeType: 'application/pdf',
    buffer: Buffer.from('%PDF-1.4 demo'),
  })
  await shot('split')
  await btn('Save')
  await page.getByRole('dialog').waitFor({ state: 'hidden' })
  const payout = book.state().entries.find((e) => e.category === 'split')!
  assert.equal(payout.parts![1].amount, -3000)
  assert.equal(payout.receipts!.length, 1)
  await btn('Bulk categorize')
  await page.getByRole('checkbox', { name: 'Staples', exact: true }).check()
  page.once('dialog', (d) => d.accept())
  await btn('Apply (1)')
  await page.getByText('Bulk categorize', { exact: true }).waitFor()
  assert.equal(book.state().entries.find((e) => e.description === 'Staples')?.category, 'software')
  await btn('Reports')
  await page.getByLabel('Include Schedule C reference').check()
  await page.getByLabel('Include receipts').check()
  const withProof = page.waitForEvent('download')
  await btn('Export accountant ZIP')
  const archive = unzipSync(readFileSync(await (await withProof).path()))
  assert.ok(archive['Schedule-C-reference.csv'])
  assert.ok(Object.keys(archive).some((k) => k.startsWith('Receipts/')))
  await backups.save()
  await remote.finish()
  await btn('Book settings')
  await page.getByText(/Cloudflare R2 · Encrypted snapshot uploaded/).waitFor()
  await page.getByText('View history').click()
  await page.locator('details.history details').first().locator('summary').click()
  await page.locator('details.history pre').first().waitFor()
  await btn('Close')
  await btn('Transactions')
  await page.getByText('Staples', { exact: true }).click()
  await page.getByRole('dialog').getByLabel('Category').selectOption('equipment')
  await page.getByLabel('Register asset and depreciate').check()
  await page.getByLabel('In service').fill('2026-01-08')
  await page.getByLabel('Useful life (months)').fill('20')
  await btn('Save')
  await page.getByRole('dialog').waitFor({ state: 'hidden' })
  await btn('Reports')
  await btn('Year-end')
  await page.locator('table.gl-table').getByText('2026-01-08').waitFor()
  assert.equal(book.state().entries.find((r) => r.asset)?.asset?.months, 20)
  await btn('Overview')
  await btn('Import CSV')
  await page.locator('input[type=file]').setInputFiles('examples/mercury.csv')
  const source = page.getByLabel('Source account in file')
  await source.selectOption('Mercury Credit')
  await page.getByText('Example Software', { exact: true }).waitFor()
  await page.getByText(/skipped · Show reasons/).click()
  await page.getByText(/Pending, import once posted/).waitFor()
  await shot('mercury')
  await btn('Confirm import (2)')
  await page.getByText(/Mercury Credit → Amex/).waitFor()
  assert.equal(await source.inputValue(), 'Mercury Checking xx1111')
  assert.equal(await page.getByLabel('Destination account').inputValue(), '1')
  await page.setViewportSize({ width: 390, height: 844 })
  await shot('mercury-mobile')
  assert.ok(await page.getByRole('dialog').evaluate((el) => el.scrollWidth <= el.clientWidth))
  await btn('Confirm import (2)')
  await page.getByRole('dialog').waitFor({ state: 'hidden' })
  assert.equal(book.state().entries.length, 12)
  assert.equal(book.state().entries.find((r) => r.description === 'Example Software')?.account, 2)
  await page.setViewportSize({ width: 1280, height: 900 })
  await page.locator('.lang').click()
  await btn('导入 CSV')
  await page
    .locator('input[type=file]')
    .setInputFiles({
      name: 'sample.csv',
      mimeType: 'text/csv',
      buffer: Buffer.from('03/31/2026,-40.00,*,,Sample Store'),
    })
  await page.getByText('Sample Store', { exact: true }).waitFor()
  await page.getByText('没有表头，首行作为交易保留').waitFor()
  await btn('关闭')
  await btn('财务报表')
  await btn('资产负债表')
  await page.setViewportSize({ width: 390, height: 844 })
  await shot('sheet-mobile')
  for (const tab of ['年末检查', '资产负债表', '试算平衡', '日记账', '总账', '会计科目', '损益表']) {
    await btn(tab)
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 390, tab)
  }
  await btn('菜单')
  await btn('账本设置')
  await page.getByText(/Cloudflare R2 · 已上传加密快照/).waitFor()
  await shot('remote-mobile')
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 390)
  assert.deepEqual(errors, [])
  console.log('Browser checks passed. Screenshots in', tmpdir())
} catch (err) {
  console.error(err)
  process.exitCode = 1
} finally {
  await browser?.close()
  server.closeAllConnections()
  server.close()
  book.db.close()
  rmSync(snapshotDir, { recursive: true, force: true })
}
