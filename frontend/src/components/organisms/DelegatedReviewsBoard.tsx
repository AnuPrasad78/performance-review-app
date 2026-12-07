import { Button } from '../atoms/Button'
import { Card } from '../atoms/Card'
import { ReviewStatusPill } from '../molecules/ReviewStatusPill'
import { formatIsoDate } from '../../lib/dates'
import type { DelegatedReviewWire } from '../../lib/types'

/** The name column's budget — the team board's own rule, one source. */
const NAME_LIMIT = 16

function shortName(name: string): string {
  return name.length > NAME_LIMIT ? `${name.slice(0, NAME_LIMIT)}…` : name
}

export interface DelegatedReviewsBoardProps {
  reviews: readonly DelegatedReviewWire[]
  /** Reviews whose forms have not been submitted cannot be opened — the
      covered read refuses them with the same 409 the owner's does. */
  onOpen: (employeeId: string, submitted: boolean) => void
}

/** The covered board: one row per review a peer's coverage lands on this
    manager — whose team it is, who assigned it, and until when — with the
    open action wired to the delegated-review read. No schedule column: the
    meeting calendar stays the delegating manager's, not the cover's. */
export function DelegatedReviewsBoard({ reviews, onOpen }: DelegatedReviewsBoardProps) {
  if (reviews.length === 0) {
    return (
      <Card caption="Delegated to me" captionAccent>
        <div className="table__empty">
          Nothing is delegated to you. When a reporting manager hands you coverage
          while they are away — from the manager view, the HR VP, or an admin —
          their open reviews appear here.
        </div>
      </Card>
    )
  }
  return (
    <Card caption="Delegated to me" captionAccent>
      <p className="muted" style={{ marginTop: 0 }}>
        Open reviews from another manager's team land here while they are on leave
        — assigned by them, the HR VP, or an admin.
      </p>
      <div className="table-scroll">
        <table className="table reportees-board__table">
          <thead>
            <tr>
              <th scope="col">Employee</th>
              <th scope="col">Form status</th>
              <th scope="col">Submitted</th>
              <th scope="col">Delegated by</th>
              <th scope="col">Covered until</th>
              <th scope="col">Actions</th>
            </tr>
          </thead>
          <tbody>
            {reviews.map((review) => (
              <tr key={review.employee.employeeId}>
                <td>
                  <strong title={review.employee.name}>{shortName(review.employee.name)}</strong>
                </td>
                <td>
                  <ReviewStatusPill status={review.status} />
                </td>
                <td>{review.submittedAt === null ? '—' : formatIsoDate(review.submittedAt)}</td>
                <td>{review.delegatedBy}</td>
                <td>{review.coveredUntil === null ? '—' : formatIsoDate(review.coveredUntil)}</td>
                <td className="reportees-board__actions">
                  <Button
                    size="sm"
                    variant="ghost"
                    disabled={review.submittedAt === null}
                    onClick={() => onOpen(review.employee.employeeId, review.submittedAt !== null)}
                  >
                    Open review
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
