import type { AuthRole } from './authUsers'

/** The Users-surface capability word the session carries for console
    personas (module D); undefined on sessions remembered before it landed —
    treated as full, the migration's own default. */
export type SessionAccessLevel = 'view_only' | 'edit' | 'full'

export interface AuthSession {
  email: string
  name: string
  role: AuthRole
  accessLevel?: SessionAccessLevel
  /** The admin's data scope (pr_0023/pr_0024); undefined = no constraint
      on that dimension (the backend omits them for employees AND for
      unscoped admins — and sessions remembered before pr_0024 landed). */
  businessUnit?: string
  businessPartner?: string
  deliveryHead?: string
  /** pr_0030 — whether the persona may download employees' evaluation
      forms; undefined on sessions remembered before it landed — treated
      as true, the migration's own default. */
  canDownloadReviews?: boolean
}

const STORAGE_KEY = 'performance-review.session.v1'

function sessionAccessLevel(value: unknown): SessionAccessLevel | undefined {
  if (value === 'view_only' || value === 'edit' || value === 'full') return value
  return undefined
}

function sessionBusinessUnit(value: unknown): string | undefined {
  if (typeof value === 'string' && value !== '') return value
  return undefined
}

function sessionShape(value: unknown): AuthSession | null {
  if (typeof value !== 'object' || value === null) return null
  const candidate = value as Record<string, unknown>
  if (typeof candidate.email !== 'string' || typeof candidate.name !== 'string') return null
  if (
    candidate.role !== 'master_admin' &&
    candidate.role !== 'admin' &&
    candidate.role !== 'employee'
  ) {
    return null
  }
  return {
    email: candidate.email,
    name: candidate.name,
    role: candidate.role,
    accessLevel: sessionAccessLevel(candidate.accessLevel),
    businessUnit: sessionBusinessUnit(candidate.businessUnit),
    businessPartner: sessionBusinessUnit(candidate.businessPartner),
    deliveryHead: sessionBusinessUnit(candidate.deliveryHead),
    canDownloadReviews: candidate.canDownloadReviews !== false,
  }
}

export function loadSession(): AuthSession | null {
  let raw: string | null = null
  try {
    raw = window.localStorage.getItem(STORAGE_KEY)
  } catch {
    return null
  }
  if (raw === null) return null
  try {
    return sessionShape(JSON.parse(raw))
  } catch {
    return null
  }
}

export function saveSession(session: AuthSession): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(session))
  } catch {
    // Persistence is a mock concern; the in-memory session keeps the session alive.
  }
}

export function clearSession(): void {
  try {
    window.localStorage.removeItem(STORAGE_KEY)
  } catch {
    // Nothing to reset if storage is unavailable.
  }
}
