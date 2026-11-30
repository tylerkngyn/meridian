import { useState, type FormEvent } from 'react'
import { useAuth } from '../hooks/useAuth'

export function AuthPanel() {
  const { user, loading, isConfigured, isGuest, signIn, signUp, signInAsGuest, signOut } =
    useAuth()
  const [open, setOpen] = useState(false)
  const [mode, setMode] = useState<'signin' | 'signup'>('signin')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState<string | null>(null)

  if (loading) {
    return <div className="text-sm text-[var(--ink-muted)]">Checking session…</div>
  }

  const label = !user
    ? 'Sign in'
    : isGuest
      ? 'Guest'
      : (user.email ?? 'Account')

  async function onSubmit(e: FormEvent) {
    e.preventDefault()
    setBusy(true)
    setError(null)
    setNotice(null)
    try {
      const err = mode === 'signin' ? await signIn(email, password) : await signUp(email, password)
      if (err) {
        setError(err)
        return
      }
      setPassword('')
      if (mode === 'signup') {
        setNotice('Account created. Check your email for a confirmation link if sign-in is not yet available.')
      } else {
        setOpen(false)
        setEmail('')
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Authentication failed. Please try again.')
    } finally {
      setBusy(false)
    }
  }

  async function logOut() {
    setBusy(true)
    setError(null)
    setNotice(null)
    try {
      const err = await signOut()
      if (err) setError(err)
      else setOpen(false)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Sign-out failed. Please try again.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="relative">
      <button
        type="button"
        className="auth-chip"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
      >
        {label}
      </button>

      {open && (
        <div className="auth-popover absolute right-0 z-30 mt-2 w-72 p-4 text-left">
          {user && !isGuest ? (
            <div className="space-y-3">
              <p className="text-sm text-[var(--ink)]">Signed in as {user.email}</p>
              <button type="button" className="btn-secondary w-full" disabled={busy} onClick={() => void logOut()}>
                Log out
              </button>
            </div>
          ) : (
            <>
              {!isConfigured && (
                <p className="mb-3 text-xs leading-relaxed text-[var(--ink-muted)]">
                  Guest progress is saved in this browser.
                </p>
              )}
              <div className="mb-3 flex gap-2 text-sm">
                <button
                  type="button"
                  className={mode === 'signin' ? 'tab-active' : 'tab'}
                  onClick={() => setMode('signin')}
                >
                  Log in
                </button>
                <button
                  type="button"
                  className={mode === 'signup' ? 'tab-active' : 'tab'}
                  onClick={() => setMode('signup')}
                >
                  Sign up
                </button>
              </div>
              <form className="space-y-2" onSubmit={onSubmit}>
                <input
                  className="field"
                  aria-label="Email"
                  autoComplete="email"
                  type="email"
                  required
                  placeholder="Email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                />
                <input
                  className="field"
                  aria-label="Password"
                  autoComplete={mode === 'signin' ? 'current-password' : 'new-password'}
                  type="password"
                  required
                  minLength={6}
                  placeholder="Password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                />
                <button type="submit" className="btn-primary w-full" disabled={busy}>
                  {busy ? 'Please wait…' : mode === 'signin' ? 'Log in' : 'Create account'}
                </button>
              </form>
              <button
                type="button"
                className="btn-ghost mt-3 w-full"
                disabled={busy}
                onClick={() => {
                  setError(null)
                  setNotice(null)
                  setBusy(true)
                  void signInAsGuest().then((err) => {
                    if (err) setError(err)
                    else setOpen(false)
                  }).catch((err: unknown) => {
                    setError(err instanceof Error ? err.message : 'Guest sign-in failed.')
                  }).finally(() => setBusy(false))
                }}
              >
                Continue as guest
              </button>
            </>
          )}
          {error && <p className="mt-2 text-xs text-[#b33a2b]" role="alert">{error}</p>}
          {notice && <p className="mt-2 text-xs" role="status">{notice}</p>}
        </div>
      )}
    </div>
  )
}
