import type { Entry, Category } from '../shared/model.ts'
import { useState, type CSSProperties } from 'react'
import { ChevronRight, TrendingUp, TrendingDown, Info } from 'lucide-react'
import { useApp, money, monthName, Empty } from './core'
import { movements } from '../shared/accounting.ts'
import { totals, categories, monthlyTotals } from '../shared/ledger'
import { Transactions } from './transactions'
type Summary = ReturnType<typeof totals>
type Series = (Summary & { label: string; rows: Entry[] })[]
function Figure({
  kind,
  label,
  value,
  before,
}: {
  kind: 'profit' | 'income' | 'expense'
  label: string
  value: number
  before: number
}) {
  const { t } = useApp()
  const diff = before ? ((value - before) / Math.abs(before)) * 100 : null
  const Trend = (diff ?? 0) < 0 ? TrendingDown : TrendingUp
  const text = money(value)
  return (
    <div className={'figure ' + kind}>
      <div className="figure-label">
        {kind !== 'profit' && <i className={'key ' + kind} />}
        {label}
      </div>
      <div className="big" style={{ '--chars': text.length } as CSSProperties}>
        {text}
      </div>
      <div className="comparison">
        {diff === null ? (
          t('暂无上年数据', 'No prior year data')
        ) : (
          <>
            <Trend size={14} />
            {(diff < 0 ? '−' : '+') + Math.abs(diff).toFixed(1)}% {t('较上年', 'vs last year')}
          </>
        )}
      </div>
    </div>
  )
}
// Income rises above the month band and expenses hang below it. Net refunds or
// reversals cross to the other side, where both bars then sit next to each other.
function Year({ sum, previous, series }: { sum: Summary; previous: Summary; series: Series }) {
  const { t } = useApp()
  const [quarter, setQuarter] = useState(false)
  const [hover, setHover] = useState<number | null>(null)
  const list = quarter
    ? [0, 3, 6, 9].map((n, i) => ({
        label: 'Q' + (i + 1),
        ...totals(series.slice(n, n + 3).flatMap((s) => s.rows)),
      }))
    : series
  const above = Math.max(0, ...list.flatMap((s) => [s.income, -s.expense]))
  const below = Math.max(0, ...list.flatMap((s) => [s.expense, -s.income]))
  const target = (above + below || 120000) / 6
  const base = 10 ** Math.floor(Math.log10(target))
  const step = [1, 2, 2.5, 5, 10].find((x) => x * base >= target)! * base
  const ticks = {
    up: Math.max(above ? 1 : 3, Math.ceil(above / step)),
    down: Math.max(1, Math.ceil(below / step)),
  }
  const axis = (n: number) =>
    '$' + (n >= 100000 ? +(n / 100000).toFixed(2) + 'k' : +(n / 100).toFixed(2))
  const half = (side: 'up' | 'down', s: Summary) => (
    <div className={side} style={{ flexGrow: ticks[side] }}>
      {(['income', 'expense'] as const)
        .filter((k) => (k === 'income' ? s.income >= 0 : s.expense < 0) === (side === 'up'))
        .map((k) => (
          <i
            key={k}
            className={k}
            style={{ height: (Math.abs(s[k]) / (ticks[side] * step)) * 100 + '%' }}
          />
        ))}
    </div>
  )
  const scale = (side: 'up' | 'down') => (
    <div className={side} style={{ flexGrow: ticks[side] }}>
      {Array.from({ length: ticks[side] }, (_, i) => (
        <div
          key={i}
          className="gridline"
          style={{ [side === 'up' ? 'bottom' : 'top']: ((i + 1) / ticks[side]) * 100 + '%' }}
        >
          <span>{axis((i + 1) * step)}</span>
        </div>
      ))}
    </div>
  )
  return (
    <div className="plate">
      <div className="figures">
        <Figure
          kind="profit"
          label={t('净利润', 'Net profit')}
          value={sum.profit}
          before={previous.profit}
        />
        <Figure
          kind="income"
          label={t('总收入', 'Total income')}
          value={sum.income}
          before={previous.income}
        />
        <Figure
          kind="expense"
          label={t('总支出', 'Total expenses')}
          value={sum.expense}
          before={previous.expense}
        />
        <div className="switch">
          {[false, true].map((q) => (
            <button
              key={String(q)}
              aria-pressed={q === quarter}
              onClick={() => {
                setQuarter(q)
                setHover(null)
              }}
            >
              {q ? t('按季', 'Quarterly') : t('按月', 'Monthly')}
            </button>
          ))}
        </div>
      </div>
      <div className="bars" key={String(quarter)}>
        <div className="scale" aria-hidden="true">
          {scale('up')}
          <div className="band" />
          {scale('down')}
        </div>
        {list.map((s, i) => (
          <div
            className="bar-wrap"
            key={i}
            role="img"
            aria-label={`${s.label} · ${t('收入', 'Income')} ${money(s.income)} · ${t('支出', 'Expenses')} ${money(s.expense)} · ${t('净利润', 'Net profit')} ${money(s.profit)}`}
            tabIndex={0}
            onClick={(e) => e.currentTarget.focus()}
            onKeyDown={(e) => {
              if (e.key === 'Escape') setHover(null)
            }}
            onFocus={() => setHover(i)}
            onBlur={() => setHover(null)}
            onMouseEnter={() => setHover(i)}
            onMouseLeave={() => setHover(null)}
          >
            {half('up', s)}
            <span className="band">{s.label}</span>
            {half('down', s)}
            {hover === i && (
              <div className={'tooltip ' + (i >= list.length / 2 ? 'right' : '')}>
                <b>{s.label}</b>
                {(
                  [
                    [t('收入', 'Income'), s.income],
                    [t('支出', 'Expenses'), s.expense],
                    [t('净利润', 'Net profit'), s.profit],
                  ] as const
                ).map(([label, value]) => (
                  <div key={label}>
                    {label} <span>{money(value)}</span>
                  </div>
                ))}
              </div>
            )}
          </div>
        ))}
      </div>
    </div>
  )
}
function Expenses({ sum }: { sum: Summary }) {
  const { cat, t, go, year } = useApp()
  const all = (Object.entries(sum.groups) as [Category, number][])
    .filter(([k, v]) => categories[k][2] === 'expense' && v < 0)
    .map(([k, v]) => ({ key: k, value: -v }))
    .sort((a, b) => b.value - a.value)
  const total = all.reduce((n, x) => n + x.value, 0)
  const shown = all.length <= 8 ? all : all.slice(0, 7)
  const rest = all.slice(shown.length).reduce((n, x) => n + x.value, 0)
  const row = (label: string, value: number) => (
    <>
      <span className="grow">{label}</span>
      <span className="num">{money(value)}</span>
      <b className="num">{((value / total) * 100).toFixed(1)}%</b>
      <i style={{ width: (value / Math.max(all[0].value, rest)) * 100 + '%' }} />
    </>
  )
  return (
    <section className="breakdown">
      <div className="section-title">
        <h2>{t('支出构成', 'Expense breakdown')}</h2>
      </div>
      {!total && <Empty>{t('暂无支出', 'No expenses')}</Empty>}
      {shown.map(({ key, value }) =>
        key === 'depreciation' ? (
          <div className="slice" key={key}>
            {row(cat(key), value)}
          </div>
        ) : (
          <button
            className="slice"
            key={key}
            onClick={() => go('transactions', { category: key, period: year })}
          >
            {row(cat(key), value)}
          </button>
        ),
      )}
      {rest > 0 && <div className="slice">{row(t('其余分类', 'Others'), rest)}</div>}
      {total !== sum.expense && (
        <small>{t('图中仅含净支出为正的类别', 'Only net-positive expense categories shown')}</small>
      )}
    </section>
  )
}
export function Dashboard() {
  const { book, year, t, go, en } = useApp()
  const all = movements(book)
  const rows = all.filter((r) => r.date.startsWith(year))
  const sum = totals(rows)
  const previous = totals(all.filter((r) => r.date.startsWith(String(+year - 1))))
  const series = monthlyTotals(rows, year).map((m) => ({ ...m, label: monthName(m.month, en) }))
  return (
    <>
      <Year {...{ sum, previous, series }} />
      {sum.pending > 0 && (
        <button
          className="notice"
          onClick={() => go('transactions', { category: 'pending', period: year })}
        >
          <Info size={17} />
          {t(
            sum.pending + ' 笔交易待分类，尚未计入损益',
            sum.pending + ' uncategorized transactions excluded from profit',
          )}
          <ChevronRight size={16} />
        </button>
      )}
      <div className="overview">
        <section>
          <div className="section-title">
            <h2>{t('最近交易', 'Recent transactions')}</h2>
            <button className="link" onClick={() => go('transactions', { period: year })}>
              {t('查看全部', 'View all')}
            </button>
          </div>
          <Transactions rows={book.entries.filter((r) => r.date.startsWith(year)).slice(0, 8)} />
        </section>
        <Expenses sum={sum} />
      </div>
    </>
  )
}
