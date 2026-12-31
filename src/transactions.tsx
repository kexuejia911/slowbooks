import type { Entry as Transaction, EditEntry } from '../shared/model.ts'
import React, { useState } from 'react'
import {
  Search,
  Plus,
  ArrowUpRight,
  ArrowDownLeft,
  Ellipsis,
  Trash2,
  ArrowLeftRight,
} from 'lucide-react'
import {
  useApp,
  amountClass,
  dateLabel,
  today,
  money,
  decimal,
  AccountSelect,
  CategorySelect,
  Select,
  Empty,
  Pages,
  Save,
  Modal,
  months,
} from './core'
import { categories, cents } from '../shared/ledger'

export function Mark({ row }: { row: Transaction }) {
  const name = row.description.toLowerCase()
  if (name.startsWith('stripe')) return <i className="brand stripe">s</i>
  if (name.startsWith('adobe'))
    return (
      <i className="brand adobe">
        <svg width="20" height="19" viewBox="0 0 24 22" fill="white">
          <path d="M1 1h8L1 21zm22 0h-8l8 20zM12 8l5 13h-3l-1.5-4h-4z" />
        </svg>
      </i>
    )
  if (name.startsWith('uber')) return <i className="brand uber">Uber</i>
  if (name.startsWith('github')) return <i className="brand github">GH</i>
  if (name.startsWith('figma'))
    return (
      <i className="brand figma">
        <svg width="16" height="24" viewBox="0 0 16 24">
          <circle cx="4" cy="4" r="4" fill="#fa5631" />
          <circle cx="12" cy="4" r="4" fill="#fd8074" />
          <circle cx="4" cy="12" r="4" fill="#a978ff" />
          <circle cx="12" cy="12" r="4" fill="#30bafe" />
          <circle cx="4" cy="20" r="4" fill="#20cb89" />
        </svg>
      </i>
    )
  const Icon =
    categories[row.category][2] === 'excluded'
      ? ArrowLeftRight
      : row.amount > 0
        ? ArrowDownLeft
        : ArrowUpRight
  return (
    <i className={'tile ' + (row.amount > 0 ? 'income' : 'expense')}>
      <Icon size={18} />
    </i>
  )
}
export function Transactions({ rows }: { rows: Transaction[] }) {
  const { book, t, en, cat, open } = useApp()
  if (!rows.length) return <Empty>{t('没有符合条件的交易', 'No transactions found')}</Empty>
  return (
    <div className="table-wrap">
      <table>
        <thead>
          <tr>
            <th>{t('交易描述', 'Description')}</th>
            <th>{t('日期', 'Date')}</th>
            <th>{t('分类', 'Category')}</th>
            <th>{t('账户', 'Account')}</th>
            <th className="num">{t('金额', 'Amount')}</th>
            <th />
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr className="clickable" key={r.id} onClick={() => open('entry', r)}>
              <td>
                <div className="row-label">
                  <Mark row={r} />
                  <div className="clip" title={r.description}>
                    {r.description}
                    {r.note && <small>{r.note}</small>}
                  </div>
                </div>
              </td>
              <td>{dateLabel(r.date, en)}</td>
              <td>
                <span className={'badge ' + r.category + ' ' + categories[r.category][2]}>
                  <i />
                  {cat(r.category)}
                </span>
              </td>
              <td>{book.accounts.find((a) => a.id === r.account)?.name}</td>
              <td className={'num amount ' + amountClass(r.amount)}>{money(r.amount, true)}</td>
              <td>
                <button className="icon" aria-label={t('编辑交易', 'Edit transaction')}>
                  <Ellipsis size={17} />
                </button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}
export function Ledger() {
  const { book, open, t, filters, years } = useApp()
  const [q, setQ] = useState(''),
    [account, setAccount] = useState(filters.account || ''),
    [period, setPeriod] = useState(filters.period || ''),
    [category, setCategory] = useState<string>(filters.category || ''),
    [page, setPage] = useState(0)
  const update =
    (fn: (value: string) => void) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => {
      setPage(0)
      fn(e.target.value)
    }
  const rows = book.entries.filter(
    (r) =>
      (!account || r.account == account) &&
      r.date.startsWith(period) &&
      (!category || r.category === category) &&
      (r.description + ' ' + r.note).toLowerCase().includes(q.toLowerCase().trim()),
  )
  const p = Math.min(page, Math.max(0, Math.ceil(rows.length / 25) - 1))
  return (
    <section>
      <div className="filters">
        <div className="search">
          <Search size={17} />
          <input
            placeholder={t('搜索交易或备注', 'Search transactions')}
            value={q}
            onChange={update(setQ)}
          />
        </div>
        <AccountSelect all value={account} onChange={update(setAccount)} />
        <CategorySelect all value={category} onChange={update(setCategory)} />
        <Select value={period} onChange={update(setPeriod)} aria-label={t('期间', 'Period')}>
          <option value="">{t('全部日期', 'All dates')}</option>
          {years.map((y) => (
            <optgroup key={y} label={y}>
              <option value={y}>{y}</option>
              {months(y).map((m) => (
                <option key={m} value={m}>
                  {m}
                </option>
              ))}
            </optgroup>
          ))}
        </Select>
        <button onClick={() => open(book.accounts.length ? 'entry' : 'account')}>
          <Plus size={16} />
          {t('手动记账', 'Add entry')}
        </button>
      </div>
      <div className="summary">
        {t('共 ' + rows.length + ' 笔', rows.length + ' transactions')} · {t('净变动 ', 'Net change ')}
        {money(
          rows.reduce((n, r) => n + r.amount, 0),
          true,
        )}
      </div>
      <Transactions rows={rows.slice(p * 25, p * 25 + 25)} />
      <Pages count={rows.length} page={p} setPage={setPage} />
    </section>
  )
}
export function Entry({ item }: { item?: Transaction }) {
  const { book, save, t, fail, demo, open } = useApp()
  const [row, setRow] = useState<EditEntry>(
    item || {
      account: book.accounts[0]?.id,
      date: today,
      category: 'pending',
      amount: 0,
      description: '',
      note: '',
    },
  )
  const [amount, setAmount] = useState(item ? decimal(item.amount) : '')
  const [remember, setRemember] = useState(false)
  const [keyword, setKeyword] = useState(row.description.slice(0, 120))
  const locked =
    item &&
    (item.batch ||
      book.checks.some((c) => c.account === item.account && c.month >= item.date.slice(0, 7)))
  const bind = (key: 'description' | 'date' | 'account' | 'category' | 'note') => ({
    value: row[key],
    onChange: (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) =>
      setRow({ ...row, [key]: key === 'account' ? Number(e.target.value) : e.target.value }),
  })
  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    const value = cents(amount)
    if (!value) return fail('amount')
    await save('entry', {
      ...row,
      amount: value,
      keyword: remember && row.category !== 'pending' ? keyword : '',
    })
  }
  return (
    <Modal title={item ? t('交易详情', 'Transaction details') : t('手动记账', 'Add entry')}>
      <form onSubmit={submit}>
        <label>
          {t('描述', 'Description')}
          <input {...bind('description')} disabled={!!locked || demo} maxLength={500} required />
        </label>
        <div className="cols">
          <label>
            {t('日期', 'Date')}
            <input type="date" {...bind('date')} disabled={!!locked || demo} required />
          </label>
          <label>
            {t('账户', 'Account')}
            <AccountSelect {...bind('account')} disabled={!!locked || demo} />
          </label>
        </div>
        <div className="cols">
          <label>
            {t('金额（流出填负数）', 'USD (negative for outflow)')}
            <input
              placeholder="-12.50"
              required
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
              disabled={!!locked || demo}
            />
          </label>
          <label>
            {t('分类', 'Category')}
            <CategorySelect {...bind('category')} disabled={demo} />
          </label>
        </div>
        <label>
          {t('备注', 'Notes')}
          <input {...bind('note')} disabled={demo} maxLength={500} />
        </label>
        {!!locked && (
          <small>
            {t(
              '已导入或已对账的交易只能修改分类和备注。',
              'Imported or reconciled entries allow category and note changes only.',
            )}
          </small>
        )}
        {!demo && row.category !== 'pending' && (
          <>
            <label className="check">
              <input
                type="checkbox"
                checked={remember}
                onChange={(e) => setRemember(e.target.checked)}
              />
              {t('保存规则，应用于待分类及未来交易', 'Apply rule to pending and future transactions')}
            </label>
            {remember && (
              <label>
                {t('描述包含', 'Description contains')}
                <input
                  maxLength={120}
                  required
                  value={keyword}
                  onChange={(e) => setKeyword(e.target.value)}
                />
              </label>
            )}
          </>
        )}
        <footer>
          {demo ? (
            <button type="button" onClick={() => open('setup')}>
              {t('创建我的账本', 'Create my book')}
            </button>
          ) : (
            <>
              {item && !locked && (
                <button
                  type="button"
                  className="danger"
                  onClick={() =>
                    confirm(t('删除这笔手动交易？', 'Delete this entry?')) &&
                    save('removeEntry', { id: item.id })
                  }
                >
                  <Trash2 size={16} />
                  {t('删除', 'Delete')}
                </button>
              )}
              <Save />
            </>
          )}
        </footer>
      </form>
    </Modal>
  )
}
