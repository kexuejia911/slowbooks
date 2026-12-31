import type { Category, Account } from '../shared/model.ts'
import type { DialogItems } from './core'
import React, { useState } from 'react'
import {
  Plus,
  Pencil,
  Trash2,
  CheckCircle2,
  Undo2,
  ChevronRight,
  FileCheck,
  ShieldCheck,
} from 'lucide-react'
import {
  useApp,
  Save,
  Select,
  AccountSelect,
  CategorySelect,
  AccountIcon,
  Modal,
  Empty,
  decimal,
  money,
  today,
} from './core'
import { categories, balance, statementBalance, totals, cents } from '../shared/ledger'
import { History } from './review'
import { movements } from '../shared/accounting.ts'
import { Transactions } from './transactions'

export function AccountForm({ item }: { item?: DialogItems['account'] }) {
  const { t, save, book, fail } = useApp()
  const [type, setType] = useState(item?.type || 'bank')
  const [name, setName] = useState(item?.name || '')
  const [configured, setDate] = useState(item?.id ? item.configured || '' : '')
  const [opening, setOpening] = useState(
    item?.id ? decimal(item.opening * (type === 'credit' ? -1 : 1)) : '0.00',
  )
  const frozen = item?.id && item.start.slice(0, 4) <= (book.closed[0] || '')
  const locked = frozen || book.checks.some((c) => c.account === item?.id)
  async function submit(e: React.FormEvent) {
    e.preventDefault()
    const value = cents(opening)
    if (value === null) return fail('invalid')
    await save(
      'account',
      { type, name, id: item?.id, opening: value, configured: configured || null },
      null,
      item?.next ? (result) => ({ key: 'import', item: result.accounts.at(-1) }) : null,
    )
  }
  return (
    <Modal title={item?.id ? t('编辑账户', 'Edit account') : t('添加账户', 'Add account')}>
      <form onSubmit={submit}>
        <label>
          {t('账户名称', 'Account name')}
          <input
            disabled={!!frozen}
            required
            maxLength={60}
            autoFocus
            placeholder="Chase • 1234"
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
        </label>
        <label>
          {t('账户类型', 'Type')}
          <Select
            value={type}
            disabled={!!item?.id}
            onChange={(e) => setType(e.target.value as Account['type'])}
          >
            <option value="bank">{t('银行账户', 'Bank account')}</option>
            <option value="credit">{t('信用卡', 'Credit card')}</option>
          </Select>
        </label>
        <label>
          {type === 'credit'
            ? t('期初欠款（欠款填正数）', 'Opening debt (positive if owed)')
            : t('期初余额', 'Opening balance')}{' '}
          · USD
          <input
            required
            disabled={locked}
            value={opening}
            onChange={(e) => setOpening(e.target.value)}
          />
        </label>
        <label>
          {t('期初日期（可选）', 'Opening date (optional)')}
          <input
            type="date"
            disabled={locked}
            value={configured}
            onChange={(e) => setDate(e.target.value)}
          />
          <small>
            {t(
              '留空自动采用最早流水或对账月份的月初',
              'Defaults to the first month of activity or reconciliation',
            )}
            {item?.id && !configured ? ' · ' + item.start : ''}
          </small>
        </label>
        <small>
          {t(
            '请输入第一笔交易发生前的余额。完成对账后会锁定期初金额。',
            'Enter the balance before the first transaction. Reconciliation locks it.',
          )}
        </small>
        <footer>
          {item?.id && !locked && !book.entries.some((r) => r.account === item.id) && (
            <button
              type="button"
              className="danger"
              onClick={() =>
                confirm(t('删除空账户？', 'Delete empty account?')) &&
                save('removeAccount', { id: item.id })
              }
            >
              <Trash2 size={16} />
              {t('删除', 'Delete')}
            </button>
          )}
          {frozen ? (
            <small>{t('已年度关账', 'Closed year')}</small>
          ) : (
            <Save>{item?.next ? t('保存并导入', 'Save & import') : null}</Save>
          )}
        </footer>
      </form>
    </Modal>
  )
}
export function Accounts() {
  const { t, book, open, go } = useApp()
  return (
    <section>
      <div className="section-title">
        <h2>{t('银行账户与信用卡', 'Bank accounts & cards')}</h2>
        <button onClick={() => open('account')}>
          <Plus size={16} />
          {t('添加账户', 'Add account')}
        </button>
      </div>
      {book.accounts.map((a) => {
        const credit = a.type === 'credit'
        return (
          <div key={a.id} className="list-item">
            <AccountIcon account={a} />
            <div className="grow">
              {a.name}
              <small>
                {credit ? t('信用卡欠款', 'Credit card debt') : t('银行余额', 'Cash balance')}
              </small>
            </div>
            <b>{money(balance(a, book.entries, '9999-12').closing)}</b>
            <button className="icon" title={t('编辑', 'Edit')} onClick={() => open('account', a)}>
              <Pencil size={16} />
            </button>
            <button onClick={() => go('transactions', { account: a.id })}>
              {t('交易', 'Activity')}
              <ChevronRight size={15} />
            </button>
          </div>
        )
      })}
      {!book.accounts.length && (
        <Empty>{t('添加账户后即可导入流水', 'Add an account to import a CSV')}</Empty>
      )}
    </section>
  )
}
export function Rules() {
  const { t, cat, book, save } = useApp()
  const [keyword, setKeyword] = useState(''),
    [category, setCategory] = useState<Category>('software')
  return (
    <>
      <section className="padded">
        <h2>{t('按交易描述自动分类', 'Categorize by description')}</h2>
        <p>
          {t(
            '不区分大小写，优先匹配较长的关键词。新规则同时处理现有待分类交易；删除规则保留已有分类。',
            'Case-insensitive. Longer keywords win. Rules apply to pending and future transactions. Deleting a rule keeps existing categories.',
          )}
        </p>
        <form
          className="inline"
          onSubmit={async (e) => {
            e.preventDefault()
            if (await save('rule', { keyword, category })) setKeyword('')
          }}
        >
          <label className="grow">
            {t('描述包含', 'Description contains')}
            <input
              required
              maxLength={120}
              placeholder="Acme"
              value={keyword}
              onChange={(e) => setKeyword(e.target.value)}
            />
          </label>
          <label>
            {t('归入分类', 'Category')}
            <CategorySelect
              value={category}
              excludePending
              onChange={(e) => setCategory(e.target.value as Category)}
            />
          </label>
          <Save>{t('保存规则', 'Save rule')}</Save>
        </form>
      </section>
      <section>
        <div className="section-title">
          <h2>{t('我的规则', 'My rules')}</h2>
        </div>
        {book.rules.map((r) => (
          <div key={r.id} className="list-item">
            <div className="grow">{r.keyword}</div>
            {cat(r.category)}
            <button
              className="icon danger"
              aria-label={t('删除', 'Delete')}
              onClick={() =>
                confirm(t('删除规则？', 'Delete rule?')) && save('removeRule', { id: r.id })
              }
            >
              <Trash2 size={16} />
            </button>
          </div>
        ))}
        {!book.rules.length && (
          <Empty>
            {t(
              '还没有自定义规则，导入时会尝试识别常见商户。',
              'No custom rules yet. Imports use built-in merchant matching.',
            )}
          </Empty>
        )}
      </section>
    </>
  )
}
export function Reconcile() {
  const { book, t, save, open, filters, busy, demo } = useApp()
  const [id, setId] = useState(filters.account || book.accounts[0]?.id)
  const [month, setMonth] = useState(
    book.entries.find((r) => r.account === id)?.date.slice(0, 7) || today.slice(0, 7),
  )
  const [input, setInput] = useState('')
  const a = book.accounts.find((a) => a.id === id)
  if (!a)
    return (
      <section className="padded">
        <button onClick={() => open('account')}>{t('先添加账户', 'Add an account first')}</button>
      </section>
    )
  const check = book.checks.find((c) => c.account === id && c.month === month)
  const last = book.checks.find((c) => c.account === id)?.month || ''
  const b = statementBalance(a, book.entries, month)
  const statement = check?.statement ?? cents(input)
  const rows = book.entries.filter((r) => r.account === id && r.date.startsWith(month))
  const frozen = month.slice(0, 4) <= (book.closed[0] || '')
  const same = statement === b.closing && !!month
  return (
    <>
      <section className="padded stack">
        <div className="cols">
          <label>
            {t('核对账户', 'Account')}
            <AccountSelect
              value={id}
              onChange={(e) => {
                setId(Number(e.target.value))
                setInput('')
              }}
            />
          </label>
          <label>
            {t('自然月', 'Calendar month')}
            <input
              type="month"
              min={a.configured?.slice(0, 7) || '1900-01'}
              max="2199-12"
              value={month}
              onChange={(e) => {
                setMonth(e.target.value)
                setInput('')
              }}
            />
          </label>
        </div>
        <div className="numbers">
          {(
            [
              [t('期初', 'Opening'), b.opening],
              [t('本月变动', 'Monthly change'), b.change],
              [
                a.type === 'credit' ? t('月末欠款', 'Closing debt') : t('月末余额', 'Closing balance'),
                b.closing,
              ],
            ] as const
          ).map(([k, v]) => (
            <div key={k}>
              {k}
              <strong>{money(v)}</strong>
            </div>
          ))}
        </div>
        {check ? (
          <div className="inline">
            <CheckCircle2 className="positive" />
            {t('已对账', 'Reconciled')} · {money(check.statement)}
            {!frozen && last === month && (
              <button
                disabled={demo}
                onClick={() =>
                  confirm(t('撤销本次对账？', 'Reopen this statement?')) &&
                  save('reopen', { account: id, month })
                }
              >
                <Undo2 size={15} />
                {t('撤销对账', 'Reopen')}
              </button>
            )}
          </div>
        ) : frozen ? (
          <p>{t('该年度已关账', 'This year is closed')}</p>
        ) : last && month <= last ? (
          <p>
            {t(
              '此前月份已锁定。如需修改，请先撤销最近一次对账。',
              'Earlier months locked. Reopen the most recent statement first.',
            )}
          </p>
        ) : (
          <>
            <div className="inline">
              <label className="grow">
                {a.type === 'credit'
                  ? t('账单月末欠款（欠款填正数）', 'Statement debt (positive if owed)')
                  : t('账单月末余额', 'Statement ending balance')}
                <input placeholder="0.00" value={input} onChange={(e) => setInput(e.target.value)} />
              </label>
              <div className={same ? 'positive' : 'danger'}>
                {t('差额 ', 'Difference ')}
                {statement === null ? '—' : money(statement - b.closing)}
              </div>
              <button
                className="primary"
                disabled={!same || busy}
                onClick={() =>
                  statement !== null && save('reconcile', { account: id, month, statement })
                }
              >
                <FileCheck size={16} />
                {t('确认对账', 'Reconcile')}
              </button>
            </div>
            <small>
              {t(
                '请使用自然月最后一天的余额。差额为零后可确认，确认将锁定本月及之前的流水金额。',
                'Use the last calendar day’s balance. A zero difference allows locking amounts through this month.',
              )}
            </small>
          </>
        )}
        {last && (
          <button
            className="link"
            onClick={() => {
              setMonth(last)
              setInput('')
            }}
          >
            {t('最近对账', 'Latest reconciliation')} · {last}
          </button>
        )}
      </section>
      <section>
        <div className="section-title">
          <h2>
            {t('当月流水', 'Monthly activity')} ({rows.length})
          </h2>
        </div>
        <Transactions rows={rows} />
      </section>
    </>
  )
}
export function ProfitLoss() {
  const { book, year, t, cat, go } = useApp()
  const rows = movements(book).filter((r) => r.date.startsWith(year)),
    sum = totals(rows)
  return (
    <>
      <section className="padded">
        <div className="section-title">
          <h2>
            {year} · {t('年度损益表', 'Profit & loss')}
          </h2>
        </div>
        <p>
          {t(
            '美元资料包含流水、逐月损益、对账、复式报表、固定资产及年末检查清单。',
            'The USD export includes transactions, monthly P&L, reconciliation, ledger reports, assets and a year-end checklist.',
          )}
        </p>
        {sum.pending > 0 && (
          <button
            className="notice"
            onClick={() => go('transactions', { category: 'pending', period: year })}
          >
            {sum.pending} {t('笔待分类，未计入损益', 'uncategorized, excluded from P&L')}
            <ChevronRight size={15} />
          </button>
        )}
        <div className="numbers">
          {(
            [
              [t('总收入', 'Income'), sum.income],
              [t('总支出', 'Expenses'), sum.expense],
              [t('净利润', 'Net profit'), sum.profit],
            ] as const
          ).map(([k, v]) => (
            <div key={k}>
              {k}
              <strong>{money(v)}</strong>
            </div>
          ))}
        </div>
      </section>
      {['income', 'expense', 'excluded', 'pending'].map((g, i) => {
        const keys = (Object.keys(sum.groups) as Category[]).filter((k) => categories[k][2] === g)
        return (
          keys.length > 0 && (
            <section key={g}>
              <div className="section-title">
                <h2>
                  {
                    [
                      t('收入', 'Income'),
                      t('支出', 'Expenses'),
                      t('不计入损益', 'Excluded'),
                      t('待分类', 'Uncategorized'),
                    ][i]
                  }
                </h2>
              </div>
              {keys.map((k) => (
                <div className="list-item" key={k}>
                  <div className="grow">{cat(k)}</div>
                  <b>{money(sum.groups[k]! * (g === 'expense' ? -1 : 1))}</b>
                  {k !== 'depreciation' && (
                    <button
                      className="icon"
                      aria-label={cat(k)}
                      onClick={() => go('transactions', { period: year, category: k })}
                    >
                      <ChevronRight size={16} />
                    </button>
                  )}
                </div>
              ))}
            </section>
          )
        )
      })}
    </>
  )
}
export function Setup({ item }: { item?: DialogItems['setup'] }) {
  const { book, demo, t, save, mode } = useApp()
  const [name, setName] = useState(demo ? '' : book.name)
  return (
    <Modal title={demo ? t('创建我的账本', 'Create my book') : t('账本设置', 'Book settings')}>
      <form
        onSubmit={async (e) => {
          e.preventDefault()
          await save(
            'setup',
            { name },
            null,
            item?.next
              ? () => ({ key: 'account', item: { next: item.next === 'import' ? 'import' : null } })
              : null,
          )
        }}
      >
        {demo && (
          <div className="notice">
            {t(
              '示例数据仅供预览，创建后从空账本开始。',
              'Sample data is for preview only. Your new book starts empty.',
            )}
          </div>
        )}
        <label>
          {t('公司名称', 'Company name')}
          <input
            autoFocus
            required
            maxLength={60}
            disabled={!!book.closed.length}
            placeholder="My Company LLC"
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
        </label>
        <div className="summary">
          USD · <ShieldCheck size={16} />
          {mode === 'cloudflare' ? 'Cloudflare Access' : t('独立登录', 'Self-managed login')}
        </div>
        {!demo && <History />}
        <footer>
          {book.closed.length ? (
            <small>{t('已关账，账本名称锁定', 'Book name locked after closing')}</small>
          ) : (
            <Save>{demo ? t('创建账本', 'Create book') : t('保存', 'Save')}</Save>
          )}
        </footer>
      </form>
    </Modal>
  )
}
