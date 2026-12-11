import { useState } from 'react'
import { Button } from '../atoms/Button'
import { formatIsoDate } from '../../lib/dates'
import { initialsOf } from '../../lib/authUsers'
import { managerStatusDescriptor } from '../../lib/managerStatus'
import type { ManagerReminderResult, ReviewStatusWire } from '../../lib/types'

export interface EmployeeReviewCardProps {
  reportee: ReviewStatusWire
  /** The whole-team- or per-person-cover note, already composed — reads
      "covered by {name} from {d/m}" while a cover is on, otherwise null. */
  coverageNote: string | null
  onOpen: (employeeId: string) => void
  onSchedule: (employeeId: string) => void
  /** The page's reminder send — the admin reminder's email under this
      manager's mailbox; the card only renders its outcome. */
  onSendReminder: (employeeId: string) => Promise<ManagerReminderResult>
}

export function EmployeeReviewCard({
  reportee,
  coverageNote,
  onOpen,
  onSchedule,
  onSendReminder,
}: EmployeeReviewCardProps) {
  const { employee, status, submittedAt } = reportee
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
          <Button
            variant="ghost"
            busy={reminderState === 'busy'}
            disabled={reminderState !== 'idle'}
            onClick={() => void sendReminder()}
          >
            {reminderState === 'sent' ? 'Reminder sent' : 'Send reminder'}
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
      {reminderError !== null ? (
        <p className="reportees-board__reminder-error" role="alert">
          {reminderError}
        </p>
      ) : null}
    </article>
  )
}
