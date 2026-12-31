import type { categories } from './ledger.ts'

export type Mode = 'cloudflare' | 'local'
export type Category = keyof typeof categories
export interface Account {
  id: number
  name: string
  type: 'credit' | 'bank'
  opening: number
  start: string
  configured: string | null
}
export interface Part {
  category: Category
  amount: number
}
export interface Asset {
  service: string
  months: number
  residual: number
}
export interface Receipt {
  id: number
  name: string
}
export interface Entry {
  parts?: Part[]
  asset?: Asset
  receipts?: Receipt[]
  mate?: number
  lineId?: string
  debit: string
  credit: string
  id: number
  account: number
  date: string
  description: string
  amount: number
  category: Category
  note: string
  batch: number | null
}
export interface Check {
  account: number
  month: string
  statement: number
}
export interface Rule {
  id: number
  keyword: string
  category: Category
}
export interface Batch {
  id: number
  account: number
  filename: string
  created: string
  count: number
}
export interface Posting {
  date: string
  id: number
  debit: string
  credit: string
  cents: number
}
export interface Book {
  asOf: string
  closed: string[]
  name: string
  revision: number
  accounts: Account[]
  entries: Entry[]
  openings: Posting[]
  checks: Check[]
  rules: Rule[]
  batches: Batch[]
}
export type Column =
  'date' | 'description' | 'amount' | 'debit' | 'credit' | 'id' | 'category' | 'direction'
export type Mapping = Record<Column, number> & {
  mode: 'normal' | 'reverse' | 'split' | 'direction'
  format: 'mdy' | 'dmy'
}
export type Fingerprint = Pick<Entry, 'date' | 'description' | 'amount'> & { fingerprint: string }
export interface Preview {
  institution?: string
  headerless: boolean
  sourceAccounts: string[]
  routed?: { source: string; account: number }[]
  routeConflict?: boolean
  sourceAccount?: string
  skipped: { line: number; reason: 'summary' | 'balance' | 'pending' | 'failed' | 'repeat' }[]
  headers: string[]
  schema: string
  mapping: Mapping
  source: string
  incomplete?: boolean
  rows: (Fingerprint & {
    note: string
    category: Category
    line: number
    duplicate: boolean
    matchedByContent?: boolean
  })[]
  errors: {
    line: number
    error:
      | 'columns'
      | 'date'
      | 'description'
      | 'amount'
      | 'conflict'
      | 'locked'
      | 'beforeStart'
      | 'status'
      | 'direction'
      | 'currency'
      | 'sourceAccount'
      | 'totals'
      | 'note'
  }[]
}
export type ImportData = {
  csv: string
  sourceAccount?: string
  account: number
  mapping?: Mapping | null
}
export type EditEntry = Omit<Entry, 'id' | 'batch' | 'debit' | 'credit'> & {
  id?: number
  keyword?: string
  upload?: { name: string; base64: string }
  discard?: number[]
}
export interface Actions {
  setup: { name: string }
  account: Pick<Account, 'name' | 'type' | 'opening'> & { id?: number; configured?: string | null }
  closeYear: { year: string }
  reopenYear: { year: string }
  bulk: { ids: number[]; category: Category }
  pair: { first: number; second: number }
  removeAccount: { id: number }
  import: ImportData & { filename: string; overrides?: Record<number, Category> }
  undo: { id: number }
  entry: EditEntry
  removeEntry: { id: number }
  rule: Omit<Rule, 'id'>
  removeRule: { id: number }
  reconcile: Check
  reopen: Omit<Check, 'statement'>
}
export type Action = keyof Actions
export type Requests = Actions & { preview: ImportData }

export interface RemoteStatus {
  provider: 's3' | 'r2' | null
  state: 'waiting' | 'configuration' | 'uploading' | 'ok' | 'failed'
  uploaded: string
  revision: number
}
