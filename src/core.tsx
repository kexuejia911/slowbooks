import type {
  Account,
  Entry,
  Category,
  Mode,
  Book,
  Action,
  Actions,
  ImportData,
  Preview,
} from '../shared/model.ts'
import type { LucideIcon } from 'lucide-react'
import React, { createContext, useContext, useEffect, useRef, useState } from 'react'
import { X, ChevronDown, Landmark, CreditCard, Check } from 'lucide-react'
import { endSession } from './session'
import { categoryKeys, splitCategories } from '../shared/ledger.ts'

export type Translate = (cn: string, en: string) => string
export type Page =
  'dashboard' | 'transactions' | 'accounts' | 'imports' | 'reconcile' | 'reports' | 'rules'
export interface Filters {
  period?: string
  category?: Category
  account?: number
}
export type DialogItems = {
  entry: Entry
  account:
    | (Account & { next?: never })
    | { next?: 'import' | null; id?: never; type?: never; name?: never; opening?: never }
  import: Account
  setup: { next?: 'account' | 'import' } | null
}
export type DialogState = {
  [K in keyof DialogItems]: { key: K; item?: DialogItems[K] }
}[keyof DialogItems]
export type SaveAction = <K extends Action>(
  action: K,
  data: Actions[K],
  success?: string | null,
  next?: ((book: Book) => DialogState) | null,
) => Promise<Book | undefined>
export interface Workspace {
  t: Translate
  en: boolean
  cat: (key: Category) => string
  book: Book
  year: string
  years: string[]
  setYear: (year: string) => void
  demo: boolean
  mode: Mode
  filters: Filters
  go: (page: Page, filters?: Filters) => void
  open: <K extends keyof DialogItems>(key: K, item?: DialogItems[K]) => void
  close: () => void
  save: SaveAction
  fail: (code: string) => void
  busy: boolean
  toast: React.ReactNode
}
export const Context = createContext<Workspace | null>(null)
export function useApp() {
  const ctx = useContext(Context)
  if (!ctx) throw Error('Missing workspace')
  return ctx
}
export const errorCode = (err: unknown) => (err instanceof Error ? err.message : 'network')
const pad = (n: number) => String(n).padStart(2, '0')
const now = new Date()
export const today = [now.getFullYear(), pad(now.getMonth() + 1), pad(now.getDate())].join('-')
export const currentYear = today.slice(0, 4)
export const money = (n: number, signed = false) =>
  (n < 0 ? '−' : signed && n > 0 ? '+' : '') +
  '$' +
  (Math.abs(n) / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
export const amountClass = (n: number) => (n > 0 ? 'positive' : n < 0 ? 'negative' : '')
export const monthName = (m: string, en: boolean) =>
  en ? new Date(m + '-01T00:00').toLocaleString('en-US', { month: 'short' }) : Number(m.slice(5)) + '月'
export const dateLabel = (d: string, en: boolean) =>
  en
    ? new Date(d + 'T00:00').toLocaleDateString('en-US', {
        month: 'short',
        day: 'numeric',
        year: 'numeric',
      })
    : d.replaceAll('-', '/')
export function errorText(code: string, t: Translate) {
  const messages: Record<string, [string, string]> = {
    badCsv: [
      '无法解析 CSV，请检查引号、表头及文件编码。',
      'Check CSV quotes, headers and file encoding.',
    ],
    size: ['每次请导入 1 到 10,000 条记录，文件不超过 5 MB。', 'Select 1–10,000 rows, up to 5 MB.'],
    account: ['请先添加账户', 'Add an account first.'],
    duplicateAccount: ['账户名称已存在', 'Account already exists.'],
    beforeStart: ['日期早于账户期初，请检查期初日期。', 'Date precedes the opening balance.'],
    closed: [
      '年度已锁定。请在年末检查中从最近年度开始重开。',
      'Year locked. Reopen the latest year in Year-end.',
    ],
    pending: ['请先处理截至该年的待分类交易。', 'Resolve pending entries through year-end first.'],
    asset: ['请检查启用日期、折旧月数和残值。', 'Check service date, months and residual value.'],
    receipt: [
      '请选择未重复的 PDF、PNG 或 JPEG，最大 6 MB。',
      'Choose a unique PDF, PNG or JPEG up to 6 MB.',
    ],
    split: [
      '请核对拆分金额和分类，合计必须等于流水金额。',
      'Check categories and verify the split adds up.',
    ],
    locked: ['这段时间已对账，请先撤销对应对账。', 'Period locked. Reopen it first.'],
    latest: ['请从最近一次对账开始撤销。', 'Reopen the latest statement first.'],
    mismatch: ['余额不一致，请检查流水和期初余额。', 'Check transactions and opening balance.'],
    duplicates: ['没有新交易。', 'No new transactions.'],
    notEmpty: ['只能删除没有交易和对账记录的空账户。', 'Only empty accounts can be deleted.'],
    stale: ['账本已更新，请刷新页面后重试。', 'Book changed. Refresh the page and retry.'],
    login: ['用户名或密码错误', 'Incorrect username or password.'],
    limited: ['请求过多，请稍后再试。', 'Too many attempts. Try again later.'],
    access: [
      '请通过 Cloudflare Access 重新登录并刷新页面。',
      'Sign in via Cloudflare Access and refresh.',
    ],
    server: ['服务器出错，请查看运行日志。', 'Server error. Check the server logs.'],
    network: ['无法连接服务器，请刷新页面重试。', 'Connection failed. Refresh the page.'],
    overflow: ['总金额超过安全范围。', 'Ledger exceeds the supported range.'],
    amount: ['金额请填写非零数字，最多两位小数。', 'Enter a nonzero amount with up to two decimals.'],
  }
  return t(...(messages[code] || ['请检查必填项及金额格式。', 'Check required fields and amounts.']))
}
export function api(action: `audit/${number}`): Promise<import('./review.tsx').HistoryPage>
export function api(action: 'state'): Promise<Book & { mode: Mode }>
export function api(action: 'preview', data: ImportData & { revision: number }): Promise<Preview>
export function api(action: 'login' | 'logout', data: object): Promise<void>
export function api<K extends Action>(action: K, data: Actions[K] & { revision: number }): Promise<Book>
export async function api(action: string, data?: object) {
  const r = await fetch(
    '/api/' + action,
    data === undefined
      ? {}
      : {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'X-SlowBooks': '1' },
          body: JSON.stringify(data),
        },
  ).catch(() => null)
  if (!r) throw Error('network')
  const result = await r.json().catch(() => ({ error: 'access' }))
  if (
    action !== 'state' &&
    action !== 'login' &&
    (r.status === 401 || r.status === 403 || result.error === 'access')
  )
    endSession()
  if (!r.ok || result.error) throw Error(result.error || 'network')
  return result
}
// Drawn inline so the spine follows the text color on light and dark surfaces.
export function Mark({ className = '' }: { className?: string }) {
  return (
    <svg className={'mark ' + className} viewBox="0 0 270 300" aria-hidden="true">
      <path fill="currentColor" d="M0 36A36 36 0 0 1 36 0L48 0L48 300L36 300A36 36 0 0 1 0 264Z" />
      <path
        fill="var(--income)"
        d="M69 0L212 0A44 44 0 0 1 256 44L256 78.68A30 30 0 0 1 241 104.66L69 203.96Z"
      />
      <path
        fill="var(--expense)"
        d="M69 227.96L219 141.36A34 34 0 0 1 270 170.81L270 256A44 44 0 0 1 226 300L69 300Z"
      />
    </svg>
  )
}
export function Logo() {
  return (
    <div className="logo">
      <Mark />
      SlowBooks
    </div>
  )
}
// The company credit. Its symbol stays separate from the app mark.
export function Maker({ t }: { t: Translate }) {
  return (
    <div className="maker">
      <svg viewBox="368.5 361.5 273 268.5" aria-hidden="true">
        <path
          fill="currentColor"
          d="M368.5 463V398C368.5 377.8 384.8 361.5 405 361.5H605C625.2 361.5 641.5 377.8 641.5 398V408.3H450C416.7 408.3 404.6 450.6 434 467.3L561.4 539.1C571 544.8 567.2 559.5 556.2 559.5H501Q497.5 559.5 494 557.5L387 497C374 489.6 368.5 478.2 368.5 463Z M641.5 527V594C641.5 614 625.5 630 605.5 630H404C384.4 630 368.5 614 368.5 594.5V580.2H557C589.5 580.2 600.9 537.7 572.1 521.1L445 449.5C435.2 443.6 439.1 429 450.3 429H504Q508 429 512 431.2L623 494Q641.5 505 641.5 527Z M548 429H641.5V482Z M368.5 508.8V559.5H457Z"
        />
      </svg>
      {t('Sendou Systems 出品', 'By Sendou Systems')}
    </div>
  )
}
export function Modal({
  title,
  children,
  wide = false,
}: React.PropsWithChildren<{ title: string; wide?: boolean }>) {
  const { close, t, toast } = useApp()
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const d = ref.current!
    d.showModal()
    return () => d.close()
  }, [])
  return (
    <dialog
      ref={ref}
      className={wide ? 'wide' : ''}
      onCancel={(e) => {
        e.preventDefault()
        close()
      }}
      aria-label={title}
    >
      <div className="modal-title">
        <h2>{title}</h2>
        <button className="icon" onClick={close} aria-label={t('关闭', 'Close')}>
          <X />
        </button>
      </div>
      {children}
      {toast}
    </dialog>
  )
}
type SelectProps = React.SelectHTMLAttributes<HTMLSelectElement> & { icon?: LucideIcon }
export function Select({ icon: Icon, children, className = '', ...rest }: SelectProps) {
  return (
    <div className={'select ' + className + (Icon ? ' has-icon' : '')}>
      {Icon && <Icon size={16} />}
      <select {...rest}>{children}</select>
      <ChevronDown size={15} />
    </div>
  )
}
export function AccountSelect({ all = false, ...props }: SelectProps & { all?: boolean }) {
  const { book, t } = useApp()
  return (
    <Select aria-label={t('账户', 'Account')} {...props}>
      {all && <option value="">{t('全部账户', 'All accounts')}</option>}
      {book.accounts.map((a) => (
        <option value={a.id} key={a.id}>
          {a.name}
        </option>
      ))}
    </Select>
  )
}
export function CategorySelect({
  all = false,
  splitPart = false,
  excludePending = false,
  ...props
}: SelectProps & { all?: boolean; splitPart?: boolean; excludePending?: boolean }) {
  const { cat, t } = useApp()
  return (
    <Select aria-label={t('分类', 'Category')} {...props}>
      {all && <option value="">{t('全部分类', 'All categories')}</option>}
      {(splitPart ? splitCategories : categoryKeys)
        .filter((k) => !excludePending || k !== 'pending')
        .map((k) => (
          <option key={k} value={k}>
            {cat(k)}
          </option>
        ))}
    </Select>
  )
}
export function AccountIcon({ account }: { account: Account }) {
  const Icon = account.type === 'credit' ? CreditCard : Landmark
  return (
    <i className={'tile ' + account.type}>
      <Icon size={18} />
    </i>
  )
}
export function Save({ children, disabled }: React.PropsWithChildren<{ disabled?: boolean }>) {
  const { t, busy } = useApp()
  return (
    <button className="primary" type="submit" disabled={disabled || busy}>
      <Check size={16} />
      {children || t('保存', 'Save')}
    </button>
  )
}
export function Empty({ children }: React.PropsWithChildren) {
  return <div className="empty">{children}</div>
}
export function Amounts({ values }: { values: [string, number][] }) {
  return (
    <div className="numbers">
      {values.map(([label, amount]) => (
        <div key={label}>
          {label}
          <strong>{money(amount)}</strong>
        </div>
      ))}
    </div>
  )
}

export function usePages<T>(rows: T[], limit = 25) {
  const { t } = useApp()
  const [selected, setPage] = useState(0)
  const max = Math.ceil(rows.length / limit)
  const page = Math.max(0, Math.min(selected, max - 1))
  const start = page * limit
  const controls =
    max > 1 ? (
      <div className="pages">
        <button type="button" disabled={page === 0} onClick={() => setPage(page - 1)}>
          {t('上一页', 'Previous')}
        </button>
        {page + 1} / {max}
        <button type="button" disabled={page >= max - 1} onClick={() => setPage(page + 1)}>
          {t('下一页', 'Next')}
        </button>
      </div>
    ) : null
  return { visible: rows.slice(start, start + limit), controls, resetPage: () => setPage(0) }
}
