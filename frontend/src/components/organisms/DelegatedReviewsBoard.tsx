import { Card } from '../atoms/Card'
import { BoardFooter } from '../molecules/BoardFooter'
import { DelegatedReviewCard } from '../molecules/DelegatedReviewCard'
import type { DelegatedReviewWire } from '../../lib/types'

export interface DelegatedReviewsBoardProps {
  /** The rows the server sliced for this page — the covered read is paged
      like the direct-report board. */
  reviews: readonly DelegatedReviewWire[]
  /** The covered reviews in full — the footer's range and page count read
      the server's own count, never the slice's length. */
  total: number
  page: number
  pageSize: number
  /** In-flight board read: the rows dim while the next page travels. */
  busy?: boolean
  onPageChange: (page: number) => void
  onPageSizeChange: (pageSize: number) => void
  /** Reviews whose forms have not been submitted cannot be opened — the
      covered read refuses them with the same 409 the owner's does. */
  onOpen: (employeeId: string, submitted: boolean) => void
}

/** The covered board: one team-list row per review a peer's coverage lands
    on this manager — whose team it is, who assigned it, and until when —
    with the open action wired to the delegated-review read. No schedule
    action: the meeting calendar stays the delegating manager's, not the
    cover's. */
export function DelegatedReviewsBoard({
  reviews,
  total,
  page,
  pageSize,
  busy = false,
  onPageChange,
  onPageSizeChange,
  onOpen,
}: DelegatedReviewsBoardProps) {
  if (total === 0 && reviews.length === 0 && !busy) {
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
      <div className={busy ? 'reportees-board__list reportees-board__list--busy' : 'reportees-board__list'} aria-busy={busy || undefined}>
        {reviews.map((review) => (
          <DelegatedReviewCard key={review.employee.employeeId} review={review} onOpen={onOpen} />
        ))}
      </div>
      <BoardFooter
        total={total}
        page={page}
        pageSize={pageSize}
        onPageChange={onPageChange}
        onPageSizeChange={onPageSizeChange}
      />
    </Card>
  )
}
