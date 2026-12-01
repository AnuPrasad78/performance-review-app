import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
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
  fetchNotifiedRemindersMock,
  fetchScheduledRemindersMock,
  scheduleSelfEvalRemindersMock,
  cancelScheduledReminderMock,
} = vi.hoisted(() => ({
  fetchReviewBoardMock: vi.fn(),
  fetchEmployeeFacetsMock: vi.fn(),
  fetchCycleSettingsMock: vi.fn(),
  sendSelfEvalRemindersMock: vi.fn(),
  fetchScheduledRemindersMock: vi.fn(),
  fetchNotifiedRemindersMock: vi.fn(),
  scheduleSelfEvalRemindersMock: vi.fn(),
  cancelScheduledReminderMock: vi.fn(),
}))
vi.mock('../../src/lib/api', async (importOriginal) => ({
  ...(await importOriginal()),
  fetchReviewBoard: fetchReviewBoardMock,
  fetchEmployeeFacets: fetchEmployeeFacetsMock,
  fetchCycleSettings: fetchCycleSettingsMock,
  sendSelfEvalReminders: sendSelfEvalRemindersMock,
  fetchScheduledReminders: fetchScheduledRemindersMock,
  fetchNotifiedReminders: fetchNotifiedRemindersMock,
  scheduleSelfEvalReminders: scheduleSelfEvalRemindersMock,
  cancelScheduledReminder: cancelScheduledReminderMock,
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
  goalSubmissionDeadline: '2027-02-15',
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
  fetchScheduledRemindersMock.mockReset()
  fetchNotifiedRemindersMock.mockReset()
  scheduleSelfEvalRemindersMock.mockReset()
  cancelScheduledReminderMock.mockReset()
  fetchReviewBoardMock.mockResolvedValue(boardPage())
  fetchEmployeeFacetsMock.mockResolvedValue({ ok: true, facets: FACETS })
  fetchCycleSettingsMock.mockResolvedValue({ ok: true, settings: SETTINGS })
  // No scheduled promises by default — the strip stays out of the way.
  fetchScheduledRemindersMock.mockResolvedValue({ ok: true, reminders: [] })
  fetchNotifiedRemindersMock.mockResolvedValue({ ok: true, entries: [] })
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

  it('schedules the selection at a picked moment instead of sending now', async () => {
    const user = userEvent.setup()
    scheduleSelfEvalRemindersMock.mockResolvedValue({
      ok: true,
      reminder: {
        id: 1,
        scheduledAt: '2026-12-05T09:00:00.000Z',
        adminEmail: 'qa.admin1@emids.com',
        employeeCount: 1,
        status: 'pending',
        sentSummary: null,
      },
    })
    render(page())
    await user.click(await screen.findByRole('checkbox', { name: 'Select Asha Menon' }))
    await user.click(screen.getByRole('button', { name: 'Send reminders' }))
    await user.click(
      within(await screen.findByRole('dialog', { name: 'Send reminders' })).getByRole(
        'button',
        { name: 'Schedule reminder' },
      ),
    )
    const dialog = await screen.findByRole('dialog', { name: 'Schedule reminder' })
    const input = within(dialog).getByLabelText('SEND AT')
    await user.clear(input)
    await user.type(input, '2026-12-05T09:00')
    await user.click(within(dialog).getByRole('button', { name: 'Schedule reminder' }))

    await waitFor(() => {
      expect(scheduleSelfEvalRemindersMock).toHaveBeenCalledWith({
        employeeIds: ['EMP-V001'],
        // The local wall-clock instant rides the wire in ISO; the machine's
        // own zone decides the offset, so only the shape is pinned here.
        scheduledAt: expect.any(String),
      })
    })
    // The toast says the chosen moment; the machine's zone decides the
    // clock part, so only the shape is pinned.
    expect(await screen.findByText(/Reminder scheduled for .+Dec, \d{1,2}:\d{2}/)).toBeInTheDocument()
    // The immediate path stayed out of this flow.
    expect(sendSelfEvalRemindersMock).not.toHaveBeenCalled()
    expect(await screen.findByText('0 selected')).toBeInTheDocument()
  })

  it('refuses a schedule in the past without leaving the picking step', async () => {
    const user = userEvent.setup()
    render(page())
    await user.click(await screen.findByRole('checkbox', { name: 'Select Asha Menon' }))
    await user.click(screen.getByRole('button', { name: 'Send reminders' }))
    await user.click(
      within(await screen.findByRole('dialog', { name: 'Send reminders' })).getByRole(
        'button',
        { name: 'Schedule reminder' },
      ),
    )
    const dialog = await screen.findByRole('dialog', { name: 'Schedule reminder' })
    const input = within(dialog).getByLabelText('SEND AT')
    // A datetime-local mask under jsdom refuses typed junk; the change event
    // is the honest way to put an impossible value on the control.
    fireEvent.change(input, { target: { value: '2020-01-01T10:00' } })
    await user.click(within(dialog).getByRole('button', { name: 'Schedule reminder' }))

    expect(await screen.findByText('Pick a moment in the future.')).toBeInTheDocument()
    expect(screen.getByRole('dialog', { name: 'Schedule reminder' })).toBeInTheDocument()
  })

  it('lists the scheduled reminders above the table and cancels them', async () => {
    const user = userEvent.setup()
    fetchScheduledRemindersMock.mockResolvedValue({
      ok: true,
      reminders: [
        {
          id: 7,
          scheduledAt: '2026-12-05T09:00:00.000Z',
          adminEmail: 'qa.admin1@emids.com',
          employeeCount: 3,
          status: 'pending',
          sentSummary: null,
        },
      ],
    })
    cancelScheduledReminderMock.mockResolvedValue({
      ok: true,
      reminder: {
        id: 7,
        scheduledAt: '2026-12-05T09:00:00.000Z',
        adminEmail: 'qa.admin1@emids.com',
        employeeCount: 3,
        status: 'cancelled',
        sentSummary: null,
      },
    })
    render(page())

    const row = await screen.findByText(/Reminder for 3 employees/)
    expect(row).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Cancel' }))

    expect(await screen.findByText('The scheduled reminder was cancelled.')).toBeInTheDocument()
    expect(fetchScheduledRemindersMock).toHaveBeenCalled()
  })

  it('opens on the not-submitted bucket, widens through the tabs, and clears on a re-click', async () => {
    const user = userEvent.setup()
    render(page())
    // Arrival reads the not-yet-done; the page's one job is nudging them.
    await screen.findByText('Asha Menon')
    expect(fetchReviewBoardMock).toHaveBeenCalledWith(
      expect.objectContaining({ status: 'self_evaluation_open' }),
    )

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

    await user.click(screen.getByRole('button', { name: 'Not submitted · 1' }))
    await waitFor(() => {
      expect(fetchReviewBoardMock).toHaveBeenCalledWith(
        expect.objectContaining({ status: 'self_evaluation_open' }),
      )
    })
  })

  it('renders the board rows with each employee progress percent', async () => {
    render(page())

    expect(await screen.findByText('Asha Menon')).toBeInTheDocument()
    expect(screen.getByText('Bilal Khan')).toBeInTheDocument()
    expect(screen.getByText('33%')).toBeInTheDocument()
    // Bilal's submitted row speaks through the pill, not a meter.
    expect(
      within(rowOf('Bilal Khan')).getByText('Self-evaluation completed'),
    ).toBeInTheDocument()
  })

  it('shows the notified ledger with the live countdown for pending sends', async () => {
    const user = userEvent.setup()
    fetchNotifiedRemindersMock.mockResolvedValue({
      ok: true,
      entries: [
        {
          employee: employee('EMP-V900', 'Padigapati Reddy', 'padigapati.reddy@emids.com'),
          state: 'scheduled',
          emailedAt: null,
          sendAt: '2026-12-05T09:00:00.000Z',
        },
        {
          employee: employee('EMP-V001', 'Asha Menon', 'asha_menon@emids.com'),
          state: 'sent',
          emailedAt: '2026-11-30T12:00:00.000Z',
          sendAt: null,
        },
      ],
    })
    render(page())
    await screen.findByText('Not submitted · 1')

    await user.click(screen.getByRole('button', { name: 'Notified · 2' }))

    // The pending send first, with its moment and its tick; the mail
    // history under it, with the second it left. The machine's zone sets
    // the clock part, so only the day is pinned.
    expect(await screen.findByText(/Scheduled · 5 Dec/)).toBeInTheDocument()
    expect(screen.getByText(/in \d+d \d+h/)).toBeInTheDocument()
    expect(screen.getByText(/Notified · 30 Nov/)).toBeInTheDocument()
  })

  it('reads a fully drafted row as sign-off pending instead of a percentage', async () => {
    fetchReviewBoardMock.mockResolvedValue(
      boardPage([boardRow(ASHA, 'self_evaluation_in_progress', 100)]),
    )
    render(page())

    expect(await screen.findByText('Sign-off pending')).toBeInTheDocument()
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

    await user.click(within(dialog).getByRole('button', { name: 'Send right away' }))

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
    await user.click(within(dialog).getByRole('button', { name: 'Send right away' }))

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
    await user.click(within(dialog).getByRole('button', { name: 'Send right away' }))

    expect(await screen.findByText('Select at least one employee.')).toBeInTheDocument()
  })
})
