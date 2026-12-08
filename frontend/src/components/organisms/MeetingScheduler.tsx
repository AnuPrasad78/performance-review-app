import { useState } from 'react'
import { Button } from '../atoms/Button'
import { Card } from '../atoms/Card'
import { FormField } from '../molecules/FormField'
import { Input } from '../atoms/Input'
import { Select } from '../atoms/Select'
import { Textarea } from '../atoms/Textarea'
import { todayIsoDate } from '../../lib/dates'
import type { ManagerMeetingMode, ReviewStatusWire } from '../../lib/types'

export interface MeetingSchedulerProps {
  reportees: readonly ReviewStatusWire[]
  /** The team member the scheduler opens for (navigation from Tab 2). */
  prefillEmployeeId: string | null
  busy: boolean
  /** The server's conflict/validation verdict, shown inline at the form. */
  error: string | null
  onCreate: (draft: {
    employeeId: string
    startsAt: string
    endsAt: string
    mode: ManagerMeetingMode
    title: string
    note: string
  }) => Promise<void>
}

const SLOTS: readonly string[] = [
  '09:00', '09:30', '10:00', '10:30', '11:00', '11:30',
  '12:00', '12:30', '13:00', '13:30', '14:00', '14:30',
  '15:00', '15:30', '16:00', '16:30', '17:00', '17:30',
]
const MODES: readonly { value: ManagerMeetingMode; label: string }[] = [
  { value: 'IN_PERSON', label: 'In person' },
  { value: 'ONLINE', label: 'Teams' },
]

const hhmm = (totalMinutes: number): string =>
  `${String(Math.floor(totalMinutes / 60)).padStart(2, '0')}:${String(totalMinutes % 60).padStart(2, '0')}`

/** The browser's offset for the picked local date+time, ISO "+05:30"-style:
    without it the backend would read a naive instant and compare clock times
    against timezone-aware stored intervals. */
function offsetSuffix(): string {
  const minutes = -new Date().getTimezoneOffset()
  const sign = minutes >= 0 ? '+' : '-'
  return `${sign}${hhmm(Math.abs(minutes))}`
}

/** The scheduling half of the meetings tab: employee, date, half-hour slot,
    duration, mode — one card, one create. The backend's conflict verdict
    (409 meeting_conflict) carries who is busy in which window; the error
    line renders it where the slot is chosen. */
export function MeetingScheduler({
  reportees,
  prefillEmployeeId,
  busy,
  error,
  onCreate,
}: MeetingSchedulerProps) {
  const options = reportees.map((reportee) => ({
    value: reportee.employee.employeeId,
    label: reportee.employee.name,
  }))
  const [employeeId, setEmployeeId] = useState<string>(
    prefillEmployeeId !== null && options.some((option) => option.value === prefillEmployeeId)
      ? prefillEmployeeId
      : '',
  )
  const [date, setDate] = useState(todayIsoDate())
  const [slot, setSlot] = useState('10:00')
  const [minutes, setMinutes] = useState(45)
  const [customOpen, setCustomOpen] = useState(false)
  const [customMinutes, setCustomMinutes] = useState('45')
  const [mode, setMode] = useState<ManagerMeetingMode>('IN_PERSON')
  const [title, setTitle] = useState('')
  const [note, setNote] = useState('')

  /** The custom slot's minutes only count once they parse to a positive
      number; a blank field keeps the form blocked like an empty employee. */
  const customValue = Number.parseInt(customMinutes, 10)
  const duration = customOpen ? (Number.isNaN(customValue) ? 0 : customValue) : minutes
  const durationValid = duration > 0

  const employeeOptions = [{ value: '', label: 'Select an employee' }, ...options]
  const blocked = employeeId === '' || busy || !durationValid

  const submit = (): void => {
    if (employeeId === '' || !durationValid) return
    const [hour, minute] = slot.split(':').map((part) => Number(part))
    const offset = offsetSuffix()
    void onCreate({
      employeeId,
      startsAt: `${date}T${slot}:00${offset}`,
      endsAt: `${date}T${hhmm((hour ?? 0) * 60 + (minute ?? 0) + duration)}:00${offset}`,
      mode,
      title,
      note,
    })
  }

  return (
    <Card caption="Schedule a meeting" captionAccent>
      <div className="form-row form-row--2">
        <FormField id="meeting-employee" label="Employee">
          <Select
            value={employeeId}
            options={employeeOptions}
            onChange={setEmployeeId}
            ariaLabel="Employee"
          />
        </FormField>
        <FormField id="meeting-mode" label="Mode">
          <div className="seg" role="group" aria-label="Meeting mode">
            {MODES.map((entry) => (
              <button
                key={entry.value}
                type="button"
                className={`chip${mode === entry.value ? ' chip--on' : ''}`}
                aria-pressed={mode === entry.value}
                onClick={() => setMode(entry.value)}
              >
                {entry.label}
              </button>
            ))}
          </div>
        </FormField>
      </div>
      <div className="form-row form-row--2">
        <FormField id="meeting-date" label="Date">
          <Input
            type="date"
            value={date}
            required
            onChange={(event) => setDate(event.target.value)}
          />
        </FormField>
        <FormField id="meeting-slot" label="Start time">
          <Select
            value={slot}
            options={SLOTS.map((start) => ({ value: start, label: start }))}
            onChange={setSlot}
            ariaLabel="Start time"
          />
        </FormField>
      </div>
      <FormField id="meeting-duration" label="Duration">
        <div className="seg" role="group" aria-label="Meeting duration">
          {[45, 60].map((candidate) => (
            <button
              key={candidate}
              type="button"
              className={`chip${!customOpen && minutes === candidate ? ' chip--on' : ''}`}
              aria-pressed={!customOpen && minutes === candidate}
              onClick={() => {
                setCustomOpen(false)
                setMinutes(candidate)
                setCustomMinutes(String(candidate))
              }}
            >
              {candidate} min
            </button>
          ))}
          <button
            type="button"
            className={`chip${customOpen ? ' chip--on' : ''}`}
            aria-pressed={customOpen}
            onClick={() => setCustomOpen(true)}
          >
            Custom
          </button>
          {customOpen ? (
            <span className="scheduler-custom-minutes-wrap">
              <Input
                id="meeting-custom-duration"
                type="number"
                min={1}
                max={480}
                value={customMinutes}
                aria-label="Custom minutes"
                className="scheduler-custom-minutes"
                onChange={(event) => setCustomMinutes(event.target.value)}
              />
              <span className="scheduler-custom-minutes__unit" aria-hidden="true">min</span>
            </span>
          ) : null}
        </div>
      </FormField>
      <FormField id="meeting-title" label="Title (optional)">
        <Input value={title} onChange={(event) => setTitle(event.target.value)} />
      </FormField>
      <FormField id="meeting-note" label="Note (optional)">
        <Textarea value={note} onChange={(event) => setNote(event.target.value)} />
      </FormField>
      {error !== null ? (
        <p className="form-date-error" role="alert">
          {error}
        </p>
      ) : null}
      <div className="form-actions">
        <Button busy={busy} disabled={blocked} onClick={submit}>
          Schedule meeting
        </Button>
      </div>
    </Card>
  )
}
