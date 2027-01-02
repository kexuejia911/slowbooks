import { createHash } from 'node:crypto'
import type { EditEntry } from '../shared/model.ts'
import { isCategory, validAmount, validDate, validPart } from '../shared/ledger.ts'

export function check(ok: unknown, code = 'invalid'): asserts ok {
  if (!ok) throw Object.assign(new Error(code), { code, status: 400 })
}

export function label(value: unknown, max = 100) {
  check(typeof value === 'string' && value.trim() && value.trim().length <= max && !value.includes('\0'))
  return value.trim()
}

export function prepareEntry(b: EditEntry) {
  let parts = null,
    asset = null
  if (b.parts !== undefined) {
    check(Array.isArray(b.parts) && b.parts.length >= 2 && b.parts.length <= 20, 'split')
    const items = b.parts.map((p) => {
      check(validPart(p), 'split')
      return { category: p.category, amount: p.amount }
    })
    check(items.reduce((sum, p) => sum + p.amount, 0) === b.amount && !b.keyword, 'split')
    parts = JSON.stringify(items)
    b.category = 'split'
  } else check(isCategory(b.category))
  if (b.asset) {
    const { service, months, residual } = b.asset
    check(
      b.category === 'equipment' &&
        b.amount < 0 &&
        validDate(service) &&
        service >= b.date &&
        Number.isInteger(months) &&
        months > 0 &&
        months <= 600 &&
        validAmount(residual) &&
        residual >= 0 &&
        residual < -b.amount,
      'asset',
    )
    asset = JSON.stringify({ service, months, residual })
  }
  const description = label(b.description, 500),
    note = b.note ? label(b.note, 500) : ''
  return { parts, asset, description, note }
}

export function receipt(upload: NonNullable<EditEntry['upload']>) {
  const name = label(upload.name, 180)
  check(typeof upload.base64 === 'string' && !/[\\/\x00-\x1f]/.test(name), 'receipt')
  const data = Buffer.from(upload.base64, 'base64')
  check(
    data.length <= 6 * 1024 * 1024 &&
      data.toString('base64') === upload.base64 &&
      ((/\.pdf$/i.test(name) && data.subarray(0, 5).toString() === '%PDF-') ||
        (/\.jpe?g$/i.test(name) && data.subarray(0, 3).toString('hex') === 'ffd8ff') ||
        (/\.png$/i.test(name) && data.subarray(0, 8).toString('hex') === '89504e470d0a1a0a')),
    'receipt',
  )
  const digest = createHash('sha256').update(data).digest('hex')
  return { name, data, digest }
}
