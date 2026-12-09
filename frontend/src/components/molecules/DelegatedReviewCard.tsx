import { Button } from '../atoms/Button'
import { formatIsoDate } from '../../lib/dates'
import { initialsOf } from '../../lib/authUsers'
import { managerStatusDescriptor } from '../../lib/managerStatus'
import type { DelegatedReviewWire } from '../../lib/types'

export interface DelegatedReviewCardProps {
  review: DelegatedReviewWire
  /** Reviews whose forms have not been submitted cannot be opened — the
      covered read refuses them with the same 409 the owner's does. */
  onOpen: (employeeId: string, submitted: boolean) => void
}

/** One covered review in the team card's row style. Reads only the covered
    shades of the shared status dictionary: the open action is wired to the
    delegated-review read; scheduling stays the delegating manager's to book,
    so the card carries no Schedule meeting action. */
export function DelegatedReviewCard({ review, onOpen }: DelegatedReviewCardProps) {
  const { employee, status, submittedAt, delegatedBy, coveredUntil } = review
  const descriptor = managerStatusDescriptor(status)
  const submittedDate = submittedAt === null ? null : formatIsoDate(submittedAt)
  const covered = coveredUntil === null ? null : `Delegated by ${delegatedBy} until ${formatIsoDate(coveredUntil)}`
  const meta = covered === null ? [submittedDate ?? "Hasn't submitted yet"] : [submittedDate ?? "Hasn't submitted yet", covered]

  return (
    <article className="reportees-board__row">
      <div className="reportees-board__av" aria-hidden="true">{initialsOf(employee.name)}</div>
      <div className="reportees-board__body">
        <div className="reportees-board__name">
          <strong title={employee.name}>{employee.name}</strong>
          <span className={`mtag mtag--${descriptor.tone}`}>{descriptor.word}</span>
        </div>
        <p className="reportees-board__meta">{meta.join(' · ')}</p>
      </div>
      <div className="reportees-board__acts">
        {descriptor.stage === 0 ? (
          <Button variant="ghost" disabled onClick={() => onOpen(employee.employeeId, false)}>
            Open review
          </Button>
        ) : descriptor.stage === 3 ? (
          <Button variant="ghost" onClick={() => onOpen(employee.employeeId, true)}>
            View review
          </Button>
        ) : (
          <Button onClick={() => onOpen(employee.employeeId, true)}>
            {descriptor.stage === 2 ? 'Continue review' : 'Start review'}
          </Button>
        )}
      </div>
    </article>
  )
}
