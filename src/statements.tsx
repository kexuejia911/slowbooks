import { useMemo, useState, useRef } from 'react'
import { ArrowRight, CheckCircle2, ChevronRight, Download } from 'lucide-react'
import {
  financials,
  movements,
  kindNames,
  creditOf,
  debitOf,
  type Financials,
  type Name,
} from '../shared/accounting.ts'
import { useApp, Select, money, Amounts, usePages, Empty, dateLabel, errorCode } from './core'
import { download } from './reports'
import { YearEnd } from './review'
import type { Category, Entry } from '../shared/model.ts'
import { categories, totals } from '../shared/ledger.ts'

const tabs = {
  profit: ['损益表', 'Profit & loss'],
  sheet: ['资产负债表', 'Balance sheet'],
  trial: ['试算平衡', 'Trial balance'],
  journal: ['日记账', 'Journal'],
  ledger: ['总账', 'General ledger'],
  chart: ['会计科目', 'Chart of accounts'],
  review: ['年末检查', 'Year-end'],
} as const
type Tab = keyof typeof tabs
type Props = { f: Financials; inspect: (code: string) => void }
function useNames() {
  const { en, t } = useApp()
  const label = (name: Name) => name[en ? 1 : 0]
  const balance = (value: number) =>
    value === 0 ? '—' : (value > 0 ? t('借 ', 'Dr ') : t('贷 ', 'Cr ')) + money(Math.abs(value))
  return { label, balance }
}
function ProfitLoss({ postings }: { postings: Entry[] }) {
  const { year, t, cat, go } = useApp()
  const sum = totals(postings.filter((r) => r.date.startsWith(year)))
  const groups = {
    income: t('收入', 'Income'),
    expense: t('支出', 'Expenses'),
    excluded: t('不计入损益', 'Excluded'),
    pending: t('待分类', 'Uncategorized'),
  }
  return (
    <div className="statement">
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
        <Amounts
          values={[
            [t('总收入', 'Income'), sum.income],
            [t('总支出', 'Expenses'), sum.expense],
            [t('净利润', 'Net profit'), sum.profit],
          ]}
        />
      </section>
      {Object.entries(groups).map(([g, title]) => {
        const keys = (Object.keys(sum.groups) as Category[]).filter((k) => categories[k][2] === g)
        if (!keys.length) return null
        return (
          <section key={g} className={g}>
            <div className="section-title">
              <h2>{title}</h2>
              {(g === 'income' || g === 'expense') && <b>{money(sum[g])}</b>}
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
      })}
    </div>
  )
}

function Sheet({ f, inspect }: Props) {
  const { t, year } = useApp()
  const { label } = useNames()
  return (
    <div className="statement">
      <section className="padded">
        <div className="section-title">
          <h2>
            {t('截至 ', 'As of ')}
            {year}-12-31
          </h2>
          <div className="verified">
            <CheckCircle2 size={16} />
            {t('资产等于负债与权益之和', 'Assets = liabilities + equity')}
          </div>
        </div>
        <Amounts
          values={[
            [t('总资产', 'Total assets'), f.assets],
            [t('总负债', 'Total liabilities'), f.liabilities],
            [t('所有者权益', 'Equity'), f.equity],
          ]}
        />
      </section>
      {(['asset', 'liability', 'equity'] as const).map((kind) => (
        <section key={kind} className={kind}>
          <div className="section-title">
            <h2>{label(kindNames[kind])}</h2>
            <b>{money({ asset: f.assets, liability: f.liabilities, equity: f.equity }[kind])}</b>
          </div>
          {f.statement
            .filter((s) => s.kind === kind)
            .map((s) => (
              <div className="list-item" key={s.code}>
                <span className="gl-code">{s.code}</span>
                <div className="grow">{label(s.name)}</div>
                <b>{money(s.value)}</b>
                <button className="icon" aria-label={label(s.name)} onClick={() => inspect(s.code)}>
                  <ChevronRight size={16} />
                </button>
              </div>
            ))}
        </section>
      ))}
    </div>
  )
}
function TrialBalance({ f, inspect, chart }: { chart: boolean } & Props) {
  const { t } = useApp()
  const { label, balance } = useNames()
  const used = chart ? f.trial : f.trial.filter((r) => r.opening || r.debits || r.credits)
  return (
    <section>
      <div className="section-title">
        <h2>
          {chart ? t('科目一览', 'Chart of accounts') : t('年末试算平衡表', 'Year-end trial balance')}
        </h2>
        {!chart && (
          <div className="verified">
            <CheckCircle2 size={16} />
            {t('借贷平衡', 'Balanced')}
          </div>
        )}
      </div>
      <div className="table-wrap">
        <table className="gl-table">
          <thead>
            <tr>
              <th>{t('代码', 'Code')}</th>
              <th>{t('科目', 'Account')}</th>
              {chart ? (
                <>
                  <th>{t('类型', 'Type')}</th>
                  <th className="num">{t('期末余额', 'Closing balance')}</th>
                </>
              ) : (
                <>
                  <th className="num">{t('期初余额', 'Opening')}</th>
                  <th className="num">{t('本年借方', 'Debits')}</th>
                  <th className="num">{t('本年贷方', 'Credits')}</th>
                  <th className="num">{t('期末借方', 'Closing Dr')}</th>
                  <th className="num">{t('期末贷方', 'Closing Cr')}</th>
                </>
              )}
            </tr>
          </thead>
          <tbody>
            {used.map((r) => (
              <tr className="clickable" key={r.code} onClick={() => inspect(r.code)}>
                <td className="gl-code">{r.code}</td>
                <td>
                  <button className="link">{label(r.name)}</button>
                </td>
                {chart ? (
                  <>
                    <td>{label(kindNames[r.kind])}</td>
                    <td className="num">{balance(r.ending)}</td>
                  </>
                ) : (
                  <>
                    <td className="num">{balance(r.opening)}</td>
                    {[r.debits, r.credits, debitOf(r.ending), creditOf(r.ending)].map((v, i) => (
                      <td className="num" key={i}>
                        {v ? money(v) : '—'}
                      </td>
                    ))}
                  </>
                )}
              </tr>
            ))}
          </tbody>
          {!chart && (
            <tfoot>
              <tr>
                <td colSpan={3}>{t('合计', 'Totals')}</td>
                <td className="num">{money(used.reduce((n, r) => n + r.debits, 0))}</td>
                <td className="num">{money(used.reduce((n, r) => n + r.credits, 0))}</td>
                <td className="num">{money(f.debit)}</td>
                <td className="num">{money(f.credit)}</td>
              </tr>
            </tfoot>
          )}
        </table>
      </div>
    </section>
  )
}
function Journal({ f }: { f: Financials }) {
  const { book, open, en, t } = useApp()
  const { label } = useNames()
  const { visible, controls } = usePages(f.journal)
  const inspect = (source?: number) =>
    open(
      'entry',
      book.entries.find((e) => e.id === source),
    )
  return (
    <section>
      <div className="section-title">
        <h2>{t('日记账', 'Journal')}</h2>
        <small>{t('每笔借贷金额相等', 'Each pair shares the same amount')}</small>
      </div>
      {!f.journal.length ? (
        <Empty>{t('暂无分录', 'No entries')}</Empty>
      ) : (
        <div className="table-wrap">
          <table className="gl-table">
            <thead>
              <tr>
                <th>{t('日期', 'Date')}</th>
                <th>{t('摘要', 'Description')}</th>
                <th>{t('借方', 'Debit')}</th>
                <th>{t('贷方', 'Credit')}</th>
                <th className="num">{t('金额', 'Amount')}</th>
              </tr>
            </thead>
            <tbody>
              {visible.map((j) => (
                <tr key={j.id}>
                  <td>
                    {dateLabel(j.date, en)}
                    <small>#{j.id}</small>
                  </td>
                  <td>
                    {j.opening ? (
                      t('期初余额', 'Opening balance')
                    ) : (
                      <button className="link" onClick={() => inspect(j.source)}>
                        <span className="clip">{j.description}</span>
                      </button>
                    )}
                  </td>
                  {[j.debit, j.credit].map((code) => (
                    <td key={code}>
                      {label(f.byCode.get(code)!.name)}
                      <small>{code}</small>
                    </td>
                  ))}
                  <td className="num">{money(j.cents)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {controls}
    </section>
  )
}
function GeneralLedger({ f, code, inspect }: Props & { code: string }) {
  const { t, en } = useApp()
  const { label, balance } = useNames()
  const r = f.byCode.get(code) ?? f.trial[0]
  const rows = f.lines.filter((l) => l.code === r.code)
  const { visible, controls } = usePages(rows)
  return (
    <section>
      <div className="section-title">
        <h2>{t('总账', 'General ledger')}</h2>
        <Select
          value={r.code}
          aria-label={t('选择科目', 'Select account')}
          onChange={(e) => inspect(e.target.value)}
        >
          {f.trial.map((a) => (
            <option key={a.code} value={a.code}>
              {a.code} · {label(a.name)}
            </option>
          ))}
        </Select>
      </div>
      <div className="summary">
        {t('期初', 'Opening')} {balance(r.opening)} <ArrowRight size={14} /> {t('期末', 'Closing')}{' '}
        {balance(r.ending)}
      </div>
      {!rows.length ? (
        <Empty>{t('本年无发生额', 'No activity this year')}</Empty>
      ) : (
        <div className="table-wrap">
          <table className="gl-table">
            <thead>
              <tr>
                <th>{t('日期', 'Date')}</th>
                <th>{t('摘要', 'Description')}</th>
                <th>{t('对方科目', 'Offset')}</th>
                <th className="num">{t('借方', 'Debit')}</th>
                <th className="num">{t('贷方', 'Credit')}</th>
                <th className="num">{t('余额', 'Balance')}</th>
              </tr>
            </thead>
            <tbody>
              {visible.map((line) => (
                <tr key={line.item.id}>
                  <td>
                    {dateLabel(line.item.date, en)}
                    <small>#{line.item.id}</small>
                  </td>
                  <td>
                    <div className="clip">{line.item.description}</div>
                  </td>
                  <td>{label(f.byCode.get(line.other)!.name)}</td>
                  <td className="num">{line.amount > 0 ? money(line.amount) : '—'}</td>
                  <td className="num">{line.amount < 0 ? money(-line.amount) : '—'}</td>
                  <td className="num">{balance(line.balance)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {controls}
    </section>
  )
}

export function Reports() {
  const { book, t, year, demo, go, fail } = useApp()
  const [tax, setTax] = useState(false)
  const [receipts, setReceipts] = useState(false)
  const [working, setWorking] = useState(false)
  const dialog = useRef<HTMLDialogElement>(null)
  const [passwordError, setPasswordError] = useState(false)
  const { label } = useNames()
  const [tab, setTab] = useState<Tab>('profit')
  const [code, setCode] = useState('')
  const postings = useMemo(() => movements(book), [book])
  const f = useMemo(() => financials(book, year, postings), [book, year, postings])
  const inspect = (code: string) => {
    setCode(code)
    setTab(code === '3400' ? 'profit' : 'ledger')
    window.scrollTo(0, 0)
  }
  const clearing = f.byCode.get('1800')!.ending
  return (
    <>
      <div className="report-actions">
        <div className="report-tabs">
          {(Object.keys(tabs) as Tab[]).map((k) => (
            <button key={k} aria-pressed={tab === k} onClick={() => setTab(k)}>
              {label(tabs[k])}
            </button>
          ))}
        </div>
        <div className="export-options">
          <label className="check">
            <input type="checkbox" checked={tax} onChange={(e) => setTax(e.target.checked)} />
            {t('附 Schedule C 参考表', 'Include Schedule C reference')}
          </label>
          {book.entries.some((r) => r.date.startsWith(year) && r.receipts?.length) && (
            <label className="check">
              <input
                type="checkbox"
                checked={receipts}
                onChange={(e) => setReceipts(e.target.checked)}
              />
              {t('附原始凭证', 'Include receipts')}
            </label>
          )}
          <button disabled={working} className="primary" onClick={() => dialog.current?.showModal()}>
            <Download size={16} />
            {t('导出会计资料包', 'Export accountant ZIP')}
          </button>
        </div>
      </div>
      <dialog
        ref={dialog}
        aria-label={t('加密导出', 'Encrypt export')}
        onClose={() => {
          dialog.current?.querySelector('form')?.reset()
          setPasswordError(false)
        }}
      >
        <form
          onSubmit={async (e) => {
            e.preventDefault()
            const input = new FormData(e.currentTarget)
            const password = String(input.get('password'))
            if (password.trim().length < 12 || password !== input.get('confirm'))
              return setPasswordError(true)
            dialog.current?.close()
            setWorking(true)
            try {
              await download(book, year, demo, password, tax, receipts)
            } catch (err) {
              fail(errorCode(err) === 'stale' ? 'stale' : 'network')
            } finally {
              setWorking(false)
            }
          }}
        >
          <h2>
            {year} · {t('加密导出', 'Encrypt export')}
          </h2>
          <small>
            {t(
              '为 ZIP 设置独立密码，至少 12 个字符。请另行告知会计。密码仅在本页使用，无法找回。',
              'Choose a separate ZIP password of at least 12 characters. Share it separately. It stays in this page and cannot be recovered.',
            )}
          </small>
          {[
            ['password', t('压缩包密码', 'ZIP password')],
            ['confirm', t('确认密码', 'Confirm password')],
          ].map(([name, title]) => (
            <label key={name}>
              {title}
              <input
                name={name}
                type="password"
                autoComplete="new-password"
                required
                minLength={12}
                maxLength={256}
              />
            </label>
          ))}
          {passwordError && (
            <div role="alert" className="error">
              {t(
                '请确认两次输入相同，去除首尾空格后至少 12 个字符。',
                'Passwords must match and contain at least 12 characters excluding surrounding spaces.',
              )}
            </div>
          )}
          <footer>
            <button type="button" onClick={() => dialog.current?.close()}>
              {t('取消', 'Cancel')}
            </button>
            <button type="submit" className="primary" disabled={working}>
              {t('加密并下载', 'Encrypt and download')}
            </button>
          </footer>
        </form>
      </dialog>
      {tax && (
        <small>
          {t(
            '采用 2026 年 Schedule C 行号，金额为账面值，适用性及扣除额请会计复核。',
            '2026 Schedule C line references with book amounts. Ask your accountant to verify applicability and deductions.',
          )}
        </small>
      )}
      {tab === 'review' && <YearEnd postings={postings} />}
      {clearing !== 0 && (
        <button className="notice" onClick={() => inspect('1800')}>
          {t(
            '转账清算尚有余额，请检查转账两侧是否都已导入。',
            'Transfer clearing has a balance. Check both sides of each transfer.',
          )}{' '}
          {money(Math.abs(clearing))}
          <ChevronRight size={16} />
        </button>
      )}
      {tab === 'sheet' &&
        book.entries.some((e) => e.category === 'pending' && e.date.slice(0, 4) <= year) && (
          <button className="notice" onClick={() => go('transactions', { category: 'pending' })}>
            {t(
              '尚有待分类交易，资产负债表为暂估值',
              'Uncategorized entries make this sheet provisional',
            )}
            <ChevronRight size={16} />
          </button>
        )}
      {tab === 'profit' && <ProfitLoss postings={postings} />}
      {tab === 'sheet' && <Sheet f={f} inspect={inspect} />}
      {(tab === 'trial' || tab === 'chart') && (
        <TrialBalance f={f} inspect={inspect} chart={tab === 'chart'} />
      )}
      {tab === 'ledger' && <GeneralLedger f={f} inspect={inspect} code={code} key={code + year} />}
      {tab === 'journal' && <Journal f={f} key={year} />}
    </>
  )
}
