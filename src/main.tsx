import type { Book, Mode, Category } from '../shared/model.ts'
import type { Page, Filters, DialogState, Workspace, SaveAction, Translate } from './core'
import type { LucideIcon } from 'lucide-react'
import React, { useEffect, useState, useRef } from 'react'
import { createRoot } from 'react-dom/client'
import {
  LayoutDashboard,
  ArrowLeftRight,
  Landmark,
  ChartColumn,
  Settings2,
  CheckCheck,
  Upload,
  Menu,
  CalendarDays,
  Languages,
  LogOut,
  FileUp,
  ListFilter,
  BookOpen,
  ArrowRight,
  X,
  ChevronsUpDown,
} from 'lucide-react'
import { Context, Logo, Select, api, errorText, currentYear, errorCode } from './core'
import { categories } from '../shared/ledger'
import { Dashboard } from './dashboard'
import { Ledger } from './transactions'
import { Entry } from './entry'
import { Imports, Importer } from './import'
import { Accounts, AccountForm, Reconcile, Rules, Setup } from './books'
import { Reports } from './statements'
import { example } from './example'
import { endSession, watchSession, sessionSignal } from './session'
import './style.css'
const Login = import.meta.env.MODE === 'localpass' ? React.lazy(() => import('./local')) : null
const screens = {
  dashboard: Dashboard,
  transactions: Ledger,
  accounts: Accounts,
  imports: Imports,
  reconcile: Reconcile,
  reports: Reports,
  rules: Rules,
}
function Dialog({ modal }: { modal: DialogState }) {
  switch (modal.key) {
    case 'entry':
      return <Entry item={modal.item} />
    case 'account':
      return <AccountForm item={modal.item} />
    case 'setup':
      return <Setup item={modal.item} />
    case 'import':
      return <Importer item={modal.item} />
  }
}
const preview = example(currentYear)

function App() {
  const [en, setEn] = useState(localStorage.getItem('language') === 'en')
  const [real, setReal] = useState<(Book & { mode: Mode }) | null>(null),
    [issue, setIssue] = useState<string | null>(null)
  const [nav, setNav] = useState<{ page: Page; filters: Filters }>({
      page: 'dashboard',
      filters: {},
    }),
    [year, setYear] = useState(currentYear)
  const [menu, setMenu] = useState(false),
    [modal, setModal] = useState<DialogState | null>(null),
    [message, setMessage] = useState<{ text: string; error: boolean } | null>(null),
    [busy, setBusy] = useState(false)
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const menuButton = useRef<HTMLButtonElement>(null)
  const closeButton = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    if (!menu) return
    closeButton.current?.focus()
    const narrow = matchMedia('(max-width: 1060px)')
    const dismiss = () => setMenu(false)
    narrow.addEventListener('change', dismiss)
    return () => {
      narrow.removeEventListener('change', dismiss)
      menuButton.current?.focus({ preventScroll: true })
    }
  }, [menu])
  const { page, filters } = nav
  const t: Translate = (cn, english) => (en ? english : cn)
  const cat = (key: Category) => categories[key][en ? 1 : 0]
  const toggle = () => {
    localStorage.setItem('language', en ? 'zh' : 'en')
    setEn(!en)
  }
  useEffect(() => {
    document.documentElement.lang = en ? 'en' : 'zh-CN'
  }, [en])
  useEffect(() => {
    api('state')
      .then((result) => {
        setReal(result)
        if (result.entries.length && !result.entries.some((r) => r.date.startsWith(currentYear)))
          setYear(result.entries[0].date.slice(0, 4))
      })
      .catch((err) => setIssue(errorCode(err)))
  }, [])
  const [locked, setLocked] = useState(false)
  const signedIn = !!real
  useEffect(() => {
    if (!signedIn) return
    return watchSession(() => {
      setLocked(true)
      setReal(null)
      setModal(null)
      setNav({ page: 'dashboard', filters: {} })
      setMessage(null)
    })
  }, [signedIn])
  const demo = !!real && !real.name && !real.accounts.length
  const book = demo ? preview : real!
  function go(page: Page, filters: Filters = {}) {
    setMenu(false)
    setNav({ page, filters })
    window.scrollTo(0, 0)
  }
  function notify(text: string, error = false) {
    clearTimeout(timer.current)
    setMessage({ text, error })
    timer.current = setTimeout(() => setMessage(null), error ? 6000 : 2800)
  }
  const fail = (code: string) => {
    if (code === 'signin') return location.reload()
    notify(errorText(code, t), true)
  }
  const close = () => {
    setModal(null)
    setMessage(null)
  }
  const open: Workspace['open'] = (key, item) => {
    setMenu(false)
    setMessage(null)
    if (demo && (key === 'account' || key === 'import'))
      return setModal({ key: 'setup', item: { next: key } })
    if (key === 'import' && !book.accounts.length)
      return setModal({ key: 'account', item: { next: 'import' } })
    setModal({ key, item } as DialogState)
  }
  const save: SaveAction = async (action, data, success, next) => {
    if (demo && action !== 'setup') {
      open('setup')
      return
    }
    if (busy || !real) return
    setBusy(true)
    try {
      const result = await api(action, { ...data, revision: real.revision })
      if (sessionSignal.aborted) return
      setReal({ ...result, mode: real.mode })
      setModal(next ? next(result) : null)
      if (demo) {
        go('dashboard')
        setYear(currentYear)
      }
      if (!next) notify(success || t('已保存', 'Saved'))
      return result
    } catch (err) {
      fail(errorCode(err))
    } finally {
      setBusy(false)
    }
  }
  if (locked)
    return (
      <div className="signin">
        <Logo />
        <p>
          {t(
            '会话已结束或无法验证，请重新登录。',
            'Session ended or could not be verified. Sign in again.',
          )}
        </p>
        <button className="primary" onClick={() => location.reload()}>
          {t('重新登录', 'Sign in again')}
        </button>
      </div>
    )
  if (!real)
    return (
      <>
        {issue === 'signin' && Login ? (
          <React.Suspense>
            <Login t={t} toggle={toggle} />
          </React.Suspense>
        ) : (
          <div className="signin">
            <Logo />
            {issue && <p>{errorText(issue, t)}</p>}
          </div>
        )}
      </>
    )
  const firstYear = Math.min(+currentYear, ...book.accounts.map((a) => Number(a.start.slice(0, 4))))
  const years = Array.from(
    new Set([
      currentYear,
      String(+currentYear - 1),
      year,
      ...Array.from({ length: +currentYear - firstYear }, (_, i) => String(firstYear + i)),
      ...book.closed,
      ...book.accounts.map((a) => a.start.slice(0, 4)),
      ...book.entries.map((r) => r.date.slice(0, 4)),
    ]),
  )
    .sort()
    .reverse()
  const items: [Page, LucideIcon, string][] = [
    ['dashboard', LayoutDashboard, t('财务概览', 'Overview')],
    ['transactions', ArrowLeftRight, t('交易明细', 'Transactions')],
    ['imports', FileUp, t('导入记录', 'Imports')],
    ['accounts', Landmark, t('账户管理', 'Accounts')],
    ['reconcile', CheckCheck, t('月度对账', 'Reconcile')],
    ['reports', ChartColumn, t('财务报表', 'Reports')],
    ['rules', ListFilter, t('分类规则', 'Rules')],
  ]
  const pending = book.entries.filter((r) => r.category === 'pending').length
  const Screen = screens[page]
  const toast = message ? (
    <div role="status" className={'toast ' + (message.error ? 'problem' : '')}>
      {message.text}
    </div>
  ) : null
  return (
    <Context.Provider
      value={{
        en,
        t,
        cat,
        year,
        setYear,
        years,
        book,
        demo,
        mode: real.mode,
        go,
        filters,
        open,
        close,
        save,
        busy,
        fail,
        toast,
      }}
    >
      <div className={'app ' + (menu ? 'menu-open' : '')}>
        {menu && <div className="curtain" onClick={() => setMenu(false)} />}
        <aside
          id="sidebar"
          onKeyDown={(e) => {
            if (e.key === 'Escape') setMenu(false)
          }}
        >
          <div className="logo-line">
            <Logo />
            <button
              ref={closeButton}
              className="icon mobile"
              aria-label={t('关闭菜单', 'Close menu')}
              onClick={() => setMenu(false)}
            >
              <X size={18} />
            </button>
          </div>
          <button className="company" onClick={() => open('setup', demo ? { next: 'account' } : null)}>
            <span className="avatar">{book.name.slice(0, 1).toUpperCase()}</span>
            <div className="grow">
              {book.name}
              <small>{demo ? t('示例账本', 'Sample book') : 'USD'}</small>
            </div>
            <ChevronsUpDown size={16} />
          </button>
          <nav>
            {items.map(([id, Icon, label], i) => (
              <React.Fragment key={id}>
                {(i === 0 || i === 4) && (
                  <div className="nav-heading">
                    {i === 0 ? t('工作空间', 'Workspace') : t('财务管理', 'Accounting')}
                  </div>
                )}
                <button
                  aria-current={page === id ? 'page' : undefined}
                  aria-description={
                    id === 'transactions' && pending > 0
                      ? t(pending + ' 笔待分类', pending + ' uncategorized')
                      : undefined
                  }
                  onClick={() => go(id)}
                >
                  <Icon size={19} />
                  {label}
                  {id === 'transactions' && pending > 0 && <em aria-hidden="true">{pending}</em>}
                </button>
              </React.Fragment>
            ))}
          </nav>
          <div className="sidebar-bottom">
            {demo && (
              <div className="sample">
                <div>
                  <BookOpen size={17} />
                  {t('正在查看示例', 'Exploring a sample')}
                </div>
                <button className="link" onClick={() => open('setup', { next: 'account' })}>
                  {t('创建我的账本', 'Create my book')}
                  <ArrowRight size={15} />
                </button>
              </div>
            )}
            <button onClick={() => open('setup')}>
              <Settings2 size={18} />
              {t('账本设置', 'Book settings')}
            </button>
            <button onClick={toggle}>
              <Languages size={18} />
              {t('切换语言', 'Language')}
              <span className="lang">{en ? '中文' : 'EN'}</span>
            </button>
            <button
              onClick={async () => {
                if (import.meta.env.MODE === 'localpass') {
                  try {
                    await api('logout', {})
                  } catch (err) {
                    fail(errorCode(err))
                    return
                  }
                  endSession(true)
                  location.reload()
                } else {
                  endSession(true)
                  location.assign('/cdn-cgi/access/logout')
                }
              }}
            >
              <LogOut size={17} />
              {t('退出登录', 'Sign out')}
            </button>
          </div>
        </aside>
        <main inert={menu}>
          <header>
            <button
              ref={menuButton}
              className="icon mobile"
              aria-label={t('菜单', 'Menu')}
              aria-controls="sidebar"
              aria-expanded={menu}
              onClick={() => setMenu(true)}
            >
              <Menu size={21} />
            </button>
            <img className="mobile app-mark" width="28" height="28" src="/logo.svg" alt="" />
            <h1>{items.find((i) => i[0] === page)![2]}</h1>
            <div className="actions">
              {['dashboard', 'reports'].includes(page) && (
                <Select
                  icon={CalendarDays}
                  value={year}
                  onChange={(e) => setYear(e.target.value)}
                  aria-label={t('年份', 'Year')}
                >
                  {years.map((y) => (
                    <option key={y} value={y}>
                      {en ? y : y + ' 年'}
                    </option>
                  ))}
                </Select>
              )}
              {page !== 'reports' && (
                <button className="primary" onClick={() => open('import')}>
                  <Upload size={17} />
                  {t('导入 CSV', 'Import CSV')}
                </button>
              )}
            </div>
          </header>
          {demo && (
            <button className="mobile sample-link" onClick={() => open('setup', { next: 'account' })}>
              <BookOpen size={16} />
              {t('示例账本', 'Sample book')}
              <span>{t('创建我的账本', 'Create my book')}</span>
              <ArrowRight size={15} />
            </button>
          )}
          <Screen key={page + JSON.stringify(filters)} />
        </main>
        {modal ? <Dialog modal={modal} /> : toast}
      </div>
    </Context.Provider>
  )
}
createRoot(document.querySelector('#root')!).render(<App />)
