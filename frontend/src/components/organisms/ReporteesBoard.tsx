import { useState } from 'react'
import { Card } from '../atoms/Card'
import { EmployeeReviewCard } from '../molecules/EmployeeReviewCard'
import type { DelegationWire, ManagerReminderResult, ReviewStatusWire } from '../../lib/types'

export interface ReporteesBoardProps {
  /** The rows the board renders — the page narrows them server-side (the
      status panel's tiles own that filter), the board only searches names. */
  reportees: readonly ReviewStatusWire[]
  /** This manager's active coverage grant, pairing the "covered by" meta on
      the card rows. */
  coverage: DelegationWire | null
  /** Reportees whose forms have not been submitted yet cannot be opened —
      the server refuses them anyway; the card offers the reminder instead. */
  onOpen: (employeeId: string) => void
  onSchedule: (employeeId: string) => void
  /** The reminder send, owned by the page (it owns the API client); the
      card renders only the outcome. */
  onSendReminder: (employeeId: string) => Promise<ManagerReminderResult>
}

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

export function ReporteesBoard({ reportees, coverage, onOpen, onSchedule, onSendReminder }: ReporteesBoardProps) {
  const [query, setQuery] = useState('')

  const visible = reportees.filter((reportee) =>
    reportee.employee.name.toLowerCase().includes(query.trim().toLowerCase()),
  )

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
  return (
    <Card caption="Your direct reports" captionAccent>
      <div className="reportees-board__filters">
        <input
          className="reportees-board__search"
          type="search"
          value={query}
          placeholder="Search by name"
          aria-label="Search team"
          onChange={(event) => setQuery(event.target.value)}
        />
      </div>
      {visible.length === 0 ? (
        <div className="table__empty">No one matches. Try another filter.</div>
      ) : (
        <div className="reportees-board__list">
          {visible.map((reportee) => (
            <EmployeeReviewCard
              key={reportee.employee.employeeId}
              reportee={reportee}
              coverageNote={coverageNoteFor(coverage, reportee.employee.employeeId)}
              onOpen={onOpen}
              onSchedule={onSchedule}
              onSendReminder={onSendReminder}
            />
          ))}
        </div>
      )}
    </Card>
  )
}
