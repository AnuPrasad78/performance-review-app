import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import { DelegatedReviewsBoard } from '../../src/components/organisms/DelegatedReviewsBoard'
import type { DelegatedReviewWire, ReviewStatus } from '../../src/lib/types'

function employee(id: string, name: string): DelegatedReviewWire['employee'] {
  return {
    employeeId: id,
    name,
    email: `${id}@example.com`,
    designation: 'Engineer',
    location: 'Chennai',
    org: 'emids',
    businessUnit: 'BU-1',
    currentAccount: 'Account-1',
    project: 'Project-1',
    deliveryHead: '',
    deliveryHeadEmail: '',
    deliveryManager: '',
    deliveryManagerEmail: '',
    businessPartner: '',
    businessPartnerEmail: '',
    reportingManager: '',
    reportingManagerEmail: '',
    status: 'Active',
    joiningDate: '',
  }
}

function delegatedReview(id: string, name: string, status: ReviewStatus): DelegatedReviewWire {
  return {
    employee: employee(id, name),
    status,
    submittedAt: null,
    delegatedBy: 'Peer Manager',
    assignedBy: 'MANAGER',
    coveredUntil: '2027-01-31',
  }
}

const REVIEWS: readonly DelegatedReviewWire[] = [
  delegatedReview('e1', 'Asha Menon', 'self_evaluation_completed'),
  delegatedReview('e2', 'Bala Kumar', 'in_manager_review'),
  delegatedReview('e3', 'Divya Menon', 'manager_evaluation_completed'),
]

interface BoardOverrides {
  reviews?: readonly DelegatedReviewWire[]
  total?: number
  page?: number
  pageSize?: number
  busy?: boolean
  onPageChange?: (page: number) => void
}

function renderBoard(overrides: BoardOverrides = {}): ReturnType<typeof render> {
  const props = {
    reviews: REVIEWS,
    total: 12,
    page: 1,
    pageSize: 10,
    busy: false,
    onPageChange: vi.fn(),
    onPageSizeChange: vi.fn(),
    onOpen: vi.fn(),
    ...overrides,
  }
  return render(<DelegatedReviewsBoard {...props} />)
}

describe('DelegatedReviewsBoard', () => {
  it('renders the covered rows in the team-list row shape with the delegated note', () => {
    renderBoard()

    const asha = screen.getByText('Asha Menon').closest('article')
    expect(asha).not.toBeNull()
    expect(asha?.textContent).toContain('e1')
    expect(asha?.textContent).toContain('Engineer')
    expect(asha?.textContent).toContain('Delegated by Peer Manager until Jan. 31, 2027')
    // The covered board keeps only its own actions: the status tag plus the
    // review verb — no Details, no Schedule, no reminder.
    expect(screen.queryByRole('button', { name: 'Details' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Schedule' })).toBeNull()
    expect(screen.queryByRole('button', { name: /reminder/i })).toBeNull()
    expect(screen.getAllByRole('button', { name: 'Start review' }).length).toBe(2)
    expect(screen.getByRole('button', { name: 'View review' })).toBeTruthy()
  })

  it('shows the empty card before any covered read returns rows', () => {
    renderBoard({ reviews: [], total: 0 })

    expect(screen.getByText(/Nothing is delegated to you/)).toBeTruthy()
    expect(screen.queryByText(/Rows per page/)).toBeNull()
  })

  it('pages through the server total', async () => {
    const onPageChange = vi.fn()
    renderBoard({ page: 2, pageSize: 10, total: 12, onPageChange })

    expect(screen.getByText('11–12 of 12')).toBeTruthy()
    await userEvent.click(screen.getByRole('button', { name: '‹ Prev' }))
    expect(onPageChange).toHaveBeenCalledWith(1)

    const nextPage = screen.getByRole('button', { name: 'Next ›' }) as HTMLButtonElement
    expect(nextPage.disabled).toBe(true)
  })
})
