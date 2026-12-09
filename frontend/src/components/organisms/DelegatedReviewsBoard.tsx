import { Card } from '../atoms/Card'
import { DelegatedReviewCard } from '../molecules/DelegatedReviewCard'
import type { DelegatedReviewWire } from '../../lib/types'

export interface DelegatedReviewsBoardProps {
  reviews: readonly DelegatedReviewWire[]
  /** Reviews whose forms have not been submitted cannot be opened — the
      covered read refuses them with the same 409 the owner's does. */
  onOpen: (employeeId: string, submitted: boolean) => void
}

/** The covered board: one card per review a peer's coverage lands on this
    manager — whose team it is, who assigned it, and until when — with the
    open action wired to the delegated-review read. No schedule action: the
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
      <div className="reportees-board__list">
        {reviews.map((review) => (
          <DelegatedReviewCard key={review.employee.employeeId} review={review} onOpen={onOpen} />
        ))}
      </div>
    </Card>
  )
}
