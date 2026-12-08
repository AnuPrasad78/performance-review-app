import { useState } from 'react'
import { Button } from '../atoms/Button'
import { formatIsoDate } from '../../lib/dates'
import { initialsOf } from '../../lib/authUsers'
import { managerStatusDescriptor } from '../../lib/managerStatus'
import type { ReviewStatusWire } from '../../lib/types'

export interface EmployeeReviewCardProps {
  reportee: ReviewStatusWire
  /** The whole-team- or per-person-cover note, already composed — reads
      "covered by {name} from {d/m}" while a cover is on, otherwise null. */
  coverageNote: string | null
  onOpen: (employeeId: string) => void
  onSchedule: (employeeId: string) => void
}

export function EmployeeReviewCard({ reportee, coverageNote, onOpen, onSchedule }: EmployeeReviewCardProps) {
  const { employee, status, submittedAt } = reportee
  const descriptor = managerStatusDescriptor(status)
  const [reminded, setReminded] = useState(false)

  const submittedDate = submittedAt === null ? null : formatIsoDate(submittedAt)
  const meta = submittedDate === null
    ? [coverageNote ?? "Hasn't submitted yet"]
    : [`Submitted ${submittedDate}`, ...(coverageNote === null ? [] : [coverageNote])]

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
          <Button variant="ghost" disabled={reminded} onClick={() => setReminded(true)}>
            {reminded ? 'Reminder sent' : 'Send reminder'}
          </Button>
        ) : descriptor.stage === 3 ? (
          <Button variant="ghost" onClick={() => onOpen(employee.employeeId)}>
            View review
          </Button>
        ) : (
          <Button onClick={() => onOpen(employee.employeeId)}>
            {descriptor.stage === 2 ? 'Continue review' : 'Start review'}
          </Button>
        )}
        {submittedDate !== null ? (
          <Button variant="ghost" onClick={() => onSchedule(employee.employeeId)}>
            Schedule meeting
          </Button>
        ) : null}
      </div>
    </article>
  )
}
