import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { vi } from 'vitest'
import { AdminStoreProvider } from '../src/state/AdminContext'
import { AuthProvider } from '../src/state/AuthContext'
import { AppRoutes } from '../src/App'
import type { AuthSession } from '../src/lib/authStore'
import type { RosterImportResult, SelfEvaluationWire } from '../src/lib/types'

const {
  applyRosterImportMock,
  fetchEmployeesMock,
  fetchEmployeeFacetsMock,
  fetchReviewBoardMock,
  fetchSelfEvaluationMock,
  fetchSessionMock,
  fetchCycleSettingsMock,
  fetchManagerStatusMock,
  fetchManagerReporteesMock,
  importRosterCsvMock,
  saveSelfEvaluationMock,
  submitSelfEvaluationMock,
} = vi.hoisted(() => ({
  applyRosterImportMock: vi.fn(),
  fetchEmployeesMock: vi.fn(),
  fetchEmployeeFacetsMock: vi.fn(),
  fetchReviewBoardMock: vi.fn(),
  fetchSelfEvaluationMock: vi.fn(),
  fetchSessionMock: vi.fn(),
  fetchCycleSettingsMock: vi.fn(),
  fetchManagerStatusMock: vi.fn(),
  fetchManagerReporteesMock: vi.fn(),
  importRosterCsvMock: vi.fn(),
  saveSelfEvaluationMock: vi.fn(),
  submitSelfEvaluationMock: vi.fn(),
}))

vi.mock('../src/lib/managerApi', async (importOriginal) => ({
  ...(await importOriginal()),
  fetchManagerStatus: fetchManagerStatusMock,
  fetchManagerReportees: fetchManagerReporteesMock,
}))

vi.mock('../src/lib/api', async (importOriginal) => ({
  ...(await importOriginal()),
  applyRosterImport: applyRosterImportMock,
  fetchEmployees: fetchEmployeesMock,
  fetchEmployeeFacets: fetchEmployeeFacetsMock,
  fetchReviewBoard: fetchReviewBoardMock,
  fetchSelfEvaluation: fetchSelfEvaluationMock,
  fetchSession: fetchSessionMock,
  fetchCycleSettings: fetchCycleSettingsMock,
  saveCycleSettings: vi.fn(),
  importRosterCsv: importRosterCsvMock,
  saveSelfEvaluation: saveSelfEvaluationMock,
  submitSelfEvaluation: submitSelfEvaluationMock,
  setApiIdentity: vi.fn(),
}))

fetchCycleSettingsMock.mockResolvedValue({
  ok: false,
  detail: 'No review cycle configured.',
  code: 'cycle_missing',
})


/** Wire mirror of GET /api/evaluations/me the employee dashboard consumes. */
const OPEN_EVALUATION: SelfEvaluationWire = {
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
  status: 'self_evaluation_in_progress',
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
  forwardCommitments: [{ commitment: 'Own the intake rewrite', support: 'Lead mentoring' }],
  commitmentsEditable: true,

    managerRating: null,
    managerOverallComments: '',
  lastSavedAt: '2026-11-24T16:05:00Z',
}

const SESSION_KEY = 'performance-review.session.v1'
const ADMIN_SESSION: AuthSession = {
  email: 'admin@emids.com',
  name: 'Review Administrator',
  role: 'admin',
}
const EMPLOYEE_SESSION: AuthSession = {
  email: 'asha_menon@emids.com',
  name: 'Asha Menon',
  role: 'employee',
}

function signOutBeforeRender(): void {
  window.localStorage.clear()
  window.localStorage.removeItem(SESSION_KEY)
}

function renderApp(initial: string[] = ['/']): React.ReactElement {
  return (
    <AdminStoreProvider>
      <AuthProvider>
        <MemoryRouter initialEntries={initial}>
          <AppRoutes />
        </MemoryRouter>
      </AuthProvider>
    </AdminStoreProvider>
  )
}

function renderSignedInAsAdmin(initial: string[] = ['/']): React.ReactElement {
  signOutBeforeRender()
  window.localStorage.setItem(SESSION_KEY, JSON.stringify(ADMIN_SESSION))
  return renderApp(initial)
}

function renderSignedInAsEmployee(initial: string[] = ['/']): React.ReactElement {
  signOutBeforeRender()
  window.localStorage.setItem(SESSION_KEY, JSON.stringify(EMPLOYEE_SESSION))
  return renderApp(initial)
}

/** jsdom has no matchMedia — a wide-viewport stub before render puts the
    admin shell's rail toggle in its folding regime. */
function stubWideViewport(): void {
  const listeners = new Set<(event: MediaQueryListEvent) => void>()
  const query = {
    matches: true,
    addEventListener: (type: string, listener: (event: MediaQueryListEvent) => void) => {
      if (type === 'change') listeners.add(listener)
    },
    removeEventListener: (type: string, listener: (event: MediaQueryListEvent) => void) => {
      if (type === 'change') listeners.delete(listener)
    },
  }
  vi.stubGlobal('matchMedia', vi.fn(() => query as unknown as MediaQueryList))
}

beforeEach(() => {
  // The dashboard's manager-home gate probes the roster on every load —
  // a plain employee verdict is the default every describe starts from.
  fetchManagerStatusMock.mockResolvedValue({ ok: true, isManager: false })
  fetchEmployeesMock.mockResolvedValue({ ok: true, employees: [], total: 0, page: 1, pageSize: 10 })
  fetchEmployeeFacetsMock.mockResolvedValue({
    ok: true,
    facets: { designations: [], locations: [], orgs: [], businessUnits: [], reportingManagers: [], employmentStatuses: [], currentAccounts: [], projects: [], deliveryHeads: [], deliveryManagers: [] },
  })
  fetchReviewBoardMock.mockResolvedValue({
    ok: true,
    board: { reviews: [], total: 0, page: 1, pageSize: 10, statusCounts: {} },
  })
  fetchSelfEvaluationMock.mockResolvedValue({ ok: true, data: OPEN_EVALUATION })
  fetchSessionMock.mockResolvedValue({
    ok: true,
    session: { employeeId: 'EMP-V001', name: 'Asha Menon', email: 'asha_menon@emids.com', role: 'employee' },
  })
})

describe('App — routed pages', () => {
  it('lands on the Performance Review Progress page', () => {
    render(renderSignedInAsAdmin())
    expect(screen.getByRole('heading', { name: 'Performance Review Progress', level: 1 })).toBeInTheDocument()
  })

  it('serves the employee side as a single page without a sidebar', async () => {
    render(renderSignedInAsEmployee())

    expect(await screen.findByRole('heading', { name: 'Annual Performance Review 2026', level: 1 })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Open navigation' })).not.toBeInTheDocument()
    expect(document.querySelector('.drawer')).toBeNull()
    expect(await screen.findByRole('heading', { name: "Let's start with your performance" })).toBeInTheDocument()
  })

  it('navigates from Users to review status, Notify, the upload page and Cycle settings through the drawer', async () => {
    render(renderSignedInAsAdmin())
    const user = userEvent.setup()

    await user.click(screen.getByRole('button', { name: 'Open navigation' }))
    const drawer = document.querySelector('.drawer')
    if (!(drawer instanceof HTMLElement)) throw new Error('drawer not found')
    expect(within(drawer).getAllByRole('link')).toHaveLength(5)

    await user.click(within(drawer).getByRole('link', { name: 'Review status' }))
    expect(screen.getByRole('heading', { name: 'Performance Review Progress' })).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Open navigation' }))
    const drawerAgain = document.querySelector('.drawer')
    if (!(drawerAgain instanceof HTMLElement)) throw new Error('drawer not found')
    await user.click(within(drawerAgain).getByRole('link', { name: 'Notify' }))
    expect(screen.getByRole('heading', { name: 'Notify', level: 1 })).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Open navigation' }))
    const drawerNotifyLeft = document.querySelector('.drawer')
    if (!(drawerNotifyLeft instanceof HTMLElement)) throw new Error('drawer not found')
    await user.click(within(drawerNotifyLeft).getByRole('link', { name: 'Employee data upload' }))
    expect(screen.getByRole('heading', { name: 'Employee data upload' })).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Open navigation' }))
    const drawerThird = document.querySelector('.drawer')
    if (!(drawerThird instanceof HTMLElement)) throw new Error('drawer not found')
    await user.click(within(drawerThird).getByRole('link', { name: 'Cycle settings' }))
    expect(screen.getByRole('heading', { name: 'Review cycle settings', level: 1 })).toBeInTheDocument()
  })

  it('redirects unknown paths to the admin home', () => {
    render(renderSignedInAsAdmin(['/nope']))
    expect(screen.getByRole('heading', { name: 'Performance Review Progress', level: 1 })).toBeInTheDocument()
  })

  it('applies an upload and the Users page reads the roster straight from the API', async () => {
    const priya = {
      employeeId: 'EMP-V900',
      name: 'Priya Raj',
      email: 'priya.raj@emids.com',
      designation: 'Engineer',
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
    } as const
    importRosterCsvMock.mockResolvedValue({
      ok: true,
      report: {
        importedCount: 1,
        duplicatesSkipped: 0,
        conflicts: [],
        employees: [priya],
      },
    } satisfies RosterImportResult)
    applyRosterImportMock.mockResolvedValue({ ok: true, importedCount: 1, updatedCount: 0 })
    fetchEmployeesMock.mockResolvedValue({ ok: true, employees: [priya], total: 1, page: 1, pageSize: 10 })

    const { container } = render(renderSignedInAsAdmin())
    const user = userEvent.setup()

    await user.click(screen.getByRole('button', { name: 'Open navigation' }))
    const drawer = document.querySelector('.drawer')
    if (!(drawer instanceof HTMLElement)) throw new Error('drawer not found')
    await user.click(within(drawer).getByRole('link', { name: 'Employee data upload' }))

    const input = container.querySelector<HTMLInputElement>('input[type="file"]')
    if (!input) throw new Error('file input not found')
    await user.upload(input, new File(['Employee Name,Employee ID,Email'], 'roster.csv', { type: 'text/csv' }))
    await screen.findByRole('status', {}, { timeout: 3000 })

    await user.click(screen.getByRole('button', { name: 'Open navigation' }))
    const drawerBack = document.querySelector('.drawer')
    if (!(drawerBack instanceof HTMLElement)) throw new Error('drawer not found')
    await user.click(within(drawerBack).getByRole('link', { name: 'Users' }))

    expect(await screen.findByText('Roster · 1 employee')).toBeInTheDocument()
    expect(screen.getByText('priya.raj@emids.com')).toBeInTheDocument()
  })
})

describe('App — the manager view is gated on the roster and the cycle window', () => {
  /** A cycle whose manager window began long ago / begins long from now —
      wall-clock-proof constants for the window gate. */
  const OPEN_CYCLE = {
    ok: true,
    settings: {
      reviewYear: 2026,
      submissionDeadline: '2026-01-15T23:59:00+00:00',
      goalSubmissionDeadline: '2027-12-31',
      managerReviewStart: '2020-01-16',
      managerReviewEnd: '2027-12-31',
      hrApprovalReleaseBy: '2028-01-01',
      employeeEligibilityDate: '',
    },
  }
  const CLOSED_CYCLE = {
    ...OPEN_CYCLE,
    settings: { ...OPEN_CYCLE.settings, managerReviewStart: '2999-01-16' },
  }

  beforeEach(() => {
    fetchManagerStatusMock.mockResolvedValue({ ok: true, isManager: false })
    fetchCycleSettingsMock.mockResolvedValue(OPEN_CYCLE)
  })

  it('redirects an employee who is not a manager to the dashboard', async () => {
    render(renderSignedInAsEmployee(['/manager/reviews']))

    expect(
      await screen.findByRole('heading', { name: 'Annual Performance Review 2026', level: 1 }),
    ).toBeInTheDocument()
  })

  it('the admin sidebar folds away above 900px and the opener brings it back', async () => {
    stubWideViewport()
    try {
      render(renderSignedInAsAdmin())
      const user = userEvent.setup()

      // jsdom applies no stylesheet — the fold shows as the shell-body class.
      // The rail starts collapsed: the menu click opens it, and a refresh
      // collapses it again (the fold is not persisted).
      expect(document.querySelector('.shell-body--rail-closed')).not.toBeNull()
      await user.click(screen.getByRole('button', { name: 'Open navigation' }))
      expect(document.querySelector('.shell-body--rail-closed')).toBeNull()
      await user.click(screen.getByRole('button', { name: 'Close navigation' }))
      expect(document.querySelector('.shell-body--rail-closed')).not.toBeNull()
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it('renders the manager sidebar for a reporting manager inside the open window', async () => {
    fetchManagerStatusMock.mockResolvedValue({ ok: true, isManager: true })
    fetchManagerReporteesMock.mockResolvedValue({ ok: true, reportees: [] })

    render(renderSignedInAsEmployee(['/manager/reviews']))
    const user = userEvent.setup()
    await user.click(await screen.findByRole('button', { name: 'Open navigation' }))

    const drawer = document.querySelector('.drawer')
    if (!(drawer instanceof HTMLElement)) throw new Error('drawer not found')
    const sections = within(drawer).getAllByRole('link')
    expect(sections.map((link) => link.textContent)).toEqual([
      'Self-evaluation',
      'Team submission',
      'Meeting',
    ])
  })

  it('keeps a manager in the locked manager view with the opens-on note before the window', async () => {
    fetchManagerStatusMock.mockResolvedValue({ ok: true, isManager: true })
    fetchCycleSettingsMock.mockResolvedValue(CLOSED_CYCLE)
    fetchManagerReporteesMock.mockResolvedValue({ ok: true, reportees: [] })

    render(renderSignedInAsEmployee(['/manager/reviews']))

    expect(await screen.findByText('Manager review opens on Jan. 16, 2999.')).toBeInTheDocument()
    // The shell renders, with the Meeting surface inert until the window.
    expect(await screen.findByRole('button', { name: 'Open navigation' })).toBeInTheDocument()
    const user = userEvent.setup()
    await user.click(screen.getByRole('button', { name: 'Open navigation' }))
    const drawer = document.querySelector('.drawer')
    if (!(drawer instanceof HTMLElement)) throw new Error('drawer not found')
    expect(within(drawer).queryByRole('link', { name: 'Meeting' })).not.toBeInTheDocument()
    expect(within(drawer).getByText('Meeting')).toBeInTheDocument()
  })

  it('keeps a manager on the employee dashboard while the window is closed', async () => {
    fetchManagerStatusMock.mockResolvedValue({ ok: true, isManager: true })
    fetchCycleSettingsMock.mockResolvedValue(CLOSED_CYCLE)

    render(renderSignedInAsEmployee(['/dashboard']))

    expect(
      await screen.findByRole('heading', { name: 'Annual Performance Review 2026', level: 1 }),
    ).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Open navigation' })).not.toBeInTheDocument()
  })

  it('wraps the dashboard in the manager shell at /dashboard once the window has begun', async () => {
    fetchManagerStatusMock.mockResolvedValue({ ok: true, isManager: true })
    fetchManagerReporteesMock.mockResolvedValue({ ok: true, reportees: [] })

    render(renderSignedInAsEmployee(['/dashboard']))
    const user = userEvent.setup()

    expect(
      await screen.findByRole('heading', { name: 'Annual Performance Review 2026', level: 1 }),
    ).toBeInTheDocument()
    await user.click(await screen.findByRole('button', { name: 'Open navigation' }))
    const drawer = document.querySelector('.drawer')
    if (!(drawer instanceof HTMLElement)) throw new Error('drawer not found')
    const selfEvaluationLink = within(drawer).getByRole('link', { name: 'Self-evaluation' })
    expect(selfEvaluationLink).toHaveClass('is-active')
  })

  it('routes /manager to the team submissions tab', async () => {
    fetchManagerStatusMock.mockResolvedValue({ ok: true, isManager: true })
    fetchManagerReporteesMock.mockResolvedValue({ ok: true, reportees: [] })

    render(renderSignedInAsEmployee(['/manager']))

    expect(await screen.findByRole('button', { name: 'Open navigation' })).toBeInTheDocument()
  })

  it('lands a signed-in manager on the team board once the window has begun', async () => {
    fetchManagerStatusMock.mockResolvedValue({ ok: true, isManager: true })
    fetchManagerReporteesMock.mockResolvedValue({ ok: true, reportees: [] })

    render(renderSignedInAsEmployee(['/']))
    const user = userEvent.setup()

    await user.click(await screen.findByRole('button', { name: 'Open navigation' }))
    const drawer = document.querySelector('.drawer')
    if (!(drawer instanceof HTMLElement)) throw new Error('drawer not found')
    expect(within(drawer).getByRole('link', { name: 'Team submission' })).toHaveClass('is-active')
  })

  it('lands a manager before the window in the locked manager view', async () => {
    fetchManagerStatusMock.mockResolvedValue({ ok: true, isManager: true })
    fetchCycleSettingsMock.mockResolvedValue(CLOSED_CYCLE)
    fetchManagerReporteesMock.mockResolvedValue({ ok: true, reportees: [] })

    render(renderSignedInAsEmployee(['/']))

    expect(await screen.findByText('Manager review opens on Jan. 16, 2999.')).toBeInTheDocument()
    expect(await screen.findByRole('button', { name: 'Open navigation' })).toBeInTheDocument()
  })

  it('lands an employee who is not a manager on their dashboard', async () => {
    render(renderSignedInAsEmployee(['/']))

    expect(
      await screen.findByRole('heading', { name: 'Annual Performance Review 2026', level: 1 }),
    ).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Open navigation' })).not.toBeInTheDocument()
  })

  it('redirects the old /manager/self-evaluation URL onto /dashboard inside the manager shell', async () => {
    fetchManagerStatusMock.mockResolvedValue({ ok: true, isManager: true })
    fetchManagerReporteesMock.mockResolvedValue({ ok: true, reportees: [] })

    render(renderSignedInAsEmployee(['/manager/self-evaluation']))
    const user = userEvent.setup()

    expect(
      await screen.findByRole('heading', { name: 'Annual Performance Review 2026', level: 1 }),
    ).toBeInTheDocument()
    await user.click(await screen.findByRole('button', { name: 'Open navigation' }))
    const drawer = document.querySelector('.drawer')
    if (!(drawer instanceof HTMLElement)) throw new Error('drawer not found')
    const selfEvaluationLink = within(drawer).getByRole('link', { name: 'Self-evaluation' })
    expect(selfEvaluationLink).toHaveClass('is-active')
  })
})

describe('App — signed-out users are routed to sign-in', () => {
  beforeEach(() => {
    signOutBeforeRender()
  })

  it('shows the sign-in page when no session exists', async () => {
    render(renderApp(['/users']))
    expect(await screen.findByRole('heading', { name: 'Welcome', level: 1 })).toBeInTheDocument()
  })

  it('returns to the guarded route after a successful sign-in', async () => {
    render(renderApp(['/dashboard']))
    const user = userEvent.setup()

    // The boot splash holds the interface while the server-side cookie is
    // checked; the form appears once no session is waiting to be adopted.
    await user.click(await screen.findByRole('button', { name: 'or sign in with username' }))
    await user.type(screen.getByLabelText('Username'), 'asha_menon@emids.com')
    await user.type(screen.getByLabelText('Password'), 'Portal@2026')
    await user.click(screen.getByRole('button', { name: 'Sign in' }))

    expect(await screen.findByRole('heading', { name: 'Annual Performance Review 2026', level: 1 })).toBeInTheDocument()
  })
})