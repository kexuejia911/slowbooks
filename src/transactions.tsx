import { compatible } from '../shared/review.ts'
import type { Category, Entry as Transaction, EditEntry } from '../shared/model.ts'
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
                  {toggle ? (
                    <input
                      type="checkbox"
                      aria-label={r.description}
                      checked={chosen?.includes(r.id)}
                      disabled={!!r.parts || !!r.asset || r.date.slice(0, 4) <= (book.closed[0] || '')}
                      onClick={(e) => e.stopPropagation()}
                      onChange={() => toggle(r.id)}
                    />
                  ) : (
                    <Mark row={r} />
                  )}
                  <div className="clip" title={r.description}>
                    {r.description}
                    {r.note && <small>{r.note}</small>}
                    {r.receipts?.length && (
                      <small>
                        {r.receipts.length} {t('份凭证', 'receipts')}
                      </small>
                    )}
                  </div>
                </div>
              </td>
              <td>{dateLabel(r.date, en)}</td>
              <td>
                <span className={'badge ' + r.category + ' ' + categories[r.category][2]}>
                  <i />
                  {cat(r.category)}
                </span>
                {r.category === 'transfer' && (
                  <small>
                    {r.mate ? t('已配对 #', 'Matched #') + r.mate : t('待配对', 'Unmatched')}
                  </small>
                )}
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
    [category, setCategory] = useState<string>(filters.category || ''),
    [page, setPage] = useState(0)
  const update =
    (fn: (value: string) => void) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => {
      setChosen([])
      setPage(0)
      fn(e.target.value)
    }
  const rows = book.entries.filter(
    (r) =>
      (!account || r.account == account) &&
      r.date.startsWith(period) &&
      (!category || r.category === category || r.parts?.some((p) => p.category === category)) &&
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
      <div className="summary batch-controls">
        {t('共 ' + rows.length + ' 笔', rows.length + ' transactions')} · {t('净变动 ', 'Net change ')}
        {money(
          rows.reduce((n, r) => n + r.amount, 0),
          true,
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
                  .filter((r) => !r.parts && !r.asset && r.date.slice(0, 4) > (book.closed[0] || ''))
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
        rows={rows.slice(p * 25, p * 25 + 25)}
        chosen={chosen}
        toggle={
          selecting
            ? (id) => setChosen(chosen.includes(id) ? chosen.filter((x) => x !== id) : [...chosen, id])
            : undefined
        }
      />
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
  const frozen = !!item && item.date.slice(0, 4) <= (book.closed[0] || '')
  const [parts, setParts] = useState<{ category: Category; value: string }[]>(
    item?.parts?.map((p) => ({ category: p.category, value: decimal(p.amount) })) ?? [],
  )
  const remainder = (cents(amount) ?? 0) - parts.reduce((n, p) => n + (cents(p.value) ?? 0), 0)
  const [depreciate, setDepreciate] = useState(!!item?.asset)
  const [service, setService] = useState(item?.asset?.service ?? '')
  const [monthsUsed, setMonths] = useState(String(item?.asset?.months ?? ''))
  const [residual, setResidual] = useState(decimal(item?.asset?.residual ?? 0))
  const [discard, setDiscard] = useState<number[]>([])
  const [file, setFile] = useState<File>()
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
    if (
      item?.asset &&
      (!depreciate || row.category !== 'equipment' || parts.length) &&
      !confirm(
        t('移除资产折旧计划并重算报表？', 'Remove the depreciation schedule and recalculate reports?'),
      )
    )
      return
    const value = cents(amount)
    if (!value) return fail('amount')
    if (parts.length && (remainder || parts.some((p) => !cents(p.value)))) return fail('split')
    let upload
    if (file) {
      if (file.size > 6 * 1024 * 1024) return fail('receipt')
      try {
        const base64 = await new Promise<string>((resolve, reject) => {
          const reader = new FileReader()
          reader.onload = () => resolve(String(reader.result).split(',')[1])
          reader.onerror = reject
          reader.readAsDataURL(file)
        })
        upload = { base64, name: file.name }
      } catch {
        return fail('receipt')
      }
    }
    await save('entry', {
      ...row,
      amount: value,
      parts: parts.length
        ? parts.map((p) => ({ category: p.category, amount: cents(p.value)! }))
        : undefined,
      asset:
        !parts.length && row.category === 'equipment' && depreciate
          ? { months: Number(monthsUsed), service, residual: cents(residual) ?? -1 }
          : undefined,
      upload,
      discard,
      keyword: !parts.length && remember && row.category !== 'pending' ? keyword : '',
    })
  }
  return (
    <Modal title={item ? t('交易详情', 'Transaction details') : t('手动记账', 'Add entry')}>
      <form className="entry-form" onSubmit={submit}>
        {frozen && <small>{t('已年度关账，只读', 'Closed year · Read only')}</small>}
        <fieldset className="stack" disabled={frozen}>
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
            {parts.length ? (
              <label>
                {t('分类', 'Category')}
                <button
                  type="button"
                  onClick={() => {
                    setParts([])
                    setRow({ ...row, category: parts[0].category })
                  }}
                >
                  {t('取消拆分', 'Remove split')}
                </button>
              </label>
            ) : (
              <label>
                {t('分类', 'Category')}
                <CategorySelect {...bind('category')} disabled={demo} />
              </label>
            )}
          </div>
          {!demo && !parts.length && (!depreciate || row.category !== 'equipment') && (
            <button
              type="button"
              className="link"
              onClick={() => {
                const positive = (cents(amount) ?? 0) > 0
                setParts([
                  {
                    category: ['transfer', 'pending', 'equipment', 'split'].includes(row.category)
                      ? positive
                        ? 'sales'
                        : 'other'
                      : row.category,
                    value: amount,
                  },
                  { category: positive ? 'fees' : 'other', value: '' },
                ])
              }}
            >
              {t('拆分金额', 'Split amount')}
            </button>
          )}
          {!!parts.length && (
            <div className="stack extra">
              <small>
                {t(
                  '流入为正，费用为负。到账 970 可拆为销售 1000 和手续费 -30。',
                  'Enter signed amounts. For a 970 deposit, enter 1000 sales and -30 fees.',
                )}
              </small>
              {parts.map((p, i) => (
                <div className="allocation" key={i}>
                  <CategorySelect
                    splitPart
                    value={p.category}
                    onChange={(e) =>
                      setParts(
                        parts.map((v, j) =>
                          i === j ? { ...v, category: e.target.value as Category } : v,
                        ),
                      )
                    }
                  />
                  <input
                    aria-label={t('拆分金额 ', 'Amount ') + (i + 1)}
                    required
                    value={p.value}
                    onChange={(e) =>
                      setParts(parts.map((v, j) => (i === j ? { ...v, value: e.target.value } : v)))
                    }
                  />
                  {parts.length > 2 && (
                    <button
                      type="button"
                      aria-label={t('移除', 'Remove')}
                      onClick={() => setParts(parts.filter((_, j) => i !== j))}
                    >
                      −
                    </button>
                  )}
                </div>
              ))}
              <div className="batch-controls">
                <button
                  type="button"
                  className="link"
                  disabled={parts.length >= 20}
                  onClick={() =>
                    setParts([
                      ...parts,
                      { category: 'other', value: remainder ? decimal(remainder) : '' },
                    ])
                  }
                >
                  {t('添加一行', 'Add line')}
                </button>
                <button
                  className="link"
                  type="button"
                  disabled={!remainder}
                  onClick={() =>
                    setParts(
                      parts.map((p, i) =>
                        i === parts.length - 1
                          ? { ...p, value: decimal((cents(p.value) ?? 0) + remainder) }
                          : p,
                      ),
                    )
                  }
                >
                  {t('补齐差额', 'Fill difference')} {money(remainder)}
                </button>
              </div>
            </div>
          )}
          {row.category === 'equipment' && !parts.length && (cents(amount) ?? 0) < 0 && (
            <div className="stack extra">
              <label className="check">
                <input
                  type="checkbox"
                  checked={depreciate}
                  onChange={(e) => setDepreciate(e.target.checked)}
                />
                {t('登记资产并计提账面折旧', 'Register asset and depreciate')}
              </label>
              {depreciate && (
                <>
                  <label>
                    {t('启用日期', 'In service')}
                    <input
                      required
                      type="date"
                      min={row.date}
                      value={service}
                      onChange={(e) => setService(e.target.value)}
                    />
                  </label>
                  <div className="cols">
                    <label>
                      {t('折旧月数', 'Useful life (months)')}
                      <input
                        required
                        type="number"
                        min="1"
                        max="600"
                        value={monthsUsed}
                        onChange={(e) => setMonths(e.target.value)}
                      />
                    </label>
                    <label>
                      {t('残值', 'Residual USD')}
                      <input required value={residual} onChange={(e) => setResidual(e.target.value)} />
                    </label>
                  </div>
                  <small>
                    {t(
                      '从启用月末起直线计提。税务处理请交会计确认。',
                      'Straight-line from the first month-end. Review tax treatment with your accountant.',
                    )}
                  </small>
                </>
              )}
            </div>
          )}
          {item && item.category === 'transfer' && row.category === 'transfer' && !parts.length && (
            <div className="extra stack">
              {item.mate ? (
                <small>
                  {t('已配对 #', 'Matched #') +
                    item.mate +
                    ' · ' +
                    book.entries.find((r) => r.id === item.mate)?.description}
                </small>
              ) : (
                <>
                  <small>
                    {t(
                      '未配对。导入另一侧后将自动匹配唯一候选。',
                      'Unmatched. Unique candidates are paired after import.',
                    )}
                  </small>
                  {book.entries
                    .filter((other) => !other.mate && compatible(item, other))
                    .map((other) => (
                      <button
                        key={other.id}
                        type="button"
                        onClick={() => save('pair', { first: item.id, second: other.id })}
                      >
                        {t('配对', 'Match')} #{other.id} · {other.date} · {other.description}
                      </button>
                    ))}
                </>
              )}
            </div>
          )}
          <label>
            {t('备注', 'Notes')}
            <input {...bind('note')} disabled={demo} maxLength={500} />
          </label>
          {!demo && (
            <details open={!!item?.receipts?.length}>
              <summary>{t('凭证附件', 'Receipts')} · PDF / JPEG / PNG</summary>
              {item?.receipts?.map((f) => (
                <div key={f.id} className="batch-controls">
                  <a href={'/api/receipt/' + f.id} download>
                    {f.name}
                  </a>
                  {!frozen && (
                    <button
                      type="button"
                      className="link"
                      onClick={() =>
                        setDiscard(
                          discard.includes(f.id)
                            ? discard.filter((id) => id !== f.id)
                            : [...discard, f.id],
                        )
                      }
                    >
                      {discard.includes(f.id) ? t('撤销移除', 'Undo removal') : t('移除', 'Remove')}
                    </button>
                  )}
                </div>
              ))}
              {!frozen && (
                <label>
                  {t('添加凭证，最大 6 MB', 'Attach receipt, up to 6 MB')}
                  <input
                    type="file"
                    accept=".png,.jpg,.jpeg,.pdf"
                    onChange={(e) => setFile(e.target.files?.[0])}
                  />
                </label>
              )}
            </details>
          )}
          {!!locked && (
            <small>
              {t(
                '已导入或已对账的流水保留原始金额、账户、日期和描述。',
                'Imported or reconciled entries keep their original amount, account, date and description.',
              )}
            </small>
          )}
          {!parts.length && !demo && row.category !== 'pending' && (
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
        </fieldset>
        {!frozen && (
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
                      confirm(
                        t(
                          '删除这笔手动交易及其凭证与折旧计划？',
                          'Delete this entry and any receipts or asset schedule?',
                        ),
                      ) && save('removeEntry', { id: item.id })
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
        )}
      </form>
    </Modal>
  )
}
