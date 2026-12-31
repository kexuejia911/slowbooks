import type { Account, Preview, Mapping, Category } from '../shared/model.ts'
import { errorCode } from './core'
import React, { useState, useRef } from 'react'
import { FileUp, FileSpreadsheet, Plus, Undo2, Upload } from 'lucide-react'
import {
  useApp,
  money,
  Modal,
  AccountSelect,
  CategorySelect,
  Select,
  Save,
  Pages,
  Empty,
  amountClass,
  api,
  errorText,
} from './core'

export function Imports() {
  const { book, save, t, open, demo } = useApp()
  return (
    <>
      <section className="drop" onClick={() => open('import')}>
        <FileUp size={34} />
        <h2>{t('导入银行或信用卡流水', 'Import bank or credit card activity')}</h2>
        <p>
          {t(
            '每个文件对应一个账户。先预览，再确认入账。',
            'One account per CSV. Preview before posting.',
          )}
        </p>
        <button className="primary">
          <Upload size={16} />
          {t('导入 CSV', 'Import CSV')}
        </button>
      </section>
      <section>
        <div className="section-title">
          <h2>{t('导入记录', 'Import history')}</h2>
        </div>
        {!book.batches.length ? (
          <Empty>{t('暂无导入记录', 'No imports yet')}</Empty>
        ) : (
          book.batches.map((b) => (
            <div key={b.id} className="list-item">
              <i className="tile income">
                <FileSpreadsheet size={18} />
              </i>
              <div className="grow">
                {b.filename}
                <small>
                  {book.accounts.find((a) => a.id === b.account)!.name} ·{' '}
                  {new Date(b.created).toLocaleString()} · {b.count} {t('笔', 'rows')}
                </small>
              </div>
              <button
                disabled={demo}
                onClick={() =>
                  confirm(
                    t(
                      '撤销整批导入？关联备注、拆分、资产计划及凭证也会删除。',
                      'Undo this import and delete its notes, splits, asset schedules and receipts?',
                    ),
                  ) && save('undo', { id: b.id })
                }
              >
                <Undo2 size={15} />
                {t('撤销', 'Undo')}
              </button>
            </div>
          ))
        )}
      </section>
    </>
  )
}
export function Importer({ item }: { item?: Account }) {
  const { t, book, save, open, go, setYear, busy } = useApp()
  const [account, setAccount] = useState(item?.id || book.accounts.at(-1)!.id)
  const [file, setFile] = useState<File | null>(null),
    [result, setResult] = useState<(Preview & { csv: string }) | null>(null),
    [page, setPage] = useState(0),
    [overrides, setOverrides] = useState<Record<number, Category>>({}),
    [error, setError] = useState(''),
    [loading, setLoading] = useState(false),
    [encoding, setEncoding] = useState('utf-8')
  const ref = useRef<HTMLInputElement>(null),
    request = useRef(0)
  const [advanced, setAdvanced] = useState(false)
  async function inspect(
    f: File | null | undefined,
    acc: number,
    mapping?: Mapping | null,
    enc = encoding,
    sourceAccount = f === file ? result?.sourceAccount : undefined,
    revision = book.revision,
  ) {
    const token = ++request.current
    setError('')
    setFile(f ?? null)
    setResult(null)
    setPage(0)
    setOverrides({})
    setLoading(false)
    if (!f) return
    if (f.size > 5000000) return setError(errorText('size', t))
    setLoading(true)
    try {
      const bytes = new Uint8Array(await f.arrayBuffer())
      const charset =
        enc === 'utf-8' && bytes[0] === 255 && bytes[1] === 254
          ? 'utf-16le'
          : enc === 'utf-8' && bytes[0] === 254 && bytes[1] === 255
            ? 'utf-16be'
            : enc
      const csv = new TextDecoder(charset).decode(bytes)
      const data = await api('preview', {
        csv,
        account: acc,
        mapping,
        revision,
        sourceAccount: sourceAccount || undefined,
      })
      if (request.current === token) setResult({ ...data, csv })
    } catch (err) {
      if (request.current === token) setError(errorText(errorCode(err), t))
    } finally {
      if (request.current === token) setLoading(false)
    }
  }
  const m = result?.mapping,
    rows = result?.rows || [],
    fresh = rows.filter((r) => !r.duplicate)
  const config = (key: keyof Mapping, label: string, options?: Record<string, string>) => (
    <label>
      {label}
      <Select
        value={m![key]}
        onChange={(e) =>
          inspect(file, account, { ...m!, [key]: options ? e.target.value : Number(e.target.value) })
        }
      >
        {options ? (
          Object.entries(options).map(([v, k]) => (
            <option key={v} value={v}>
              {k}
            </option>
          ))
        ) : (
          <>
            <option value={-1}>—</option>
            {result!.headers.map((h, i) => (
              <option key={i} value={i}>
                {i + 1}. {h}
              </option>
            ))}
          </>
        )}
      </Select>
    </label>
  )
  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!result || !file || !fresh.length) return
    const remaining = result.sourceAccounts.filter(
      (name) => name !== result.sourceAccount && !result.routed?.some((r) => r.source === name),
    )
    const nextAccount = remaining.length
      ? book.accounts.find((a) => a.id !== account && !result.routed?.some((r) => r.account === a.id))
      : undefined
    const ok = await save(
      'import',
      {
        account,
        csv: result.csv,
        filename: file.name,
        mapping: m,
        overrides,
        sourceAccount: result.sourceAccount,
      },
      t('已导入 ' + fresh.length + ' 笔交易', fresh.length + ' transactions imported'),
      nextAccount ? () => ({ key: 'import', item: nextAccount }) : null,
    )
    if (ok) {
      const year = fresh
        .map((r) => r.date.slice(0, 4))
        .sort()
        .at(-1)
      if (year) setYear(year)
      if (nextAccount) {
        setAccount(nextAccount.id)
        await inspect(
          file,
          nextAccount.id,
          null,
          encoding,
          remaining.length === 1 ? remaining[0] : '',
          ok.revision,
        )
      } else go('transactions', { account })
    }
  }
  const fields = {
    direction: t('无法确定借贷方向，请核对类型和金额', 'Check debit/credit direction and amount'),
    currency: t('入账币种不是美元', 'Non-USD account currency'),
    sourceAccount: t('缺少来源账户', 'Missing source account'),
    note: t('备注超过 500 字符', 'Note exceeds 500 characters'),
    status: t('交易状态不明确，请核对原始流水', 'Unrecognized status. Check the original transaction.'),
    totals: t('流水合计与银行摘要不符', 'Transactions do not match statement totals'),
    date: t('日期', 'Date'),
    description: t('交易描述', 'Description'),
    amount: t('金额', 'Amount'),
    columns: t('列数与表头不同', 'Column count mismatch'),
    beforeStart: t('早于期初日期', 'Before opening date'),
    locked: t('已对账或已关账', 'Closed period'),
    conflict: t('相同编号的内容不一致', 'Conflicting transaction ID'),
  }
  const skipLabels = {
    summary: t('文件摘要', 'Summary'),
    balance: t('余额行', 'Balance'),
    repeat: t('重复表头', 'Repeated header'),
    pending: t('待处理，入账后再导入', 'Pending, import once posted'),
    failed: t('失败或已取消', 'Failed or canceled'),
  }
  const needsSource = result && result.sourceAccounts.length > 1 && !result.sourceAccount
  return (
    <Modal title={t('导入 CSV', 'Import CSV')} wide={!!result}>
      <form onSubmit={submit}>
        <div className="inline">
          <label className="grow">
            {t('导入账户', 'Destination account')}
            <AccountSelect
              aria-label={t('导入账户', 'Destination account')}
              value={account}
              onChange={(e) => {
                const id = Number(e.target.value)
                setAccount(id)
                inspect(file, id)
              }}
            />
          </label>
          <button type="button" onClick={() => open('account', { next: 'import' })}>
            <Plus size={15} />
            {t('新账户', 'New account')}
          </button>
        </div>
        <input
          hidden
          type="file"
          accept=".csv,.txt,text/csv"
          ref={ref}
          onChange={(e) => inspect(e.target.files?.[0], account)}
        />
        <button
          className={'drop ' + (file ? 'compact' : '')}
          type="button"
          onDragOver={(e) => e.preventDefault()}
          onDrop={(e) => {
            e.preventDefault()
            inspect(e.dataTransfer.files[0], account)
          }}
          onClick={() => ref.current?.click()}
        >
          <FileUp size={file ? 19 : 30} />
          {file ? file.name : t('选择文件或将 CSV 拖到这里', 'Choose or drop a CSV here')}
          <small>
            {file
              ? t('更换文件', 'Replace')
              : t('自动识别银行格式 · 上限 5 MB', 'Auto-detect bank format · Up to 5 MB')}
          </small>
        </button>
        {file && (!result || advanced || result.incomplete) && (
          <div className="inline">
            <label>
              {t('编码', 'Encoding')}
              <Select
                value={encoding}
                onChange={(e) => {
                  setEncoding(e.target.value)
                  inspect(file, account, null, e.target.value, '')
                }}
              >
                {['utf-8', 'gb18030', 'windows-1252', 'utf-16le', 'utf-16be'].map((v) => (
                  <option key={v}>{v}</option>
                ))}
              </Select>
            </label>
            {loading && <small>{t('解析中…', 'Reading…')}</small>}
          </div>
        )}
        {error && <div className="error">{error}</div>}
        {result && (
          <>
            {(result.institution || result.headerless || result.sourceAccounts.length > 0) && (
              <div className="bank-profile">
                <div>
                  <strong>{result.institution || t('自定义 CSV', 'Custom CSV')}</strong>
                  {result.headerless && (
                    <small>
                      {t('没有表头，首行作为交易保留', 'No header. First row kept as data.')}
                    </small>
                  )}
                  {!needsSource && m!.date >= 0 && (
                    <small>
                      {t('入账日期列', 'Date column')} · {result.headers[m!.date]}
                    </small>
                  )}
                </div>
                {result.sourceAccounts.length === 1 && (
                  <span>
                    {t('来源', 'Source')} · {result.sourceAccount}
                  </span>
                )}
                {result.sourceAccounts.length > 1 && (
                  <label>
                    {t('选择文件中的来源账户', 'Source account in file')}
                    <Select
                      value={result.sourceAccount || ''}
                      onChange={(e) => inspect(file, account, null, encoding, e.target.value)}
                    >
                      <option value="">{t('选择来源账户', 'Select source account')}</option>
                      {result.sourceAccounts.map((name) => (
                        <option key={name} value={name}>
                          {result.routed?.some((r) => r.source === name) ? '✓ ' : ''}
                          {name}
                        </option>
                      ))}
                    </Select>
                  </label>
                )}
              </div>
            )}
            {result.sourceAccounts.length > 1 && (
              <small>
                {t(
                  '此文件包含多个账户，请逐个核对来源和目标。每次只导入所选账户。',
                  'Match each source to its destination. Each confirmation posts one account.',
                )}
                {result.routed?.map((r) => (
                  <span key={r.source}>
                    <br />✓ {r.source} → {book.accounts.find((a) => a.id === r.account)?.name}
                  </span>
                ))}
              </small>
            )}
            {result.routeConflict && (
              <div className="error">
                {t(
                  '该来源或文件已导入其他账户，或目标已用于此文件的其他来源。请核对账户。',
                  'This source, file or destination conflicts with a previous import. Check both accounts.',
                )}
              </div>
            )}
            {!needsSource && (
              <>
                <div className="inline">
                  {config('mode', t('金额方向', 'Amount convention'), {
                    normal: t('支出为负数', 'Negative purchases'),
                    reverse: t('支出为正数', 'Positive purchases'),
                    split: t('借贷分列', 'Debit / credit columns'),
                    direction: t('按交易类型区分收支', 'Debit / credit by type'),
                  })}
                  <button type="button" onClick={() => setAdvanced(!advanced)}>
                    {advanced
                      ? t('收起列设置', 'Hide columns')
                      : t('调整列和编码', 'Columns & encoding')}
                  </button>
                </div>
                {(advanced || result.incomplete) && (
                  <div className="mapping">
                    {config('date', fields.date)}
                    {config('description', fields.description)}
                    {config('format', t('日期顺序', 'Date order'), {
                      mdy: 'MM/DD/YYYY',
                      dmy: 'DD/MM/YYYY',
                    })}

                    {m!.mode === 'split' ? (
                      <>
                        {config('debit', t('支出列', 'Debit'))}
                        {config('credit', t('收入列', 'Credit'))}
                      </>
                    ) : (
                      config('amount', fields.amount)
                    )}
                    {m!.mode === 'direction' && config('direction', t('收支方向列', 'Direction column'))}
                    {config('id', t('交易编号（可选）', 'Transaction ID (optional)'))}
                    {config('category', t('银行分类（可选）', 'Bank category (optional)'))}
                  </div>
                )}
                <small>
                  {t(
                    '年在前的日期自动识别。请核对预览中消费为负，还款入卡为正。',
                    'Year-first dates are automatic. Check that purchases are negative and card payments received are positive.',
                  )}
                </small>
                {result.skipped.length > 0 && (
                  <details className="skipped">
                    <summary>
                      {t(
                        '另跳过 ' + result.skipped.length + ' 行，查看原因',
                        result.skipped.length +
                          (result.skipped.length === 1 ? ' row' : ' rows') +
                          ' skipped · Show reasons',
                      )}
                    </summary>
                    <div className="problems">
                      {result.skipped.map((s) => (
                        <div key={s.line}>
                          #{s.line} · {skipLabels[s.reason]}
                        </div>
                      ))}
                    </div>
                  </details>
                )}
                {rows.some((r) => r.matchedByContent) && (
                  <div className="warn">
                    {t(
                      '部分交易缺少编号。请核对标有“按内容匹配”的行，系统已按日期、描述和金额跳过这些行。如属新交易，请手动补录。',
                      'Some IDs are missing. Review rows marked “Matched by content”. They were skipped based on date, description and amount. Enter distinct transactions manually.',
                    )}
                  </div>
                )}
                {result.incomplete && (
                  <div className="warn">
                    {t(
                      '请为日期、描述和金额选择不同的列。',
                      'Map distinct date, description and amount columns.',
                    )}
                  </div>
                )}
                {!!result.errors.length && (
                  <div className="error">
                    {t(
                      '请先修正以下记录，尚未写入任何交易。',
                      'Fix these rows before import. Nothing has been posted.',
                    )}
                    <div className="problems">
                      {result.errors.map((e) => (
                        <div key={e.line}>
                          #{e.line} · {fields[e.error]}
                        </div>
                      ))}
                    </div>
                  </div>
                )}
                {rows.length > 0 && (
                  <>
                    <div className="summary">
                      {fresh.length} {t('笔新交易', 'new')} · {rows.length - fresh.length}{' '}
                      {t('笔重复将跳过', 'duplicates skipped')} · {t('净变动', 'Net change')}{' '}
                      {money(
                        fresh.reduce((n, r) => n + r.amount, 0),
                        true,
                      )}
                    </div>
                    <div className="table-wrap preview">
                      <table>
                        <thead>
                          <tr>
                            <th>{fields.date}</th>
                            <th>{fields.description}</th>
                            <th>{fields.amount}</th>
                            <th>{t('分类', 'Category')}</th>
                          </tr>
                        </thead>
                        <tbody>
                          {rows.slice(page * 15, page * 15 + 15).map((r) => (
                            <tr key={r.line}>
                              <td>{r.date}</td>
                              <td>
                                <div className="wrap">
                                  {r.description}
                                  {r.note && <small>{r.note}</small>}
                                </div>
                              </td>
                              <td className={amountClass(r.amount)}>{money(r.amount, true)}</td>
                              <td>
                                {r.duplicate ? (
                                  r.matchedByContent ? (
                                    t('按内容匹配', 'Matched by content') + ' #' + r.line
                                  ) : (
                                    t('已跳过', 'Skipped')
                                  )
                                ) : (
                                  <CategorySelect
                                    value={overrides[r.line] || r.category}
                                    onChange={(e) =>
                                      setOverrides({
                                        ...overrides,
                                        [r.line]: e.target.value as Category,
                                      })
                                    }
                                  />
                                )}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                    <Pages count={rows.length} page={page} setPage={setPage} limit={15} />
                  </>
                )}
                <footer>
                  <Save
                    disabled={result.routeConflict || !fresh.length || !!result.errors.length || busy}
                  >
                    {t('确认导入', 'Confirm import')} ({fresh.length})
                  </Save>
                </footer>
              </>
            )}
          </>
        )}
      </form>
    </Modal>
  )
}
