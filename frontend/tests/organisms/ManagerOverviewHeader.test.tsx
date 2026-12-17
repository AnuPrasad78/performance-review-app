import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import { ManagerOverviewHeader } from '../../src/components/organisms/ManagerOverviewHeader'
import type { ManagerBoardFacets } from '../../src/lib/managerBoardFilters'
import type { DelegatedReviewWire, ReviewStatus, ReviewStatusWire } from '../../src/lib/types'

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

function delegatedReview(id: string, status: ReviewStatus): DelegatedReviewWire {
  return {
    employee: employee(id, `Covered ${id}`),
    status,
    submittedAt: null,
    delegatedBy: 'Peer Manager',
    assignedBy: 'MANAGER',
    coveredUntil: null,
  }
}

const TEAM: readonly ReviewStatusWire[] = [
  reportee('e1', 'Asha Menon', 'not_started'),
  reportee('e2', 'Bala Kumar', 'self_evaluation_in_progress'),
  reportee('e3', 'Divya Menon', 'self_evaluation_completed'),
  reportee('e4', 'Esha Nair', 'in_manager_review'),
  reportee('e5', 'Farhan Ali', 'manager_evaluation_completed', { currentAccount: 'Account-2' }),
]

interface HeaderOverrides {
  activeStatuses?: readonly ReviewStatus[] | null
  facets?: ManagerBoardFacets
  delegated?: readonly DelegatedReviewWire[]
  filtersShown?: boolean
}

function renderHeader(overrides: HeaderOverrides = {}): {
  selectStatuses: ReturnType<typeof vi.fn>
  openDelegated: ReturnType<typeof vi.fn>
  changeQuery: ReturnType<typeof vi.fn>
  changeFacet: ReturnType<typeof vi.fn>
} {
  const selectStatuses = vi.fn()
  const openDelegated = vi.fn()
  const changeQuery = vi.fn()
  const changeFacet = vi.fn()
  render(
    <ManagerOverviewHeader
      managerName="VR Kumar"
      reportees={TEAM}
      delegated={overrides.delegated ?? [delegatedReview('d1', 'self_evaluation_completed')]}
      dueDate={null}
      filtersShown={overrides.filtersShown ?? true}
      onQueryChange={changeQuery}
      facets={overrides.facets ?? { account: '', project: '', businessUnit: '', location: '' }}
      onFacetChange={changeFacet}
      activeStatuses={overrides.activeStatuses ?? null}
      onSelectStatuses={selectStatuses}
      onOpenDelegated={openDelegated}
    />,
  )
  return { selectStatuses, openDelegated, changeQuery, changeFacet }
}

describe('ManagerOverviewHeader', () => {
  it('reads the team distribution into the progress card and the tiles', () => {
    renderHeader()

    expect(screen.getByText('3 / 5')).toBeInTheDocument()
    expect(screen.getByText('60%')).toBeInTheDocument()
    expect(screen.getByText('2 employees still to submit')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Everyone/ })).toHaveTextContent('5')
  })

  it('narrows the board through a status tile', async () => {
    const user = userEvent.setup()
    const { selectStatuses } = renderHeader()

    await user.click(screen.getByRole('button', { name: /Review in progress/ }))
    expect(selectStatuses).toHaveBeenLastCalledWith(['in_manager_review', 'manager_evaluation_in_progress'])
  })

  it('clears the server filter when an active tile is re-clicked', async () => {
    const user = userEvent.setup()
    const { selectStatuses } = renderHeader({ activeStatuses: ['not_started'] })

    await user.click(screen.getByRole('button', { name: /Self-evaluation not started/ }))
    expect(selectStatuses).toHaveBeenLastCalledWith(null)
  })

  it('jumps to the delegated board from its tile', async () => {
    const user = userEvent.setup()
    const { openDelegated } = renderHeader()

    await user.click(screen.getByRole('button', { name: /Delegated to me/ }))
    expect(openDelegated).toHaveBeenCalledOnce()
  })

  it('offers the roster accounts as facet options and reports the pick', async () => {
    const user = userEvent.setup()
    const { changeFacet } = renderHeader()

    const select = screen.getByLabelText('Filter by account') as HTMLSelectElement
    expect([...select.options].map((option) => option.value)).toEqual(['', 'Account-1', 'Account-2'])

    await user.selectOptions(select, 'Account-2')
    expect(changeFacet).toHaveBeenLastCalledWith('account', 'Account-2')
  })

  it('clears every filter the header owns from the one clear button', async () => {
    const user = userEvent.setup()
    const { changeFacet, selectStatuses, changeQuery } = renderHeader({
      facets: { account: 'Account-1', project: 'Project-1', businessUnit: 'BU-1', location: 'Chennai' },
      activeStatuses: ['not_started'],
    })

    await user.click(screen.getByLabelText('Clear filters'))
    expect(changeFacet).toHaveBeenCalledWith('account', '')
    expect(changeFacet).toHaveBeenCalledWith('project', '')
    expect(changeFacet).toHaveBeenCalledWith('businessUnit', '')
    expect(changeFacet).toHaveBeenCalledWith('location', '')
    expect(selectStatuses).toHaveBeenCalledWith(null)
    expect(changeQuery).toHaveBeenCalledWith('')
  })

  it('hides the filter zone on the delegated tab but keeps the overview', () => {
    renderHeader({ filtersShown: false })

    expect(screen.getByText('Employee self-evaluations submitted')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /Everyone/ })).not.toBeInTheDocument()
    expect(screen.queryByLabelText('Search team')).not.toBeInTheDocument()
  })

  it('hides the delegated card while nothing is delegated', () => {
    renderHeader({ delegated: [] })

    expect(screen.queryByRole('img', { name: 'Delegated to me' })).not.toBeInTheDocument()
  })

  it('counts the delegated reviews into their own tile', () => {
    renderHeader({
      delegated: [delegatedReview('d1', 'self_evaluation_completed'), delegatedReview('d2', 'manager_evaluation_completed')],
    })

    expect(screen.getByRole('button', { name: /Delegated to me/ })).toHaveTextContent('2')
    expect(screen.queryByText('Waiting on employee')).not.toBeInTheDocument()
  })
})
