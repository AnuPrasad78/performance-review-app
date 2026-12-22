import { useState } from 'react'
import { Button } from '../atoms/Button'
import { ReviewRow } from './ReviewRow'
import { managerStatusDescriptor } from '../../lib/managerStatus'
import editReviewIcon from '../../assets/edit-review.svg'
import addReviewIcon from '../../assets/add-review.svg'
import calendarMeetingIcon from '../../assets/calendar-meeting.svg'
import sendReminderIcon from '../../assets/send-reminder.svg'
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
  /** The selection mode's checkbox: present only while selecting, and the
      board passes the row's own checked state through. */
  selectable?: boolean
  selected?: boolean
  onToggleSelect?: () => void
  /** The manager window's locked verdict: before it begins the row's review
      actions — open, schedule — sit muted under the unlock note, while the
      reminder stays live to nudge unfinished self-evaluations. */
  locked?: boolean
  unlockNote?: string | null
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
  selectable,
  selected,
  onToggleSelect,
  locked = false,
  unlockNote = null,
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
    <ReviewRow
      name={employee.name}
      meta={meta.join(' · ')}
      leading={
        selectable === true ? (
          <input
            type="checkbox"
            className="reportees-board__checkbox"
            aria-label={`Select ${employee.name}`}
            checked={selected ?? false}
            onChange={onToggleSelect}
          />
        ) : undefined
      }
      tag={<span className={`mtag mtag--${descriptor.tone}`}>{descriptor.word}</span>}
      actions={
        <>
          <Button variant="ghost" onClick={onDetails}>
            Details
          </Button>
          {descriptor.stage === 0 ? (
            <Button
              variant="ghost"
              className="btn--review-chip"
              busy={reminderState === 'busy'}
              disabled={reminderState !== 'idle'}
              onClick={() => void sendReminder()}
            >
              <img aria-hidden="true" src={sendReminderIcon} width={15} height={15} alt="" />
              {reminderState === 'sent' ? 'Reminder sent' : 'Send reminder'}
            </Button>
          ) : (
            <Button
              variant="ghost"
              className="btn--review-chip"
              disabled={locked}
              title={locked ? (unlockNote ?? undefined) : undefined}
              onClick={() => onOpen(employee.employeeId)}
            >
              <img
                aria-hidden="true"
                src={descriptor.stage === 3 ? editReviewIcon : addReviewIcon}
                width={16}
                height={16}
                alt=""
              />
              {descriptor.stage === 3 ? 'Edit review' : 'Add review'}
            </Button>
          )}
          <Button
            variant="ghost"
            className="btn--review-chip"
            disabled={locked}
            title={locked ? (unlockNote ?? undefined) : undefined}
            onClick={() => onSchedule(employee.employeeId)}
          >
            <img aria-hidden="true" src={calendarMeetingIcon} width={16} height={16} alt="" />
            Schedule meeting
          </Button>
        </>
      }
      trailing={
        reminderError !== null ? (
          <p className="reportees-board__reminder-error" role="alert">
            {reminderError}
          </p>
        ) : undefined
      }
    />
  )
}
