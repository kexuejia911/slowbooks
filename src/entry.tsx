import React, { useState } from 'react'
import { Trash2 } from 'lucide-react'
import type { Category, Entry as Transaction, EditEntry } from '../shared/model.ts'
import { compatible } from '../shared/review.ts'
import { cents, decimal, splitCategories } from '../shared/ledger.ts'
import { useApp, money, today, AccountSelect, CategorySelect, Save, Modal } from './core'

type DraftPart = { category: Category; value: string }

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
  const [parts, setParts] = useState<DraftPart[]>(
    item?.parts?.map((p) => ({ category: p.category, value: decimal(p.amount) })) ?? [],
  )
  const updatePart = (index: number, patch: Partial<DraftPart>) =>
    setParts(parts.map((p, i) => (i === index ? { ...p, ...patch } : p)))
  const value = cents(amount) ?? 0
  const allocations = parts.map((p) => ({ category: p.category, amount: cents(p.value) ?? 0 }))
  const remainder = value - allocations.reduce((n, p) => n + p.amount, 0)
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
    if (!value) return fail('amount')
    if (parts.length && (remainder || allocations.some((p) => !p.amount))) return fail('split')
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
      parts: parts.length ? allocations : undefined,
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
            <label>
              {t('分类', 'Category')}
              {parts.length ? (
                <button
                  type="button"
                  onClick={() => {
                    setParts([])
                    setRow({ ...row, category: parts[0].category })
                  }}
                >
                  {t('取消拆分', 'Remove split')}
                </button>
              ) : (
                <CategorySelect {...bind('category')} disabled={demo} />
              )}
            </label>
          </div>
          {!demo && !parts.length && (!depreciate || row.category !== 'equipment') && (
            <button
              type="button"
              className="link"
              onClick={() => {
                const positive = value > 0
                setParts([
                  {
                    category: splitCategories.includes(row.category)
                      ? row.category
                      : positive
                        ? 'sales'
                        : 'other',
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
                    onChange={(e) => updatePart(i, { category: e.target.value as Category })}
                  />
                  <input
                    aria-label={t('拆分金额 ', 'Amount ') + (i + 1)}
                    required
                    value={p.value}
                    onChange={(e) => updatePart(i, { value: e.target.value })}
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
                    updatePart(parts.length - 1, {
                      value: decimal(allocations.at(-1)!.amount + remainder),
                    })
                  }
                >
                  {t('补齐差额', 'Fill difference')} {money(remainder)}
                </button>
              </div>
            </div>
          )}
          {row.category === 'equipment' && !parts.length && value < 0 && (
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
