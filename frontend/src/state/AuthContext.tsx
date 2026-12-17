import { createContext, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { clearSession, saveSession, loadSession, type AuthSession } from '../lib/authStore'
import { authenticate, type AuthResult } from '../lib/authUsers'
import {
  closeServerSession,
  fetchCookieSession,
  onSessionExpired,
  setApiIdentity,
} from '../lib/api'
import type { SessionWire } from '../lib/types'
import { clearUnsavedDrafts } from '../lib/unsavedDraftStore'

interface AuthState {
  session: AuthSession | null
  /** True while a server-side cookie identity check is still in flight —
      "no session" is not yet an answer the interface may react to, so boots
      hold a splash instead of flickering the login page. */
  booting: boolean
  /** True after the server stopped recognising a session this browser still
      held (cookie expired or dropped on browser restart) — the login page
      says why the user is there. Cleared by the next sign-in. */
  sessionExpired: boolean
  /** The backend checks the password where a provision password is
      configured and ignores it on email-only developer machines. */
  signIn: (email: string, password: string) => Promise<AuthResult>
  /** Awaits the server cookie drop so the SSO adoption effect cannot re-adopt
      the very session being signed out of. */
  signOut: () => Promise<void>
}

const AuthContext = createContext<AuthState | null>(null)

function sessionFromWire(wire: SessionWire): AuthSession {
  return {
    email: wire.email,
    name: wire.name,
    role: wire.role,
    accessLevel: wire.accessLevel ?? undefined,
    businessUnit: wire.businessUnit ?? undefined,
    businessPartner: wire.businessPartner ?? undefined,
    deliveryHead: wire.deliveryHead ?? undefined,
    canDownloadReviews: wire.canDownloadReviews !== false,
  }
}

function sameSession(a: AuthSession | null, b: AuthSession): boolean {
  return (
    a !== null &&
    a.email === b.email &&
    a.name === b.name &&
    a.role === b.role &&
    a.accessLevel === b.accessLevel &&
    a.businessUnit === b.businessUnit &&
    a.businessPartner === b.businessPartner &&
    a.deliveryHead === b.deliveryHead &&
    a.canDownloadReviews === b.canDownloadReviews
  )
}

// Identity must exist before the first page effect can fetch: a child's
// effects run before its provider's, so a dashboard mounted under a restored
// session would otherwise fire GET /me with no identity header (the 401
// race). This one statement executes at import time, before any component
// renders; the effect below keeps it true across sign-in and sign-out.
setApiIdentity(loadSession()?.email ?? null)

export function AuthProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<AuthSession | null>(loadSession)
  // A locally remembered session is the answer at import time; only when it
  // is absent does the server-side cookie check become the pending question.
  const [booting, setBooting] = useState(() => loadSession() === null)
  const [sessionExpired, setSessionExpired] = useState(false)
  // Read by the expiry listener, which subscribes once: only a session this
  // tab actually holds can expire — a 401 for nobody is just "signed out".
  const sessionRef = useRef(session)
  sessionRef.current = session
  // A sign-in or sign-out decided while the boot check was in flight wins:
  // a late answer must not resurrect a session the user just left.
  const bootAnswerSuperseded = useRef(false)

  // One effect owns the API identity for every phase of the session:
  // freshly signed-in, and signed-out (null clears it). The restored-on-
  // reload phase is covered by the identity set at module import.
  useEffect(() => {
    setApiIdentity(session?.email ?? null)
  }, [session])

  // The server is the authority on whether a session exists: localStorage
  // outlives both the browser-session cookie and the token's 12-hour expiry,
  // so a remembered session is only a hint that lets the page render
  // without a splash. Expiry is reported by apiFetch for every call — this
  // boot check, and whatever the restored page fetches first.
  useEffect(
    () =>
      onSessionExpired(() => {
        if (sessionRef.current === null) return
        bootAnswerSuperseded.current = true
        clearSession()
        setSession(null)
        setSessionExpired(true)
      }),
    [],
  )

  // One server check per boot. With a remembered session it confirms the
  // session and refreshes what the server may have changed since (name,
  // role, access level); a refusal arrives through onSessionExpired above,
  // and a network failure keeps the remembered session rather than signing
  // the user out of a backend blip. With nothing remembered it adopts a
  // completed SSO hand-off, whose cookie survives the redirect.
  useEffect(() => {
    let active = true
    void fetchCookieSession()
      .then((result) => {
        if (!active || bootAnswerSuperseded.current) {
          if (active) setBooting(false)
          return
        }
        // The answer is in either way: the interface may react to
        // "signed out" from here on.
        setBooting(false)
        if (!result.ok) return
        const confirmed = sessionFromWire(result.session)
        saveSession(confirmed)
        setSession((current) => (sameSession(current, confirmed) ? current : confirmed))
      })
      .catch(() => {
        // The seam surfaces failures as results, but a future fetch change
        // must never wedge the boot splash: no answer reads as signed out.
        if (active) setBooting(false)
      })
    return () => {
      active = false
    }
  }, [])

  const value = useMemo<AuthState>(
    () => ({
      session,
      booting,
      sessionExpired,
      signIn: async (email, password) => {
        const result = await authenticate(email, password)
        if (result.ok) {
          bootAnswerSuperseded.current = true
          const next: AuthSession = {
            email: result.account.email,
            name: result.account.name,
            role: result.account.role,
            accessLevel: result.account.accessLevel,
            businessUnit: result.account.businessUnit,
            businessPartner: result.account.businessPartner,
            deliveryHead: result.account.deliveryHead,
            canDownloadReviews: result.account.canDownloadReviews,
          }
          saveSession(next)
          // Synchronous, not effect-only: the sign-in handler's own follow-up
          // fetches (the landing rule's roster probe) run before the provider
          // effect would commit, and a missing identity header 401s them.
          setApiIdentity(next.email)
          setSession(next)
          setSessionExpired(false)
        }
        return result
      },
      signOut: async () => {
        bootAnswerSuperseded.current = true
        await closeServerSession()
        clearSession()
        // Signing out on purpose abandons anything held back from an
        // expired session; the next person at this tab must not inherit it.
        clearUnsavedDrafts()
        setSession(null)
        setSessionExpired(false)
      },
    }),
    [session, booting, sessionExpired],
  )

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>
}

export function useAuth(): AuthState {
  const state = useContext(AuthContext)
  if (state === null) {
    throw new Error('useAuth must be used inside AuthProvider')
  }
  return state
}
