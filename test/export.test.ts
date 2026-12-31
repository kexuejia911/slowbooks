import { test } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { ZipReader, Uint8ArrayReader, Uint8ArrayWriter } from '@zip.js/zip.js/lib/zip-core-native.js'
import { encryptedZip } from '../src/reports.ts'

test('annual ZIP requires a separate password, all entries require it to read', async () => {
  const files = {
    'Transactions.csv': Buffer.from('Fictional store'),
    'Receipts/1-1.pdf': Buffer.from('%PDF-fictional'),
  }
  for (const invalid of ['', 'short', '            ']) await assert.rejects(encryptedZip(files, invalid))
  const password = randomUUID()
  const bytes = new Uint8Array(await (await encryptedZip(files, password)).arrayBuffer())
  const reader = new ZipReader(new Uint8ArrayReader(bytes), { useWebWorkers: false })
  try {
    const entries = await reader.getEntries()
    assert.equal(entries.length, 2)
    for (const entry of entries) {
      assert.ok(!entry.directory && entry.encrypted)
      await assert.rejects(
        entry.getData(new Uint8ArrayWriter(), { password: randomUUID(), checkSignature: true }),
      )
      const data = await entry.getData(new Uint8ArrayWriter(), { password, checkSignature: true })
      assert.deepEqual(Buffer.from(data), files[entry.filename as keyof typeof files])
    }
  } finally {
    await reader.close()
  }
})
