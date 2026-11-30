import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, vi } from 'vitest'
import { AdminStoreProvider } from '../../src/state/AdminContext'
import { AuthProvider } from '../../src/state/AuthContext'
import { NotifyPage } from '../../src/pages/NotifyPage'
import type {
  CycleSettings,
  Employee,
  RosterFacets,
  ReviewStatusWire,
} from '../../src/lib/types'

const {
  fetchReviewBoardMock,
  fetchEmployeeFacetsMock,
  fetchCycleSettingsMock,
  sendSelfEvalRemindersMock,
} = vi.hoisted(() => ({
  fetchReviewBoardMock: vi.fn(),
  fetchEmployeeFacetsMock: vi.fn(),
  fetchCycleSettingsMock: vi.fn(),
  sendSelfEvalRemindersMock: vi.fn(),
}))
vi.mock('../../src/lib/api', async (importOriginal) => ({
  ...(await importOriginal()),
  fetchReviewBoard: fetchReviewBoardMock,
  fetchEmployeeFacets: fetchEmployeeFacetsMock,
  fetchCycleSettings: fetchCycleSettingsMock,
  sendSelfEvalReminders: sendSelfEvalRemindersMock,
  setApiIdentity: vi.fn(),
}))

function employee(employeeId: string, name: string, email: string): Employee {
  return {
    employeeId,
    name,
    email,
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
    status: 'Active',
    joiningDate: '',
  }
}

const ASHA = employee('EMP-V001', 'Asha Menon', 'asha_menon@emids.com')
const BILAL = employee('EMP-V002', 'Bilal Khan', 'bilal.khan@emids.com')

const FACETS: RosterFacets = {
  designations: ['Engineer', 'Product Manager'],
  locations: ['India', 'Singapore'],
  orgs: ['Delivery', 'Quality'],
  businessUnits: ['Payer Digital', 'Provider Solutions'],
  businessPartners: ['John D'],
  reportingManagers: ['Priya Raghavan'],
  employmentStatuses: ['Active'],
  currentAccounts: ['Cigna One', 'Molina Member Portal'],
  projects: ['Patient Portal'],
  deliveryHeads: ['Arumugam Thiraviam'],
  deliveryManagers: ['Priya Raghavan'],
}

const SETTINGS: CycleSettings = {
  reviewYear: 2026,
  submissionDeadline: '2027-01-15T23:59:00+00:00',
  managerReviewStart: '2027-01-16',
  managerReviewEnd: '2027-02-15',
  hrApprovalReleaseBy: '2027-03-01',
  employeeEligibilityDate: '',
}

function boardRow(
  employee: Employee,
  status: ReviewStatusWire['status'],
  progressPercent: number | null,
): ReviewStatusWire {
  return { employee, status, submittedAt: null, progressPercent }
}

/** One board page: Asha owns a third of her form, Bilal submitted (no
    meter — his pill answers, and no checkbox may be claimable for him). */
function boardPage(rows: ReviewStatusWire[] = [boardRow(ASHA, 'self_evaluation_in_progress', 33), boardRow(BILAL, 'self_evaluation_completed', null)]) {
  return {
    ok: true,
    board: {
      reviews: rows,
      total: rows.length,
      page: 1,
      pageSize: 10,
      statusCounts: {
        self_evaluation_in_progress: 1,
        self_evaluation_completed: 1,
      },
    },
  }
}

function page(): React.ReactElement {
  return (
    <AdminStoreProvider>
      <AuthProvider>
        <NotifyPage />
      </AuthProvider>
    </AdminStoreProvider>
  )
}

function rowOf(name: string): HTMLElement {
  return screen.getByText(name).closest('tr') as HTMLElement
}

beforeEach(() => {
  window.localStorage.clear()
  fetchReviewBoardMock.mockReset()
  fetchEmployeeFacetsMock.mockReset()
  fetchCycleSettingsMock.mockReset()
  sendSelfEvalRemindersMock.mockReset()
  fetchReviewBoardMock.mockResolvedValue(boardPage())
  fetchEmployeeFacetsMock.mockResolvedValue({ ok: true, facets: FACETS })
  fetchCycleSettingsMock.mockResolvedValue({ ok: true, settings: SETTINGS })
})

describe('NotifyPage', () => {
  it('cuts a long name at sixteen characters and carries the whole name as its title', async () => {
    const longName = 'Padigapati Venkata Lakshmi Narayana Reddy'
    const longNamed = employee('EMP-V900', longName, 'padigapati.reddy@emids.com')
    fetchReviewBoardMock.mockResolvedValue(
      boardPage([boardRow(longNamed, 'self_evaluation_completed', null)]),
    )
    render(page())

    const truncated = await screen.findByTitle(longName)
    expect(truncated).toHaveTextContent('Padigapati Venka...')
  })

  it('narrows the read between the two bucket tabs and clears on a second click', async () => {
    const user = userEvent.setup()
    render(page())
    await screen.findByText('Asha Menon')

    await user.click(screen.getByRole('button', { name: 'Not submitted · 1' }))
    await waitFor(() => {
      expect(fetchReviewBoardMock).toHaveBeenCalledWith(
        expect.objectContaining({ status: 'self_evaluation_open' }),
      )
    })

    await user.click(screen.getByRole('button', { name: 'Submitted · 1' }))
    await waitFor(() => {
      expect(fetchReviewBoardMock).toHaveBeenCalledWith(
        expect.objectContaining({ status: 'self_evaluation_completed' }),
      )
    })
    // The Submitted view lays the checkboxes off — nothing there to claim.
    expect(screen.queryByRole('checkbox')).not.toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Submitted · 1' }))
    await waitFor(() => {
      expect(fetchReviewBoardMock).toHaveBeenCalledWith(
        expect.objectContaining({ status: 'all' }),
      )
    })
  })

  it('renders the board rows with each employee progress meter', async () => {
    render(page())

    expect(await screen.findByText('Asha Menon')).toBeInTheDocument()
    expect(screen.getByText('Bilal Khan')).toBeInTheDocument()
    const meter = screen.getByRole('meter', { name: 'Self-evaluation' })
    expect(meter).toHaveAttribute('aria-valuenow', '33')
    expect(screen.getByText('33%')).toBeInTheDocument()
    // Bilal's submitted row speaks through the pill, not a meter.
    expect(
      within(rowOf('Bilal Khan')).getByText('Self-evaluation completed'),
    ).toBeInTheDocument()
  })

  it('claims individual rows through their checkboxes and counts them', async () => {
    const user = userEvent.setup()
    render(page())

    await user.click(await screen.findByRole('checkbox', { name: 'Select Asha Menon' }))

    expect(screen.getByText('1 selected')).toBeInTheDocument()
    // The Send button answers the selection.
    expect(screen.getByRole('button', { name: 'Send reminders' })).toBeEnabled()
  })

  it('offers no checkbox for a submitted row', async () => {
    render(page())
    await screen.findByText('Asha Menon')

    expect(within(rowOf('Bilal Khan')).queryAllByRole('checkbox')).toHaveLength(0)
  })

  it('select-all checks every selectable row on the page', async () => {
    const user = userEvent.setup()
    render(page())
    await screen.findByText('Asha Menon')

    await user.click(screen.getByRole('checkbox', { name: 'Select all listed employees' }))

    expect(
      screen.getByRole('checkbox', { name: 'Select Asha Menon' }),
    ).toBeChecked()
    expect(screen.getByText('1 selected')).toBeInTheDocument()
  })

  it('keeps Send disabled with no selection', async () => {
    render(page())

    await screen.findByText('Asha Menon')
    expect(screen.getByRole('button', { name: 'Send reminders' })).toBeDisabled()
  })

  it('confirms, sends the selection, and reads back sent and skipped', async () => {
    const user = userEvent.setup()
    sendSelfEvalRemindersMock.mockResolvedValue({
      ok: true,
      summary: {
        reviewYear: 2026,
        deadline: '2027-01-15T23:59:00Z',
        sentCount: 1,
        failedCount: 0,
        skipped: [{ employeeId: 'EMP-V002', email: 'bilal.khan@emids.com', name: 'Bilal Khan', reason: 'already_submitted' }],
      },
    })
    render(page())
    await user.click(await screen.findByRole('checkbox', { name: 'Select Asha Menon' }))
    await user.click(screen.getByRole('button', { name: 'Send reminders' }))

    const dialog = await screen.findByRole('dialog', { name: 'Send reminders' })
    expect(within(dialog).getByText(/Send a completion reminder to 1 employee/)).toBeInTheDocument()
    expect(within(dialog).getByText(/Send a completion reminder to 1 employee/)).toBeInTheDocument()
    expect(dialog.textContent).toContain('15 January 2027')

    await user.click(within(dialog).getByRole('button', { name: 'Send reminders' }))

    await waitFor(() => {
      expect(sendSelfEvalRemindersMock).toHaveBeenCalledWith({ employeeIds: ['EMP-V001'] })
    })
    expect(await screen.findByText('Sent 1 reminder. 1 skipped (already submitted).')).toBeInTheDocument()
    // The send emptied the selection.
    expect(await screen.findByText('0 selected')).toBeInTheDocument()
  })

  it('surfaces transport failures as an error toast', async () => {
    const user = userEvent.setup()
    sendSelfEvalRemindersMock.mockResolvedValue({
      ok: true,
      summary: { reviewYear: 2026, deadline: '2027-01-15T23:59:00Z', sentCount: 0, failedCount: 1, skipped: [] },
    })
    render(page())
    await user.click(await screen.findByRole('checkbox', { name: 'Select Asha Menon' }))
    await user.click(screen.getByRole('button', { name: 'Send reminders' }))
    const dialog = await screen.findByRole('dialog', { name: 'Send reminders' })
    await user.click(within(dialog).getByRole('button', { name: 'Send reminders' }))

    expect(
      await screen.findByText('1 recipient could not be emailed — the transport failed, the recipients stay selected.'),
    ).toBeInTheDocument()
  })

  it('surfaces a refused send as its detail toast', async () => {
    const user = userEvent.setup()
    sendSelfEvalRemindersMock.mockResolvedValue({
      ok: false,
      detail: 'Select at least one employee.',
      code: 'selection_empty',
    })
    render(page())
    await user.click(await screen.findByRole('checkbox', { name: 'Select Asha Menon' }))
    await user.click(screen.getByRole('button', { name: 'Send reminders' }))
    const dialog = await screen.findByRole('dialog', { name: 'Send reminders' })
    await user.click(within(dialog).getByRole('button', { name: 'Send reminders' }))

    expect(await screen.findByText('Select at least one employee.')).toBeInTheDocument()
  })
})
