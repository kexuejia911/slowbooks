import type { Entry, RemoteStatus } from '../shared/model.ts'
import { useEffect, useState } from 'react'
import { review } from '../shared/review.ts'
import { useApp, money, api } from './core'

export function YearEnd({ postings }: { postings: Entry[] }) {
  const { book, year, t, save, open, demo, busy } = useApp()
  const { pending, unmatched, missing, unregistered, statements, assets } = review(book, year, postings)
  const latest = book.closed[0] || ''
  const closed = year <= latest
  const eligible = year < book.asOf.slice(0, 4) && !pending.length
  const groups = [
    [t('尚待分类（含往年）', 'Pending through year-end'), pending],
    [t('未配对的转账', 'Unmatched transfers'), unmatched],
    [t('未设置折旧的资产', 'Assets without a schedule'), unregistered],
    [t('未附凭证的费用或资产', 'Expenses or assets without receipts'), missing],
  ] as const
  return (
    <>
      <section>
        <div className="section-title">
          <h2>
            {year} · {t('年末检查', 'Year-end review')}
          </h2>
          {closed && (
            <span className="verified">
              {t('已关账至 ', 'Closed through ')}
              {latest}
            </span>
          )}
        </div>
        {groups.map(([title, rows]) => (
          <details key={title} className="review-row">
            <summary>
              {title}
              <b className={rows.length ? undefined : 'positive'}>{rows.length || '✓'}</b>
            </summary>
            {rows.map((r) => (
              <button className="link" key={r.id} onClick={() => open('entry', r)}>
                {r.date} · #{r.id} · {r.description} · {money(r.amount)}
              </button>
            ))}
          </details>
        ))}
        <details className="review-row">
          <summary>
            {t('未核对的月末余额', 'Unreconciled statements')}
            <b className={statements.length ? undefined : 'positive'}>{statements.length || '✓'}</b>
          </summary>
          {statements.map((s) => (
            <small key={s}>{s}</small>
          ))}
        </details>
        {!demo && (
          <div className="list-item">
            <div className="grow">
              <strong>
                {closed ? t('年度保护已启用', 'Period locked') : t('年度关账', 'Close year')}
              </strong>
              <small>
                {closed
                  ? t(
                      '从最近一次关账开始重开。月度对账锁保留。',
                      'Reopen the latest year first. Monthly locks remain.',
                    )
                  : t(
                      '年末过后并清空待分类后可锁定本年及以前的账目。其他提醒供你和会计复核。',
                      'After year-end, resolve pending entries to lock this and earlier years. Review remaining warnings with your accountant.',
                    )}
              </small>
            </div>
            {closed ? (
              <button
                disabled={busy || year !== latest}
                onClick={() =>
                  confirm(t('确认重开该年度？', 'Reopen this year?')) && save('reopenYear', { year })
                }
              >
                {t('重开年度', 'Reopen year')}
              </button>
            ) : (
              <button
                disabled={busy || !eligible}
                onClick={() =>
                  confirm(
                    t(
                      '已复核清单，确认锁定截至 ' + year + ' 年的全部账目？',
                      'Reviewed the checklist? Lock all periods through ' + year + '?',
                    ),
                  ) && save('closeYear', { year })
                }
              >
                {t('关账', 'Close year')}
              </button>
            )}
          </div>
        )}
      </section>
      <section>
        <div className="section-title">
          <h2>{t('固定资产与折旧', 'Fixed assets & depreciation')}</h2>
        </div>
        <div className="summary">
          {t(
            '在设备支出中设置启用日期和折旧月数，系统按月末自动计提账面折旧。',
            'Set the service date and useful life on an equipment purchase for automatic month-end book depreciation.',
          )}
        </div>
        {!!assets.length && (
          <div className="table-wrap">
            <table className="gl-table">
              <thead>
                <tr>
                  {[
                    t('资产', 'Asset'),
                    t('启用', 'In service'),
                    t('成本', 'Cost'),
                    t('本年折旧', 'This year'),
                    t('累计折旧', 'Accumulated'),
                    t('净值', 'Net'),
                  ].map((s) => (
                    <th key={s}>{s}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {assets.map(({ row, annual, total, net }) => (
                  <tr key={row.id}>
                    <td>
                      <button className="link" onClick={() => open('entry', row)}>
                        {row.description}
                      </button>
                    </td>
                    <td>{row.asset?.service || t('待确认', 'Review')}</td>
                    {[-row.amount, annual, total, net].map((n, i) => (
                      <td key={i}>{money(n)}</td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </>
  )
}

export interface HistoryPage {
  backup?: { verified: string; revision: number; failed: boolean; remote?: RemoteStatus }
  rows: Array<{
    id: number
    revision: number
    created: string
    entity: string
    operation: string
    previous: string | null
    current: string | null
  }>
}
export function History() {
  const { t } = useApp()
  const [pages, setPages] = useState([0])
  const [data, setData] = useState<HistoryPage>()
  const [error, setError] = useState(false)
  useEffect(() => {
    let active = true
    let timer: number | undefined
    const load = () =>
      api(('audit/' + pages.at(-1)) as `audit/${number}`)
        .then((result) => {
          if (!active) return
          setData(result)
          const remote = result.backup?.remote
          if (remote && ['uploading', 'waiting', 'failed'].includes(remote.state))
            timer = window.setTimeout(load, remote.state === 'uploading' ? 3000 : 30000)
        })
        .catch(() => {
          if (active) setError(true)
        })
    void load()
    return () => {
      window.clearTimeout(timer)
      active = false
    }
  }, [pages])
  if (error) return <small>{t('读取记录失败', 'History unavailable')}</small>
  if (!data) return null
  const { backup, rows } = data
  const remote = backup?.remote
  const states: Record<RemoteStatus['state'], string> = {
    configuration: t('异地备份配置有误，请检查服务器设置', 'Check remote backup configuration'),
    waiting: t('等待本地快照', 'Waiting for a verified snapshot'),
    uploading: t('正在上传加密快照', 'Uploading encrypted snapshot'),
    failed: t('上传失败，将自动重试', 'Upload failed. Retrying automatically.'),
    ok: t('已上传加密快照', 'Encrypted snapshot uploaded'),
  }
  const labels: Record<string, string> = {
    accounts: '账户',
    config: '账本',
    journal: '分录',
    rules: '分类规则',
    reconciled: '对账',
    batches: '导入',
    pairs: '转账配对',
    receipts: '凭证',
    closures: '年度关账',
    INSERT: '新增',
    UPDATE: '修改',
    DELETE: '删除',
  }
  return (
    <>
      {backup && (
        <small>
          {backup.failed
            ? t('备份失败，请检查存储与日志', 'Backup failed. Check storage and logs.')
            : backup.verified
              ? t('上次备份校验', 'Last verified backup') +
                ' · ' +
                new Date(backup.verified).toLocaleString() +
                ' · #' +
                backup.revision
              : t('等待自动备份', 'Automatic backup pending')}
        </small>
      )}
      {remote && (
        <small className={['configuration', 'failed'].includes(remote.state) ? 'danger' : ''}>
          {remote.provider === 's3' ? 'AWS S3 · ' : remote.provider === 'r2' ? 'Cloudflare R2 · ' : ''}
          {states[remote.state]}
          {remote.uploaded && (
            <>
              <br />
              {t('最近成功', 'Last success')} · {new Date(remote.uploaded).toLocaleString()} · #
              {remote.revision}
            </>
          )}
        </small>
      )}
      <details className="history">
        <summary>{t('查看操作记录', 'View history')}</summary>
        {rows.slice(0, 50).map((row) => (
          <details key={row.id}>
            <summary>
              #{row.revision} · {t(labels[row.entity], row.entity)} ·{' '}
              {t(labels[row.operation], row.operation)}
              <small>{row.created} UTC</small>
            </summary>
            {row.previous && (
              <pre>
                {t('修改前', 'Before')}
                {'\n'}
                {JSON.stringify(JSON.parse(row.previous), null, 2)}
              </pre>
            )}
            {row.current && (
              <pre>
                {t('修改后', 'After')}
                {'\n'}
                {JSON.stringify(JSON.parse(row.current), null, 2)}
              </pre>
            )}
          </details>
        ))}
        <div className="batch-controls">
          <button
            type="button"
            disabled={pages.length === 1}
            onClick={() => setPages(pages.slice(0, -1))}
          >
            {t('上一页', 'Newer')}
          </button>
          <button
            type="button"
            disabled={rows.length <= 50}
            onClick={() => setPages([...pages, rows[49].id])}
          >
            {t('下一页', 'Older')}
          </button>
        </div>
      </details>
    </>
  )
}
