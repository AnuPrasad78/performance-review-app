import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import { ReporteesBoard } from '../src/components/organisms/ReporteesBoard'
import { ManagerSubmissionView } from '../src/components/organisms/ManagerSubmissionView'
import { MeetingScheduler } from '../src/components/organisms/MeetingScheduler'
import type {
  Employee,
  ManagerMeetingMode,
  ReviewStatusWire,
  SelfEvaluationWire,
} from '../src/lib/types'
import { todayIsoDate } from '../src/lib/dates'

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
    deliveryManager: '',
    businessPartner: '',
    reportingManager: 'Priya Raghavan',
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
    reviewYear: 2026,
    submissionDeadline: '2027-01-15T10:00:00Z',
    deadlinePassed: false,
    submittedAt: '2026-11-25',
    employeeSignedAt: '2026-11-25',
    responses: { contribution: 'Led the intake rewrite.', strengths: '', development: '', support: '' },
    managerComments: { contribution: '', strengths: '', development: '', support: '' },
    managerRating: null,
    managerOverallComments: '',
    overallRating: null,
    overallSummary: '',
    forwardCommitments: [],
    commitmentsEditable: false,
    lastSavedAt: null,
    ...overrides,
  }
}

describe('ReporteesBoard', () => {
  it('lists reportees with their status and submission date', () => {
    const onOpen = vi.fn()
    render(
      <ReporteesBoard
        reportees={[ASHA, PENDERS]}
        onOpen={onOpen}
        onSchedule={() => undefined}
      />,
    )

    expect(screen.getByText('Asha Menon')).toBeInTheDocument()
    expect(screen.getByText('Olevia Fernandes')).toBeInTheDocument()
    expect(screen.getAllByRole('button', { name: 'Schedule meeting' })).toHaveLength(2)
    expect(screen.getAllByRole('button', { name: 'Open review' })[0]).toBeEnabled()
    expect(screen.getAllByRole('button', { name: 'Open review' })[1]).toBeDisabled()
  })

  it('opens a submitted review on click', async () => {
    const user = userEvent.setup()
    const onOpen = vi.fn()
    render(<ReporteesBoard reportees={[ASHA]} onOpen={onOpen} onSchedule={() => undefined} />)

    await user.click(screen.getByRole('button', { name: 'Open review' }))

    expect(onOpen).toHaveBeenCalledWith('EMP-A', true)
  })

  it('navigates to scheduling from the row', async () => {
    const user = userEvent.setup()
    const onSchedule = vi.fn()
    render(<ReporteesBoard reportees={[ASHA]} onOpen={() => undefined} onSchedule={onSchedule} />)

    await user.click(screen.getByRole('button', { name: 'Schedule meeting' }))

    expect(onSchedule).toHaveBeenCalledWith('EMP-A')
  })

  it('shows the "no direct reports" empty state', () => {
    render(
      <ReporteesBoard reportees={[]} onOpen={() => undefined} onSchedule={() => undefined} />,
    )

    expect(screen.getByText(/No direct reports/i)).toBeInTheDocument()
  })
})

describe('ManagerSubmissionView', () => {
  it('shows the employee response and lays the comments field beside it', () => {
    render(
      <ManagerSubmissionView
        data={wireDocument()}
        busy={false}
        onBack={() => undefined}
        onSchedule={() => undefined}
        onSave={() => Promise.resolve({ ok: true })}
      />,
    )

    expect(screen.getByLabelText('Q1. Key contributions and achievements — employee response')).toBeDisabled()
    expect(screen.getByLabelText('Q1. Key contributions and achievements — employee response')).toHaveValue('Led the intake rewrite.')
    expect(screen.getAllByLabelText('Manager comments')).toHaveLength(4)
  })

  it('enables save only after an edit and sends the merged comment map', async () => {
    const user = userEvent.setup()
    const onSave = vi.fn(async () => ({ ok: true as const }))
    render(
      <ManagerSubmissionView
        data={wireDocument()}
        busy={false}
        onBack={() => undefined}
        onSchedule={() => undefined}
        onSave={onSave}
      />,
    )

    const saves = screen.getAllByRole('button', { name: 'Save comment' })
    expect(saves).toHaveLength(4)
    const save = saves[0]
    if (save === undefined) throw new Error('Save comment button not found')
    expect(save).toBeDisabled()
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

  it('saves a manager rating once one is chosen', async () => {
    const user = userEvent.setup()
    const onSave = vi.fn(async () => ({ ok: true as const }))
    render(
      <ManagerSubmissionView
        data={wireDocument()}
        busy={false}
        onBack={() => undefined}
        onSchedule={() => undefined}
        onSave={onSave}
      />,
    )

    expect(screen.getByRole('button', { name: 'Save rating & comments' })).toBeDisabled()
    await user.click(screen.getByRole('button', { name: '4' }))
    await user.click(screen.getByRole('button', { name: 'Save rating & comments' }))

    await waitFor(() => {
      expect(onSave).toHaveBeenCalledWith({ managerRating: 4, managerOverallComments: '' })
      expect(screen.getByText('Rating saved.')).toBeInTheDocument()
    })
  })
})

describe('MeetingScheduler', () => {
  const base = {
    reportees: [ASHA],
    busy: false,
    error: null,
    onCreate: vi.fn(() => Promise.resolve()),
  }

  it('cannot create until an employee is picked', () => {
    render(<MeetingScheduler {...base} prefillEmployeeId={null} />)

    expect(screen.getByRole('button', { name: 'Schedule meeting' })).toBeDisabled()
  })

  it('prefills the employee from the reviews tab navigation', async () => {
    const user = userEvent.setup()
    const onCreate = vi.fn(
      async (_draft: {
        employeeId: string
        startsAt: string
        endsAt: string
        mode: ManagerMeetingMode
        title: string
        note: string
      }) => undefined,
    )
    render(<MeetingScheduler {...base} onCreate={onCreate} prefillEmployeeId="EMP-A" />)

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
    const day = todayIsoDate()
    expect(new Date(draft.startsAt).getTime()).toBe(new Date(`${day}T10:00:00`).getTime())
    expect(new Date(draft.endsAt).getTime()).toBe(new Date(`${day}T10:30:00`).getTime())
    expect(draft.mode).toBe('ONLINE')
  })

  it('renders the server conflict verdict inline', () => {
    const baseWithError = { ...base, error: 'This slot overlaps a meeting already scheduled with Asha Menon (2027-02-03 10:00 – 11:00).' }
    render(<MeetingScheduler {...baseWithError} prefillEmployeeId="EMP-A" />)

    expect(screen.getByRole('alert')).toHaveTextContent('overlaps a meeting already scheduled')
  })
})
