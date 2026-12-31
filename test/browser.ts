import type { AddressInfo } from 'node:net'
// npm run build:local && BROWSER_PATH=/path/to/chromium node test/browser.ts
import { chromium } from 'playwright-core'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { strict as assert } from 'node:assert'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { auth, passwordHash } from '../editions/local/auth.ts'
import { openBook } from '../server/book.ts'
import { app } from '../server/http.ts'
const password = randomUUID()
const book = openBook(':memory:', 'local')
const server = app(
  book,
  auth({
    LOCAL_USERNAME: 'demo',
    LOCAL_PASSWORD_HASH: await passwordHash(password),
    COOKIE_SECURE: 'false',
  }),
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
  await page.getByRole('dialog').getByRole('textbox').last().fill('500')
  await btn('Save & import')
  await page.locator('input[type=file]').setInputFiles('examples/credit.csv')
  await btn('Confirm import (4)')
  await page.getByText('Staples Refund', { exact: true }).waitFor()
  await btn('Reconcile')
  await page.locator('section select').selectOption('2')
  await page.getByPlaceholder('0.00').fill('139.99')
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
  await page.locator('.lang').click()
  await btn('资产负债表')
  await page.setViewportSize({ width: 390, height: 844 })
  await shot('sheet-mobile')
  for (const tab of ['资产负债表', '试算平衡', '日记账', '总账', '会计科目', '损益表']) {
    await btn(tab)
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 390, tab)
  }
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
}
