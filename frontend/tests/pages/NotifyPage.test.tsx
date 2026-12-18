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
  fetchReminderRecipientsMock,
} = vi.hoisted(() => ({
  fetchReviewBoardMock: vi.fn(),
  fetchEmployeeFacetsMock: vi.fn(),
  fetchCycleSettingsMock: vi.fn(),
  sendSelfEvalRemindersMock: vi.fn(),
  fetchScheduledRemindersMock: vi.fn(),
  fetchNotifiedRemindersMock: vi.fn(),
  scheduleSelfEvalRemindersMock: vi.fn(),
  cancelScheduledReminderMock: vi.fn(),
  fetchReminderRecipientsMock: vi.fn(),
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
  fetchReminderRecipients: fetchReminderRecipientsMock,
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
    reportingManagerEmail: 'priya.raghavan@emids.com',
    deliveryManagerEmail: 'priya.raghavan@emids.com',
    deliveryHeadEmail: 'arumugam.thiraviam@emids.com',
    businessPartnerEmail: 'john.d@emids.com',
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

function page(variant: 'nudge' | 'logs' = 'nudge'): React.ReactElement {
  return (
    <AdminStoreProvider>
      <AuthProvider>
        {variant === 'logs' ? <NotifyPage variant="logs" /> : <NotifyPage />}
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
  fetchReminderRecipientsMock.mockReset()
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
    // A hardcoded input grows stale the moment the calendar passes it — the
    // panel refuses a moment in the past. Always schedule a day out.
    const pad = (part: number): string => String(part).padStart(2, '0')
    const target = new Date(Date.now() + 24 * 60 * 60 * 1000)
    const sendAt =
      `${target.getFullYear()}-${pad(target.getMonth() + 1)}-${pad(target.getDate())}` +
      `T${pad(target.getHours())}:${pad(target.getMinutes())}`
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
    await user.type(input, sendAt)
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
    expect(await screen.findByText(/Reminder scheduled for \w{3}\. \d{1,2}, \d{1,2}:\d{2}/)).toBeInTheDocument()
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

  it('opens on the whole roster and narrows by Evaluation status from Search & Filter', async () => {
    const user = userEvent.setup()
    render(page())
    // Arrival reads every employee — no bucket word on the first read.
    await screen.findByText('Asha Menon')
    expect(fetchReviewBoardMock).toHaveBeenCalledWith(
      expect.objectContaining({ status: 'all' }),
    )

    await user.click(screen.getByRole('button', { name: 'Search, filter and sort' }))
    const panel = await screen.findByRole('dialog', { name: 'Search, filter and sort' })
    await user.selectOptions(
      within(panel).getByRole('combobox', { name: 'Filter by Evaluation status' }),
      'Self-evaluation completed',
    )
    await waitFor(() => {
      expect(fetchReviewBoardMock).toHaveBeenCalledWith(
        expect.objectContaining({ status: 'self_evaluation_completed' }),
      )
    })
  })

  it('renders the review status board columns for the roster rows', async () => {
    render(page())

    expect(await screen.findByText('Asha Menon')).toBeInTheDocument()
    expect(screen.getByText('Bilal Khan')).toBeInTheDocument()
    // Asha's row shows the roster profile columns the board carries; the
    // same two words sit in two columns (reporting and delivery manager).
    expect(within(rowOf('Asha Menon')).getAllByText('Priya Raghavan').length).toBeGreaterThanOrEqual(1)
    expect(within(rowOf('Asha Menon')).getByText('John D')).toBeInTheDocument()
    // Bilal's submitted row speaks through the status pill.
    expect(
      within(rowOf('Bilal Khan')).getByText('Self-evaluation completed'),
    ).toBeInTheDocument()
  })

  it('shows the self-evaluation fill percentage per row, blank once submitted', async () => {
    render(page())

    await screen.findByText('Asha Menon')
    // Asha owns a third of her form; Bilal's submitted row has no fill left.
    expect(within(rowOf('Asha Menon')).getByText('33%')).toBeInTheDocument()
    const blanks = within(rowOf('Bilal Khan')).getAllByText('-').length
    expect(blanks).toBeGreaterThan(0)
  })

  it('reads a fully drafted row as sign-off pending instead of a percentage', async () => {
    fetchReviewBoardMock.mockResolvedValue(
      boardPage([boardRow(ASHA, 'self_evaluation_in_progress', 100)]),
    )
    render(page())

    expect(await screen.findByText('Sign-off pending')).toBeInTheDocument()
  })

  it('shows applied-filter chips with the filtered employee count, one per word', async () => {
    const user = userEvent.setup()
    // 1 of the 2 mocked roster rows matches; the chip count reads the
    // table read's own total, not the page slice.
    fetchReviewBoardMock.mockResolvedValue(boardPage())
    render(page())
    await screen.findByText('Asha Menon')

    await user.click(screen.getByRole('button', { name: 'Search, filter and sort' }))
    const panel = await screen.findByRole('dialog', { name: 'Search, filter and sort' })
    await user.selectOptions(
      within(panel).getByRole('combobox', { name: 'Filter by Designation' }),
      'Engineer',
    )
    const bar = await screen.findByRole('list', { name: 'Applied filters' })
    const designationChip = await within(bar).findByText('Designation')
    const chipRow = designationChip.closest('span.filter-chips__chip') as HTMLElement
    expect(within(chipRow).getByText('Engineer')).toBeInTheDocument()
    expect(within(chipRow).getByText('2')).toBeInTheDocument()

    // A second filter: its chip joins the first, and both chips ride the
    // same live count the narrowed table reports.
    await user.selectOptions(
      within(panel).getByRole('combobox', { name: 'Filter by Business unit' }),
      'Payer Digital',
    )
    const countChips = await within(bar).findAllByText('2')
    expect(countChips).toHaveLength(2)

    // Removing one chip drops exactly its word from the composed query.
    await user.click(
      within(chipRow).getByRole('button', { name: 'Remove Designation filter' }),
    )
    await waitFor(() => {
      expect(fetchReviewBoardMock).toHaveBeenLastCalledWith(
        expect.objectContaining({ designation: undefined, businessUnit: 'Payer Digital' }),
      )
    })
  })

  it('orders chips by arrival and gives each its cumulative filtered count', async () => {
    const user = userEvent.setup()
    const pageOf = (total: number) => ({
      ok: true,
      board: {
        reviews: [],
        total,
        page: 1,
        pageSize: 10,
        statusCounts: { self_evaluation_in_progress: total },
      },
    })
    render(page())
    await screen.findByText('Asha Menon')

    await user.click(screen.getByRole('button', { name: 'Search, filter and sort' }))
    const panel = await screen.findByRole('dialog', { name: 'Search, filter and sort' })
    // First filter: 19 employees in its section — the table read's total.
    await user.selectOptions(
      within(panel).getByRole('combobox', { name: 'Filter by Business unit' }),
      'Payer Digital',
    )
    // The combined view now holds 9, so the board read answers 9 and the
    // prefix read — the first filter alone — answers 19.
    fetchReviewBoardMock.mockImplementation((sent: unknown) => {
      const requested = sent as { businessUnit?: string; designation?: string }
      return Promise.resolve(
        requested.businessUnit === 'Payer Digital' && requested.designation !== undefined
          ? pageOf(9)
          : pageOf(19),
      )
    })
    await user.selectOptions(
      within(panel).getByRole('combobox', { name: 'Filter by Designation' }),
      'Engineer',
    )

    const bar = await screen.findByRole('list', { name: 'Applied filters' })
    const chipRows = await within(bar).findAllByRole('listitem')
    if (chipRows[0] === undefined || chipRows[1] === undefined) {
      throw new Error('Expected two applied-filter chips, first one ordered by arrival.')
    }
    expect(within(chipRows[0]).getByText('Business unit')).toBeInTheDocument()
    expect(within(chipRows[0]).getByText('19')).toBeInTheDocument()
    expect(within(chipRows[1]).getByText('Designation')).toBeInTheDocument()
    expect(within(chipRows[1]).getByText('9')).toBeInTheDocument()
    // The prefix read asked for the first filter alone — no later word.
    await waitFor(() => {
      expect(fetchReviewBoardMock).toHaveBeenCalledWith(
        expect.objectContaining({ businessUnit: 'Payer Digital', designation: undefined }),
      )
    })
  })

  it('narrows by Evaluation status from the column header funnel', async () => {
    const user = userEvent.setup()
    render(page())
    await screen.findByText('Asha Menon')

    await user.click(screen.getByRole('button', { name: 'Filter by Evaluation status' }))
    const funnel = await screen.findByRole('dialog', { name: 'Filter by Evaluation status' })
    await user.click(within(funnel).getByRole('button', { name: 'Self-evaluation completed' }))

    await waitFor(() => {
      expect(fetchReviewBoardMock).toHaveBeenCalledWith(
        expect.objectContaining({ status: 'self_evaluation_completed' }),
      )
    })
  })

  it('logs one row per notification event, the newest moment first', async () => {
    // One employee with two events (a scanned mail and a pending promise),
    // another with their own mail — three rows, ordered newest moment first.
    // Each row's progress is that event's own frozen snapshot, not the
    // roster's current number.
    fetchNotifiedRemindersMock.mockResolvedValue({
      ok: true,
      entries: [
        { employee: ASHA, state: 'sent', emailedAt: '2026-11-30T12:00:00.000Z', sendAt: null, progressPercent: 20, evaluationStatus: 'self_evaluation_in_progress', submittedAt: null },
        { employee: ASHA, state: 'scheduled', emailedAt: null, sendAt: '2026-12-05T09:00:00.000Z', progressPercent: null },
        { employee: BILAL, state: 'sent', emailedAt: '2026-11-28T10:00:00.000Z', sendAt: null, progressPercent: 45, evaluationStatus: 'self_evaluation_completed', submittedAt: '2026-11-27' },
      ],
    })
    const { container } = render(page('logs'))

    await screen.findByText(/Scheduled · Dec. 5/)
    // Asha owns both her events — one row apiece.
    expect(screen.getAllByText('Asha Menon')).toHaveLength(2)
    expect(screen.getAllByText('Bilal Khan')).toHaveLength(1)

    const rows = [...container.querySelectorAll('tbody tr')]
    expect(rows).toHaveLength(3)
    expect(rows[0]?.textContent).toContain('Scheduled · Dec. 5')
    // The promise quotes nothing yet — its progress stays bare, never the
    // roster's 33% sneak in through thejoin.
    expect(rows[0]?.textContent).not.toContain('33%')
    expect(rows[1]?.textContent).toContain('Emailed · Nov. 30')
    expect(within(rows[1] as HTMLElement).getByText('20%')).toBeInTheDocument()
    expect(rows[2]?.textContent).toContain('Emailed · Nov. 28')
    expect(within(rows[2] as HTMLElement).getByText('45%')).toBeInTheDocument()
  })

  it('never lets the roster\'s current progress stand in for an old log row', async () => {
    // A receipt written before the snapshot column existed carries no
    // progress; the row shows bare — the roster's 33% is today's number,
    // not what the log can vouch for.
    fetchNotifiedRemindersMock.mockResolvedValue({
      ok: true,
      entries: [
        { employee: ASHA, state: 'sent', emailedAt: '2026-11-30T12:00:00.000Z', sendAt: null, progressPercent: null, evaluationStatus: 'self_evaluation_in_progress', submittedAt: null },
      ],
    })
    render(page('logs'))

    await screen.findByText(/Emailed · Nov. 30/)
    expect(within(rowOf('Asha Menon')).queryByText('33%')).not.toBeInTheDocument()
  })

  it('lets the Notification header open an order menu with newest and oldest', async () => {
    const user = userEvent.setup()
    fetchNotifiedRemindersMock.mockResolvedValue({
      ok: true,
      entries: [
        { employee: ASHA, state: 'scheduled', emailedAt: null, sendAt: '2026-12-05T09:00:00.000Z', evaluationStatus: 'self_evaluation_in_progress', submittedAt: null },
        { employee: BILAL, state: 'sent', emailedAt: '2026-11-28T10:00:00.000Z', sendAt: null, evaluationStatus: 'self_evaluation_completed', submittedAt: '2026-11-27' },
      ],
    })
    const { container } = render(page('logs'))

    // The page opens newest first — the December promise on top, the header
    // wearing the descending arrow.
    await screen.findByText(/Scheduled · Dec. 5/)
    const header = screen.getByRole('button', { name: 'Sort by Notification' })
    expect(header.closest('th')).toHaveAttribute('aria-sort', 'descending')

    await user.click(header)
    const menu = await screen.findByRole('dialog', { name: 'Sort by Notification' })
    expect(within(menu).getByRole('button', { name: 'Newest first' }).className).toContain('chosen')

    // Choosing oldest through the menu flips the rows.
    await user.click(within(menu).getByRole('button', { name: 'Oldest first' }))
    const rows = [...container.querySelectorAll('tbody tr')]
    expect(rows[0]?.textContent).toContain('Emailed · Nov. 28')
    expect(rows[1]?.textContent).toContain('Scheduled · Dec. 5')
    expect(screen.getByRole('button', { name: 'Sort by Notification' }).closest('th')).toHaveAttribute(
      'aria-sort',
      'ascending',
    )
  })

  it('the Logs ledger keeps polling so new mail lands without a reload', async () => {
    vi.useFakeTimers()
    try {
      fetchNotifiedRemindersMock.mockResolvedValue({ ok: true, entries: [] })
      render(page('logs'))
      // The mount read, then the poll's first beat and the next: three
      // ledger reads without any user action.
      await vi.advanceTimersByTimeAsync(0)
      expect(fetchNotifiedRemindersMock).toHaveBeenCalledTimes(1)
      await vi.advanceTimersByTimeAsync(15_000)
      expect(fetchNotifiedRemindersMock).toHaveBeenCalledTimes(2)
      await vi.advanceTimersByTimeAsync(15_000)
      expect(fetchNotifiedRemindersMock).toHaveBeenCalledTimes(3)
    } finally {
      vi.useRealTimers()
    }
  })

  it('the Logs variant lists to whom and when a reminder went, without the send toolbar', async () => {
    fetchNotifiedRemindersMock.mockResolvedValue({
      ok: true,
      entries: [
        { employee: ASHA, state: 'sent', emailedAt: '2026-11-30T12:00:00.000Z', sendAt: null, evaluationStatus: 'self_evaluation_in_progress', submittedAt: null },
        { employee: BILAL, state: 'scheduled', emailedAt: null, sendAt: '2026-12-05T09:00:00.000Z', evaluationStatus: 'self_evaluation_completed', submittedAt: '2026-11-27' },
      ],
    })
    render(page('logs'))

    // The ledger page's own heading, and nothing that sends.
    expect(await screen.findByRole('heading', { name: 'Notify · Logs', level: 1 })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Send reminders' })).not.toBeInTheDocument()
    expect(screen.queryByRole('checkbox')).not.toBeInTheDocument()

    // Asha's scanned mail reads Emailed with the moment it left; Bilal's
    // pending promise reads Scheduled with the moment it will leave. The
    // machine's zone sets the clock part, so only the day is pinned.
    // The heading renders on mount but the rows join the roster and ledger
    // reads — wait for the event cell itself, then the row is committed.
    await screen.findByText(/Emailed · Nov. 30/)
    expect(within(rowOf('Asha Menon')).getByText(/Emailed · Nov. 30/)).toBeInTheDocument()
    await screen.findByText(/Scheduled · Dec. 5/)
    expect(within(rowOf('Bilal Khan')).getByText(/Scheduled · Dec. 5/)).toBeInTheDocument()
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
    expect(dialog.textContent).toContain('Jan. 15, 2027')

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

  // Six hundred rendered rows are slow under jsdom on a busy runner; the
  // default one-second find window is about the render, not the behaviour.
  const SLOW = { timeout: 15_000 }

  it('splits a selection over the 500 ceiling into batches instead of one refused request', async () => {
    // 17 Dec prod: an 819-row selection was refused whole ("Send to at most
    // 500 employees per request") and the admin had to split it by hand.
    const user = userEvent.setup()
    const crowd = Array.from({ length: 600 }, (_, index) => {
      const id = `EMP-L${String(index).padStart(3, '0')}`
      return boardRow(employee(id, `Load Person ${index}`, `load${index}@emids.com`), 'not_started', 0)
    })
    fetchReviewBoardMock.mockResolvedValue(boardPage(crowd))
    sendSelfEvalRemindersMock.mockImplementation(async (payload: { employeeIds: string[] }) => ({
      ok: true,
      summary: {
        reviewYear: 2026,
        deadline: '2027-01-15T23:59:00Z',
        sentCount: payload.employeeIds.length,
        failedCount: 0,
        skipped: [],
      },
    }))
    render(page())
    await screen.findByText('Load Person 0', undefined, SLOW)
    await user.click(screen.getByRole('checkbox', { name: 'Select all listed employees' }))
    expect(screen.getByText('600 selected')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Send reminders' }))
    const dialog = await screen.findByRole('dialog', { name: 'Send reminders' }, SLOW)
    await user.click(within(dialog).getByRole('button', { name: 'Send right away' }))

    expect(await screen.findByText('Sent 600 reminders.', undefined, SLOW)).toBeInTheDocument()
    expect(
      sendSelfEvalRemindersMock.mock.calls.map(([payload]) => payload.employeeIds.length),
    ).toEqual([500, 100])
    expect(await screen.findByText('0 selected', undefined, SLOW)).toBeInTheDocument()
  }, 30_000)

  it('keeps exactly the unsent recipients selected when a later batch fails', async () => {
    const user = userEvent.setup()
    const crowd = Array.from({ length: 600 }, (_, index) => {
      const id = `EMP-L${String(index).padStart(3, '0')}`
      return boardRow(employee(id, `Load Person ${index}`, `load${index}@emids.com`), 'not_started', 0)
    })
    fetchReviewBoardMock.mockResolvedValue(boardPage(crowd))
    sendSelfEvalRemindersMock
      .mockResolvedValueOnce({
        ok: true,
        summary: { reviewYear: 2026, deadline: '2027-01-15T23:59:00Z', sentCount: 500, failedCount: 0, skipped: [] },
      })
      .mockResolvedValueOnce({ ok: false, detail: 'The network is unavailable.', code: 'network_unavailable' })
    render(page())
    await screen.findByText('Load Person 0', undefined, SLOW)
    await user.click(screen.getByRole('checkbox', { name: 'Select all listed employees' }))
    await user.click(screen.getByRole('button', { name: 'Send reminders' }))
    const dialog = await screen.findByRole('dialog', { name: 'Send reminders' }, SLOW)
    await user.click(within(dialog).getByRole('button', { name: 'Send right away' }))

    expect(
      await screen.findByText(
        'Sent 500 reminders, then the send stopped: The network is unavailable. 100 employees were not sent to and stay selected.',
        undefined,
        SLOW,
      ),
    ).toBeInTheDocument()
    expect(screen.getByText('100 selected')).toBeInTheDocument()
  }, 30_000)

  /** A ten-row page of a 1,000-employee roster — the board answers one
      page, the total says how many more there are. */
  function bigRosterPage(): ReturnType<typeof boardPage> {
    const rows = Array.from({ length: 10 }, (_, index) =>
      boardRow(employee(`EMP-B${index}`, `Big Person ${index}`, `big${index}@emids.com`), 'not_started', 0),
    )
    const pageOne = boardPage(rows)
    return { ...pageOne, board: { ...pageOne.board, total: 1000 } }
  }

  it('widens a full page to every pending employee and sends them in one click', async () => {
    const user = userEvent.setup()
    fetchReviewBoardMock.mockResolvedValue(bigRosterPage())
    const everyone = Array.from({ length: 1000 }, (_, index) => `EMP-R${index}`)
    fetchReminderRecipientsMock.mockResolvedValue({ ok: true, employeeIds: everyone })
    sendSelfEvalRemindersMock.mockImplementation(async (payload: { employeeIds: string[] }) => ({
      ok: true,
      summary: { reviewYear: 2026, deadline: '2027-01-15T23:59:00Z', sentCount: payload.employeeIds.length, failedCount: 0, skipped: [] },
    }))
    render(page())
    await screen.findByText('Big Person 0')

    await user.click(screen.getByRole('checkbox', { name: 'Select all listed employees' }))
    expect(screen.getByText('All 10 pending employees on this page are selected.')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Select all pending employees in the roster' }))

    expect(await screen.findByText('All 1000 pending employees in the roster are selected.')).toBeInTheDocument()
    expect(screen.getByText('1000 selected')).toBeInTheDocument()
    expect(fetchReminderRecipientsMock).toHaveBeenCalledWith(expect.objectContaining({ status: 'all' }))

    await user.click(screen.getByRole('button', { name: 'Send reminders' }))
    const dialog = await screen.findByRole('dialog', { name: 'Send reminders' })
    expect(within(dialog).getByText('Everyone in the roster whose self-evaluation is still pending.')).toBeInTheDocument()
    await user.click(within(dialog).getByRole('button', { name: 'Send right away' }))

    expect(await screen.findByText('Sent 1000 reminders.')).toBeInTheDocument()
    expect(sendSelfEvalRemindersMock.mock.calls.map(([payload]) => payload.employeeIds.length)).toEqual([500, 500])
  })

  it('offers no widening while the roster fits on the page', async () => {
    const user = userEvent.setup()
    render(page())
    await user.click(await screen.findByRole('checkbox', { name: 'Select all listed employees' }))

    expect(screen.queryByRole('button', { name: /Select all pending employees/ })).not.toBeInTheDocument()
  })

  it('clears a roster-wide selection from the bar', async () => {
    const user = userEvent.setup()
    fetchReviewBoardMock.mockResolvedValue(bigRosterPage())
    fetchReminderRecipientsMock.mockResolvedValue({ ok: true, employeeIds: ['EMP-R1', 'EMP-R2', 'EMP-R3'] })
    render(page())
    await screen.findByText('Big Person 0')
    await user.click(screen.getByRole('checkbox', { name: 'Select all listed employees' }))
    await user.click(screen.getByRole('button', { name: 'Select all pending employees in the roster' }))
    await screen.findByText('All 3 pending employees in the roster are selected.')

    await user.click(within(screen.getByText(/All 3 pending employees/).closest('div') as HTMLElement).getByRole('button', { name: 'Clear selection' }))

    expect(screen.getByText('0 selected')).toBeInTheDocument()
  })

  it('says so when no pending employee matches', async () => {
    const user = userEvent.setup()
    fetchReviewBoardMock.mockResolvedValue(bigRosterPage())
    fetchReminderRecipientsMock.mockResolvedValue({ ok: true, employeeIds: [] })
    render(page())
    await screen.findByText('Big Person 0')
    await user.click(screen.getByRole('checkbox', { name: 'Select all listed employees' }))
    await user.click(screen.getByRole('button', { name: 'Select all pending employees in the roster' }))

    expect(await screen.findByText('No pending employees match these filters.')).toBeInTheDocument()
    expect(screen.getByText('10 selected')).toBeInTheDocument()
  })

  it('narrows to pending forms with one click and back', async () => {
    const user = userEvent.setup()
    render(page())
    await screen.findByText('Asha Menon')

    await user.click(screen.getByRole('button', { name: 'Pending only' }))

    await waitFor(() => {
      expect(fetchReviewBoardMock).toHaveBeenLastCalledWith(
        expect.objectContaining({ status: 'self_evaluation_open', page: 1 }),
      )
    })
    expect(screen.getByText('Pending (not yet submitted)')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Show everyone' }))
    await waitFor(() => {
      expect(fetchReviewBoardMock).toHaveBeenLastCalledWith(expect.objectContaining({ status: 'all' }))
    })
  })

  it('reads a bigger page when the admin picks more rows per page', async () => {
    const user = userEvent.setup()
    fetchReviewBoardMock.mockResolvedValue(bigRosterPage())
    render(page())
    await screen.findByText('Big Person 0')

    await user.selectOptions(screen.getByRole('combobox', { name: 'Rows per page' }), '100')

    await waitFor(() => {
      expect(fetchReviewBoardMock).toHaveBeenLastCalledWith(
        expect.objectContaining({ pageSize: 100, page: 1 }),
      )
    })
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
  it('stands every chip count down while its read loads, then answers with the new words', async () => {
    const user = userEvent.setup()
    // A filter change fires more than one read — the board read and the
    // earlier chip's prefix read — and every one of them parks here until
    // the test releases them together.
    const releases: ((page: unknown) => void)[] = []
    render(page())
    await screen.findByText('Asha Menon')

    await user.click(screen.getByRole('button', { name: 'Search, filter and sort' }))
    const panel = await screen.findByRole('dialog', { name: 'Search, filter and sort' })
    await user.selectOptions(
      within(panel).getByRole('combobox', { name: 'Filter by Designation' }),
      'Engineer',
    )
    const bar = await screen.findByRole('list', { name: 'Applied filters' })
    const designationRow = (await within(bar).findByText('Designation')).closest(
      'span.filter-chips__chip',
    ) as HTMLElement
    // The single chip wears the table read's own total.
    expect(within(designationRow).getByText('2')).toBeInTheDocument()

    // The next filter walks into an unread answer: until that read lands,
    // no chip wears a count — the standing number answered other words.
    fetchReviewBoardMock.mockImplementation(
      () =>
        new Promise((resolve) => {
          releases.push(resolve)
        }),
    )
    await user.selectOptions(
      within(panel).getByRole('combobox', { name: 'Filter by Business unit' }),
      'Payer Digital',
    )
    const businessRow = (await within(bar).findByText('Business unit')).closest(
      'span.filter-chips__chip',
    ) as HTMLElement
    expect(within(businessRow).getByText('Payer Digital')).toBeInTheDocument()
    expect(within(businessRow).queryByText('2')).not.toBeInTheDocument()
    expect(within(designationRow).queryByText('2')).not.toBeInTheDocument()

    // The reads land, and the counts come back speaking the new words.
    releases.forEach((release) => release(boardPage()))
    expect(await within(businessRow).findByText('2')).toBeInTheDocument()
    await waitFor(() => {
      expect(within(designationRow).getByText('2')).toBeInTheDocument()
    })
  })

  it('counts a Logs chip by the ledger events it matches, not the roster section', async () => {
    const user = userEvent.setup()
    // The roster read answers 3 employees, the ledger only 2 events — a
    // chip wearing the roster total would be answering another table.
    const DEEPAK = employee('EMP-V003', 'Deepak Rao', 'deepak.rao@emids.com')
    fetchReviewBoardMock.mockResolvedValue(
      boardPage([
        boardRow(ASHA, 'self_evaluation_in_progress', 33),
        boardRow(BILAL, 'self_evaluation_completed', null),
        boardRow(DEEPAK, 'self_evaluation_in_progress', 10),
      ]),
    )
    fetchNotifiedRemindersMock.mockResolvedValue({
      ok: true,
      entries: [
        { employee: ASHA, state: 'sent', emailedAt: '2026-11-30T12:00:00.000Z', sendAt: null, progressPercent: 20, evaluationStatus: 'self_evaluation_in_progress', submittedAt: null },
        { employee: BILAL, state: 'sent', emailedAt: '2026-11-28T10:00:00.000Z', sendAt: null, progressPercent: 45, evaluationStatus: 'self_evaluation_completed', submittedAt: '2026-11-27' },
      ],
    })
    render(page('logs'))
    await screen.findByText(/Emailed · Nov. 30/)

    await user.click(screen.getByRole('button', { name: 'Search, filter and sort' }))
    const panel = await screen.findByRole('dialog', { name: 'Search, filter and sort' })
    await user.selectOptions(
      within(panel).getByRole('combobox', { name: 'Filter by Business unit' }),
      'Payer Digital',
    )
    const bar = await screen.findByRole('list', { name: 'Applied filters' })
    const businessRow = (await within(bar).findByText('Business unit')).closest(
      'span.filter-chips__chip',
    ) as HTMLElement
    // Two events match, though the roster section holds 3 employees.
    expect(within(businessRow).getByText('2')).toBeInTheDocument()
    expect(within(businessRow).queryByText('3')).not.toBeInTheDocument()
    expect(
      screen.getByRole('heading', { name: 'Notifications · 2' }),
    ).toBeInTheDocument()

    // A word no event employee carries: the chip answers 0 — the events,
    // not the roster, are what the count walks.
    await user.selectOptions(
      within(panel).getByRole('combobox', { name: 'Filter by Designation' }),
      'Product Manager',
    )
    const designationRow = (await within(bar).findByText('Designation')).closest(
      'span.filter-chips__chip',
    ) as HTMLElement
    await waitFor(() => {
      expect(within(designationRow).getByText('0')).toBeInTheDocument()
    })
    // The earlier chip still counts its own section's events.
    expect(within(businessRow).getByText('2')).toBeInTheDocument()
  })
  it('spins over the standing roster rows while a fresh read loads', async () => {
    const user = userEvent.setup()
    // The board read and the prefix read both park here, as they both fire
    // on one filter change.
    const releases: ((page: unknown) => void)[] = []
    render(page())
    await screen.findByText('Asha Menon')

    // Nothing is loading, so no spinner answers.
    expect(
      screen.queryByRole('status', { name: 'Loading employees' }),
    ).not.toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Search, filter and sort' }))
    const panel = await screen.findByRole('dialog', { name: 'Search, filter and sort' })
    fetchReviewBoardMock.mockImplementation(
      () =>
        new Promise((resolve) => {
          releases.push(resolve)
        }),
    )
    await user.selectOptions(
      within(panel).getByRole('combobox', { name: 'Filter by Business unit' }),
      'Payer Digital',
    )
    // The read parks over standing rows: they stay on screen and the
    // spinner answers over them — the table never blanks for a refetch.
    expect(await screen.findByText('Asha Menon')).toBeInTheDocument()
    expect(
      screen.getByRole('status', { name: 'Loading employees' }),
    ).toBeInTheDocument()

    // The reads land and the spinner stands down without touching the rows.
    releases.forEach((release) => release(boardPage()))
    expect(await screen.findByText('Bilal Khan')).toBeInTheDocument()
    await waitFor(() => {
      expect(
        screen.queryByRole('status', { name: 'Loading employees' }),
      ).not.toBeInTheDocument()
    })
  })

  it('re-filters the ledger in the browser, never re-reading the roster', async () => {
    const user = userEvent.setup()
    fetchNotifiedRemindersMock.mockResolvedValue({
      ok: true,
      entries: [
        { employee: ASHA, state: 'sent', emailedAt: '2026-11-30T12:00:00.000Z', sendAt: null, progressPercent: 20, evaluationStatus: 'self_evaluation_in_progress', submittedAt: null },
        { employee: BILAL, state: 'sent', emailedAt: '2026-11-28T10:00:00.000Z', sendAt: null, progressPercent: 45, evaluationStatus: 'self_evaluation_completed', submittedAt: '2026-11-27' },
      ],
    })
    render(page('logs'))
    await screen.findByText(/Emailed · Nov. 30/)
    const rosterReads = fetchReviewBoardMock.mock.calls.length

    await user.click(screen.getByRole('button', { name: 'Search, filter and sort' }))
    const panel = await screen.findByRole('dialog', { name: 'Search, filter and sort' })
    await user.selectOptions(
      within(panel).getByRole('combobox', { name: 'Filter by Business unit' }),
      'Payer Digital',
    )
    // The ledger re-filters client-side, instantly — no roster read rides a
    // filter move, and no spinner ever parks over the standing rows.
    expect(fetchReviewBoardMock.mock.calls.length).toBe(rosterReads)
    expect(
      screen.queryByRole('status', { name: 'Loading notifications' }),
    ).not.toBeInTheDocument()
    expect(screen.getByText(/Emailed · Nov. 30/)).toBeInTheDocument()
  })

  it('shows every logged employee, even one the roster read left out', async () => {
    // The old bug: each row joined against a single 100-row roster read, so
    // an event whose employee fell outside that slice silently vanished —
    // the logs page showed only the roster's first hundred. The ledger now
    // carries its own employee and evaluation columns, and this event
    // renders whatever the roster read answers.
    fetchNotifiedRemindersMock.mockResolvedValue({
      ok: true,
      entries: [
        { employee: ASHA, state: 'sent', emailedAt: '2026-11-30T12:00:00.000Z', sendAt: null, progressPercent: 20, evaluationStatus: 'self_evaluation_in_progress', submittedAt: null },
      ],
    })
    fetchReviewBoardMock.mockResolvedValue(boardPage([]))
    render(page('logs'))

    expect(await screen.findByText(/Emailed · Nov. 30/)).toBeInTheDocument()
    expect(within(rowOf('Asha Menon')).getByText(/Emailed · Nov. 30/)).toBeInTheDocument()
  })
})
