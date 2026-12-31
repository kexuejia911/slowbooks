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
      const csv = new TextDecoder(enc).decode(await f.arrayBuffer())
      const data = await api('preview', { csv, account: acc, mapping, revision: book.revision })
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
    const ok = await save(
      'import',
      { account, csv: result.csv, filename: file.name, mapping: m, overrides },
      t('已导入 ' + fresh.length + ' 笔交易', fresh.length + ' transactions imported'),
    )
    if (ok) {
      const year = fresh
        .map((r) => r.date.slice(0, 4))
        .sort()
        .at(-1)
      if (year) setYear(year)
      go('transactions', { account })
    }
  }
  const fields = {
    date: t('日期', 'Date'),
    description: t('交易描述', 'Description'),
    amount: t('金额', 'Amount'),
    columns: t('列数与表头不同', 'Column count mismatch'),
    beforeStart: t('早于期初日期', 'Before opening date'),
    locked: t('已对账或已关账', 'Closed period'),
    conflict: t('相同编号的内容不一致', 'Conflicting transaction ID'),
  }
  return (
    <Modal title={t('导入 CSV', 'Import CSV')} wide={!!result}>
      <form onSubmit={submit}>
        <div className="inline">
          <label className="grow">
            {t('导入账户', 'Destination account')}
            <AccountSelect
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
              : t('第一行为表头 · 上限 5 MB', 'Headers in first row · Up to 5 MB')}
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
                  inspect(file, account, null, e.target.value)
                }}
              >
                {['utf-8', 'gb18030', 'windows-1252'].map((v) => (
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
            <div className="inline">
              {config('mode', t('金额方向', 'Amount convention'), {
                normal: t('支出为负数', 'Negative purchases'),
                reverse: t('支出为正数', 'Positive purchases'),
                split: t('借贷分列', 'Debit / credit columns'),
              })}
              <button type="button" onClick={() => setAdvanced(!advanced)}>
                {advanced ? t('收起列设置', 'Hide columns') : t('调整列和编码', 'Columns & encoding')}
              </button>
            </div>
            {(advanced || result.incomplete) && (
              <div className="mapping">
                {config('date', fields.date)}
                {config('description', fields.description)}
                {config('format', t('日期顺序', 'Date order'), { mdy: 'MM/DD/YYYY', dmy: 'DD/MM/YYYY' })}

                {m!.mode === 'split' ? (
                  <>
                    {config('debit', t('支出列', 'Debit'))}
                    {config('credit', t('收入列', 'Credit'))}
                  </>
                ) : (
                  config('amount', fields.amount)
                )}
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
                            <div className="wrap">{r.description}</div>
                          </td>
                          <td className={amountClass(r.amount)}>{money(r.amount, true)}</td>
                          <td>
                            {r.duplicate ? (
                              t('已跳过', 'Skipped')
                            ) : (
                              <CategorySelect
                                value={overrides[r.line] || r.category}
                                onChange={(e) =>
                                  setOverrides({ ...overrides, [r.line]: e.target.value as Category })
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
              <Save disabled={!fresh.length || !!result.errors.length || busy}>
                {t('确认导入', 'Confirm import')} ({fresh.length})
              </Save>
            </footer>
          </>
        )}
      </form>
    </Modal>
  )
}
