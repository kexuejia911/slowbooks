import type { Category, Entry as Transaction } from '../shared/model.ts'
import React, { useState } from 'react'
import { Search, Plus, X } from 'lucide-react'
import { useApp, dateLabel, money, AccountSelect, CategorySelect, Select, Empty, usePages } from './core'
import { months } from '../shared/ledger'

function canCategorize(row: Transaction, closed: string[]) {
  return !row.parts && !row.asset && row.date.slice(0, 4) > (closed[0] || '')
}

export function Transactions({
  rows,
  chosen,
  toggle,
}: {
  rows: Transaction[]
  chosen?: number[]
  toggle?: (id: number) => void
}) {
  const { book, t, en, cat, open } = useApp()
  if (!rows.length) return <Empty>{t('没有符合条件的交易', 'No transactions found')}</Empty>
  return (
    <div className="table-wrap transactions">
      <table>
        <thead>
          <tr>
            {toggle && <th />}
            <th>{t('日期', 'Date')}</th>
            <th>{t('交易描述', 'Description')}</th>
            <th>{t('分类', 'Category')}</th>
            <th className="acct">{t('账户', 'Account')}</th>
            <th className="num">{t('流入', 'Money in')}</th>
            <th className="num">{t('流出', 'Money out')}</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr className="clickable" key={r.id} onClick={() => open('entry', r)}>
              {toggle && (
                <td className="pick">
                  <input
                    type="checkbox"
                    aria-label={r.description}
                    checked={chosen?.includes(r.id)}
                    disabled={!canCategorize(r, book.closed)}
                    onClick={(e) => e.stopPropagation()}
                    onChange={() => toggle(r.id)}
                  />
                </td>
              )}
              <td className="when">{dateLabel(r.date, en)}</td>
              <td className="what">
                <button className="clip entry-name" title={r.description}>
                  {r.description}
                  {r.note && <small>{r.note}</small>}
                  {!!r.receipts?.length && (
                    <small>
                      {r.receipts.length} {t('份凭证', 'receipts')}
                    </small>
                  )}
                </button>
              </td>
              <td className="kind">
                <span className={r.category === 'pending' ? 'tag' : undefined}>{cat(r.category)}</span>
                {r.category === 'transfer' && (
                  <small>
                    {r.mate ? t('已配对 #', 'Matched #') + r.mate : t('待配对', 'Unmatched')}
                  </small>
                )}
              </td>
              <td className="acct">{book.accounts.find((a) => a.id === r.account)?.name}</td>
              <td className="num amount positive">{r.amount > 0 && money(r.amount, true)}</td>
              <td className="num amount">{r.amount <= 0 && money(r.amount, true)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}
export function Ledger() {
  const { book, open, t, filters, years, save, demo, busy } = useApp()
  const [chosen, setChosen] = useState<number[]>([])
  const [selecting, setSelecting] = useState(false)
  const [target, setTarget] = useState<Category>('software')
  const reset = () => {
    setSelecting(false)
    setChosen([])
  }
  const [q, setQ] = useState(''),
    [account, setAccount] = useState(filters.account || ''),
    [period, setPeriod] = useState(filters.period || ''),
    [category, setCategory] = useState<string>(filters.category || '')
  const update =
    (fn: (value: string) => void) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => {
      setChosen([])
      resetPage()
      fn(e.target.value)
    }
  const search = q.toLowerCase().trim()
  const filtered = !!(account || category || period || q)
  const rows = book.entries.filter(
    (r) =>
      (!account || r.account == account) &&
      r.date.startsWith(period) &&
      (!category || r.category === category || r.parts?.some((p) => p.category === category)) &&
      (r.description + ' ' + r.note).toLowerCase().includes(search),
  )
  const { visible, controls, resetPage } = usePages(rows)
  return (
    <section>
      <div className="filters">
        <div className="search">
          <Search size={17} />
          <input
            type="search"
            aria-label={t('搜索交易或备注', 'Search transactions')}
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
      <div className="summary batch-controls">
        {t('共 ' + rows.length + ' 笔', rows.length + ' transactions')} · {t('净变动 ', 'Net change ')}
        {money(
          rows.reduce((n, r) => n + r.amount, 0),
          true,
        )}
        {filtered && (
          <button
            className="link"
            onClick={() => {
              setQ('')
              setAccount('')
              setCategory('')
              setPeriod('')
              reset()
              resetPage()
            }}
          >
            <X size={14} />
            {t('清除筛选', 'Clear filters')}
          </button>
        )}
        {!demo && (
          <button className="link" onClick={() => (selecting ? reset() : setSelecting(true))}>
            {selecting ? t('取消', 'Cancel') : t('批量分类', 'Bulk categorize')}
          </button>
        )}
      </div>
      {selecting && (
        <div className="batch-controls padded">
          <button
            onClick={() =>
              setChosen(
                rows
                  .filter((r) => canCategorize(r, book.closed))
                  .slice(0, 10000)
                  .map((r) => r.id),
              )
            }
          >
            {t('全选可修改交易', 'Select eligible')}
          </button>
          <CategorySelect value={target} onChange={(e) => setTarget(e.target.value as Category)} />
          <button
            className="primary"
            disabled={busy || !chosen.length}
            onClick={async () => {
              if (
                confirm(t('修改所选交易分类？', 'Recategorize selected entries?')) &&
                (await save('bulk', { ids: chosen, category: target }))
              )
                reset()
            }}
          >
            {t('应用', 'Apply')} ({chosen.length})
          </button>
        </div>
      )}
      <Transactions
        rows={visible}
        chosen={chosen}
        toggle={
          selecting
            ? (id) => setChosen(chosen.includes(id) ? chosen.filter((x) => x !== id) : [...chosen, id])
            : undefined
        }
      />
      {controls}
    </section>
  )
}
