import { render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { ReporteesBoard } from '../../src/components/organisms/ReporteesBoard'
import type { ManagerReminderResult, ReviewStatus, ReviewStatusWire } from '../../src/lib/types'
import type { ManagerBoardFacets } from '../../src/lib/managerBoardFilters'

function employee(id: string, name: string, roster: Record<string, string> = {}): ReviewStatusWire['employee'] {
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
    ...roster,
  }
}

function reportee(id: string, name: string, status: ReviewStatus, roster: Record<string, string> = {}): ReviewStatusWire {
  return { employee: employee(id, name, roster), status, submittedAt: null }
}

const TEAM: readonly ReviewStatusWire[] = [
  reportee('e1', 'Asha Menon', 'not_started'),
  reportee('e2', 'Bala Kumar', 'self_evaluation_in_progress'),
]

function renderBoard(overrides: { total?: number; facets?: Partial<ManagerBoardFacets> } = {}): void {
  const sendReminder = vi.fn(
    () => new Promise<ManagerReminderResult>((resolve) => resolve({ ok: true })),
  )
  render(
    <ReporteesBoard
      reportees={TEAM}
      total={overrides.total ?? TEAM.length}
      page={1}
      pageSize={10}
      onPageChange={vi.fn()}
      onPageSizeChange={vi.fn()}
      coverage={null}
      search=""
      onSearchChange={vi.fn()}
      facets={{ account: '', project: '', businessUnit: '', location: '', ...overrides.facets }}
      facetOptions={{ account: [], project: [], businessUnit: [], location: [] }}
      onFacetChange={vi.fn()}
      onClearFacets={vi.fn()}
      onOpen={vi.fn()}
      onSchedule={vi.fn()}
      onSendReminder={sendReminder}
    />,
  )
}

describe('ReporteesBoard', () => {
  it('counts the matched rows from the server total while a facet is set', () => {
    renderBoard({ total: 12, facets: { account: 'Account-1' } })

    expect(screen.getByText('12 results found')).toBeInTheDocument()
  })

  it('singles the count out for one match', () => {
    renderBoard({ total: 1, facets: { account: 'Account-1' } })

    expect(screen.getByText('1 result found')).toBeInTheDocument()
  })

  it('renders the roster facet selects and Reset', () => {
    renderBoard({ facets: { account: 'Account-1' } })

    expect(screen.getByLabelText('Filter by account')).toBeInTheDocument()
    expect(screen.getByLabelText('Filter by project')).toBeInTheDocument()
    expect(screen.getByLabelText('Filter by business unit')).toBeInTheDocument()
    expect(screen.getByLabelText('Filter by location')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Reset' })).toBeInTheDocument()
  })

  it('hides Reset and the results count until a facet narrows the board', () => {
    renderBoard()

    expect(screen.queryByRole('button', { name: 'Reset' })).not.toBeInTheDocument()
    expect(screen.queryByText(/results? found/)).not.toBeInTheDocument()
  })
})
