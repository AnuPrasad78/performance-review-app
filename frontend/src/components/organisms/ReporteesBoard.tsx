import { useMemo, useState } from 'react'
import { Button } from '../atoms/Button'
import { Card } from '../atoms/Card'
import { EmployeeReviewCard } from '../molecules/EmployeeReviewCard'
import { managerStatusDescriptor } from '../../lib/managerStatus'
import type { DelegationWire, ManagerReminderResult, ReviewStatusWire } from '../../lib/types'

export interface ReporteesBoardProps {
  reportees: readonly ReviewStatusWire[]
  /** This manager's active coverage grant, pairing the "covered by" meta and
      the Away cover button label. */
  coverage: DelegationWire | null
  onPlanCover: () => void
  /** Reportees whose forms have not been submitted yet cannot be opened —
      the server refuses them anyway; the card offers the reminder instead. */
  onOpen: (employeeId: string) => void
  onSchedule: (employeeId: string) => void
  /** The reminder send, owned by the page (it owns the API client); the
      card renders only the outcome. */
  onSendReminder: (employeeId: string) => Promise<ManagerReminderResult>
}

const FILTERS = [
  { key: 'everyone', label: 'Everyone' },
  { key: 'needs', label: 'Needs your review' },
  { key: 'waiting', label: 'Waiting on employee' },
  { key: 'done', label: 'Done' },
] as const

type FilterKey = (typeof FILTERS)[number]['key']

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

export function ReporteesBoard({ reportees, coverage, onPlanCover, onOpen, onSchedule, onSendReminder }: ReporteesBoardProps) {
  const [filter, setFilter] = useState<FilterKey>('everyone')
  const [query, setQuery] = useState('')

  const counts = useMemo<Record<FilterKey, number>>(() => {
    const counts = { everyone: reportees.length, needs: 0, waiting: 0, done: 0 }
    for (const reportee of reportees) {
      counts[managerStatusDescriptor(reportee.status).group] += 1
    }
    return counts
  }, [reportees])

  const visible = reportees.filter((reportee) => {
    if (filter !== 'everyone' && managerStatusDescriptor(reportee.status).group !== filter) return false
    return reportee.employee.name.toLowerCase().includes(query.trim().toLowerCase())
  })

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
        {FILTERS.map((entry) => (
          <Button
            key={entry.key}
            size="sm"
            variant={filter === entry.key ? 'primary' : 'ghost'}
            className="chip"
            aria-pressed={filter === entry.key}
            onClick={() => setFilter(entry.key)}
          >
            {entry.label} <b>{counts[entry.key]}</b>
          </Button>
        ))}
      </div>
      <div className="reportees-board__filters reportees-board__filters--second">
        <input
          className="reportees-board__search"
          type="search"
          value={query}
          placeholder="Search by name"
          aria-label="Search team"
          onChange={(event) => setQuery(event.target.value)}
        />
        <Button size="sm" variant="ghost" onClick={onPlanCover}>
          {coverage === null ? 'Plan away cover' : 'Away cover'}
        </Button>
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
