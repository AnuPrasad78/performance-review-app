import { useState } from 'react'
import { Button } from '../atoms/Button'
import { initialsOf } from '../../lib/authUsers'
import { managerStatusDescriptor } from '../../lib/managerStatus'
import type { ManagerReminderResult, ReviewStatusWire } from '../../lib/types'

export interface EmployeeReviewCardProps {
  reportee: ReviewStatusWire
  /** The whole-team- or per-person-cover note, already composed — reads
      "covered by {name} from {d/m}" while a cover is on, otherwise null. */
  coverageNote: string | null
  onOpen: (employeeId: string) => void
  /** The roster-record popup the Details button opens; the board owns it. */
  onDetails: () => void
  onSchedule: (employeeId: string) => void
  /** The page's reminder send — the admin reminder's email under this
      manager's mailbox; the card only renders its outcome. */
  onSendReminder: (employeeId: string) => Promise<ManagerReminderResult>
}

/** The team list's employee row, per the approved mock: avatar initials,
    the name over an `ID · designation · org` meta line, the status tag
    right of the body, and the row's outlined actions — Details, the stage's
    form verb (reminder while the employee still owns the form), and
    Schedule on every row. */
export function EmployeeReviewCard({
  reportee,
  coverageNote,
  onOpen,
  onDetails,
  onSchedule,
  onSendReminder,
}: EmployeeReviewCardProps) {
  const { employee, status } = reportee
  const descriptor = managerStatusDescriptor(status)
  const [reminderState, setReminderState] = useState<'idle' | 'busy' | 'sent'>('idle')
  const [reminderError, setReminderError] = useState<string | null>(null)

  const sendReminder = async (): Promise<void> => {
    setReminderState('busy')
    setReminderError(null)
    const result = await onSendReminder(employee.employeeId)
    if (result.ok) {
      setReminderState('sent')
    } else {
      setReminderState('idle')
      setReminderError(result.detail)
    }
  }

  const meta = [
    employee.employeeId,
    employee.designation,
    employee.org,
    ...(coverageNote === null ? [] : [coverageNote]),
  ].filter((part) => part !== '')

  return (
    <article className="reportees-board__row">
      <div className="reportees-board__av" aria-hidden="true">{initialsOf(employee.name)}</div>
      <div className="reportees-board__body">
        <div className="reportees-board__name">
          <strong title={employee.name}>{employee.name}</strong>
        </div>
        <p className="reportees-board__meta">{meta.join(' · ')}</p>
      </div>
      <div className="reportees-board__acts">
        <span className={`mtag mtag--${descriptor.tone}`}>{descriptor.word}</span>
        <Button variant="ghost" onClick={onDetails}>
          Details
        </Button>
        {descriptor.stage === 0 ? (
          <Button
            variant="ghost"
            busy={reminderState === 'busy'}
            disabled={reminderState !== 'idle'}
            onClick={() => void sendReminder()}
          >
            {reminderState === 'sent' ? 'Reminder sent' : 'Send reminder'}
          </Button>
        ) : (
          <Button variant="ghost" onClick={() => onOpen(employee.employeeId)}>
            {descriptor.stage === 3 ? 'View form' : 'Open review'}
          </Button>
        )}
        <Button variant="ghost" onClick={() => onSchedule(employee.employeeId)}>
          Schedule
        </Button>
      </div>
      {reminderError !== null ? (
        <p className="reportees-board__reminder-error" role="alert">
          {reminderError}
        </p>
      ) : null}
    </article>
  )
}
