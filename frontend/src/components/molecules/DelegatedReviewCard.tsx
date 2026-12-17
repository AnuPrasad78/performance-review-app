import { Button } from '../atoms/Button'
import { ReviewRow } from './ReviewRow'
import { formatIsoDate } from '../../lib/dates'
import { managerStatusDescriptor } from '../../lib/managerStatus'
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
      actions={
        <>
          <span className={`mtag mtag--${descriptor.tone}`}>{descriptor.word}</span>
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
        </>
      }
    />
  )
}
