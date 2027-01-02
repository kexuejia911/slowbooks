import type { Entry, Category } from '../shared/model.ts'
import { useState } from 'react'
import {
  ArrowDownLeft,
  ArrowUpRight,
  ChartNoAxesCombined,
  ChevronRight,
  TrendingUp,
  TrendingDown,
  ArrowRight,
  Info,
} from 'lucide-react'
import { useApp, money, monthName, Empty } from './core'
import { movements } from '../shared/accounting.ts'
import { totals, categories, monthlyTotals } from '../shared/ledger'
import { Transactions } from './transactions'
const palette = ['var(--accent)', 'var(--ink)', '#f18b80', '#838894', '#c9cdd4']
function Spark({ values, name }: { values: number[]; name: string }) {
  const min = Math.min(...values),
    max = Math.max(...values)
  const pts = values.map((v, i) => [
    (i * 120) / (values.length - 1),
    35 - ((v - min) / (max - min || 1)) * 30,
  ])
  const path = pts.reduce((str, [x, y], i) => {
    if (!i) return 'M0,' + y
    const [px, py] = pts[i - 1],
      dx = (x - px) * 0.4
    return str + ' C' + (px + dx) + ' ' + py + ' ' + (x - dx) + ' ' + y + ' ' + x + ' ' + y
  }, '')
  return (
    <svg className="spark" viewBox="0 0 120 48" preserveAspectRatio="none" aria-hidden="true">
      <defs>
        <linearGradient id={name} x1="0" y1="0" x2="0" y2="1">
          <stop stopColor="currentColor" stopOpacity=".2" />
          <stop offset="1" stopColor="currentColor" stopOpacity="0" />
        </linearGradient>
      </defs>
      <path d={path + ' L120 48 L0 48Z'} fill={'url(#' + name + ')'} />
      <path d={path} stroke="currentColor" fill="none" strokeWidth="2" strokeLinecap="round" />
    </svg>
  )
}
type Summary = ReturnType<typeof totals>
type Series = (Summary & { label: string; rows: Entry[] })[]
function Metrics({ sum, previous, series }: { sum: Summary; previous: Summary; series: Series }) {
  const { t } = useApp()
  return (
    <div className="metrics">
      {(
        [
          ['profit', t('净利润', 'Net profit'), ChartNoAxesCombined],
          ['income', t('总收入', 'Total income'), ArrowDownLeft],
          ['expense', t('总支出', 'Total expenses'), ArrowUpRight],
        ] as const
      ).map(([key, label, Icon]) => {
        const diff = previous[key] ? ((sum[key] - previous[key]) / Math.abs(previous[key])) * 100 : null
        const good = key === 'expense' ? (diff ?? 0) <= 0 : (diff ?? 0) >= 0
        const Trend = (diff ?? 0) < 0 ? TrendingDown : TrendingUp
        return (
          <section key={key} className={'metric ' + key}>
            <div className="metric-label">
              <i className="tile">
                <Icon size={18} />
              </i>
              {label}
            </div>
            <div className="big">{money(sum[key])}</div>
            <div className="comparison">
              {diff !== null ? (
                <>
                  <span className={good ? 'good' : 'bad'}>
                    <Trend size={13} />
                    {Math.abs(diff).toFixed(1)}%
                  </span>
                  {t('较上年', 'vs last year')}
                </>
              ) : (
                t('暂无上年数据', 'No prior year data')
              )}
            </div>
            <Spark values={series.map((s) => s[key])} name={key} />
          </section>
        )
      })}
    </div>
  )
}
function Plot({ series }: { series: Series }) {
  const { t } = useApp()
  const [quarter, setQuarter] = useState(false)
  const [hover, setHover] = useState<number | null>(null)
  const list = quarter
    ? [0, 3, 6, 9].map((n, i) => ({
        label: 'Q' + (i + 1),
        ...totals(series.slice(n, n + 3).flatMap((s) => s.rows)),
      }))
    : series
  const values = list.flatMap((s) => [s.income, s.expense, 0])
  const scale = Math.max(...values) - Math.min(...values) || 40000
  const base = 10 ** Math.floor(Math.log10(scale / 4))
  const step = [1, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10].find((x) => x * base >= scale / 4)! * base
  const bottom = Math.floor(Math.min(...values) / step) * step
  const count = Math.max(4, Math.ceil((Math.max(...values) - bottom) / step))
  const range = step * count
  const axis = (n: number) =>
    n === 0
      ? '$0'
      : (n < 0 ? '−' : '') +
        '$' +
        (Math.abs(n) >= 100000
          ? +(Math.abs(n) / 100000).toFixed(2) + 'k'
          : +(Math.abs(n) / 100).toFixed(2))
  const legend = (
    <div className="legend">
      <span>
        <i />
        {t('收入', 'Income')}
      </span>
      <span>
        <i />
        {t('支出', 'Expenses')}
      </span>
    </div>
  )
  return (
    <section className="plot">
      <div className="section-title">
        <h2>{t('收支趋势', 'Income & expenses')}</h2>
        <div className="switch">
          {[false, true].map((q) => (
            <button
              key={String(q)}
              className={q === quarter ? 'selected' : ''}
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
      {legend}
      <div className="bars">
        {Array.from({ length: count + 1 }, (_, i) => (
          <div key={i} className="gridline" style={{ bottom: (i / count) * 100 + '%' }}>
            <span>{axis(bottom + step * i)}</span>
          </div>
        ))}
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
            <div className="bar-pair">
              {[s.income, s.expense].map((value, j) => (
                <i
                  key={j}
                  style={{
                    height: (Math.abs(value) / range) * 100 + '%',
                    bottom: ((Math.min(0, value) - bottom) / range) * 100 + '%',
                  }}
                />
              ))}
            </div>
            <span className="xlabel">{s.label}</span>
            {hover === i && (
              <div className={'tooltip ' + (i >= list.length / 2 ? 'right' : '')}>
                <b>{s.label}</b>
                <div>
                  {t('收入', 'Income')} {money(s.income)}
                </div>
                <div>
                  {t('支出', 'Expenses')} {money(s.expense)}
                </div>
                <div>
                  {t('净利润', 'Net profit')} {money(s.profit)}
                </div>
              </div>
            )}
          </div>
        ))}
      </div>
    </section>
  )
}
function Expenses({ sum }: { sum: Summary }) {
  const { cat, t } = useApp()
  const [active, setActive] = useState<number | null>(null)
  const all = (Object.entries(sum.groups) as [Category, number][])
    .filter(([k, v]) => categories[k][2] === 'expense' && v < 0)
    .map<[string, number]>(([k, v]) => [cat(k), -v])
    .sort((a, b) => b[1] - a[1])
  const data: [string, number][] =
    all.length <= 5
      ? all
      : [...all.slice(0, 4), [t('其余分类', 'Others'), all.slice(4).reduce((a, x) => a + x[1], 0)]]
  const total = data.reduce((n, x) => n + x[1], 0)
  const selected = active === null ? undefined : data[active]
  const amount = money(selected?.[1] ?? total)
  let offset = 0
  return (
    <section className="breakdown">
      <div className="section-title">
        <h2>{t('支出构成', 'Expense breakdown')}</h2>
        <span className="muted">USD</span>
      </div>
      {!total ? (
        <Empty>{t('暂无支出', 'No expenses')}</Empty>
      ) : (
        <div className="expense-flex">
          <div className="ring">
            <svg viewBox="0 0 120 120" aria-hidden="true">
              {data.map(([label, v], i) => {
                const percent = (v / total) * 100
                const arc = (
                  <circle
                    key={label}
                    cx="60"
                    cy="60"
                    r="51"
                    fill="none"
                    stroke={palette[i]}
                    strokeWidth={active === i ? 16 : 12}
                    pathLength="100"
                    strokeDasharray={Math.max(0.01, percent - (data.length > 1 ? 0.7 : 0)) + ' 100'}
                    strokeDashoffset={-offset}
                    transform="rotate(-90 60 60)"
                    onMouseEnter={() => setActive(i)}
                    onMouseLeave={() => setActive(null)}
                  />
                )
                offset += percent
                return arc
              })}
            </svg>
            <div>
              <span>
                {selected ? ((selected[1] / total) * 100).toFixed(1) + '%' : t('支出合计', 'Expenses')}
              </span>
              <strong style={{ fontSize: `min(13cqi, ${116 / amount.length}cqi)` }}>{amount}</strong>
            </div>
          </div>
          <div className="slices">
            {data.map(([label, v], i) => (
              <div
                tabIndex={0}
                onFocus={() => setActive(i)}
                onBlur={() => setActive(null)}
                onMouseEnter={() => setActive(i)}
                onMouseLeave={() => setActive(null)}
                className={active === i ? 'highlight' : ''}
                key={label}
              >
                <i style={{ background: palette[i] }} />
                {label}
                <span>{money(v)}</span>
                <b>{((v / total) * 100).toFixed(1)}%</b>
              </div>
            ))}
          </div>
        </div>
      )}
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
      <Metrics {...{ sum, previous, series }} />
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
      <div className="charts">
        <Plot series={series} />
        <Expenses sum={sum} />
      </div>
      <section className="recent">
        <div className="section-title">
          <h2>{t('最近交易', 'Recent transactions')}</h2>
          <button className="link" onClick={() => go('transactions', { period: year })}>
            {t('查看全部', 'View all')}
            <ArrowRight size={16} />
          </button>
        </div>
        <Transactions rows={book.entries.filter((r) => r.date.startsWith(year)).slice(0, 6)} />
      </section>
    </>
  )
}
