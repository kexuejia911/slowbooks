// No ledger data or credentials are shared between tabs.
const session = new AbortController()
const marker = 'slowbooks-signout'
const initialMarker = typeof window === 'undefined' ? null : localStorage.getItem(marker)
export const sessionSignal = session.signal

export function endSession(notify = false) {
  if (sessionSignal.aborted) return
  session.abort()
  if (notify) {
    try {
      localStorage.setItem(marker, crypto.getRandomValues(new Uint32Array(4)).join('-'))
    } catch {
      // A full storage quota must not interrupt the sign-out redirect.
      if (typeof BroadcastChannel !== 'undefined') {
        const channel = new BroadcastChannel(marker)
        channel.postMessage('logout')
        channel.close()
      }
    }
  }
}

export async function requireSession(revision?: number) {
  sessionSignal.throwIfAborted()
  const response = await fetch('/api/session', { cache: 'no-store', signal: sessionSignal })
  if (!response.ok || !response.headers.get('content-type')?.startsWith('application/json')) {
    if (response.status === 401 || response.status === 403 || response.redirected || response.ok)
      endSession()
    throw Error('network')
  }
  const result = await response.json()
  sessionSignal.throwIfAborted()
  if (!Number.isSafeInteger(result.revision)) throw Error('network')
  if (revision !== undefined && result.revision !== revision) throw Error('stale')
}

export function watchSession(locked: () => void) {
  if (sessionSignal.aborted || localStorage.getItem(marker) !== initialMarker) {
    endSession()
    locked()
    return
  }
  const channel = typeof BroadcastChannel === 'undefined' ? null : new BroadcastChannel(marker)
  if (channel) channel.onmessage = () => endSession()
  const changed = (event: StorageEvent) => {
    if (event.key === marker) endSession()
  }
  let generation = 0
  const check = async () => {
    if (sessionSignal.aborted || document.hidden) return
    if (localStorage.getItem(marker) !== initialMarker) return endSession()
    const token = ++generation
    try {
      await requireSession()
      if (token === generation && !document.hidden)
        document.documentElement.classList.remove('checking-session')
    } catch {
      if (token === generation) endSession()
    }
  }
  const hide = () => {
    generation++
    document.documentElement.classList.add('checking-session')
  }
  const visible = () => (document.hidden ? hide() : void check())
  const restored = (event: PageTransitionEvent) => {
    if (event.persisted) void check()
  }
  sessionSignal.addEventListener('abort', locked)
  window.addEventListener('storage', changed)
  window.addEventListener('pagehide', hide)
  window.addEventListener('pageshow', restored)
  document.addEventListener('visibilitychange', visible)
  const timer = window.setInterval(check, 30000)
  if (document.hidden) hide()
  return () => {
    channel?.close()
    clearInterval(timer)
    sessionSignal.removeEventListener('abort', locked)
    window.removeEventListener('storage', changed)
    window.removeEventListener('pagehide', hide)
    window.removeEventListener('pageshow', restored)
    document.removeEventListener('visibilitychange', visible)
    document.documentElement.classList.remove('checking-session')
  }
}
