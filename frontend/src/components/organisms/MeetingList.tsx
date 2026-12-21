import { useState } from 'react'
import { Button } from '../atoms/Button'
import { Modal } from '../molecules/Modal'
import { TableSkeleton } from '../molecules/TableSkeleton'
import { useDelaySkeleton } from '../../hooks/useDelaySkeleton'
import { MONTHS } from '../../lib/dates'
import type { ManagerMeeting } from '../../lib/types'

export interface MeetingListProps {
  meetings: readonly ManagerMeeting[]
  loaded: boolean
  /** True while a create runs: the cancel rows go quiet, no spinner. */
  scheduling: boolean
  /** The row whose cancel is in flight — only that row spins. */
  cancellingId: number | null
  onCancel: (meetingId: number) => void
}

const MODE_LABELS: Record<ManagerMeeting['mode'], string> = {
  ONLINE: 'Teams',
  IN_PERSON: 'In person',
}

/** The row's clock in the mock's 24-hour form: "13:00 – 13:45". */
const clockOf = (instant: string): string => {
  const parsed = new Date(instant)
  if (Number.isNaN(parsed.getTime())) return instant
  return parsed.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: false })
}

/** "Dec. 18, 2026, 13:00 – 13:45" — the company date standard with the
    24-hour slot the mock shows. An unparseable instant passes through raw
    rather than reading as "Invalid Date". */
const when = (meeting: ManagerMeeting): string => {
  const start = new Date(meeting.startsAt)
  if (Number.isNaN(start.getTime())) {
    return `${meeting.startsAt} – ${clockOf(meeting.endsAt)}`
  }
  return `${MONTHS[start.getMonth()]} ${start.getDate()}, ${start.getFullYear()}, ${clockOf(
    meeting.startsAt,
  )} – ${clockOf(meeting.endsAt)}`
}

/** The upcoming half of the meetings tab: the scheduled discussions in
    order, each with its cancel confirm. Empty state names the next move. */
export function MeetingList({
  meetings,
  loaded,
  scheduling,
  cancellingId,
  onCancel,
}: MeetingListProps) {
  const [pendingCancel, setPendingCancel] = useState<number | null>(null)
  /** Placeholder bands wait 180ms before showing — fast answers never flash. */
  const skeletonVisible = useDelaySkeleton(!loaded)
  return (
    <>
      <div className="meetings-card">
        <b className="meetings-card__title">Upcoming meetings ({meetings.length})</b>
        {!loaded ? (
          <div role="status">
            <span className="sr-only">Loading your schedule.</span>
            {skeletonVisible ? (
              <TableSkeleton
                columns={[{ weight: 1.8 }, { weight: 1.6 }, { weight: 2 }, { weight: 1 }, { weight: 0.8 }]}
              />
            ) : null}
          </div>
        ) : meetings.length === 0 ? (
          <div className="table__empty">
            No meetings scheduled yet. Pick an employee above and book the review
            discussion.
          </div>
        ) : (
          <div className="meetings-list" role="table" aria-label="Upcoming meetings">
            <div className="meetings-list__row meetings-list__row--head" role="row">
              <span role="columnheader">Employee</span>
              <span role="columnheader">When</span>
              <span role="columnheader">Title</span>
              <span role="columnheader">Mode</span>
              <span role="columnheader">
                <span className="sr-only">Actions</span>
              </span>
            </div>
            {meetings.map((meeting) => (
              <div className="meetings-list__row" role="row" key={meeting.meetingId}>
                <b role="cell">{meeting.employee.name}</b>
                <span role="cell">{when(meeting)}</span>
                <span role="cell">{meeting.title === '' ? '—' : meeting.title}</span>
                <span role="cell">{MODE_LABELS[meeting.mode]}</span>
                <span role="cell">
                  <Button
                    size="sm"
                    variant="ghost"
                    className="meetings-list__cancel"
                    busy={meeting.meetingId === cancellingId}
                    disabled={scheduling || cancellingId !== null}
                    onClick={() => setPendingCancel(meeting.meetingId)}
                  >
                    Cancel
                  </Button>
                </span>
              </div>
            ))}
          </div>
        )}
      </div>
      <Modal
        open={pendingCancel !== null}
        label="Cancel this meeting"
        onClose={() => setPendingCancel(null)}
      >
        <div className="modal__body">
          <p>Cancel this meeting? The slot becomes free again.</p>
        </div>
        <div className="modal__actions">
          <Button variant="ghost" onClick={() => setPendingCancel(null)}>
            Keep meeting
          </Button>
          <Button
            onClick={() => {
              setPendingCancel(null)
              if (pendingCancel !== null) onCancel(pendingCancel)
            }}
          >
            Cancel meeting
          </Button>
        </div>
      </Modal>
    </>
  )
}
