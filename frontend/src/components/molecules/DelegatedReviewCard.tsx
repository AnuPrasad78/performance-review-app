import { Button } from '../atoms/Button'
import { ReviewRow } from './ReviewRow'
import { formatIsoDate } from '../../lib/dates'
import { managerStatusDescriptor } from '../../lib/managerStatus'
import editReviewIcon from '../../assets/edit-review.svg'
import addReviewIcon from '../../assets/add-review.svg'
import type { DelegatedReviewWire } from '../../lib/types'

export interface DelegatedReviewCardProps {
  review: DelegatedReviewWire
  /** Reviews whose forms have not been submitted cannot be opened — the
      covered read refuses them with the same 409 the owner's does. */
  onOpen: (employeeId: string, submitted: boolean) => void
}

/** One covered review in the team list's row shape — the same avatar, name,
    `ID · designation · org` meta and status tag, with the "Delegated by …"
    note where the team row carries its cover note. The actions stay the
    covered board's own: just the stage's review verb — no Details, no
    Schedule, no reminder; the meeting calendar stays the delegating
    manager's and the roster read is not a cover's to open. */
export function DelegatedReviewCard({ review, onOpen }: DelegatedReviewCardProps) {
  const { employee, status, delegatedBy, coveredUntil } = review
  const descriptor = managerStatusDescriptor(status)
  const delegatedNote =
    coveredUntil === null
      ? `Delegated by ${delegatedBy}`
      : `Delegated by ${delegatedBy} until ${formatIsoDate(coveredUntil)}`
  const meta = [
    employee.employeeId,
    employee.designation,
    employee.org,
    delegatedNote,
  ].filter((part) => part !== '')

  return (
    <ReviewRow
      name={employee.name}
      meta={meta.join(' · ')}
      tag={<span className={`mtag mtag--${descriptor.tone}`}>{descriptor.word}</span>}
      actions={
        <>
          {descriptor.stage === 0 ? (
            <Button
              variant="ghost"
              className="btn--review-chip"
              disabled
              onClick={() => onOpen(employee.employeeId, false)}
            >
              <img aria-hidden="true" src={addReviewIcon} width={16} height={16} alt="" />
              Open review
            </Button>
          ) : descriptor.stage === 3 ? (
            <Button
              variant="ghost"
              className="btn--review-chip"
              onClick={() => onOpen(employee.employeeId, true)}
            >
              <img aria-hidden="true" src={editReviewIcon} width={16} height={16} alt="" />
              Edit review
            </Button>
          ) : (
            <Button
              variant="ghost"
              className="btn--review-chip"
              onClick={() => onOpen(employee.employeeId, true)}
            >
              <img aria-hidden="true" src={addReviewIcon} width={16} height={16} alt="" />
              {descriptor.stage === 2 ? 'Continue review' : 'Start review'}
            </Button>
          )}
        </>
      }
    />
  )
}
