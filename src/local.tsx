import { useState } from 'react'
import { type Translate, errorCode, Logo, Mark, Maker, api, errorText } from './core'
import { Languages } from 'lucide-react'
export default function Login({ t, toggle }: { t: Translate; toggle: () => void }) {
  const [error, setError] = useState(''),
    [busy, setBusy] = useState(false)
  return (
    <div className="signin split">
      <div className="cover">
        <Mark />
      </div>
      <section>
        <div className="section-title">
          <Logo />
          <button onClick={toggle}>
            <Languages size={17} />
            {t('EN', '中文')}
          </button>
        </div>
        <form
          onSubmit={async (e) => {
            e.preventDefault()
            setBusy(true)
            try {
              await api('login', Object.fromEntries(new FormData(e.currentTarget)))
              location.reload()
            } catch (err) {
              setError(errorText(errorCode(err), t))
              setBusy(false)
            }
          }}
        >
          <h2>{t('登录账本', 'Sign in')}</h2>
          <label>
            {t('用户名', 'Username')}
            <input required autoComplete="username" name="username" />
          </label>
          <label>
            {t('密码', 'Password')}
            <input required type="password" autoComplete="current-password" name="password" />
          </label>
          {error && <div className="error">{error}</div>}
          <button disabled={busy} className="primary">
            {t('登录', 'Sign in')}
          </button>
        </form>
      </section>
      <Maker t={t} />
    </div>
  )
}
