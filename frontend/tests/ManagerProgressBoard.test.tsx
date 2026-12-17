import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { ManagerProgressBoard } from '../src/components/organisms/ManagerProgressBoard'
import type { Employee, ManagerProgressEntry } from '../src/lib/types'

function employee(employeeId: string, name: string): Employee {
  return {
    employeeId,
    name,
    email: `${name.toLowerCase().replace(' ', '_')}@emids.com`,
    designation: 'Delivery Manager',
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
    reportingManager: 'Devika Menon',
    reportingManagerEmail: '',
    status: 'Active',
    joiningDate: '',
  }
}

function manager(
  employeeId: string,
  name: string,
  statusCounts: Record<string, number>,
  coverage?: { delegatedCount: number; delegates: string[] },
): ManagerProgressEntry {
  return {
    employee: employee(employeeId, name),
    teamSize: Object.values(statusCounts).reduce((sum, count) => sum + count, 0),
    statusCounts,
    delegatedCount: coverage?.delegatedCount,
    delegates: coverage?.delegates,
  }
}

const ASHA = manager('EMP-A', 'Asha Menon', {
  self_evaluation_completed: 1,
  manager_evaluation_completed: 1,
})
const RAVI = manager('EMP-R', 'Ravi Kumar', { in_manager_review: 1 })
const MANAGERS = [ASHA, RAVI]

describe('ManagerProgressBoard', () => {
  it('renders the roll-up KPI cards and the per-manager rows', () => {
    render(
      <ManagerProgressBoard managers={MANAGERS} loaded error={null} dueDate="2027-02-15" />,
    )

    // The roll-up: Asha's team (2) plus Ravi's (1) — awaiting 1, in
    // progress 1, completed 1. All three teams have submitted their
    // self-evaluations, so the summary reads 3 / 3 with none still to
    // submit, and the donut's center reads 1/3 (reviewed of submitted).
    expect(screen.getByText('Reviews by your managers')).toBeInTheDocument()
    expect(screen.getByText('Self-evaluations across your managers')).toBeInTheDocument()
    expect(screen.getByText('1/3')).toBeInTheDocument()
    expect(screen.getByText('3 / 3')).toBeInTheDocument()
    expect(screen.getByText('0 employees still to submit')).toBeInTheDocument()
    expect(screen.getByText('Manager reviews due Feb. 15, 2027')).toBeInTheDocument()

    // Every manager-report rides its own row, counts-only — the roster
    // meta line reads id · designation · org like the team board's.
    expect(screen.getByText('Asha Menon')).toBeInTheDocument()
    expect(screen.getByText('Ravi Kumar')).toBeInTheDocument()
    expect(screen.getByText('EMP-A · Delivery Manager · Delivery')).toBeInTheDocument()
    expect(screen.getByText('2/2 submitted')).toBeInTheDocument()
    expect(screen.getByText('1/1 submitted')).toBeInTheDocument()
  })

  it('shows the coverage tail on a covered manager and nothing on an uncovered one', () => {
    render(
      <ManagerProgressBoard
        managers={[
          manager('EMP-A', 'Asha Menon', { self_evaluation_completed: 2 }, {
            delegatedCount: 2,
            delegates: ['Meera Pillai'],
          }),
          manager('EMP-R', 'Ravi Kumar', { in_manager_review: 1 }),
        ]}
        loaded
        error={null}
        dueDate={null}
      />,
    )

    // The covered manager's row carries the count and the delegate's name;
    // the uncovered manager's row stays clean — exactly one coverage line.
    expect(screen.getByText('2 covered by Meera Pillai')).toBeInTheDocument()
    const coverageLines = screen.getAllByText(/covered by/)
    expect(coverageLines).toHaveLength(1)
  })

  it('keeps an unsigned team on the wire as not started, not an error', () => {    render(
      <ManagerProgressBoard
        managers={[manager('EMP-D', 'Deepa Nair', { not_started: 2 })]}
        loaded
        error={null}
        dueDate={null}
      />,
    )

    // The three review buckets all read zero — the team simply has not
    // reached the manager phase — while the summary still counts them.
    expect(screen.getByText('0/0')).toBeInTheDocument()
    expect(screen.getByText('0 / 2')).toBeInTheDocument()
    expect(screen.getByText('2 employees still to submit')).toBeInTheDocument()
  })

  it('answers an empty list with the quiet empty state', () => {
    render(<ManagerProgressBoard managers={[]} loaded error={null} dueDate={null} />)

    expect(screen.getByText('No reporting managers under you yet.')).toBeInTheDocument()
  })

  it('shows the read failure where the cards would be', () => {
    render(
      <ManagerProgressBoard
        managers={[]}
        loaded
        error="The manager view is only available where the review API is running."
        dueDate={null}
      />,
    )

    expect(
      screen.getByText('The manager view is only available where the review API is running.'),
    ).toBeInTheDocument()
    expect(screen.queryByText('No reporting managers under you yet.')).not.toBeInTheDocument()
  })
})
