// [中文, English, profit-and-loss group]. Amounts are always signed integer cents.
export const categories = {
  pending: ['待分类', 'Uncategorized', 'pending'],
  sales: ['销售与服务', 'Sales & services', 'income'],
  interest: ['利息收入', 'Interest earned', 'income'],
  otherIn: ['其他收入', 'Other income', 'income'],
  software: ['软件订阅', 'Software', 'expense'],
  ads: ['广告营销', 'Advertising', 'expense'],
  supplies: ['办公用品', 'Office supplies', 'expense'],
  travel: ['差旅交通', 'Travel', 'expense'],
  meals: ['商务餐饮', 'Meals', 'expense'],
  fees: ['银行与手续费', 'Bank fees', 'expense'],
  rent: ['租金', 'Rent', 'expense'],
  utilities: ['水电与通信', 'Utilities', 'expense'],
  insurance: ['保险', 'Insurance', 'expense'],
  professional: ['专业服务', 'Professional services', 'expense'],
  cost: ['销售成本', 'Cost of sales', 'expense'],
  contractor: ['外包劳务', 'Contractors', 'expense'],
  other: ['其他支出', 'Other expenses', 'expense'],
  transfer: ['转账与信用卡还款', 'Transfer / card payment', 'excluded'],
  owner: ['业主投入与提款', 'Owner contribution / draw', 'excluded'],
  personal: ['个人消费', 'Personal', 'excluded'],
  asset: ['资产与贷款本金', 'Assets / loan principal', 'excluded'],
}
export const validDate = (s) =>
  typeof s === 'string' &&
  /^\d{4}-\d\d-\d\d$/.test(s) &&
  Number.isFinite(Date.parse(s)) &&
  new Date(s).toISOString().startsWith(s) &&
  s >= '1900' &&
  s < '2200'
export function cents(input) {
  let value = String(input ?? '')
    .trim()
    .replace(/−/g, '-')
  if (/^\(.*\)$/.test(value)) value = '-' + value.slice(1, -1).trim()
  const match = /^([+-]?)\s*\$?\s*(\d{1,3}(?:,\d{3})+|\d+|(?=\.\d))(?:\.(\d{1,2}))?$/.exec(value)
  if (!match) return null
  const n = Number(match[2].replaceAll(',', '')) * 100 + Number((match[3] || '').padEnd(2, '0'))
  return n <= 999999999999 ? n * (match[1] === '-' ? -1 : 1) : null
}
export function totals(rows) {
  let income = 0,
    expense = 0,
    pending = 0,
    excluded = 0
  const groups = {}
  for (const { category, amount } of rows) {
    const group = categories[category][2]
    groups[category] = (groups[category] || 0) + amount
    if (group === 'income') income += amount
    if (group === 'expense') expense -= amount
    if (group === 'pending') pending++
    if (group === 'excluded') excluded += amount
  }
  return { income, expense, profit: income - expense, pending, excluded, groups }
}
export function balance(account, rows, month) {
  const factor = account.type === 'credit' ? -1 : 1
  let opening = account.opening,
    change = 0
  for (const row of rows) {
    if (row.account !== account.id) continue
    const when = row.date.slice(0, 7)
    if (when < month) opening += row.amount
    if (when === month) change += row.amount
  }
  return { opening: opening * factor, change: change * factor, closing: (opening + change) * factor }
}
