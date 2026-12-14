import { useState } from 'react'
import { Card } from '../atoms/Card'
import { Button } from '../atoms/Button'
import { Select } from '../atoms/Select'
import { EmployeeReviewCard } from '../molecules/EmployeeReviewCard'
import { EmployeeDetailCard } from './EmployeeDetailCard'
import { isPastSubmission } from '../../lib/reviewStatusStore'
import type { DelegationWire, ManagerReminderResult, ReviewStatusWire } from '../../lib/types'

export interface ReporteesBoardProps {
  /** The rows the server sliced for this page — every narrowing (the
      header's tiles, search, facets) and the paging ride the board read. */
  reportees: readonly ReviewStatusWire[]
  /** The rows the composed query matches in full — the footer's range and
      page count read the server's own count, never the slice's length. */
  total: number
  /** The page slice's shape; the page owns its state, the board renders it. */
  page: number
  pageSize: number
  /** In-flight board read: the rows dim while the next page travels. */
  busy?: boolean
  onPageChange: (page: number) => void
  onPageSizeChange: (pageSize: number) => void
  /** This manager's active coverage grant, pairing the "covered by" meta on
      the card rows. */
  coverage: DelegationWire | null
  /** The team search, wired by the page (the value is its state, the read
      debounced there); the input sits between the caption and the rows. */
  search: string
  onSearchChange: (search: string) => void
  /** Reportees whose forms have not been submitted yet cannot be opened —
      the server refuses them anyway; the card offers the reminder instead. */
  onOpen: (employeeId: string) => void
  onSchedule: (employeeId: string) => void
  /** The reminder send, owned by the page (it owns the API client); the
      card renders only the outcome. */
  onSendReminder: (employeeId: string) => Promise<ManagerReminderResult>
}

/** The mock's page footer options; the page size list stays small and fixed. */
const PAGE_SIZE_OPTIONS: readonly number[] = [10, 25, 50]

/** The "covered by Divya Menon from 22/12" tail of a card's meta line —
    day/month on the delegation's start date. */
function coverageNoteFor(coverage: DelegationWire | null, employeeId: string): string | null {
  if (coverage === null || coverage.startsOn === null) return null
  if (!coverage.teamWide && !coverage.coveringEmployees.some((covered) => covered.employeeId === employeeId)) {
    return null
  }
  const start = coverage.startsOn
  return `covered by ${coverage.delegate.name} from ${start.slice(8, 10)}/${start.slice(5, 7)}`
}

export function ReporteesBoard({
  reportees,
  total,
  page,
  pageSize,
  busy = false,
  onPageChange,
  onPageSizeChange,
  coverage,
  search,
  onSearchChange,
  onOpen,
  onSchedule,
  onSendReminder,
}: ReporteesBoardProps) {
  // The Details modal: one open row at a time; the card is the roster record
  // read view, with the row's own form status mapped from the lifecycle word.
  const [selected, setSelected] = useState<ReviewStatusWire | null>(null)
  // An empty slice reaching the board means the team itself is empty — the
  // page renders its own "no one matches" block for a filtered-empty read.
  if (reportees.length === 0) {
    return (
      <Card caption="Your direct reports" captionAccent>
        <div className="table__empty">
          No direct reports are listed under you in the employee roster. Talk to HR if
          your team is missing.
        </div>
      </Card>
    )
  }
  const pageCount = Math.max(1, Math.ceil(total / pageSize))
  const rangeStart = (page - 1) * pageSize + 1
  const rangeEnd = Math.min(page * pageSize, total)
  return (
    <Card caption="Your direct reports" captionAccent>
      <input
        className="reportees-board__search"
        type="search"
        value={search}
        placeholder="Search your team by name or designation"
        aria-label="Search team"
        onChange={(event) => onSearchChange(event.target.value)}
      />
      <div className={busy ? 'reportees-board__list reportees-board__list--busy' : 'reportees-board__list'} aria-busy={busy || undefined}>
        {reportees.map((reportee) => (
          <EmployeeReviewCard
            key={reportee.employee.employeeId}
            reportee={reportee}
            coverageNote={coverageNoteFor(coverage, reportee.employee.employeeId)}
            onOpen={onOpen}
            onDetails={() => setSelected(reportee)}
            onSchedule={onSchedule}
            onSendReminder={onSendReminder}
          />
        ))}
      </div>
      <nav className="reportees-board__footer" aria-label="Board pages">
        <label className="reportees-board__rpp">
          Rows per page
          <Select
            ariaLabel="Rows per page"
            className="reportees-board__rpp-select"
            value={String(pageSize)}
            options={PAGE_SIZE_OPTIONS.map((size) => ({ value: String(size), label: String(size) }))}
            onChange={(value) => onPageSizeChange(Number(value))}
          />
        </label>
        <span className="reportees-board__range">
          {rangeStart}–{rangeEnd} of {total}
        </span>
        <span className="reportees-board__pager">
          <Button variant="ghost" size="sm" disabled={page <= 1} onClick={() => onPageChange(page - 1)}>
            ‹ Prev
          </Button>
          <span className="reportees-board__page-chip" aria-current="page">
            {page}
          </span>
          <Button variant="ghost" size="sm" disabled={page >= pageCount} onClick={() => onPageChange(page + 1)}>
            Next ›
          </Button>
        </span>
      </nav>
      {selected !== null ? (
        <EmployeeDetailCard
          employee={selected.employee}
          onClose={() => setSelected(null)}
          formStatus={isPastSubmission(selected.status) ? 'completed' : 'pending'}
        />
      ) : null}
    </Card>
  )
}
