import { useMemo, type ReactNode } from 'react'
import clockIcon from '../../assets/clock.svg'
import warningTriangleIcon from '../../assets/warning-triangle.svg'
import { HeroLead } from './HeroHeader'
import { formatIsoDate } from '../../lib/dates'
import { greetingFor } from '../../lib/greeting'
import type { DelegatedReviewWire, ReviewStatus, ReviewStatusWire } from '../../lib/types'

export interface ManagerOverviewHeaderProps {
  /** The signed-in manager's name, for the greeting; null reads the plain
      "Your team" fallback (the route is session-gated, so this is rare). */
  managerName: string | null
  /** The page's tab buttons, rendered between the donut cards and the
      filter zone — the page owns them, the header only places the row. */
  toolbar?: ReactNode
  /** The board the frame bottoms out with — the page renders it, the header
      only places it inside the white frame. */
  children?: ReactNode
  /** The page's status notice (the delegation strip), placed between the
      greeting and the donut cards — the page owns it, the header only
      places it. */
  notice?: ReactNode
  /** The whole direct-report team, the read every count and facet option
      derives from — never the narrowed slice. */
  reportees: readonly ReviewStatusWire[]
  /** The covered reviews, feeding the "Delegated to me" card and tile. */
  delegated: readonly DelegatedReviewWire[]
  /** The manager-review window's end, from the cycle's published calendar. */
  dueDate: string | null
  /** The filter zone (tiles) speaks for the team board only — the delegated
      tab renders the overview without it. */
  filtersShown: boolean
  /** The board's active server-side status filter — the stored words the
      board is narrowed to, or null for the whole team. */
  activeStatuses: readonly ReviewStatus[] | null
  onSelectStatuses: (statuses: readonly ReviewStatus[] | null) => void
}

export interface OverviewDonutSegment {
  readonly name: string
  readonly count: number
  readonly color: string
}

/** The glass progress card the manager hero bands carry at their right edge —
    the submitted count over the team size, the bar, and the due/remaining
    lines. Shared by the team overview and the Manager Overview page, which
    only differ in the label wording. */
export function HeroProgressCard({
  label,
  submitted,
  total,
  dueDate,
}: {
  label: string
  submitted: number
  total: number
  dueDate: string | null
}) {
  const percent = total === 0 ? 0 : Math.round((submitted / total) * 100)
  return (
    <div className="mgr-overview__progress">
      <div className="mgr-overview__progress-head">
        <b>{label}</b>
        <b>
          {submitted} / {total}
        </b>
      </div>
      <div
        role="img"
        aria-label={`${percent} percent submitted`}
        className="mgr-overview__progress-track"
      >
        <div className="mgr-overview__progress-fill" style={{ width: `${percent}%` }} />
      </div>
      <b className="mgr-overview__progress-pct">{percent}%</b>
      {dueDate !== null ? (
        <span className="mgr-overview__progress-due">
          <img aria-hidden="true" src={clockIcon} width={16} height={16} alt="" />
          Manager reviews due <b>{formatIsoDate(dueDate.slice(0, 10))}</b>
        </span>
      ) : null}
      <span className="mgr-overview__progress-note">
        <img aria-hidden="true" src={warningTriangleIcon} width={16} height={16} alt="" />
        <b>
          {total - submitted} employee{total - submitted === 1 ? '' : 's'}
        </b>{' '}
        still to submit
      </span>
    </div>
  )
}

/** The donut segment colors — the Frame 56 palette: amber for "waiting on
    a person", blue for "in flight", green for "done". They read on the white
    cards, so they keep the mock's own fills rather than tag washes. */
export const AMBER = '#DA8A03'
export const BLUE = '#2889C2'
export const GREEN = '#46B06D'
/** A donut with nothing to slice yet reads as one quiet fill. */
const EMPTY_FILL = '#ABC7CA'
/** The thin wedges between segments and the donut centre — warm white, the
    card's paper tone, so the ring reads as cut out of the card. */
const WARM_WHITE = '#F2F2F0'
/** The wedge width as a share of the ring's sweep — one per segment
    boundary, including the wrap back to twelve o'clock. */
const DONUT_GAP_PCT = 0

/** The dashboard header above the manager's boards: the greeting with the
    self-eval progress card, the three donut cards (your reviews, the
    self-evaluation distribution, delegated), and — on the team tab — the
    notice + search row, the status filter tiles and the roster facet chips.
    The tiles drive the board's server-side status filter; the chips and the
    search narrow the loaded rows client-side. */
export function ManagerOverviewHeader({
  managerName,
  toolbar,
  notice,
  children,
  reportees,
  delegated,
  dueDate,
  filtersShown,
  activeStatuses,
  onSelectStatuses,
}: ManagerOverviewHeaderProps) {
  const greeting = useMemo(() => greetingFor(managerName ?? 'Your team', new Date()), [managerName])

  const counts = useMemo(() => {
    const tally = { notStarted: 0, selfInProgress: 0, waitingYou: 0, inYourReview: 0, reviewed: 0 }
    for (const reportee of reportees) {
      switch (reportee.status) {
        case 'not_started':
          tally.notStarted += 1
          break
        case 'self_evaluation_in_progress':
          tally.selfInProgress += 1
          break
        case 'self_evaluation_completed':
          tally.waitingYou += 1
          break
        case 'in_manager_review':
        case 'manager_evaluation_in_progress':
          tally.inYourReview += 1
          break
        case 'manager_evaluation_completed':
          tally.reviewed += 1
          break
      }
    }
    return tally
  }, [reportees])

  const delegatedCounts = useMemo(() => {
    const tally = { toReview: 0, inReview: 0, reviewed: 0 }
    for (const review of delegated) {
      switch (review.status) {
        case 'self_evaluation_completed':
          tally.toReview += 1
          break
        case 'in_manager_review':
        case 'manager_evaluation_in_progress':
          tally.inReview += 1
          break
        case 'manager_evaluation_completed':
          tally.reviewed += 1
          break
      }
    }
    return tally
  }, [delegated])

  // No team means no overview to draw, but the page's own content (the lock
  // note, a failed read's message, the board's empty state) must still show.
  if (reportees.length === 0) return <>{children}</>


  const total = reportees.length
  const submitted = counts.waitingYou + counts.inYourReview + counts.reviewed

  const tiles: readonly { key: string; label: string; count: number; statuses: readonly ReviewStatus[] | null }[] = [
    { key: 'everyone', label: 'Everyone', count: total, statuses: null },
    { key: 'self-not-started', label: 'Self-evaluation not started', count: counts.notStarted, statuses: ['not_started'] },
    {
      key: 'self-in-progress',
      label: 'Self-evaluation in progress',
      count: counts.selfInProgress,
      statuses: ['self_evaluation_in_progress'],
    },
    { key: 'needs-your-review', label: 'Needs your review', count: counts.waitingYou, statuses: ['self_evaluation_completed'] },
    {
      key: 'in-your-review',
      label: 'Review in progress',
      count: counts.inYourReview,
      statuses: ['in_manager_review', 'manager_evaluation_in_progress'],
    },
    { key: 'reviewed', label: 'Reviewed', count: counts.reviewed, statuses: ['manager_evaluation_completed'] },
  ]

  return (
    <>
      <header className="hero" aria-label="Review cycle overview">
        <HeroLead greeting={greeting} title="My Team Annual Review" />
        <HeroProgressCard label="Submitted self-evaluations" submitted={submitted} total={total} dueDate={dueDate} />
      </header>
      <div className="mgr-frame">
        <div className="mgr-overview__summary">
        {notice !== undefined ? notice : null}
        <div className="mgr-overview__cards">
          <DonutCard
            title="Your reviews"
            ariaLabel="Your reviews"
            centerTop={`${counts.reviewed}/${submitted}`}
            centerSub="reviewed"
            segments={[
              { name: 'Awaiting your review', count: counts.waitingYou, color: AMBER },
              { name: 'Review in progress', count: counts.inYourReview, color: BLUE },
              { name: 'Review completed', count: counts.reviewed, color: GREEN },
            ]}
          />
          <DonutCard
            title="Employee self-evaluation status"
            ariaLabel="Employee self-evaluation status"
            centerTop={String(total)}
            centerSub="employees"
            segments={[
              { name: 'Yet to start', count: counts.notStarted, color: AMBER },
              { name: 'In progress', count: counts.selfInProgress, color: BLUE },
              { name: 'Submitted to you', count: submitted, color: GREEN },
            ]}
          />
          {delegated.length > 0 ? (
            <DonutCard
              title="Delegated to me"
              ariaLabel="Delegated to me"
              centerTop={String(delegated.length)}
              centerSub="delegated"
              segments={[
                { name: 'Awaiting review', count: delegatedCounts.toReview, color: AMBER },
                { name: 'Review in progress', count: delegatedCounts.inReview, color: BLUE },
                { name: 'Review completed', count: delegatedCounts.reviewed, color: GREEN },
              ]}
            />
          ) : null}
        </div>
      </div>
        {toolbar !== undefined ? <div className="mgr-overview__toolbar">{toolbar}</div> : null}
        <div className="mgr-overview__board">
          {filtersShown ? (
            <div className="mgr-overview__tiles">
            {tiles.map((tile) => {
              const active =
                tile.statuses === null
                  ? activeStatuses === null
                  : tileMatches(tile.statuses, activeStatuses)
              return (
                <button
                  key={tile.key}
                  type="button"
                  className={`mgr-overview__tile${active ? ' mgr-overview__tile--active' : ''}`}
                  aria-pressed={active}
                  onClick={() => onSelectStatuses(active ? null : tile.statuses)}
                >
                  <span className="mgr-overview__tile-num">{tile.count}</span>
                  <span className="mgr-overview__tile-label">{tile.label}</span>
                </button>
              )
            })}
            </div>
          ) : null}
          {children}
        </div>
      </div>
    </>
  )
}

function tileMatches(tile: readonly ReviewStatus[], active: readonly ReviewStatus[] | null): boolean {
  return active !== null && tile.length === active.length && tile.every((status) => active.includes(status))
}

export function DonutCard({
  title,
  ariaLabel,
  centerTop = '',
  centerSub = '',
  segments,
  variant,
}: {
  title: string
  ariaLabel: string
  centerTop?: string
  centerSub?: string
  segments: readonly OverviewDonutSegment[]
  /** 'lg' — the Manager Overview's 150px ring with no centre counts, the
      Frame 70 spec; the team cards keep the default 125px labelled ring. */
  variant?: 'lg'
}) {
  const modifiers = variant === 'lg' ? ' mgr-overview__card--lg' : ''
  const donutModifiers = variant === 'lg' ? ' mgr-overview__donut--lg' : ''
  const filled = segments.reduce((sum, segment) => sum + segment.count, 0)
  const stops: string[] = []
  if (filled > 0) {
    const gapHalf = DONUT_GAP_PCT / 2
    // A warm-white wedge centered on every segment boundary, including the
    // wrap at twelve o'clock — the leading stop and the final wedge meet
    // there, and conic gradients clamp the overshoot past 100%.
    stops.push(`${WARM_WHITE} 0% ${gapHalf.toFixed(2)}%`)
    let cursor = gapHalf
    for (const segment of segments) {
      if (segment.count === 0) continue
      const end = cursor + (segment.count / filled) * 100 - DONUT_GAP_PCT
      stops.push(`${segment.color} ${cursor.toFixed(2)}% ${end.toFixed(2)}%`)
      stops.push(`${WARM_WHITE} ${end.toFixed(2)}% ${(end + DONUT_GAP_PCT).toFixed(2)}%`)
      cursor = end + DONUT_GAP_PCT
    }
  }
  return (
    <div className={`mgr-overview__card${modifiers}`}>
      <b className="mgr-overview__card-title">{title}</b>
      <div className="mgr-overview__card-body">
        <div
          role="img"
          aria-label={ariaLabel}
          className={`mgr-overview__donut${donutModifiers}`}
          style={{ background: filled === 0 ? EMPTY_FILL : `conic-gradient(${stops.join(',')})` }}
        >
          <div className="mgr-overview__donut-hole">
            {centerTop !== '' ? <b>{centerTop}</b> : null}
            {centerSub !== '' ? <span>{centerSub}</span> : null}
          </div>
        </div>
        <div className="mgr-overview__legend">
          {segments.map((segment) => (
            <div key={segment.name} className="mgr-overview__legend-row">
              <span aria-hidden="true" className="mgr-overview__legend-dot" style={{ background: segment.color }} />
              <span className="mgr-overview__legend-name">{segment.name}</span>
              <b>{segment.count}</b>
            </div>
          ))}
        </div>
      </div>
    </div>
  )
}
