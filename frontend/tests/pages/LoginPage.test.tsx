import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { vi } from 'vitest'
import { AdminStoreProvider } from '../../src/state/AdminContext'
import { AuthProvider } from '../../src/state/AuthContext'
import { AppRoutes } from '../../src/App'
import type { SelfEvaluationWire, SessionApiResult, SessionWire } from '../../src/lib/types'

const {
  fetchEmployeesMock,
  fetchEmployeeFacetsMock,
  fetchReviewBoardMock,
  fetchSelfEvaluationMock,
  fetchSessionMock,
  fetchManagerStatusMock,
  startSsoLoginMock,
} = vi.hoisted(() => ({
  fetchEmployeesMock: vi.fn(),
  fetchEmployeeFacetsMock: vi.fn(),
  fetchReviewBoardMock: vi.fn(),
  fetchSelfEvaluationMock: vi.fn(),
  fetchSessionMock: vi.fn(),
  fetchManagerStatusMock: vi.fn(),
  startSsoLoginMock: vi.fn(),
}))
vi.mock('../../src/lib/api', async (importOriginal) => ({
  ...(await importOriginal()),
  fetchEmployees: fetchEmployeesMock,
  fetchEmployeeFacets: fetchEmployeeFacetsMock,
  fetchReviewBoard: fetchReviewBoardMock,
  fetchSelfEvaluation: fetchSelfEvaluationMock,
  fetchSession: fetchSessionMock,
  saveSelfEvaluation: vi.fn(),
  submitSelfEvaluation: vi.fn(),
  setApiIdentity: vi.fn(),
  startSsoLogin: startSsoLoginMock,
}))
vi.mock('../../src/lib/managerApi', async (importOriginal) => ({
  ...(await importOriginal()),
  fetchManagerStatus: fetchManagerStatusMock,
}))

function session(employeeId: string, name: string, email: string, role: 'admin' | 'employee'): SessionApiResult {
  const payload: SessionWire = { employeeId, name, email, role }
  return { ok: true, session: payload }
}

function openEvaluation(name: string, email: string): SelfEvaluationWire {
  return {
    employee: {
      employeeId: 'EMP-V001',
      name,
      email,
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
    status: 'self_evaluation_in_progress',
    reviewYear: 2026,
    submissionDeadline: '2027-01-15T10:00:00+00:00',
    goalSubmissionDeadline: '2027-02-15',
    deadlinePassed: false,
    submittedAt: null,
    employeeSignedAt: null,
    responses: { contribution: '', strengths: '', development: '', support: '' },
    managerComments: { contribution: '', strengths: '', development: '', support: '' },
    overallRating: null,
    overallSummary: '',
    priorManagerReview: null,
    forwardCommitments: [],
    commitmentsEditable: true,

    managerRating: null,
    managerOverallComments: '',
  lastSavedAt: '2026-11-24T16:05:00Z',
  }
}

beforeEach(() => {
  window.localStorage.clear()
  fetchSelfEvaluationMock.mockReset()
  fetchSessionMock.mockReset()
  fetchEmployeesMock.mockReset()
  fetchEmployeeFacetsMock.mockReset()
  fetchReviewBoardMock.mockReset()
  // The landing rule probes the roster before the dashboard; the sign-in
  // tests read the plain-employee verdict unless a test says otherwise.
  fetchManagerStatusMock.mockReset()
  fetchManagerStatusMock.mockResolvedValue({ ok: true, isManager: false })
  fetchSelfEvaluationMock.mockResolvedValue({
    ok: true,
    data: openEvaluation('Asha Menon', 'asha_menon@emids.com'),
  })
  fetchEmployeesMock.mockResolvedValue({ ok: true, employees: [], total: 0, page: 1, pageSize: 10 })
  fetchReviewBoardMock.mockResolvedValue({
    ok: true,
    board: { reviews: [], total: 0, page: 1, pageSize: 10, statusCounts: {} },
  })
  // The merged board fetches its filter dropdown options on mount; a benign
  // refusal keeps the page rendering without asserting facets here.
  fetchEmployeeFacetsMock.mockResolvedValue({
    ok: false,
    detail: 'Facets are out of scope for the sign-in tests.',
    code: 'unsupported_environment',
  })
})

function renderApp(): React.ReactElement {
  return (
    <AdminStoreProvider>
      <AuthProvider>
        <MemoryRouter initialEntries={['/login']}>
          <AppRoutes />
        </MemoryRouter>
      </AuthProvider>
    </AdminStoreProvider>
  )
}

async function openUsernameForm(user: ReturnType<typeof userEvent.setup>): Promise<void> {
  await user.click(screen.getByRole('button', { name: 'or sign in with username' }))
}

describe('LoginPage', () => {
  it('leads with SSO and keeps the username form collapsed until asked for', async () => {
    const user = userEvent.setup()
    render(renderApp())
    expect(screen.getByRole('heading', { name: 'Welcome', level: 1 })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Sign in with Emids SSO' })).toBeEnabled()
    const toggle = screen.getByRole('button', { name: 'or sign in with username' })
    expect(toggle).toHaveAttribute('aria-expanded', 'false')
    expect(screen.queryByLabelText('Username')).not.toBeInTheDocument()

    await user.click(toggle)
    expect(toggle).toHaveAttribute('aria-expanded', 'true')
    expect(screen.getByLabelText('Username')).toBeInTheDocument()
  })

  it('hands off to the backend SSO route when the SSO button is clicked', async () => {
    const user = userEvent.setup()
    render(renderApp())
    await user.click(screen.getByRole('button', { name: 'Sign in with Emids SSO' }))
    expect(startSsoLoginMock).toHaveBeenCalledTimes(1)
  })

  it('explains that password reset is not wired when Forgot password is clicked', async () => {
    const user = userEvent.setup()
    render(renderApp())
    await openUsernameForm(user)
    await user.click(screen.getByRole('button', { name: 'Forgot password?' }))
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Password reset is not available in this release — contact an administrator.',
    )
  })

  it('surfaces the roster rejection for an unknown email', async () => {
    fetchSessionMock.mockResolvedValue({
      ok: false,
      detail: 'This address is not on the review roster.',
      code: 'auth_unknown_email',
    })
    render(renderApp())
    const user = userEvent.setup()

    await openUsernameForm(user)
    await user.type(screen.getByLabelText('Username'), 'nobody@emids.com')
    await user.type(screen.getByLabelText('Password'), 'Portal@2026')
    await user.click(screen.getByRole('button', { name: 'Sign in' }))

    expect(await screen.findByRole('alert')).toHaveTextContent('This address is not on the review roster.')
    expect(screen.getByRole('heading', { name: 'Welcome', level: 1 })).toBeInTheDocument()
  })

  it('signs the admin in to the admin console', async () => {
    fetchSessionMock.mockResolvedValue(
      session('ADMIN-1', 'Review Administrator', 'admin@emids.com', 'admin'),
    )
    render(renderApp())
    const user = userEvent.setup()

    await openUsernameForm(user)
    await user.type(screen.getByLabelText('Username'), 'admin@emids.com')
    await user.type(screen.getByLabelText('Password'), 'Portal@2026')
    await user.click(screen.getByRole('button', { name: 'Sign in' }))

    expect(await screen.findByRole('heading', { name: 'Performance Review Progress', level: 1 })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Open navigation' })).toBeInTheDocument()
  })

  it('signs a roster employee in to the dashboard that greets them by name', async () => {
    fetchSessionMock.mockResolvedValue(
      session('EMP-V001', 'Asha Menon', 'asha_menon@emids.com', 'employee'),
    )
    render(renderApp())
    const user = userEvent.setup()

    await openUsernameForm(user)
    await user.type(screen.getByLabelText('Username'), 'asha_menon@emids.com')
    await user.type(screen.getByLabelText('Password'), 'Portal@2026')
    await user.click(screen.getByRole('button', { name: 'Sign in' }))

    expect(await screen.findByRole('heading', { name: 'Annual Performance Review 2026', level: 1 })).toBeInTheDocument()
  })

  it('sends the typed password for the backend to check', async () => {
    fetchSessionMock.mockResolvedValue(
      session('EMP-V001', 'Asha Menon', 'asha_menon@emids.com', 'employee'),
    )
    render(renderApp())
    const user = userEvent.setup()

    await openUsernameForm(user)
    await user.type(screen.getByLabelText('Username'), ' Asha_Menon@emids.com ')
    await user.type(screen.getByLabelText('Password'), 'Portal@2026')
    await user.click(screen.getByRole('button', { name: 'Sign in' }))

    expect(fetchSessionMock).toHaveBeenCalledWith('asha_menon@emids.com', 'Portal@2026')
  })

  it('surfaces a wrong password without signing in', async () => {
    fetchSessionMock.mockResolvedValue({
      ok: false,
      detail: 'The email or password is incorrect.',
      code: 'auth_invalid_credentials',
    })
    render(renderApp())
    const user = userEvent.setup()

    await openUsernameForm(user)
    await user.type(screen.getByLabelText('Username'), 'asha_menon@emids.com')
    await user.type(screen.getByLabelText('Password'), 'not-it')
    await user.click(screen.getByRole('button', { name: 'Sign in' }))

    expect(await screen.findByRole('alert')).toHaveTextContent('The email or password is incorrect.')
    expect(screen.getByRole('heading', { name: 'Welcome', level: 1 })).toBeInTheDocument()
  })
})