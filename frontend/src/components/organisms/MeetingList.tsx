import { useState } from 'react'
import { Button } from '../atoms/Button'
import { Card } from '../atoms/Card'
import { Modal } from '../molecules/Modal'
import { TableSkeleton } from '../molecules/TableSkeleton'
import { useDelaySkeleton } from '../../hooks/useDelaySkeleton'
import { formatInstant } from '../../lib/dates'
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

const when = (meeting: ManagerMeeting): string => {
  const ends = new Date(meeting.endsAt)
  const endClock = Number.isNaN(ends.getTime())
    ? meeting.endsAt
    : ends.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }).toLowerCase()
  return `${formatInstant(meeting.startsAt)} – ${endClock}`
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
      <Card caption="Upcoming meetings" captionAccent>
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
          <table className="table">
            <thead>
              <tr>
                <th scope="col">Employee</th>
                <th scope="col">When</th>
                <th scope="col">Title</th>
                <th scope="col">Mode</th>
                <th scope="col">
                  <span className="sr-only">Actions</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {meetings.map((meeting) => (
                <tr key={meeting.meetingId}>
                  <td>
                    <strong>{meeting.employee.name}</strong>
                  </td>
                  <td>{when(meeting)}</td>
                  <td>{meeting.title === '' ? '—' : meeting.title}</td>
                  <td>{MODE_LABELS[meeting.mode]}</td>
                  <td>
                    <Button
                      size="sm"
                      variant="ghost"
                      busy={meeting.meetingId === cancellingId}
                      disabled={scheduling || cancellingId !== null}
                      onClick={() => setPendingCancel(meeting.meetingId)}
                    >
                      Cancel
                    </Button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Card>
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
