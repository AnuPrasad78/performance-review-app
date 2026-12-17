import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { beforeEach, vi } from 'vitest'
import { AdminStoreProvider } from '../src/state/AdminContext'
import { AuthProvider } from '../src/state/AuthContext'
import { AppRoutes } from '../src/App'
import type { AuthSession } from '../src/lib/authStore'
import type {
  AdminActivityEntry,
  AdminUserRecord,
  SelfEvaluationWire,
} from '../src/lib/types'

const {
  fetchAdminUsersMock,
  createAdminUserMock,
  deactivateAdminUserMock,
  reactivateAdminUserMock,
  setAdminUserAccessMock,
  setAdminUserScopeMock,
  fetchAdminActivityMock,
  downloadAdminActivityCsvMock,
  fetchEmployeesMock,
  fetchEmployeeFacetsMock,
  fetchReviewBoardMock,
  fetchSelfEvaluationMock,
  fetchSessionMock,
  fetchCycleSettingsMock,
} = vi.hoisted(() => ({
  fetchAdminUsersMock: vi.fn(),
  createAdminUserMock: vi.fn(),
  deactivateAdminUserMock: vi.fn(),
  reactivateAdminUserMock: vi.fn(),
  setAdminUserAccessMock: vi.fn(),
  setAdminUserScopeMock: vi.fn(),
  fetchAdminActivityMock: vi.fn(),
  downloadAdminActivityCsvMock: vi.fn(),
  fetchEmployeesMock: vi.fn(),
  fetchEmployeeFacetsMock: vi.fn(),
  fetchReviewBoardMock: vi.fn(),
  fetchSelfEvaluationMock: vi.fn(),
  fetchSessionMock: vi.fn(),
  fetchCycleSettingsMock: vi.fn(),
}))

vi.mock('../src/lib/api', async (importOriginal) => ({
  ...(await importOriginal()),
  fetchAdminUsers: fetchAdminUsersMock,
  createAdminUser: createAdminUserMock,
  deactivateAdminUser: deactivateAdminUserMock,
  reactivateAdminUser: reactivateAdminUserMock,
  setAdminUserAccess: setAdminUserAccessMock,
  setAdminUserScope: setAdminUserScopeMock,
  fetchAdminActivity: fetchAdminActivityMock,
  downloadAdminActivityCsv: downloadAdminActivityCsvMock,
  fetchEmployees: fetchEmployeesMock,
  fetchEmployeeFacets: fetchEmployeeFacetsMock,
  fetchReviewBoard: fetchReviewBoardMock,
  fetchSelfEvaluation: fetchSelfEvaluationMock,
  fetchSession: fetchSessionMock,
  fetchCycleSettings: fetchCycleSettingsMock,
  setApiIdentity: vi.fn(),
}))

fetchCycleSettingsMock.mockResolvedValue({
  ok: false,
  detail: 'No review cycle configured.',
  code: 'cycle_missing',
})

const ADMIN_ROWS: AdminUserRecord[] = [
  {
    email: 'boss@emids.com',
    displayName: null,
    source: 'config',
    status: 'ACTIVE',
    accessLevel: 'full',
    businessUnit: null,
    businessPartner: null,
    deliveryHead: null,
    canDownloadReviews: true,
    createdBy: null,
    createdAt: null,
    deactivatedAt: null,
    deactivatedBy: null,
    adminAccountId: null,
  },
  {
    email: 'team.admin@emids.com',
    displayName: 'Team Admin',
    source: 'database',
    status: 'ACTIVE',
    accessLevel: 'edit',
    businessUnit: null,
    businessPartner: null,
    deliveryHead: null,
    canDownloadReviews: true,
    createdBy: 'boss@emids.com',
    createdAt: '2026-12-11T09:00:00Z',
    deactivatedAt: null,
    deactivatedBy: null,
    adminAccountId: 1,
  },
]

const LOG_ROWS: AdminActivityEntry[] = [
  {
    logId: 7,
    actorEmail: 'team.admin@emids.com',
    actorRole: 'admin',
    action: 'roster_csv_analyzed',
    detail: { filename: 'roster.csv', imported: 8, duplicatesSkipped: 0, conflicts: 0 },
    csvFilename: 'roster.csv',
    csvAvailable: true,
    createdAt: '2026-12-11T09:00:00Z',
  },
  {
    logId: 3,
    actorEmail: 'boss@emids.com',
    actorRole: 'master_admin',
    action: 'nudge_sent',
    detail: { sent: 2, failed: 0, skipped: 1 },
    csvFilename: null,
    csvAvailable: false,
    createdAt: '2026-12-10T09:00:00Z',
  },
  {
    logId: 5,
    actorEmail: 'boss@emids.com',
    actorRole: 'master_admin',
    action: 'admin_deactivated',
    detail: { email: 'old.admin@emids.com' },
    csvFilename: null,
    csvAvailable: false,
    createdAt: '2026-12-10T08:00:00Z',
  },
  {
    logId: 12,
    actorEmail: 'team.admin@emids.com',
    actorRole: 'admin',
    action: 'user_edited',
    detail: { employeeId: 'EMP-V001', changes: { status: 'Inactive' } },
    csvFilename: null,
    csvAvailable: false,
    createdAt: '2026-12-10T07:00:00Z',
  },
]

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
  responses: { contribution: '', strengths: '', development: '', support: '' },
  managerComments: { contribution: '', strengths: '', development: '', support: '' },
  overallRating: null,
  overallSummary: '',
  priorManagerReview: null,
  managerRating: null,
  managerOverallComments: '',
  forwardCommitments: [],
  commitmentsEditable: true,
  lastSavedAt: null,
}

const SESSION_KEY = 'performance-review.session.v1'
const MASTER_SESSION: AuthSession = {
  email: 'boss@emids.com',
  name: 'Boss Person',
  role: 'master_admin',
  accessLevel: 'full',
}
const PLAIN_ADMIN_SESSION: AuthSession = {
  email: 'admin@emids.com',
  name: 'Review Administrator',
  role: 'admin',
  accessLevel: 'full',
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

function renderSignedInAs(session: AuthSession, initial: string[] = ['/']): React.ReactElement {
  signOutBeforeRender()
  window.localStorage.setItem(SESSION_KEY, JSON.stringify(session))
  return renderApp(initial)
}

async function openDrawer(): Promise<HTMLElement> {
  const user = userEvent.setup()
  await user.click(screen.getByRole('button', { name: 'Open navigation' }))
  const drawer = document.querySelector('.drawer')
  if (!(drawer instanceof HTMLElement)) throw new Error('drawer not found')
  return drawer
}

beforeEach(() => {
  fetchAdminUsersMock.mockResolvedValue({ ok: true, admins: ADMIN_ROWS })
  createAdminUserMock.mockResolvedValue({
    ok: true,
    admin: {
      ...ADMIN_ROWS[1],
      email: 'new.admin@emids.com',
      displayName: null,
      accessLevel: 'view_only',
      adminAccountId: 2,
    },
  })
  deactivateAdminUserMock.mockResolvedValue({
    ok: true,
    admin: { ...ADMIN_ROWS[1], status: 'INACTIVE', deactivatedBy: 'boss@emids.com', deactivatedAt: '2026-12-11T10:00:00Z' },
  })
  reactivateAdminUserMock.mockResolvedValue({
    ok: true,
    admin: { ...ADMIN_ROWS[1], status: 'ACTIVE', deactivatedBy: null, deactivatedAt: null },
  })
  setAdminUserAccessMock.mockResolvedValue({
    ok: true,
    admin: { ...ADMIN_ROWS[1], accessLevel: 'view_only' },
  })
  setAdminUserScopeMock.mockResolvedValue({
    ok: true,
    admin: { ...ADMIN_ROWS[1], businessUnit: 'Claims', deliveryHead: 'Ramesh Gupta' },
  })
  fetchAdminActivityMock.mockResolvedValue({
    ok: true,
    entries: LOG_ROWS,
    total: 2,
    limit: 10,
    offset: 0,
  })
  downloadAdminActivityCsvMock.mockResolvedValue({ ok: true, blob: new Blob(['a,b'], { type: 'text/csv' }) })
  fetchEmployeesMock.mockResolvedValue({ ok: true, employees: [], total: 0, page: 1, pageSize: 10 })
  fetchEmployeeFacetsMock.mockResolvedValue({
    ok: true,
    facets: { designations: [], locations: [], orgs: [], businessUnits: ['Claims'], businessPartners: ['Priya Nair'], reportingManagers: [], employmentStatuses: [], currentAccounts: [], projects: [], deliveryHeads: ['Ramesh Gupta'], deliveryManagers: [] },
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

describe('master admin — the drawer and its routes', () => {
  it('shows a plain admin exactly the five base sections — no Administration group', async () => {
    render(renderSignedInAs(PLAIN_ADMIN_SESSION))
    const drawer = await openDrawer()
    expect(within(drawer).getAllByRole('link')).toHaveLength(5)
    expect(within(drawer).queryByRole('link', { name: 'Admin users' })).not.toBeInTheDocument()
  })

  it('withholds the upload section from an admin who may not upload', async () => {
    render(
      renderSignedInAs({ ...PLAIN_ADMIN_SESSION, accessLevel: 'view_only' }),
    )
    const drawer = await openDrawer()
    expect(within(drawer).getAllByRole('link')).toHaveLength(4)
    expect(within(drawer).queryByRole('link', { name: 'Employee data upload' })).not.toBeInTheDocument()
  })

  it('shows the master admin the Administration group and opens Admin users', async () => {
    render(renderSignedInAs(MASTER_SESSION))
    const drawer = await openDrawer()
    // A group renders as ONE link until it is visited — the children appear
    // only once it opens (visited, or one of them is the page on screen).
    expect(within(drawer).getAllByRole('link')).toHaveLength(6)

    const user = userEvent.setup()
    await user.click(within(drawer).getByRole('link', { name: 'Administration' }))
    expect(await screen.findByRole('heading', { name: 'Admin users', level: 1 })).toBeInTheDocument()

    // The group stays pinned open while its surface is in use: now the two
    // children ride beneath it.
    const drawerAgain = document.querySelector('.drawer')
    if (!(drawerAgain instanceof HTMLElement)) throw new Error('drawer not found')
    expect(within(drawerAgain).getAllByRole('link')).toHaveLength(8)
    expect(within(drawerAgain).getByRole('link', { name: 'Logs' })).toBeInTheDocument()
  })

  it('walks a plain admin deep-linking the master surface back to the console home', async () => {
    render(renderSignedInAs(PLAIN_ADMIN_SESSION, ['/admin-users']))
    expect(
      await screen.findByRole('heading', { name: 'Performance Review Progress', level: 1 }),
    ).toBeInTheDocument()
  })
})

describe('master admin — the Admin users page', () => {
  it('renders the merged view with the ladder words in the Access column', async () => {
    render(renderSignedInAs(MASTER_SESSION, ['/admin-users']))

    expect(await screen.findByText('Master · configuration')).toBeInTheDocument()
    expect(screen.getByText('Admin · managed')).toBeInTheDocument()
    expect(screen.getByText('Can edit users')).toBeInTheDocument()
    expect(screen.getByText('Master · full')).toBeInTheDocument()
  })

  it('pays out one page of admins and pagers through the rest', async () => {
    const dozen: AdminUserRecord[] = Array.from({ length: 12 }, (_unused, index) => ({
      email: `admin${index + 1}@emids.com`,
      displayName: null,
      source: 'database' as const,
      status: 'ACTIVE' as const,
      accessLevel: 'full' as const,
      businessUnit: null,
      businessPartner: null,
      deliveryHead: null,
      canDownloadReviews: true,
      createdBy: 'boss@emids.com',
      createdAt: '2026-12-11T09:00:00Z',
      deactivatedAt: null,
      deactivatedBy: null,
      adminAccountId: index + 1,
    }))
    fetchAdminUsersMock.mockResolvedValue({ ok: true, admins: dozen })
    render(renderSignedInAs(MASTER_SESSION, ['/admin-users']))
    const user = userEvent.setup()

    expect(await screen.findByText('admin1@emids.com')).toBeInTheDocument()
    expect(screen.queryByText('admin11@emids.com')).not.toBeInTheDocument()
    expect(screen.getByText('PAGE 1 OF 2')).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Next' }))

    expect(await screen.findByText('admin11@emids.com')).toBeInTheDocument()
    expect(screen.queryByText('admin1@emids.com')).not.toBeInTheDocument()
    expect(screen.getByText('PAGE 2 OF 2')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Next' })).toBeDisabled()
  })

  it('creates an admin with the chosen access level and reloads', async () => {
    render(renderSignedInAs(MASTER_SESSION, ['/admin-users']))
    const user = userEvent.setup()
    await screen.findByText('Admin · managed')

    await user.click(screen.getByRole('button', { name: 'Add admin' }))
    const dialog = screen.getByRole('dialog', { name: 'Add admin' })
    await user.type(within(dialog).getByLabelText('EMAIL ADDRESS'), 'new.admin@emids.com')
    await user.selectOptions(within(dialog).getByLabelText('USERS ACCESS'), 'view_only')
    await user.click(within(dialog).getByRole('button', { name: 'Add admin' }))

    expect(createAdminUserMock).toHaveBeenCalledWith(
      'new.admin@emids.com',
      'view_only',
      undefined,
      undefined,
      undefined,
      true,
    )
    expect(await screen.findByText('new.admin@emids.com can use the review console now, on All business units.')).toBeInTheDocument()
  })

  it('changes an access level through the dialog and reloads', async () => {
    render(renderSignedInAs(MASTER_SESSION, ['/admin-users']))
    const user = userEvent.setup()
    await screen.findByText('Admin · managed')

    await user.click(screen.getByRole('button', { name: 'Access' }))
    const dialog = screen.getByRole('dialog', { name: 'Change access' })
    expect(within(dialog).getByLabelText('USERS ACCESS')).toHaveValue('edit')
    await user.selectOptions(within(dialog).getByLabelText('USERS ACCESS'), 'view_only')
    await user.click(within(dialog).getByRole('button', { name: 'Update access' }))

    expect(setAdminUserAccessMock).toHaveBeenCalledWith(1, 'view_only', true)
    expect(
      await screen.findByText(
        'team.admin@emids.com now reads: View only · Can download reviews. The change applies at their next action.',
      ),
    ).toBeInTheDocument()
  })

  it('changes the whole scope through the dialog and reloads', async () => {
    render(renderSignedInAs(MASTER_SESSION, ['/admin-users']))
    const user = userEvent.setup()
    await screen.findByText('Admin · managed')

    await user.click(screen.getByRole('button', { name: 'Scope' }))
    const dialog = screen.getByRole('dialog', { name: 'Change scope' })
    await user.selectOptions(within(dialog).getByLabelText('BUSINESS UNIT'), 'Claims')
    await user.selectOptions(within(dialog).getByLabelText('DELIVERY HEAD'), 'Ramesh Gupta')
    await user.click(within(dialog).getByRole('button', { name: 'Update scope' }))

    expect(setAdminUserScopeMock).toHaveBeenCalledWith(1, {
      businessUnit: 'Claims',
      businessPartner: null,
      deliveryHead: 'Ramesh Gupta',
    })
    expect(
      await screen.findByText(
        'team.admin@emids.com now works on business unit Claims · delivery head Ramesh Gupta. The change applies at their next action.',
      ),
    ).toBeInTheDocument()
  })

  it('deactivates a managed admin and reloads', async () => {
    render(renderSignedInAs(MASTER_SESSION, ['/admin-users']))
    const user = userEvent.setup()
    await screen.findByText('Admin · managed')

    await user.click(screen.getByRole('button', { name: 'Deactivate' }))

    expect(deactivateAdminUserMock).toHaveBeenCalledWith(1)
    expect(
      await screen.findByText('team.admin@emids.com can no longer use the review console.'),
    ).toBeInTheDocument()
    expect(fetchAdminUsersMock.mock.calls.length).toBeGreaterThanOrEqual(2)
  })
})

describe('master admin — the activity Logs page', () => {
  it('reads the ledger in the page words, with a download only where bytes exist', async () => {
    render(renderSignedInAs(MASTER_SESSION, ['/admin-activity']))

    expect(await screen.findByText('Roster CSV analyzed')).toBeInTheDocument()
    expect(screen.getByText('Nudge sent')).toBeInTheDocument()
    expect(screen.getByText('roster.csv · 8 rows parsed')).toBeInTheDocument()
    const downloads = screen.getAllByRole('button', { name: 'Download' })
    expect(downloads).toHaveLength(1)
  })

  it('pays out one window of ledger rows per page and fetches the next offset', async () => {
    const dozen: AdminActivityEntry[] = Array.from({ length: 12 }, (_unused, index) => ({
      logId: index + 1,
      actorEmail: 'team.admin@emids.com',
      actorRole: 'admin',
      action: 'nudge_sent',
      detail: null,
      csvFilename: null,
      csvAvailable: false,
      createdAt: '2026-12-10T09:00:00Z',
    }))
    fetchAdminActivityMock.mockResolvedValue({
      ok: true,
      entries: dozen,
      total: 12,
      limit: 10,
      offset: 0,
    })
    render(renderSignedInAs(MASTER_SESSION, ['/admin-activity']))
    const user = userEvent.setup()

    expect(await screen.findByText('PAGE 1 OF 2')).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Next' }))

    // The next page is a SERVER read: the second window asks for offset 10.
    expect(fetchAdminActivityMock).toHaveBeenLastCalledWith({ limit: 10, offset: 10, since: null })
    expect(screen.getByText('PAGE 2 OF 2')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Next' })).toBeDisabled()
  })

  it('narrows to a window through the When funnel and highlights the chip', async () => {
    render(renderSignedInAs(MASTER_SESSION, ['/admin-activity']))
    const user = userEvent.setup()
    await screen.findByText('Roster CSV analyzed')

    await user.click(screen.getByRole('button', { name: 'Filter by When' }))
    await user.click(screen.getByRole('button', { name: 'Last 7 days' }))

    await waitFor(() =>
      expect(fetchAdminActivityMock).toHaveBeenLastCalledWith(
        expect.objectContaining({ limit: 10, offset: 0, since: expect.any(String) }),
      ),
    )
    // The applied window highlights at the table top: the chip names the
    // word and wears the server-filtered total.
    const chips = screen.getByRole('list', { name: 'Applied filters' })
    expect(within(chips).getByText('Last 7 days')).toBeInTheDocument()
    expect(within(chips).getByText('2')).toBeInTheDocument()
  })

  it('clears the window from the chip and refetches the whole history', async () => {
    render(renderSignedInAs(MASTER_SESSION, ['/admin-activity']))
    const user = userEvent.setup()
    await screen.findByText('Roster CSV analyzed')

    await user.click(screen.getByRole('button', { name: 'Filter by When' }))
    await user.click(screen.getByRole('button', { name: 'Last 7 days' }))
    await screen.findByRole('list', { name: 'Applied filters' })

    await user.click(screen.getByRole('button', { name: 'Remove When filter' }))

    await waitFor(() =>
      expect(fetchAdminActivityMock).toHaveBeenLastCalledWith(
        expect.objectContaining({ since: null }),
      ),
    )
    expect(screen.queryByRole('list', { name: 'Applied filters' })).not.toBeInTheDocument()
  })

  it('downloads the exact stored file for the row that carries it', async () => {
    render(renderSignedInAs(MASTER_SESSION, ['/admin-activity']))
    const user = userEvent.setup()
    await screen.findByText('Roster CSV analyzed')

    await user.click(screen.getByRole('button', { name: 'Download' }))

    expect(downloadAdminActivityCsvMock).toHaveBeenCalledWith(7)
  })

  it('names the target admin on the admin events', async () => {
    render(renderSignedInAs(MASTER_SESSION, ['/admin-activity']))

    // The Who column answers who acted; the Details column answers on
    // whom — the deactivated admin's address rides the event's detail.
    expect(await screen.findByText('old.admin@emids.com')).toBeInTheDocument()
    expect(screen.getByText('Admin deactivated')).toBeInTheDocument()
  })

  it('shows the edited user and the fields the patch carried', async () => {
    render(renderSignedInAs(MASTER_SESSION, ['/admin-activity']))

    // The edit row names the target roster row and the fields the
    // patch carried — the audit answer to 'who changed what'.
    expect(await screen.findByText('EMP-V001 · Status')).toBeInTheDocument()
    expect(screen.getByText('User edited')).toBeInTheDocument()
  })
})
