import { useEffect, useState, type FormEvent, type ReactNode } from 'react'
import { Navigate, useLocation, useNavigate } from 'react-router-dom'
import { Button } from '../components/atoms/Button'
import { Icon } from '../components/atoms/Icon'
import { Input } from '../components/atoms/Input'
import { Spinner } from '../components/atoms/Spinner'
import { LoginTemplate } from '../components/templates/LoginTemplate'
import { useAuth } from '../state/AuthContext'
import { startSsoLogin } from '../lib/api'
import { resolveEmployeeHome } from '../lib/managerHome'
import type { AuthRole } from '../lib/authUsers'
import type { AuthResult } from '../lib/authUsers'

export const ROLE_HOME: Record<AuthRole, string> = {
  admin: '/review-status',
  master_admin: '/review-status',
  employee: '/dashboard',
}

const SESSION_EXPIRED_NOTICE =
  'Your session has expired. Sign in again to continue — unsaved review changes will be restored.'

const RESET_NOT_WIRED =
  'Password reset is not available in this release — contact an administrator.'

function guardedFrom(locationState: unknown): string | null {
  if (typeof locationState !== 'object' || locationState === null || !('from' in locationState)) {
    return null
  }
  const from = (locationState as { from: unknown }).from
  if (typeof from !== 'object' || from === null) return null
  const pathname = (from as { pathname?: unknown }).pathname
  if (typeof pathname !== 'string' || !pathname.startsWith('/')) return null
  return pathname
}

/** The signed-in arrival redirect: an explicit guarded destination wins;
    otherwise the employee landing is awaited (an open-window manager goes to
    the team board), while the console personas go straight to their home. */
export function LandingRedirect({ role, from }: { role: AuthRole; from: string | null }): ReactNode {
  const [home, setHome] = useState<string | null>(
    from ?? (role === 'employee' ? null : ROLE_HOME[role]),
  )
  useEffect(() => {
    if (home !== null) return
    let cancelled = false
    void resolveEmployeeHome().then((resolved) => {
      if (!cancelled) setHome(resolved)
    })
    return () => {
      cancelled = true
    }
  }, [home])
  if (home === null) {
    return (
      <div className="app-boot" role="status" aria-label="Restoring your session">
        <Spinner tone="teal" size={24} />
      </div>
    )
  }
  return <Navigate to={home} replace />
}

export function LoginPage() {
  const { session, sessionExpired, signIn } = useAuth()
  const navigate = useNavigate()
  const location = useLocation()
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [showPassword, setShowPassword] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [manualOpen, setManualOpen] = useState(false)

  function handleSubmit(event: FormEvent<HTMLFormElement>): void {
    event.preventDefault()
    setError(null)
    setBusy(true)
    void signIn(email, password).then(async (result: AuthResult) => {
      if (!result.ok) {
        setBusy(false)
        setError(result.error)
        return
      }
      const from = guardedFrom(location.state)
      if (from !== null) {
        navigate(from, { replace: true })
        return
      }
      if (result.account.role === 'employee') {
        navigate(await resolveEmployeeHome(), { replace: true })
        return
      }
      navigate(ROLE_HOME[result.account.role], { replace: true })
    })
  }

  if (session !== null) {
    return <LandingRedirect role={session.role} from={guardedFrom(location.state)} />
  }

  return (
    <LoginTemplate>
      <div className="login__form-stack">
        <h1 className="login__heading">Welcome</h1>
        <p className="login__lead">Sign in to your performance review account.</p>

        {sessionExpired ? <AlertBanner message={SESSION_EXPIRED_NOTICE} /> : null}

        <button type="button" className="login__sso-btn" onClick={startSsoLogin}>
          <MicrosoftLogo />
          Sign in with Emids SSO
        </button>

        <button
          type="button"
          className="login__divider login__divider--toggle"
          aria-expanded={manualOpen}
          aria-controls="login-manual-form"
          onClick={() => setManualOpen((current) => !current)}
        >
          <span>or sign in with username</span>
          <Icon name={manualOpen ? 'chevron-up' : 'chevron-down'} size={14} />
        </button>

        {manualOpen ? (
        <form id="login-manual-form" onSubmit={handleSubmit} noValidate>
          <div className="field">
            <label className="field__label" htmlFor="login-email">
              Username
            </label>
            <div className="icon-control">
              <span className="icon-control__lead" aria-hidden="true">
                <Icon name="mail" size={16} />
              </span>
              <Input
                id="login-email"
                type="email"
                autoComplete="username"
                placeholder="firstname.lastname@emids.com"
                value={email}
                onChange={(event) => setEmail(event.target.value)}
                disabled={busy}
              />
            </div>
          </div>
          <div className="field">
            <label className="field__label" htmlFor="login-password">
              Password
            </label>
            <div className="icon-control icon-control--pw">
              <span className="icon-control__lead" aria-hidden="true">
                <Icon name="lock" size={16} />
              </span>
              <Input
                id="login-password"
                type={showPassword ? 'text' : 'password'}
                autoComplete="current-password"
                placeholder="Password"
                value={password}
                onChange={(event) => setPassword(event.target.value)}
                disabled={busy}
              />
              <button
                type="button"
                className="icon-control__toggle"
                aria-label={showPassword ? 'Hide password' : 'Show password'}
                aria-pressed={showPassword}
                onClick={() => setShowPassword((current) => !current)}
                disabled={busy}
              >
                <Icon name={showPassword ? 'eye-off' : 'eye'} size={18} />
              </button>
            </div>
            <div className="login__forgot-row">
              <button
                type="button"
                className="login__forgot"
                onClick={() => setError(RESET_NOT_WIRED)}
              >
                Forgot password?
              </button>
            </div>
          </div>

          {error !== null ? <AlertBanner message={error} /> : null}

          <Button type="submit" busy={busy} disabled={busy} className="login__submit">
            Sign in
          </Button>
        </form>
        ) : null}
      </div>
    </LoginTemplate>
  )
}

function MicrosoftLogo(): ReactNode {
  return (
    <svg viewBox="0 0 21 21" width="16" height="16" aria-hidden="true">
      <rect width="9" height="9" fill="#f25022" />
      <rect x="11" width="9" height="9" fill="#7fba00" />
      <rect y="11" width="9" height="9" fill="#00a4ef" />
      <rect x="11" y="11" width="9" height="9" fill="#ffb900" />
    </svg>
  )
}

function AlertBanner({ message }: { message: string }): ReactNode {
  return (
    <div className="login__alert" role="alert">
      <span className="login__alert-dot" aria-hidden="true"></span>
      {message}
    </div>
  )
}
