import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import { ReporteesBoard } from '../../src/components/organisms/ReporteesBoard'
import type { ManagerBoardFacets } from '../../src/lib/managerBoardFilters'
import type { ManagerReminderResult, ReviewStatus, ReviewStatusWire } from '../../src/lib/types'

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

const EMPTY_FACETS: ManagerBoardFacets = { account: '', project: '', businessUnit: '', location: '' }

function renderBoard(overrides: { facets?: ManagerBoardFacets; total?: number } = {}): {
  changeFacet: ReturnType<typeof vi.fn>
  clearFacets: ReturnType<typeof vi.fn>
} {
  const changeFacet = vi.fn()
  const clearFacets = vi.fn()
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
      facets={overrides.facets ?? EMPTY_FACETS}
      facetOptions={{ account: ['Account-1', 'Account-2'], project: [], businessUnit: [], location: [] }}
      onFacetChange={changeFacet}
      onClearFacets={clearFacets}
      onOpen={vi.fn()}
      onSchedule={vi.fn()}
      onSendReminder={sendReminder}
    />,
  )
  return { changeFacet, clearFacets }
}

describe('ReporteesBoard', () => {
  it('offers the roster accounts as facet options and reports the pick', async () => {
    const user = userEvent.setup()
    const { changeFacet } = renderBoard()

    const select = screen.getByLabelText('Filter by account') as HTMLSelectElement
    expect([...select.options].map((option) => option.value)).toEqual(['', 'Account-1', 'Account-2'])

    await user.selectOptions(select, 'Account-2')
    expect(changeFacet).toHaveBeenLastCalledWith('account', 'Account-2')
  })

  it('clears the roster facets from the one Reset link', async () => {
    const user = userEvent.setup()
    const { clearFacets } = renderBoard()

    await user.click(screen.getByRole('button', { name: 'Reset' }))
    expect(clearFacets).toHaveBeenCalledOnce()
  })

  it('counts the matched rows from the server total', () => {
    renderBoard({ total: 12 })

    expect(screen.getByText('12 results found')).toBeInTheDocument()
  })

  it('singles the count out for one match', () => {
    renderBoard({ total: 1 })

    expect(screen.getByText('1 result found')).toBeInTheDocument()
  })
})
