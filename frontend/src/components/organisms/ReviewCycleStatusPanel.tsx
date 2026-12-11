import { useMemo } from 'react'
import { formatIsoDate } from '../../lib/dates'
import type { ReviewStatus, ReviewStatusWire } from '../../lib/types'

export interface ReviewCycleStatusPanelProps {
  reportees: readonly ReviewStatusWire[]
  /** The cycle's submission deadline instant, when cycle settings published
      one; the head's "Due" line reads empty without it. */
  dueDate: string | null
  /** The board's active server-side status filter — the stored words the
      board is currently narrowed to, or null for the whole team. */
  activeStatuses: readonly ReviewStatus[] | null
  /** A tile click: the statuses that tile narrows the board to, or null
      when the click clears the filter (a re-click on the active tile). */
  onSelectStatuses: (statuses: readonly ReviewStatus[] | null) => void
}

interface StatusTile {
  readonly key: string
  readonly count: number
  readonly name: string
  readonly sub: string
  readonly tone: 'grey' | 'amber' | 'teal' | 'fill' | 'green'
  readonly statuses: readonly ReviewStatus[]
}

/** The two-phase read of where this manager's team stands in the cycle:
    the self-evaluation distribution, the manager-evaluation one behind it,
    and the overall self-eval progress bar underneath. Every tile is a
    filter — clicking one narrows the board below to that stage, and the
    board's rows come from the server, not the page's pocket copy. */
export function ReviewCycleStatusPanel({
  reportees,
  dueDate,
  activeStatuses,
  onSelectStatuses,
}: ReviewCycleStatusPanelProps) {
  const phases = useMemo(() => {
    const counts: Record<ReviewStatus, number> = {
      not_started: 0,
      self_evaluation_in_progress: 0,
      self_evaluation_completed: 0,
      in_manager_review: 0,
      manager_evaluation_in_progress: 0,
      manager_evaluation_completed: 0,
    }
    for (const reportee of reportees) counts[reportee.status] += 1
    const selfTiles: readonly StatusTile[] = [
      {
        key: 'self-not-started',
        count: counts.not_started,
        name: 'Not started',
        sub: 'Self-eval not opened',
        tone: 'grey',
        statuses: ['not_started'],
      },
      {
        key: 'self-in-progress',
        count: counts.self_evaluation_in_progress,
        name: 'In progress',
        sub: 'Employee drafting',
        tone: 'amber',
        statuses: ['self_evaluation_in_progress'],
      },
      {
        key: 'self-completed',
        count: counts.self_evaluation_completed,
        name: 'Completed',
        sub: 'Ready for manager',
        tone: 'teal',
        statuses: ['self_evaluation_completed'],
      },
    ]
    const managerTiles: readonly StatusTile[] = [
      {
        key: 'manager-in-progress',
        count: counts.in_manager_review + counts.manager_evaluation_in_progress,
        name: 'In progress',
        sub: 'Manager reviewing',
        tone: 'fill',
        statuses: ['in_manager_review', 'manager_evaluation_in_progress'],
      },
      {
        key: 'manager-completed',
        count: counts.manager_evaluation_completed,
        name: 'Completed',
        sub: 'Cycle closed',
        tone: 'green',
        statuses: ['manager_evaluation_completed'],
      },
    ]
    const total = reportees.length
    return { selfTiles, managerTiles, total }
  }, [reportees])

  if (phases.total === 0) return null

  const isActive = (tile: StatusTile): boolean =>
    activeStatuses !== null &&
    tile.statuses.length === activeStatuses.length &&
    tile.statuses.every((status) => activeStatuses.includes(status))

  return (
    <section className="cycle-status" aria-label="Review cycle status">
      <div className="cycle-status__head">
        <h2 className="cycle-status__title">
          Review cycle status <span className="cycle-status__count">· {phases.total} employees</span>
        </h2>
        {dueDate !== null ? <span className="cycle-status__due">Due {formatIsoDate(dueDate.slice(0, 10))}</span> : null}
      </div>
      <div className="cycle-status__card">
        <div className="cycle-status__phases">
          <div className="cycle-status__phase">
            <span className="cycle-status__label">Self-evaluation</span>
            <div className="cycle-status__tiles">
              {phases.selfTiles.map((tile) => (
                <CycleStatusTile
                  key={tile.key}
                  tile={tile}
                  active={isActive(tile)}
                  onSelect={onSelectStatuses}
                />
              ))}
            </div>
          </div>
          <svg className="cycle-status__arrow" aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
            <path d="M9 6l6 6-6 6" />
          </svg>
          <div className="cycle-status__phase">
            <span className="cycle-status__label">Manager evaluation</span>
            <div className="cycle-status__tiles">
              {phases.managerTiles.map((tile) => (
                <CycleStatusTile
                  key={tile.key}
                  tile={tile}
                  active={isActive(tile)}
                  onSelect={onSelectStatuses}
                />
              ))}
            </div>
          </div>
        </div>
      </div>
    </section>
  )
}

function CycleStatusTile({
  tile,
  active,
  onSelect,
}: {
  tile: StatusTile
  active: boolean
  onSelect: (statuses: readonly ReviewStatus[] | null) => void
}) {
  return (
    <button
      type="button"
      className={`cycle-status__tile cycle-status__tile--${tile.tone}${active ? ' cycle-status__tile--active' : ''}`}
      aria-pressed={active}
      title={`${tile.name}: ${tile.sub}`}
      onClick={() => onSelect(active ? null : tile.statuses)}
    >
      <span className="cycle-status__num">{tile.count}</span>
      <b className="cycle-status__name">{tile.name}</b>
      <span className="cycle-status__sub">{tile.sub}</span>
    </button>
  )
}
