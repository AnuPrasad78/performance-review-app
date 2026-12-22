import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import { ReporteesBoard } from '../src/components/organisms/ReporteesBoard'
import { ManagerSubmissionView } from '../src/components/organisms/ManagerSubmissionView'
import { MeetingScheduler } from '../src/components/organisms/MeetingScheduler'
import type {
  Employee,
  ManagerCommentsPartial,
  ManagerMeeting,
  ManagerMeetingCreateResult,
  ManagerMeetingDraft,
  ManagerReminderResult,
  ReviewStatusWire,
  SelfEvaluationWire,
  SupportingDocument,
} from '../src/lib/types'
import { todayIsoDate } from '../src/lib/dates'

const sendReminderStub = (): Promise<ManagerReminderResult> =>
  Promise.resolve({ ok: true })

function employee(employeeId: string, name: string): Employee {
  return {
    employeeId,
    name,
    email: `${name.toLowerCase().replace(' ', '_')}@emids.com`,
    designation: 'Software Engineer',
    location: 'Chennai',
    org: 'Delivery',
    businessUnit: '',
    currentAccount: '',
    project: '',
    deliveryHead: '',
    deliveryHeadEmail: '',
    deliveryManager: '',
    deliveryManagerEmail: '',
    businessPartner: '',
    businessPartnerEmail: '',
    reportingManager: 'Priya Raghavan',
    reportingManagerEmail: 'priya_raghavan@emids.com',
    status: 'Active',
    joiningDate: '',
  }
}

const ASHA: ReviewStatusWire = {
  employee: employee('EMP-A', 'Asha Menon'),
  status: 'self_evaluation_completed',
  submittedAt: '2026-11-25',
}

const PENDERS: ReviewStatusWire = {
  employee: employee('EMP-B', 'Olevia Fernandes'),
  status: 'self_evaluation_in_progress',
  submittedAt: null,
}

function wireDocument(overrides: Partial<SelfEvaluationWire> = {}): SelfEvaluationWire {
  return {
    employee: ASHA.employee,
    status: 'self_evaluation_completed',
    reviewYear: 2026,
    submissionDeadline: '2027-01-15T10:00:00Z',
    deadlinePassed: false,
    submittedAt: '2026-11-25',
    employeeSignedAt: '2026-11-25',
    goalSubmissionDeadline: null,
    priorManagerReview: null,
    responses: { contribution: 'Led the intake rewrite.', strengths: '', development: '', support: '' },
    managerComments: {
      contribution: 'Drove the rewrite.',
      strengths: 'Steady on the core.',
      development: 'Grows into reviews.',
      support: 'Mentors well.',
    },
    managerRating: null,
    managerOverallComments: '',
    promotionRecommendation: 'NO',
    promotionJustification: '',
    overallRating: null,
    overallSummary: '',
    forwardCommitments: [],
    commitmentsEditable: false,
    lastSavedAt: null,
    ...overrides,
  }
}

const NO_DOCS = {
  documents: [] as readonly SupportingDocument[],
  docsLoading: false,
  docsBusy: false,
  docsError: null as string | null,
  onDownload: () => undefined,
  summary: null,
  summaryLoading: false,
  summaryError: null as string | null,
  consolidated: null as string | null,
  consolidatedError: null as string | null,
}

describe('ReporteesBoard', () => {
  const BOARD_DEFAULTS = {
    total: 2,
    page: 1,
    pageSize: 10,
    onPageChange: () => undefined,
    onPageSizeChange: () => undefined,
    search: '',
    onSearchChange: () => undefined,
    facets: { account: '', project: '', businessUnit: '', location: '' },
    facetOptions: { account: [], project: [], businessUnit: [], location: [] },
    onFacetChange: () => undefined,
    onClearFacets: () => undefined,
  }

  it('lists reportees with the mock row anatomy and staged actions', () => {
    const onOpen = vi.fn()
    render(
      <ReporteesBoard
        reportees={[ASHA, PENDERS]}
        coverage={null}
        onOpen={onOpen}
        onSchedule={() => undefined}
        onSendReminder={sendReminderStub}
        {...BOARD_DEFAULTS}
      />,
    )

    expect(screen.getByText('Asha Menon')).toBeInTheDocument()
    expect(screen.getByText('Olevia Fernandes')).toBeInTheDocument()
    // The meta line reads ID · designation · org, per the mock.
    expect(screen.getByText('EMP-A · Software Engineer · Delivery')).toBeInTheDocument()
    expect(screen.getByText('Ready for your review')).toBeInTheDocument()
    // The stage verb: a submitted row opens the form, an unsubmitted row
    // carries the reminder instead.
    expect(screen.getByRole('button', { name: 'Add review' })).toBeEnabled()
    expect(screen.getByRole('button', { name: 'Send reminder' })).toBeEnabled()
    // Details and Schedule ride every row, per the mock.
    expect(screen.getAllByRole('button', { name: 'Details' })).toHaveLength(2)
    expect(screen.getAllByRole('button', { name: 'Schedule meeting' })).toHaveLength(2)
  })

  it('opens a submitted review from its row', async () => {
    const user = userEvent.setup()
    const onOpen = vi.fn()
    render(
      <ReporteesBoard
        reportees={[ASHA]}
        coverage={null}
        onOpen={onOpen}
        onSchedule={() => undefined}
        onSendReminder={sendReminderStub}
        {...BOARD_DEFAULTS}
      />,
    )

    await user.click(screen.getByRole('button', { name: 'Add review' }))

    expect(onOpen).toHaveBeenCalledWith('EMP-A')
  })

  it('opens the roster record from Details', async () => {
    const user = userEvent.setup()
    render(
      <ReporteesBoard
        reportees={[ASHA]}
        coverage={null}
        onOpen={() => undefined}
        onSchedule={() => undefined}
        onSendReminder={sendReminderStub}
        {...BOARD_DEFAULTS}
      />,
    )

    await user.click(screen.getByRole('button', { name: 'Details' }))

    expect(await screen.findByRole('dialog', { name: 'More about Asha Menon' })).toBeInTheDocument()
  })

  it('navigates to scheduling from the card', async () => {
    const user = userEvent.setup()
    const onSchedule = vi.fn()
    render(
      <ReporteesBoard
        reportees={[ASHA]}
        coverage={null}
        onOpen={() => undefined}
        onSchedule={onSchedule}
        onSendReminder={sendReminderStub}
        {...BOARD_DEFAULTS}
      />,
    )

    await user.click(screen.getByRole('button', { name: 'Schedule meeting' }))

    expect(onSchedule).toHaveBeenCalledWith('EMP-A')
  })

  it('mutes the row actions under the unlock note while the window is locked', () => {
    render(
      <ReporteesBoard
        reportees={[ASHA]}
        coverage={null}
        locked
        unlockNote="Manager review opens on Jan. 16, 2999."
        onOpen={() => undefined}
        onSchedule={() => undefined}
        onSendReminder={sendReminderStub}
        {...BOARD_DEFAULTS}
      />,
    )

    for (const name of ['Add review', 'Schedule meeting']) {
      const button = screen.getByRole('button', { name })
      expect(button).toBeDisabled()
      expect(button).toHaveAttribute('title', 'Manager review opens on Jan. 16, 2999.')
    }
  })

  it('keeps the reminder live while the window is locked — nudging an unfinished self-evaluation needs no window', async () => {
    const user = userEvent.setup()
    const onSendReminder = vi.fn(
      (): Promise<ManagerReminderResult> => Promise.resolve({ ok: true }),
    )
    render(
      <ReporteesBoard
        reportees={[PENDERS]}
        coverage={null}
        locked
        unlockNote="Manager review opens on Jan. 16, 2999."
        onOpen={() => undefined}
        onSchedule={() => undefined}
        onSendReminder={onSendReminder}
        {...BOARD_DEFAULTS}
      />,
    )

    const reminder = screen.getByRole('button', { name: 'Send reminder' })
    expect(reminder).toBeEnabled()
    expect(reminder).not.toHaveAttribute('title')
    await user.click(reminder)
    expect(onSendReminder).toHaveBeenCalledWith('EMP-B')
  })

  it('pages the board through the server slice the page holds', async () => {
    const user = userEvent.setup()
    const onPageChange = vi.fn()
    const onPageSizeChange = vi.fn()
    const rows = [ASHA, PENDERS]
    render(
      <ReporteesBoard
        reportees={rows}
        total={25}
        page={2}
        pageSize={10}
        onPageChange={onPageChange}
        onPageSizeChange={onPageSizeChange}
        coverage={null}
        onOpen={() => undefined}
        onSchedule={() => undefined}
        onSendReminder={sendReminderStub}
        search=""
        onSearchChange={() => undefined}
        facets={BOARD_DEFAULTS.facets}
        facetOptions={BOARD_DEFAULTS.facetOptions}
        onFacetChange={BOARD_DEFAULTS.onFacetChange}
        onClearFacets={BOARD_DEFAULTS.onClearFacets}
      />,
    )

    // The range and page chip read the server's total, never the slice.
    expect(screen.getByText('11–20 of 25')).toBeInTheDocument()
    expect(screen.getByText('2')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '‹ Prev' })).toBeEnabled()
    expect(screen.getByRole('button', { name: 'Next ›' })).toBeEnabled()

    await user.click(screen.getByRole('button', { name: 'Next ›' }))
    expect(onPageChange).toHaveBeenCalledWith(3)

    await user.selectOptions(screen.getByLabelText('Employees per page'), '25')
    expect(onPageSizeChange).toHaveBeenCalledWith(25)
  })

  it('sends the reminder and reads the outcome', async () => {
    const user = userEvent.setup()
    const onSendReminder = vi.fn(
      (): Promise<ManagerReminderResult> => Promise.resolve({ ok: true }),
    )
    render(
      <ReporteesBoard
        reportees={[PENDERS]}
        coverage={null}
        onOpen={() => undefined}
        onSchedule={() => undefined}
        onSendReminder={onSendReminder}
        {...BOARD_DEFAULTS}
      />,
    )

    await user.click(screen.getByRole('button', { name: 'Send reminder' }))

    expect(onSendReminder).toHaveBeenCalledWith('EMP-B')
    expect(await screen.findByRole('button', { name: 'Reminder sent' })).toBeDisabled()
  })

  it("shows a refused reminder's reason and stays retryable", async () => {
    const user = userEvent.setup()
    const onSendReminder = vi.fn(
      (): Promise<ManagerReminderResult> =>
        Promise.resolve({
          ok: false,
          detail: 'The self-evaluation was already submitted.',
          code: 'already_submitted',
        }),
    )
    render(
      <ReporteesBoard
        reportees={[PENDERS]}
        coverage={null}
        onOpen={() => undefined}
        onSchedule={() => undefined}
        onSendReminder={onSendReminder}
        {...BOARD_DEFAULTS}
      />,
    )

    await user.click(screen.getByRole('button', { name: 'Send reminder' }))

    expect(await screen.findByText('The self-evaluation was already submitted.')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Send reminder' })).toBeEnabled()
  })

  it('keeps the filters and shows the no-match note when nothing matches', () => {
    render(
      <ReporteesBoard
        reportees={[]}
        total={0}
        page={1}
        pageSize={10}
        onPageChange={() => undefined}
        onPageSizeChange={() => undefined}
        coverage={null}
        onOpen={() => undefined}
        onSchedule={() => undefined}
        onSendReminder={sendReminderStub}
        search="Nobody Realname"
        onSearchChange={() => undefined}
        facets={BOARD_DEFAULTS.facets}
        facetOptions={BOARD_DEFAULTS.facetOptions}
        onFacetChange={BOARD_DEFAULTS.onFacetChange}
        onClearFacets={BOARD_DEFAULTS.onClearFacets}
      />,
    )

    expect(screen.getByLabelText('Search team')).toBeInTheDocument()
    expect(screen.getByLabelText('Filter by account')).toBeInTheDocument()
    expect(screen.getByText('0 results found')).toBeInTheDocument()
    expect(screen.getByText(/No one matches. Try another filter./i)).toBeInTheDocument()
  })

  it('sits the team search between the caption and the rows', async () => {
    const user = userEvent.setup()
    const onSearchChange = vi.fn()
    render(
      <ReporteesBoard
        reportees={[ASHA]}
        coverage={null}
        onOpen={() => undefined}
        onSchedule={() => undefined}
        onSendReminder={sendReminderStub}
        {...BOARD_DEFAULTS}
        search="asha"
        onSearchChange={onSearchChange}
      />,
    )

    const input = screen.getByLabelText('Search team')
    expect(input).toHaveValue('asha')
    // The search lives inside the board card, under its caption.
    expect(input.closest('.card')).not.toBeNull()

    await user.type(input, 'x')
    expect(onSearchChange).toHaveBeenCalledWith('ashax')
  })

  it('offers the download entry point on the caption row and stays checkbox-free before it', () => {
    const onEnterSelect = vi.fn()
    render(
      <ReporteesBoard
        reportees={[ASHA, PENDERS]}
        coverage={null}
        onOpen={() => undefined}
        onSchedule={() => undefined}
        onSendReminder={sendReminderStub}
        {...BOARD_DEFAULTS}
        onEnterSelect={onEnterSelect}
      />,
    )

    expect(screen.getByRole('button', { name: 'Download' })).toBeInTheDocument()
    expect(screen.queryByLabelText(/Select Asha Menon/)).not.toBeInTheDocument()
  })

  it('renders the selection toolbar and wires the row checkboxes', async () => {
    const user = userEvent.setup()
    const onToggle = vi.fn()
    const onExit = vi.fn()
    render(
      <ReporteesBoard
        reportees={[ASHA, PENDERS]}
        coverage={null}
        onOpen={() => undefined}
        onSchedule={() => undefined}
        onSendReminder={sendReminderStub}
        {...BOARD_DEFAULTS}
        selection={{
          selectedCount: 1,
          isSelected: (employeeId) => employeeId === 'EMP-A',
          total: 6,
          busy: false,
          formsBusy: false,
          notice: null,
          onToggle,
          onToggleAll: () => undefined,
          onDownloadForms: () => undefined,
          onDownloadData: () => Promise.resolve(),
          onExit,
        }}
      />,
    )

    // The toolbar speaks the mock's words, with the server's matched count.
    expect(screen.getByText('Select All (6)')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Download Forms' })).toBeEnabled()
    expect(screen.getByRole('button', { name: 'Download Employee Data' })).toBeEnabled()
    expect(screen.getByText('1 Selected')).toBeInTheDocument()

    // Asha's tick rides her row; Olevia's is her own.
    expect(screen.getByLabelText('Select Asha Menon')).toBeChecked()
    expect(screen.getByLabelText('Select Olevia Fernandes')).not.toBeChecked()

    await user.click(screen.getByLabelText('Select Olevia Fernandes'))
    expect(onToggle).toHaveBeenCalledWith('EMP-B')

    await user.click(screen.getByRole('button', { name: /Exit Selection/ }))
    expect(onExit).toHaveBeenCalledTimes(1)
  })

  it('holds both downloads inert until at least one row is ticked', () => {
    render(
      <ReporteesBoard
        reportees={[ASHA, PENDERS]}
        coverage={null}
        onOpen={() => undefined}
        onSchedule={() => undefined}
        onSendReminder={sendReminderStub}
        {...BOARD_DEFAULTS}
        selection={{
          selectedCount: 0,
          isSelected: () => false,
          total: 6,
          busy: false,
          formsBusy: false,
          notice: null,
          onToggle: () => undefined,
          onToggleAll: () => undefined,
          onDownloadForms: () => undefined,
          onDownloadData: () => Promise.resolve(),
          onExit: () => undefined,
        }}
      />,
    )

    expect(screen.getByRole('button', { name: 'Download Forms' })).toBeDisabled()
    expect(screen.getByRole('button', { name: 'Download Employee Data' })).toBeDisabled()
    // The inert buttons explain themselves on hover instead of the blocked cursor.
    expect(screen.getByRole('button', { name: 'Download Forms' })).toHaveAttribute(
      'data-tip',
      'Please select at least one employee',
    )
    expect(screen.getByRole('button', { name: 'Download Employee Data' })).toHaveAttribute(
      'data-tip',
      'Please select at least one employee',
    )
    expect(screen.getByText('0 Selected')).toBeInTheDocument()
  })

  it('downloads the employee data in the format chosen from the menu', async () => {
    const user = userEvent.setup()
    const onDownloadData = vi.fn()
    render(
      <ReporteesBoard
        reportees={[ASHA, PENDERS]}
        coverage={null}
        onOpen={() => undefined}
        onSchedule={() => undefined}
        onSendReminder={sendReminderStub}
        {...BOARD_DEFAULTS}
        selection={{
          selectedCount: 1,
          isSelected: (employeeId) => employeeId === 'EMP-A',
          total: 6,
          busy: false,
          formsBusy: false,
          notice: null,
          onToggle: () => undefined,
          onToggleAll: () => undefined,
          onDownloadForms: () => undefined,
          onDownloadData,
          onExit: () => undefined,
        }}
      />,
    )

    // The trigger asks for the type; the choice downloads straight away.
    await user.click(screen.getByRole('button', { name: 'Download Employee Data' }))
    expect(screen.getByRole('menu', { name: 'Download Employee Data formats' })).toBeInTheDocument()
    await user.click(screen.getByRole('menuitem', { name: 'PDF (.pdf)' }))
    expect(onDownloadData).toHaveBeenCalledWith('pdf')
    expect(screen.queryByRole('menu')).not.toBeInTheDocument()
  })

  it('shows the select-all checkbox ticked while everything matched is selected', async () => {
    const user = userEvent.setup()
    const onToggleAll = vi.fn()
    render(
      <ReporteesBoard
        reportees={[ASHA, PENDERS]}
        coverage={null}
        onOpen={() => undefined}
        onSchedule={() => undefined}
        onSendReminder={sendReminderStub}
        {...BOARD_DEFAULTS}
        selection={{
          selectedCount: 2,
          isSelected: () => true,
          total: 2,
          busy: false,
          formsBusy: false,
          notice: null,
          onToggle: () => undefined,
          onToggleAll,
          onDownloadForms: () => undefined,
          onDownloadData: () => Promise.resolve(),
          onExit: () => undefined,
        }}
      />,
    )

    const selectAll = screen.getByLabelText('Select all')
    expect(selectAll).toBeChecked()

    await user.click(selectAll)
    expect(onToggleAll).toHaveBeenCalledTimes(1)
  })

  it('surfaces the export notice between the toolbar and the rows', () => {
    render(
      <ReporteesBoard
        reportees={[ASHA]}
        coverage={null}
        onOpen={() => undefined}
        onSchedule={() => undefined}
        onSendReminder={sendReminderStub}
        {...BOARD_DEFAULTS}
        selection={{
          selectedCount: 0,
          isSelected: () => false,
          total: 1,
          busy: false,
          formsBusy: false,
          notice: 'Only submitted forms can be downloaded.',
          onToggle: () => undefined,
          onToggleAll: () => undefined,
          onDownloadForms: () => undefined,
          onDownloadData: () => Promise.resolve(),
          onExit: () => undefined,
        }}
      />,
    )

    expect(screen.getByText('Only submitted forms can be downloaded.')).toBeInTheDocument()
  })
})

describe('ManagerSubmissionView', () => {
  it('opens the Justify field on a Yes and sends the promotion patch', async () => {
    const user = userEvent.setup()
    const onSave = vi.fn(
      (_patch: ManagerCommentsPartial): Promise<{ ok: true }> => Promise.resolve({ ok: true }),
    )
    render(
      <ManagerSubmissionView
        data={wireDocument({ status: 'in_manager_review' })}
        busy={false}
        onBack={() => undefined}
        onSchedule={() => undefined}
        onSave={onSave}
        {...NO_DOCS}
      />,
    )

    // the fixture's stored answer is No — the Justify field stays hidden
    expect(screen.queryByLabelText(/^Justify/)).toBeNull()
    await user.click(screen.getByRole('button', { name: 'Yes' }))
    await user.type(screen.getByLabelText(/^Justify/), 'Consistently exceeded scope.')
    await user.click(screen.getByRole('button', { name: 'Save comments' }))

    await waitFor(() => {
      const patches = onSave.mock.calls.filter((call) => call[0].promotionRecommendation !== undefined)
      const last = patches[patches.length - 1]
      if (last === undefined) throw new Error('no promotion patch was sent')
      expect(last[0]).toEqual({
        promotionRecommendation: 'YES',
        promotionJustification: 'Consistently exceeded scope.',
      })
    })
  })

  it('keeps a submitted review editable while the manager window is open, Submit resting until an edit', () => {
    render(
      <ManagerSubmissionView
        data={wireDocument({
          status: 'manager_evaluation_completed',
          managerWindowOpen: true,
        })}
        busy={false}
        onBack={() => undefined}
        onSchedule={() => undefined}
        onSave={() => Promise.resolve({ ok: true })}
        onSubmit={() => Promise.resolve({ ok: true })}
        {...NO_DOCS}
      />,
    )

    // the server says the manager window is open, so the done review still
    // edits — but the Submit button rests until the form actually changes
    const comment = screen.getAllByLabelText('Manager comments')[0]
    if (comment === undefined) throw new Error('manager comment field not found')
    expect(comment).toBeEnabled()
    expect(screen.queryByRole('button', { name: 'Submit review' })).toBeNull()
  })

  it('shows the last editor and timestamp when the edit trail exists', () => {
    render(
      <ManagerSubmissionView
        data={wireDocument({
          editHistory: [
            { by: 'EMP-M001', name: 'Priya Raghavan', at: '2026-12-17T10:32:00+00:00', viaDelegation: false },
          ],
          managerEditedAt: '2026-12-17T10:32:00+00:00',
        })}
        busy={false}
        onBack={() => undefined}
        onSchedule={() => undefined}
        onSave={() => Promise.resolve({ ok: true })}
        {...NO_DOCS}
      />,
    )

    expect(screen.getByText(/Last edited by/)).toBeInTheDocument()
    expect(screen.getByText('Priya Raghavan')).toBeInTheDocument()
    // A single entry renders no history expander.
    expect(screen.queryByText(/Edit history/)).toBeNull()
  })

  it('marks a delegated edit and expands the full trail', () => {
    render(
      <ManagerSubmissionView
        data={wireDocument({
          editHistory: [
            { by: 'EMP-M004', name: 'Devika Menon', at: '2026-12-17T10:32:00+00:00', viaDelegation: true },
            { by: 'EMP-M001', name: 'Priya Raghavan', at: '2026-12-16T09:00:00+00:00', viaDelegation: false },
          ],
          managerEditedAt: '2026-12-17T10:32:00+00:00',
        })}
        busy={false}
        onBack={() => undefined}
        onSchedule={() => undefined}
        onSave={() => Promise.resolve({ ok: true })}
        {...NO_DOCS}
      />,
    )

    // The header line and the (collapsed) trail item both mention it.
    expect(screen.getAllByText(/via delegation/)).toHaveLength(2)
    fireEvent.click(screen.getByText(/Edit history \(2\)/))
    expect(screen.getByText(/Devika Menon — /)).toBeInTheDocument()
    expect(screen.getByText(/Priya Raghavan — /)).toBeInTheDocument()
  })

  it('renders no reviewing-manager card before any manager save', () => {
    render(
      <ManagerSubmissionView
        data={wireDocument()}
        busy={false}
        onBack={() => undefined}
        onSchedule={() => undefined}
        onSave={() => Promise.resolve({ ok: true })}
        {...NO_DOCS}
      />,
    )

    expect(screen.queryByText(/Last edited by/)).toBeNull()
  })

  it('shows the employee response and lays the comments field beside it', () => {
    render(
      <ManagerSubmissionView
        data={wireDocument()}
        busy={false}
        onBack={() => undefined}
        onSchedule={() => undefined}
        onSave={() => Promise.resolve({ ok: true })}
        {...NO_DOCS}
      />,
    )

    expect(screen.getByLabelText('Key contributions and achievements — employee response')).toBeDisabled()
    expect(screen.getByLabelText('Key contributions and achievements — employee response')).toHaveValue('Led the intake rewrite.')
    expect(screen.getAllByLabelText('Manager comments')).toHaveLength(4)
  })

  it("renders the employee's forward commitments read-only except the manager's words", () => {
    render(
      <ManagerSubmissionView
        data={wireDocument({
          forwardCommitments: [
            { commitment: 'Own the intake rewrite', support: 'Lead mentoring', managerComment: 'Reword to be sharper.' },
          ],
        })}
        busy={false}
        onBack={() => undefined}
        onSchedule={() => undefined}
        onSave={() => Promise.resolve({ ok: true })}
        {...NO_DOCS}
      />,
    )

    expect(screen.getByLabelText('Commitment 1')).toBeDisabled()
    expect(screen.getByLabelText('Support required')).toBeDisabled()
    const word = screen.getByLabelText('Manager comment 1')
    expect(word).toHaveValue('Reword to be sharper.')
    // The manager's word surface is THE editable column here.
    expect(word).toBeEnabled()
    expect(screen.queryByRole('button', { name: 'Add commitment' })).toBeNull()
  })

  it('sends the words positionally, one entry per stored row', async () => {
    const user = userEvent.setup()
    const onSave = vi.fn(async () => ({ ok: true as const }))
    render(
      <ManagerSubmissionView
        data={wireDocument({
          forwardCommitments: [
            { commitment: 'Own the intake rewrite', support: 'Lead mentoring' },
            { commitment: 'Document the runbook', support: 'N/A' },
          ],
        })}
        busy={false}
        onBack={() => undefined}
        onSchedule={() => undefined}
        onSave={onSave}
        {...NO_DOCS}
      />,
    )

    const first = screen.getByLabelText('Manager comment 1')
    await user.type(first, 'Reword to be sharper.')
    await user.click(screen.getByRole('button', { name: 'Save comments' }))

    await waitFor(() => {
      expect(onSave).toHaveBeenCalledWith({ commitmentComments: ['Reword to be sharper.', ''] })
      expect(screen.getByText('Comments saved.')).toBeInTheDocument()
    })
  })

  it('acknowledges a comment save on the edited box\'s label row, then lets the chip rest and fade', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    try {
      // The save stays in flight until the test lets it land, so the
      // "Saving…" state can be observed, not raced past.
      let resolveSave: ((value: { ok: true }) => void) | undefined
      const onSave = vi.fn(
        () =>
          new Promise<{ ok: true }>((resolve) => {
            resolveSave = resolve
          }),
      )
      render(
        <ManagerSubmissionView
          data={wireDocument()}
          busy={false}
          onBack={() => undefined}
          onSchedule={() => undefined}
          onSave={onSave}
          {...NO_DOCS}
        />,
      )

      // The first question's manager comment box, and only it, moves.
      const boxes = screen.getAllByPlaceholderText('Write your feedback for this response.')
      const edited = boxes[0] as HTMLElement
      const untouched = boxes[1] as HTMLElement
      fireEvent.change(edited, { target: { value: 'Sharper this cycle.' } })
      fireEvent.click(screen.getByRole('button', { name: 'Save comments' }))

      const editedField = edited.closest('.field') as HTMLElement
      const untouchedField = untouched.closest('.field') as HTMLElement

      // The click drains through the autosave's flush — two microtask
      // rounds bring the save to its in-flight state.
      await vi.advanceTimersByTimeAsync(0)
      await vi.advanceTimersByTimeAsync(0)
      // The dots ride the patch while it travels…
      expect(editedField.querySelector('.save-chip--saving')).not.toBeNull()
      expect(untouchedField.querySelector('.save-chip')).toBeNull()

      if (resolveSave === undefined) throw new Error('the save never started')
      resolveSave({ ok: true })
      await vi.advanceTimersByTimeAsync(0)
      await vi.advanceTimersByTimeAsync(0)
      await vi.advanceTimersByTimeAsync(0)
      // …then the checked "Saved" pops in, rests, and clears with its fade.
      expect(editedField.querySelector('.save-chip--saved')).not.toBeNull()
      expect(untouchedField.querySelector('.save-chip')).toBeNull()

      await vi.advanceTimersByTimeAsync(2200)
      // The clear timer's setState commits through React's scheduler — one
      // more async round lets that render land before the assertion reads.
      await vi.advanceTimersByTimeAsync(0)
      await vi.advanceTimersByTimeAsync(0)
      expect(editedField.querySelector('.save-chip')).toBeNull()
    } finally {
      vi.useRealTimers()
    }
  })

  it('drops the acknowledgement chip when the save is refused', async () => {
    const onSave = vi.fn(async () => ({ ok: false as const, detail: 'Save refused.' }))
    render(
      <ManagerSubmissionView
        data={wireDocument()}
        busy={false}
        onBack={() => undefined}
        onSchedule={() => undefined}
        onSave={onSave}
        {...NO_DOCS}
      />,
    )

    const edited = screen.getAllByPlaceholderText('Write your feedback for this response.')[0] as HTMLElement
    fireEvent.change(edited, { target: { value: 'Never lands.' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save comments' }))

    await waitFor(() => {
      expect(screen.getByRole('alert')).toHaveTextContent('Save refused.')
      expect(edited.closest('.field')?.querySelector('.save-chip')).toBeNull()
    })
  })

  it('carries the second row even when only the first is edited', async () => {
    const user = userEvent.setup()
    const onSave = vi.fn(async () => ({ ok: true as const }))
    render(
      <ManagerSubmissionView
        data={wireDocument({
          forwardCommitments: [
            { commitment: 'Own the intake rewrite', support: 'Lead mentoring', managerComment: 'Existing word.' },
            { commitment: 'Document the runbook', support: 'N/A' },
          ],
        })}
        busy={false}
        onBack={() => undefined}
        onSchedule={() => undefined}
        onSave={onSave}
        {...NO_DOCS}
      />,
    )

    const first = screen.getByLabelText('Manager comment 1')
    await user.clear(first)
    await user.type(first, 'New word.')
    await user.click(screen.getByRole('button', { name: 'Save comments' }))

    await waitFor(() => {
      expect(onSave).toHaveBeenCalledWith({ commitmentComments: ['New word.', ''] })
    })
  })

  it('surfaces the server\'s lock refusal on the words', async () => {
    const user = userEvent.setup()
    const onSave = vi.fn(async () => ({ ok: false as const, detail: 'This review was submitted and is locked.' }))
    render(
      <ManagerSubmissionView
        data={wireDocument({
          forwardCommitments: [{ commitment: 'Own the intake rewrite', support: 'Lead mentoring' }],
        })}
        busy={false}
        onBack={() => undefined}
        onSchedule={() => undefined}
        onSave={onSave}
        {...NO_DOCS}
      />,
    )

    // The stored word alone is not an edit: the save stays until the row moves.
    const first = screen.getByLabelText('Manager comment 1')
    await user.clear(first)
    await user.type(first, 'Reword again.')
    await user.click(screen.getByRole('button', { name: 'Save comments' }))

    await waitFor(() => {
      expect(screen.getByRole('alert')).toHaveTextContent('This review was submitted and is locked.')
    })
  })

  it('answers a Submit click by naming the missing slots, never by submitting', async () => {
    const user = userEvent.setup()
    const onSubmit = vi.fn(async () => ({ ok: true as const }))
    render(
      <ManagerSubmissionView
        data={wireDocument()}
        busy={false}
        onBack={() => undefined}
        onSchedule={() => undefined}
        onSave={() => Promise.resolve({ ok: true })}
        onSubmit={onSubmit}
        {...NO_DOCS}
      />,
    )

    // the wire fixture carries neither the rating nor its words — the click
    // walks the manager to them instead of closing the review
    await user.click(screen.getByRole('button', { name: 'Submit review' }))

    expect(screen.getByRole('alert')).toHaveTextContent('Complete before submitting')
    expect(screen.getByRole('alert')).toHaveTextContent('overall manager rating')
    expect(onSubmit).not.toHaveBeenCalled()
  })

  it('submits straight from the one click once the required slots are saved', async () => {
    const user = userEvent.setup()
    const onSubmit = vi.fn(async () => ({ ok: true as const }))
    render(
      <ManagerSubmissionView
        data={wireDocument({ managerRating: 4, managerOverallComments: 'A strong year.' })}
        busy={false}
        onBack={() => undefined}
        onSchedule={() => undefined}
        onSave={() => Promise.resolve({ ok: true })}
        onSubmit={onSubmit}
        {...NO_DOCS}
      />,
    )

    const submit = screen.getByRole('button', { name: 'Submit review' })
    expect(submit).toBeEnabled()
    await user.click(submit)

    await waitFor(() => {
      expect(onSubmit).toHaveBeenCalledTimes(1)
    })
  })

  it('auto-saves an edit on the pause and keeps Submit ready', async () => {
    // Fake ONLY the timers the autosave reads — userEvent's own waits hang
    // on a faked clock, so the edit is driven by a plain change event and
    // the pause is advanced by hand, at the shared 9-second ceiling.
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    try {
      const onSave = vi.fn(async () => ({ ok: true as const }))
      render(
        <ManagerSubmissionView
          data={wireDocument({ managerRating: 4, managerOverallComments: 'A strong year.' })}
          busy={false}
          onBack={() => undefined}
          onSchedule={() => undefined}
          onSave={onSave}
          onSubmit={() => Promise.resolve({ ok: true })}
          {...NO_DOCS}
        />,
      )

      expect(screen.getByRole('button', { name: 'Submit review' })).toBeEnabled()
      // The edit never sees a boundary — the pause is its only drain.
      fireEvent.change(screen.getByLabelText(/Overall manager comments/), {
        target: { value: 'A strong year. — and more.' },
      })
      // Submit stays ready: the click drains the pending edit before it gates
      expect(screen.getByRole('button', { name: 'Submit review' })).toBeEnabled()
      await vi.advanceTimersByTimeAsync(9000) // the shared AUTO_SAVE_DELAY_MS

      expect(onSave).toHaveBeenCalledWith({
        managerRating: 4,
        managerOverallComments: 'A strong year. — and more.',
      })
    } finally {
      vi.useRealTimers()
    }
  })

  it('surfaces a refused submit on the alert line', async () => {
    const user = userEvent.setup()
    const onSubmit = vi.fn(async () => ({
      ok: false as const,
      detail: 'Complete your manager rating and overall comments before submitting.',
    }))
    render(
      <ManagerSubmissionView
        data={wireDocument({ managerRating: 4, managerOverallComments: 'A strong year.' })}
        busy={false}
        onBack={() => undefined}
        onSchedule={() => undefined}
        onSave={() => Promise.resolve({ ok: true })}
        onSubmit={onSubmit}
        {...NO_DOCS}
      />,
    )

    await user.click(screen.getByRole('button', { name: 'Submit review' }))

    await waitFor(() => {
      expect(screen.getByRole('alert')).toHaveTextContent('Complete your manager rating and overall comments')
    })
  })

  it('renders a done review read-only under the "Review done." line', () => {
    render(
      <ManagerSubmissionView
        data={wireDocument({
          status: 'manager_evaluation_completed',
          managerRating: 4,
          managerOverallComments: 'A strong year.',
        })}
        busy={false}
        onBack={() => undefined}
        onSchedule={() => undefined}
        onSave={() => Promise.resolve({ ok: true })}
        onSubmit={() => Promise.resolve({ ok: true })}
        {...NO_DOCS}
      />,
    )

    expect(screen.getByText('Review done.')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Save comments' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Submit review' })).toBeNull()
    const questionComments = screen.getAllByLabelText('Manager comments')
    expect(questionComments).toHaveLength(4)
    for (const field of questionComments) {
      expect(field).toBeDisabled()
    }
  })

  it('names the empty commitments state instead of an empty grid', () => {
    render(
      <ManagerSubmissionView
        data={wireDocument()}
        busy={false}
        onBack={() => undefined}
        onSchedule={() => undefined}
        onSave={() => Promise.resolve({ ok: true })}
        {...NO_DOCS}
      />,
    )

    expect(screen.getByText('No forward commitments recorded.')).toBeInTheDocument()
  })

  it('lists the reportee\'s attached documents with a wired download', async () => {
    const user = userEvent.setup()
    const onDownload = vi.fn()
    const attachments: readonly SupportingDocument[] = [
      {
        documentId: 3,
        fileName: 'Asha_2025_annual_review.pdf',
        contentType: 'application/pdf',
        sizeBytes: 4096,
        uploadedAt: null,
      },
    ]
    render(
      <ManagerSubmissionView
        data={wireDocument()}
        busy={false}
        onBack={() => undefined}
        onSchedule={() => undefined}
        onSave={() => Promise.resolve({ ok: true })}
        documents={attachments}
        docsLoading={false}
        docsBusy={false}
        docsError={null}
        onDownload={onDownload}
        summary={null}
        summaryLoading={false}
        summaryError={null}
        consolidated={null}
        consolidatedError={null}
      />,
    )

    expect(screen.getByRole('button', { name: 'Download Asha_2025_annual_review.pdf' })).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Download Asha_2025_annual_review.pdf' }))

    const attachment = attachments[0]
    if (attachment === undefined) throw new Error('attachment fixture not found')
    expect(onDownload).toHaveBeenCalledWith(attachment)
  })

  it('shows the documents error inside the attachments card', () => {
    render(
      <ManagerSubmissionView
        data={wireDocument()}
        busy={false}
        onBack={() => undefined}
        onSchedule={() => undefined}
        onSave={() => Promise.resolve({ ok: true })}
        documents={[]}
        docsLoading={false}
        docsBusy={false}
        docsError="The review API could not list the attachments."
        onDownload={() => undefined}
        summary={null}
        summaryLoading={false}
        summaryError={null}
        consolidated={null}
        consolidatedError={null}
      />,
    )

    expect(screen.getByRole('alert')).toHaveTextContent('could not list the attachments')
  })

  it('shows no attachments row instead of an empty list', () => {
    render(
      <ManagerSubmissionView
        data={wireDocument()}
        busy={false}
        onBack={() => undefined}
        onSchedule={() => undefined}
        onSave={() => Promise.resolve({ ok: true })}
        {...NO_DOCS}
      />,
    )

    expect(screen.queryByText('Attached documents')).toBeNull()
    expect(screen.queryByRole('list')).toBeNull()
  })

  it('saves all unsaved words through the one action at the page end', async () => {
    const user = userEvent.setup()
    const onSave = vi.fn(async () => ({ ok: true as const }))
    render(
      <ManagerSubmissionView
        data={wireDocument({
          managerComments: { contribution: '', strengths: '', development: '', support: '' },
        })}
        busy={false}
        onBack={() => undefined}
        onSchedule={() => undefined}
        onSave={onSave}
        {...NO_DOCS}
      />,
    )

    const save = screen.getByRole('button', { name: 'Save comments' })
    expect(save).toBeDisabled()
    expect(screen.queryByRole('button', { name: 'Save rating & comments' })).toBeNull()

    const comments = screen.getAllByLabelText('Manager comments')
    expect(comments).toHaveLength(4)
    const first = comments[0]
    if (first === undefined) throw new Error('comments textarea not found')
    await user.type(first, 'Good ownership.')
    await user.click(save)

    await waitFor(() => {
      expect(onSave).toHaveBeenCalledWith({
        managerComments: {
          contribution: 'Good ownership.',
          strengths: '',
          development: '',
          support: '',
        },
      })
    })
  })

  it('saves the manager rating only once a rating and the required comments exist', async () => {
    const user = userEvent.setup()
    const onSave = vi.fn(async () => ({ ok: true as const }))
    render(
      <ManagerSubmissionView
        data={wireDocument()}
        busy={false}
        onBack={() => undefined}
        onSchedule={() => undefined}
        onSave={onSave}
        {...NO_DOCS}
      />,
    )

    const save = screen.getByRole('button', { name: 'Save comments' })
    expect(save).toBeDisabled()

    await user.click(screen.getByRole('button', { name: '4' }))
    expect(save).toBeDisabled()

    await user.type(screen.getByLabelText(/Overall manager comments/), 'Good year overall.')
    expect(save).toBeEnabled()
    await user.click(save)

    await waitFor(() => {
      expect(onSave).toHaveBeenCalledWith({
        managerRating: 4,
        managerOverallComments: 'Good year overall.',
      })
      expect(screen.getByText('Comments saved.')).toBeInTheDocument()
    })
  })
})

describe('ManagerSubmissionView summaries', () => {
  const attachment: readonly SupportingDocument[] = [
    {
      documentId: 3,
      fileName: 'Asha_2025_annual_review.pdf',
      contentType: 'application/pdf',
      sizeBytes: 4096,
      uploadedAt: null,
    },
  ]

  it('shows the summaries card only when documents are attached', () => {
    render(
      <ManagerSubmissionView
        data={wireDocument()}
        busy={false}
        onBack={() => undefined}
        onSchedule={() => undefined}
        onSave={() => Promise.resolve({ ok: true })}
        {...NO_DOCS}
      />,
    )

    expect(screen.queryByText('AI-Generated Document Summaries')).toBeNull()
  })

  it('opens the summaries card on its own with no toggle action', () => {
    render(
      <ManagerSubmissionView
        data={wireDocument()}
        busy={false}
        onBack={() => undefined}
        onSchedule={() => undefined}
        onSave={() => Promise.resolve({ ok: true })}
        documents={attachment}
        docsLoading={false}
        docsBusy={false}
        docsError={null}
        onDownload={() => undefined}
        summary={null}
        summaryLoading={false}
        summaryError={null}
        consolidated={null}
        consolidatedError={null}
      />,
    )

    expect(screen.getByText('AI-Generated Document Summaries')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Generate summary' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Hide summary' })).toBeNull()
  })

  it('opens the summaries card with per-document results and the consolidated text when given', () => {
    render(
      <ManagerSubmissionView
        data={wireDocument()}
        busy={false}
        onBack={() => undefined}
        onSchedule={() => undefined}
        onSave={() => Promise.resolve({ ok: true })}
        documents={attachment}
        docsLoading={false}
        docsBusy={false}
        docsError={null}
        onDownload={() => undefined}
        summary={{
          documents: [
            {
              documentId: 3,
              fileName: 'Asha_2025_annual_review.pdf',
              status: 'summarized',
              summary: 'Exceeded every delivery commitment.',
            },
          ],
        }}
        summaryLoading={false}
        summaryError={null}
        consolidated="A dependable delivery record."
        consolidatedError={null}
      />,
    )

    expect(screen.getByText('AI-Generated Document Summaries')).toBeInTheDocument()
    expect(screen.getByText('A dependable delivery record.')).toBeInTheDocument()
    expect(screen.getByText('Exceeded every delivery commitment.')).toBeInTheDocument()
    // One summarized document: nothing to synthesize across, no header action.
    expect(document.querySelector('.summaries-panel .card__head')).toBeNull()
  })

  it('leads the summaries card with the consolidated summary and no header button', () => {
    render(
      <ManagerSubmissionView
        data={wireDocument()}
        busy={false}
        onBack={() => undefined}
        onSchedule={() => undefined}
        onSave={() => Promise.resolve({ ok: true })}
        documents={attachment}
        docsLoading={false}
        docsBusy={false}
        docsError={null}
        onDownload={() => undefined}
        summary={{
          documents: [
            {
              documentId: 3,
              fileName: 'Asha_2025_annual_review.pdf',
              status: 'summarized',
              summary: 'Exceeded every delivery commitment.',
            },
            {
              documentId: 4,
              fileName: 'certificates.pdf',
              status: 'summarized',
              summary: 'Renewed the cloud certification.',
            },
          ],
        }}
        summaryLoading={false}
        summaryError={null}
        consolidated="A strong year anchored by the intake rewrite."
        consolidatedError={null}
      />,
    )

    // the card's header carries no action button any more — Generate summary
    // answers with the consolidated lead and the individual rows beneath
    expect(document.querySelector('.summaries-panel .card__head')).toBeNull()
    expect(screen.getByText('A strong year anchored by the intake rewrite.')).toBeInTheDocument()
  })

  it('reads the summaries failure as an alert, without losing the attachments', () => {
    render(
      <ManagerSubmissionView
        data={wireDocument()}
        busy={false}
        onBack={() => undefined}
        onSchedule={() => undefined}
        onSave={() => Promise.resolve({ ok: true })}
        documents={attachment}
        docsLoading={false}
        docsBusy={false}
        docsError={null}
        onDownload={() => undefined}
        summary={null}
        summaryLoading={false}
        summaryError="AI summaries are not configured in this environment yet."
        consolidated={null}
        consolidatedError={null}
      />,
    )

    expect(screen.getByRole('alert')).toHaveTextContent('not configured')
    expect(screen.getByRole('button', { name: 'Download Asha_2025_annual_review.pdf' })).toBeInTheDocument()
  })

  it('shows the running state while the summaries generate', () => {
    render(
      <ManagerSubmissionView
        data={wireDocument()}
        busy={false}
        onBack={() => undefined}
        onSchedule={() => undefined}
        onSave={() => Promise.resolve({ ok: true })}
        documents={attachment}
        docsLoading={false}
        docsBusy={false}
        docsError={null}
        onDownload={() => undefined}
        summary={null}
        summaryLoading
        summaryError={null}
        consolidated={null}
        consolidatedError={null}
      />,
    )

    expect(screen.getByText('Summarizing the attached documents…')).toBeInTheDocument()
  })
})

describe('MeetingScheduler', () => {
  const base = {
    reportees: [ASHA],
    busy: false,
    error: null,
    onCreate: vi.fn(async () => ({ ok: true as const, meeting: meetingOut() })),
  }

  it('cannot create until an employee is picked', () => {
    render(<MeetingScheduler {...base} prefillEmployeeId={null} />)

    expect(screen.getByRole('button', { name: 'Schedule meeting' })).toBeDisabled()
  })

  it('prefills the employee from the reviews tab navigation', async () => {
    const user = userEvent.setup()
    const onCreate = vi.fn(
      async (_draft: ManagerMeetingDraft) => ({ ok: true as const, meeting: meetingOut() }),
    )
    render(<MeetingScheduler {...base} onCreate={onCreate} prefillEmployeeId="EMP-A" />)
    // today's default slot is only schedulable before 10:00 local — move the
    // date to tomorrow so the create stays valid at any test-run hour
    const day = todayIsoDate()
    const tomorrowDate = new Date(`${day}T00:00:00`)
    tomorrowDate.setDate(tomorrowDate.getDate() + 1)
    const tomorrow = `${tomorrowDate.getFullYear()}-${String(tomorrowDate.getMonth() + 1).padStart(2, '0')}-${String(tomorrowDate.getDate()).padStart(2, '0')}`
    fireEvent.change(screen.getByDisplayValue(day), { target: { value: tomorrow } })

    await user.click(screen.getByRole('button', { name: 'Schedule meeting' }))

    await waitFor(() => {
      expect(onCreate).toHaveBeenCalledTimes(1)
    })
    const call = onCreate.mock.calls[0]
    if (call === undefined) throw new Error('create was not called')
    const draft = call[0] as {
      employeeId: string
      startsAt: string
      endsAt: string
      mode: string
    }
    expect(draft.employeeId).toBe('EMP-A')
    expect(new Date(draft.startsAt).getTime()).toBe(new Date(`${tomorrow}T10:00:00`).getTime())
    // the 45-minute default: the first duration chip, preselected
    expect(new Date(draft.endsAt).getTime()).toBe(new Date(`${tomorrow}T10:45:00`).getTime())
    // in person is the preselected mode
    expect(draft.mode).toBe('IN_PERSON')
  })

  it('refuses a slot that has already passed', () => {
    const onCreate = vi.fn()
    render(<MeetingScheduler {...base} onCreate={onCreate} prefillEmployeeId="EMP-A" />)

    fireEvent.change(screen.getByDisplayValue(todayIsoDate()), {
      target: { value: '2020-01-01' },
    })

    expect(screen.getByRole('alert')).toHaveTextContent('already passed')
    expect(screen.getByRole('button', { name: 'Schedule meeting' })).toBeDisabled()
    expect(onCreate).not.toHaveBeenCalled()
  })

  it('renders the server conflict verdict inline', () => {
    const baseWithError = { ...base, error: 'This slot overlaps a meeting already scheduled with Asha Menon (2027-02-03 10:00 – 11:00).' }
    render(<MeetingScheduler {...baseWithError} prefillEmployeeId="EMP-A" />)

    // the past-slot hint may also be on screen at test-run hour; the server
    // verdict is matched by its own text
    expect(screen.getByText(/overlaps a meeting already scheduled/)).toBeInTheDocument()
  })
})

function meetingOut(): ManagerMeeting {
  return {
    meetingId: 9,
    employee: ASHA.employee,
    startsAt: '2027-02-03T15:45:00+05:30',
    endsAt: '2027-02-03T16:15:00+05:30',
    mode: 'ONLINE',
    title: 'Review discussion',
    note: '',
    status: 'SCHEDULED',
  }
}

describe('MeetingScheduler conflict modal', () => {
  /** Tomorrow's date — the default 10:00 slot stays future at any hour. */
  function tomorrowDate(): string {
    const day = todayIsoDate()
    const next = new Date(`${day}T00:00:00`)
    next.setDate(next.getDate() + 1)
    return `${next.getFullYear()}-${String(next.getMonth() + 1).padStart(2, '0')}-${String(next.getDate()).padStart(2, '0')}`
  }

  function renderScheduler(
    onCreate: (draft: ManagerMeetingDraft) => Promise<ManagerMeetingCreateResult>,
  ): void {
    render(
      <MeetingScheduler
        reportees={[ASHA]}
        busy={false}
        error={null}
        onCreate={onCreate}
        prefillEmployeeId="EMP-A"
      />,
    )
    fireEvent.change(screen.getByDisplayValue(todayIsoDate()), {
      target: { value: tomorrowDate() },
    })
  }

  const conflictVerdict = {
    ok: false as const,
    detail: 'You have a meeting scheduled with Olevia Fernandes at this time.',
    code: 'meeting_conflict',
    conflict: {
      busyEmployeeName: 'Olevia Fernandes',
      busyStartsAt: '2027-02-03T10:00:00+00:00',
      busyEndsAt: '2027-02-03T11:00:00+00:00',
      sameReportee: false,
    },
  }

  it('asks before scheduling through a clash, and Yes retries with the override', async () => {
    const user = userEvent.setup()
    const onCreate = vi
      .fn<(draft: ManagerMeetingDraft) => Promise<ManagerMeetingCreateResult>>()
      .mockResolvedValueOnce(conflictVerdict)
      .mockResolvedValueOnce({ ok: true as const, meeting: meetingOut() })
    renderScheduler(onCreate)

    await user.click(screen.getByRole('button', { name: 'Schedule meeting' }))
    expect(
      await screen.findByText('Do you still want to schedule this meeting?'),
    ).toBeInTheDocument()
    expect(screen.getByText(/Olevia Fernandes/)).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Yes, schedule anyway' }))

    await waitFor(() => {
      expect(onCreate).toHaveBeenCalledTimes(2)
    })
    const retry = onCreate.mock.calls[1]?.[0] as
      | { overrideConflict?: boolean }
      | undefined
    expect(retry?.overrideConflict).toBe(true)
    expect(
      screen.queryByText('Do you still want to schedule this meeting?'),
    ).not.toBeInTheDocument()
  })

  it('No closes the modal and leaves the schedule untouched', async () => {
    const user = userEvent.setup()
    const onCreate = vi
      .fn<(draft: ManagerMeetingDraft) => Promise<ManagerMeetingCreateResult>>()
      .mockResolvedValue(conflictVerdict)
    renderScheduler(onCreate)

    await user.click(screen.getByRole('button', { name: 'Schedule meeting' }))
    expect(
      await screen.findByText('Do you still want to schedule this meeting?'),
    ).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'No, pick another time' }))

    expect(onCreate).toHaveBeenCalledTimes(1)
    expect(
      screen.queryByText('Do you still want to schedule this meeting?'),
    ).not.toBeInTheDocument()
  })
})
