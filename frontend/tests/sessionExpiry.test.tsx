import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AppRoutes } from '../src/App'
import { fetchEmployeeFacets, onSessionExpired } from '../src/lib/api'
import { fetchManagerStatus } from '../src/lib/managerApi'
import { AdminStoreProvider } from '../src/state/AdminContext'
import { AuthProvider } from '../src/state/AuthContext'

/** Issue #54: the browser remembers a session the server no longer
    recognises (cookie dropped on restart, or the 12-hour token expired). */

const SESSION_KEY = 'performance-review.session.v1'
const HELD_DRAFT_KEY = 'performance-review.unsaved-draft.v1:asha_menon@emids.com'
const EMPLOYEE_SESSION = { email: 'asha_menon@emids.com', name: 'Asha Menon', role: 'employee' }
const SAVED_AT = '2026-11-24T16:05:00Z'
const EXPIRED = { detail: 'Sign in to see your review.', code: 'auth_required' }

function evaluationWire(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    employee: {
      employeeId: 'EMP-V001',
      name: 'Asha Menon',
      email: 'asha_menon@emids.com',
      designation: 'Software Engineer',
      location: 'India',
      org: 'Delivery',
      businessUnit: 'Payer Digital',
      currentAccount: 'Cigna One',
      project: 'Cigna One',
      deliveryHead: 'Arumugam Thiraviam',
      deliveryManager: 'Priya Raghavan',
      businessPartner: 'John D',
      reportingManager: 'Priya Raghavan',
      reportingManagerEmail: 'priya.raghavan@emids.com',
      deliveryManagerEmail: 'priya.raghavan@emids.com',
      deliveryHeadEmail: 'arumugam.thiraviam@emids.com',
      businessPartnerEmail: 'john.d@emids.com',
      status: 'Active',
      joiningDate: '',
    },
    reviewYear: 2026,
    submissionDeadline: '2027-01-15T10:00:00+00:00',
    goalSubmissionDeadline: '2027-02-15',
    deadlinePassed: false,
    submittedAt: null,
    employeeSignedAt: null,
    responses: { contribution: 'Delivered the intake rewrite.', strengths: '', development: '', support: '' },
    managerComments: { contribution: '', strengths: '', development: '', support: '' },
    overallRating: 4,
    overallSummary: 'Strong year.',
    priorManagerReview: null,
    forwardCommitments: [],
    commitmentsEditable: true,
    status: 'self_evaluation_in_progress',
    managerRating: null,
    managerOverallComments: '',
    lastSavedAt: SAVED_AT,
    ...overrides,
  }
}

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  })
}

interface Recorded {
  url: string
  method: string
  body: string | null
  credentials: RequestCredentials | undefined
}

/** A backend whose session can be switched off mid-test. */
function backend(options: { sessionValid: () => boolean; patched?: (body: string) => unknown }) {
  const calls: Recorded[] = []
  const fetchStub = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input)
    const method = init?.method ?? 'GET'
    const body = typeof init?.body === 'string' ? init.body : null
    calls.push({ url, method, body, credentials: init?.credentials })
    if (!options.sessionValid()) return json(401, EXPIRED)
    if (url.endsWith('/api/auth/session')) {
      return json(200, { employeeId: 'EMP-V001', ...EMPLOYEE_SESSION })
    }
    if (url.includes('/api/evaluations/me/documents')) return json(200, { documents: [] })
    if (url.endsWith('/api/evaluations/me') && method === 'PATCH') {
      return json(200, options.patched?.(body ?? '{}') ?? evaluationWire())
    }
    if (url.endsWith('/api/evaluations/me')) return json(200, evaluationWire())
    return json(404, { detail: 'Not found.', code: 'not_found' })
  })
  return { calls, fetchStub }
}

function renderApp(path: string) {
  return render(
    <AdminStoreProvider>
      <AuthProvider>
        <MemoryRouter initialEntries={[path]}>
          <AppRoutes />
        </MemoryRouter>
      </AuthProvider>
    </AdminStoreProvider>,
  )
}

beforeEach(() => {
  window.localStorage.clear()
  window.sessionStorage.clear()
  window.localStorage.setItem(SESSION_KEY, JSON.stringify(EMPLOYEE_SESSION))
  window.scrollTo = vi.fn()
})

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('a remembered session the server no longer recognises', () => {
  it('routes to sign-in with the reason instead of a signed-in page that cannot load', async () => {
    const { fetchStub } = backend({ sessionValid: () => false })
    vi.stubGlobal('fetch', fetchStub)

    renderApp('/dashboard')

    expect(await screen.findByText(/Your session has expired/)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Sign in with Emids SSO/ })).toBeInTheDocument()
    expect(screen.queryByText('Sign in to see your review.')).not.toBeInTheDocument()
    expect(window.localStorage.getItem(SESSION_KEY)).toBeNull()
  })

  it('holds edits refused by an expired session and restores them after signing back in', async () => {
    let sessionValid = true
    const { calls, fetchStub } = backend({
      sessionValid: () => sessionValid,
      patched: (body) => {
        const sent = JSON.parse(body) as { responses?: Record<string, string> }
        return evaluationWire({
          responses: { ...(evaluationWire().responses as object), ...sent.responses },
          lastSavedAt: '2026-12-15T09:00:00Z',
        })
      },
    })
    vi.stubGlobal('fetch', fetchStub)
    const user = userEvent.setup()

    const first = renderApp('/dashboard')
    const answer = await screen.findByDisplayValue('Delivered the intake rewrite.')
    await user.type(answer, ' Mentored two new joiners.')

    // The token expires while the employee is still typing.
    sessionValid = false
    await user.click(screen.getByRole('button', { name: 'Save draft' }))

    expect(await screen.findByText(/Your session has expired/)).toBeInTheDocument()
    const held = window.sessionStorage.getItem(HELD_DRAFT_KEY)
    expect(held).toContain('Mentored two new joiners.')
    first.unmount()

    // Signing back in (SSO returns to the app root in the same tab).
    sessionValid = true
    calls.length = 0
    window.localStorage.setItem(SESSION_KEY, JSON.stringify(EMPLOYEE_SESSION))
    renderApp('/dashboard')

    expect(await screen.findByText(/Restored the changes you made before your session expired/)).toBeInTheDocument()
    expect(
      screen.getByDisplayValue('Delivered the intake rewrite. Mentored two new joiners.'),
    ).toBeInTheDocument()
    const replay = calls.find((call) => call.method === 'PATCH')
    expect(replay?.body).toContain('Mentored two new joiners.')
    expect(window.sessionStorage.getItem(HELD_DRAFT_KEY)).toBeNull()
  })

  it('never replays held edits over a review saved elsewhere since', async () => {
    window.sessionStorage.setItem(
      HELD_DRAFT_KEY,
      JSON.stringify({
        baselineSavedAt: '2026-11-01T08:00:00Z',
        payload: { responses: { contribution: 'Older text from the expired tab.' } },
      }),
    )
    const { calls, fetchStub } = backend({ sessionValid: () => true })
    vi.stubGlobal('fetch', fetchStub)

    renderApp('/dashboard')

    expect(await screen.findByText(/were not restored/)).toBeInTheDocument()
    expect(screen.getByDisplayValue('Delivered the intake rewrite.')).toBeInTheDocument()
    expect(calls.some((call) => call.method === 'PATCH')).toBe(false)
    expect(window.sessionStorage.getItem(HELD_DRAFT_KEY)).toBeNull()
  })

  it('discards held edits when the user signs out on purpose', async () => {
    window.sessionStorage.setItem(
      HELD_DRAFT_KEY,
      JSON.stringify({ baselineSavedAt: SAVED_AT, payload: { responses: {} } }),
    )
    const { fetchStub } = backend({ sessionValid: () => true })
    vi.stubGlobal('fetch', fetchStub)
    const user = userEvent.setup()

    renderApp('/login')
    // Signed-in visitors to /login are walked home; sign out from the menu.
    await screen.findByDisplayValue(/Delivered the intake rewrite/)
    await user.click(screen.getByRole('button', { name: 'Session details' }))
    await user.click(await screen.findByRole('button', { name: /Sign out/ }))

    await waitFor(() => expect(window.sessionStorage.getItem(HELD_DRAFT_KEY)).toBeNull())
  })
})

describe('apiFetch', () => {
  it('sends the session cookie on admin calls that used to omit it', async () => {
    const { calls, fetchStub } = backend({ sessionValid: () => true })
    vi.stubGlobal('fetch', fetchStub)

    await fetchEmployeeFacets()

    expect(calls[0]?.credentials).toBe('include')
  })

  it('covers the manager view calls too: cookie sent, expiry reported', async () => {
    const listener = vi.fn()
    const unsubscribe = onSessionExpired(listener)
    const fetchStub = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) => json(401, EXPIRED))
    vi.stubGlobal('fetch', fetchStub)

    await fetchManagerStatus()

    expect(fetchStub.mock.calls[0]?.[1]?.credentials).toBe('include')
    expect(listener).toHaveBeenCalledTimes(1)
    unsubscribe()
  })

  it('reports expiry only for the auth_required refusal', async () => {
    const listener = vi.fn()
    const unsubscribe = onSessionExpired(listener)
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => json(401, { detail: 'Wrong password.', code: 'auth_invalid_password' })),
    )
    await fetchEmployeeFacets()
    expect(listener).not.toHaveBeenCalled()

    vi.stubGlobal('fetch', vi.fn(async () => json(401, EXPIRED)))
    const result = await fetchEmployeeFacets()
    expect(listener).toHaveBeenCalledTimes(1)
    // The caller still reads the envelope: the expiry check used a clone.
    expect(result).toMatchObject({ ok: false, code: 'auth_required' })
    unsubscribe()
  })
})
