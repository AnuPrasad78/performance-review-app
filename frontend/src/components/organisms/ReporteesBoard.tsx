import { Button } from '../atoms/Button'
import { Card } from '../atoms/Card'
import { ReviewStatusPill } from '../molecules/ReviewStatusPill'
import { formatIsoDate } from '../../lib/dates'
import type { ReviewStatusWire } from '../../lib/types'

/** The name column's budget: keeps the four columns inside the narrow
    manager-page card — full names stay on hover via the title attribute. */
const NAME_LIMIT = 16

function shortName(name: string): string {
  return name.length > NAME_LIMIT ? `${name.slice(0, NAME_LIMIT)}…` : name
}

export interface ReporteesBoardProps {
  reportees: readonly ReviewStatusWire[]
  /** Reportees whose forms have not been submitted yet cannot be opened —
      the server refuses them anyway; the card says why the button is off. */
  onOpen: (employeeId: string, submitted: boolean) => void
  onSchedule: (employeeId: string) => void
}

/** The Manager View's team list: one row per direct report with the review's
    lifecycle word, the submission date, and the two fast actions — open the
    review (Tab 2) or schedule the discussion (Tab 3). */
export function ReporteesBoard({ reportees, onOpen, onSchedule }: ReporteesBoardProps) {
  if (reportees.length === 0) {
    return (
      <Card caption="Team submissions" captionAccent>
        <div className="table__empty">
          No direct reports are listed under you in the employee roster. Talk to HR if
          your team is missing.
        </div>
      </Card>
    )
  }
  return (
    <Card caption="Team submissions" captionAccent>
      <div className="table-scroll">
        <table className="table reportees-board__table">
        <thead>
          <tr>
            <th scope="col">Employee</th>
            <th scope="col">Form status</th>
            <th scope="col">Submitted</th>
            <th scope="col">Actions</th>
          </tr>
        </thead>
        <tbody>
          {reportees.map((reportee) => (
            <tr key={reportee.employee.employeeId}>
              <td>
                <strong title={reportee.employee.name}>{shortName(reportee.employee.name)}</strong>
              </td>
              <td>
                <ReviewStatusPill status={reportee.status} />
              </td>
              <td>{reportee.submittedAt === null ? '—' : formatIsoDate(reportee.submittedAt)}</td>
              <td className="reportees-board__actions">
                <Button
                  size="sm"
                  variant="ghost"
                  disabled={reportee.submittedAt === null}
                  onClick={() => onOpen(reportee.employee.employeeId, reportee.submittedAt !== null)}
                >
                  Open review
                </Button>
                <Button size="sm" variant="ghost" onClick={() => onSchedule(reportee.employee.employeeId)}>
                  Schedule meeting
                </Button>
              </td>
            </tr>
          ))}
        </tbody>
        </table>
      </div>
    </Card>
  )
}
