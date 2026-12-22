import { useEffect, useState } from 'react'
import { Button } from '../atoms/Button'
import { Card } from '../atoms/Card'
import { FormField } from '../molecules/FormField'
import { Modal } from '../molecules/Modal'
import { Input } from '../atoms/Input'
import { Select } from '../atoms/Select'
import { Textarea } from '../atoms/Textarea'
import { formatInstant, todayIsoDate } from '../../lib/dates'
import type {
  ManagerMeetingCreateResult,
  ManagerMeetingDraft,
  ManagerMeetingMode,
  MeetingConflictOffer,
  ReviewStatusWire,
} from '../../lib/types'

export interface MeetingSchedulerProps {
  reportees: readonly ReviewStatusWire[]
  /** The team member the scheduler opens for (navigation from Tab 2). */
  prefillEmployeeId: string | null
  busy: boolean
  /** The server's conflict/validation verdict, shown inline at the form. */
  error: string | null
  /** The create call itself: the scheduler submits the draft, reads the
      verdict back, and on a 409 meeting_conflict opens the warning modal —
      the manager's Yes retries the same draft with overrideConflict. */
  onCreate: (draft: ManagerMeetingDraft) => Promise<ManagerMeetingCreateResult>
}

const MODES: readonly { value: ManagerMeetingMode; label: string }[] = [
  { value: 'IN_PERSON', label: 'In person' },
  { value: 'ONLINE', label: 'Teams' },
]

/** The prefilled title and agenda — the corporate defaults every scheduling
    starts from; the manager edits them before sending. The note is what the
    invite mail quotes as the meeting's agenda. */
const DEFAULT_TITLE = 'Annual Performance Review Discussion 2026'
const DEFAULT_NOTE =
  'Discuss your self-evaluation, key achievements, and development areas ' +
  'for the review year. In case you are unable to attend, kindly reach out ' +
  'in advance so the discussion can be rescheduled.'

const hhmm = (totalMinutes: number): string =>
  `${String(Math.floor(totalMinutes / 60)).padStart(2, '0')}:${String(totalMinutes % 60).padStart(2, '0')}`

/** The busy meeting's window in the browser's own clock — the same render
    the schedule list uses for the "When" column. */
const busyWindow = (conflict: MeetingConflictOffer): string => {
  const ends = new Date(conflict.busyEndsAt)
  const endClock = Number.isNaN(ends.getTime())
    ? conflict.busyEndsAt
    : ends.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }).toLowerCase()
  return `${formatInstant(conflict.busyStartsAt)} – ${endClock}`
}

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
    (409 meeting_conflict) carries who is busy in which window: the error
    line renders it where the slot is chosen, and the warning modal asks
    whether to schedule through the clash anyway — Yes retries the same
    draft with overrideConflict, No leaves the form untouched. */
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
  const [employeeId, setEmployeeId] = useState('')
  // The deep link's prefill can only land once the roster is in hand — a
  // fresh page load mounts with an empty list, so it re-applies on arrival.
  const [prefillApplied, setPrefillApplied] = useState(false)
  useEffect(() => {
    if (prefillApplied || prefillEmployeeId === null) return
    if (options.some((option) => option.value === prefillEmployeeId)) {
      setEmployeeId(prefillEmployeeId)
      setPrefillApplied(true)
    }
  }, [options, prefillEmployeeId, prefillApplied])
  const [date, setDate] = useState(todayIsoDate())
  const [slot, setSlot] = useState('10:00')
  const [minutes, setMinutes] = useState(45)
  const [customOpen, setCustomOpen] = useState(false)
  // Custom opens empty — the point of the chip is typing the length, not
  // confirming whatever the presets last held.
  const [customMinutes, setCustomMinutes] = useState('')
  const [mode, setMode] = useState<ManagerMeetingMode>('IN_PERSON')
  const [title, setTitle] = useState(DEFAULT_TITLE)
  const [note, setNote] = useState(DEFAULT_NOTE)
  // The 409 verdict: the busy meeting's details ride the error envelope's
  // payload; the modal asks whether to schedule through the clash anyway.
  const [conflict, setConflict] = useState<MeetingConflictOffer | null>(null)
  // The draft that hit the conflict — kept so Yes can retry it unchanged
  // with overrideConflict: true.
  const [pendingDraft, setPendingDraft] = useState<ManagerMeetingDraft | null>(null)

  /** The custom slot's minutes only count once they parse to a positive
      number; a blank field keeps the form blocked like an empty employee. */
  const customValue = Number.parseInt(customMinutes, 10)
  const duration = customOpen ? (Number.isNaN(customValue) ? 0 : customValue) : minutes
  const durationValid = duration > 0

  const employeeOptions = [{ value: '', label: 'Select an employee' }, ...options]
  // A manually typed time is only complete once it parses to HH:MM — an
  // half-typed value keeps the form blocked like an unpicked employee.
  const slotValid = /^\d{2}:\d{2}$/.test(slot)
  // The picked slot in the browser's own clock — the same zone the offset
  // suffix reports — compared against now, so a yesterday's-10:00 or a
  // this-morning slot reads as past before the server ever sees it.
  const picked = slotValid ? new Date(`${date}T${slot}:00`) : null
  const startsInPast = picked !== null && picked.getTime() <= Date.now()
  const blocked = employeeId === '' || busy || !durationValid || !slotValid || startsInPast

  const submit = (): void => {
    if (employeeId === '' || !durationValid || !slotValid) return
    const [hour, minute] = slot.split(':').map((part) => Number(part))
    const offset = offsetSuffix()
    const draft: ManagerMeetingDraft = {
      employeeId,
      startsAt: `${date}T${slot}:00${offset}`,
      endsAt: `${date}T${hhmm((hour ?? 0) * 60 + (minute ?? 0) + duration)}:00${offset}`,
      mode,
      title,
      note,
    }
    void onCreate(draft).then((result) => {
      // A conflict verdict opens the warning modal; every other failure is
      // the parent's inline error line already.
      if (!result.ok && result.conflict !== undefined) {
        setPendingDraft(draft)
        setConflict(result.conflict)
      }
    })
  }

  /** The modal's Yes: retry the refused draft unchanged, now carrying the
      override flag the backend reads to skip its overlap probe. */
  const scheduleAnyway = (): void => {
    if (pendingDraft === null) return
    const draft = pendingDraft
    setConflict(null)
    setPendingDraft(null)
    void onCreate({ ...draft, overrideConflict: true })
  }

  return (
    <Card caption="Schedule a meeting" captionAccent className="meeting-scheduler">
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
          <Input
            type="time"
            value={slot}
            required
            aria-label="Start time"
            onChange={(event) => setSlot(event.target.value)}
          />
          {startsInPast ? (
            <p className="form-date-error" role="alert">
              This time has already passed — pick a future slot.
            </p>
          ) : null}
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
            onClick={() => {
              setCustomOpen(true)
              setCustomMinutes('')
            }}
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
      <FormField id="meeting-note" label="Agenda (optional)">
        <Textarea value={note} onChange={(event) => setNote(event.target.value)} />
      </FormField>
      {error !== null ? (
        <p className="form-date-error" role="alert">
          {error}
        </p>
      ) : null}
      <div className="form-actions">
        <Button busy={busy} disabled={blocked} onClick={submit}>
          {busy ? 'Scheduling…' : 'Schedule meeting'}
        </Button>
      </div>
      <Modal
        open={conflict !== null}
        label="Scheduling conflict"
        onClose={() => setConflict(null)}
      >
        <div className="modal__body">
          {conflict === null ? null : (
            <>
              <p>
                {conflict.sameReportee
                  ? `You already have a meeting scheduled with ${conflict.busyEmployeeName} at this time.`
                  : `You already have a meeting scheduled with ${conflict.busyEmployeeName} — ${busyWindow(conflict)}.`}
              </p>
              <p>Do you still want to schedule this meeting?</p>
            </>
          )}
        </div>
        <div className="modal__actions">
          <Button variant="ghost" onClick={() => setConflict(null)}>
            No, pick another time
          </Button>
          <Button busy={busy} onClick={scheduleAnyway}>
            Yes, schedule anyway
          </Button>
        </div>
      </Modal>
    </Card>
  )
}
