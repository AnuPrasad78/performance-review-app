import { useMemo, type ReactNode } from 'react'
import { formatIsoDate } from '../../lib/dates'
import { greetingFor } from '../../lib/greeting'
import type { ManagerBoardFacetKey, ManagerBoardFacets } from '../../lib/managerBoardFilters'
import type { DelegatedReviewWire, ReviewStatus, ReviewStatusWire } from '../../lib/types'

export interface ManagerOverviewHeaderProps {
  /** The signed-in manager's name, for the greeting; null reads the plain
      "Your team" fallback (the route is session-gated, so this is rare). */
  managerName: string | null
  /** The page's tab buttons, rendered between the donut cards and the
      filter zone — the page owns them, the header only places the row. */
  toolbar?: ReactNode
  /** The whole direct-report team, the read every count and facet option
      derives from — never the narrowed slice. */
  reportees: readonly ReviewStatusWire[]
  /** The covered reviews, feeding the "Delegated to me" card and tile. */
  delegated: readonly DelegatedReviewWire[]
  /** The manager-review window's end, from the cycle's published calendar. */
  dueDate: string | null
  /** The filter zone (tiles, chips) speaks for the team board only — the
      delegated tab renders the overview without it. */
  filtersShown: boolean
  /** The team search lives on the board card now; the header keeps only
      the clear button's reset of it. */
  onQueryChange: (query: string) => void
  facets: ManagerBoardFacets
  onFacetChange: (facet: ManagerBoardFacetKey, value: string) => void
  /** The board's active server-side status filter — the stored words the
      board is narrowed to, or null for the whole team. */
  activeStatuses: readonly ReviewStatus[] | null
  onSelectStatuses: (statuses: readonly ReviewStatus[] | null) => void
  /** The "Delegated to me" tile is a jump to the covered board, not a
      status filter — the delegated reviews are a separate read. */
  onOpenDelegated: () => void
}

export interface OverviewDonutSegment {
  readonly name: string
  readonly count: number
  readonly color: string
}

/** The donut segment colors — the teal ramp the design review settled on:
    Emids Teal for "in flight", Teal Deep for "waiting on a person", Surgeon
    Green for "done", Teal Light for "not started". They read on the white
    cards, so they keep the mock's own fills rather than tag washes. */
export const TEAL = '#47A2B0'
export const TEAL_DEEP = '#2A7682'
export const GREEN = '#45BDA0'
const TEAL_LIGHT = '#ABC7CA'
/** The thin wedges between segments and the donut centre — warm white, the
    card's paper tone, so the ring reads as cut out of the card. */
const WARM_WHITE = '#F2F2F0'
/** The wedge width as a share of the ring's sweep — one per segment
    boundary, including the wrap back to twelve o'clock. */
const DONUT_GAP_PCT = 0.9

/** The dashboard header above the manager's boards: the greeting with the
    self-eval progress card, the three donut cards (your reviews, the
    self-evaluation distribution, delegated), and — on the team tab — the
    notice + search row, the status filter tiles and the roster facet chips.
    The tiles drive the board's server-side status filter; the chips and the
    search narrow the loaded rows client-side. */
export function ManagerOverviewHeader({
  managerName,
  toolbar,
  reportees,
  delegated,
  dueDate,
  filtersShown,
  onQueryChange,
  facets,
  onFacetChange,
  activeStatuses,
  onSelectStatuses,
  onOpenDelegated,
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

  const facetOptions = useMemo(
    () => ({
      account: uniqueValues(reportees, (employee) => employee.currentAccount),
      project: uniqueValues(reportees, (employee) => employee.project),
      businessUnit: uniqueValues(reportees, (employee) => employee.businessUnit),
      location: uniqueValues(reportees, (employee) => employee.location),
    }),
    [reportees],
  )

  if (reportees.length === 0) return null

  const total = reportees.length
  const submitted = counts.waitingYou + counts.inYourReview + counts.reviewed
  const submittedPercent = Math.round((submitted / total) * 100)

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
    <section className="mgr-overview" aria-label="Review cycle overview">
      <div className="mgr-overview__top">
        <div className="mgr-overview__intro">
          <h1>{greeting}</h1>
          <p>Track your team's reviews from submission to sign-off.</p>
        </div>
        <div className="mgr-overview__progress">
          <div className="mgr-overview__progress-head">
            <b>Employee self-evaluations submitted</b>
            <span>
              <b>
                {submitted} / {total}
              </b>{' '}
              <b className="mgr-overview__progress-pct">{submittedPercent}%</b>
            </span>
          </div>
          <div
            role="img"
            aria-label={`${submittedPercent} percent submitted`}
            className="mgr-overview__progress-track"
          >
            <div className="mgr-overview__progress-fill" style={{ width: `${submittedPercent}%` }} />
          </div>
          <span className="mgr-overview__progress-note">
            {total - submitted} employee{total - submitted === 1 ? '' : 's'} still to submit
          </span>
          {dueDate !== null ? (
            <span className="mgr-overview__progress-due">
              Manager reviews due {formatIsoDate(dueDate.slice(0, 10))}
            </span>
          ) : null}
        </div>
      </div>
      <div className="mgr-overview__cards">
        <DonutCard
          title="Your reviews"
          ariaLabel="Your reviews"
          centerTop={`${counts.reviewed}/${submitted}`}
          centerSub="reviewed"
          segments={[
            { name: 'Awaiting your review', count: counts.waitingYou, color: TEAL_DEEP },
            { name: 'Review in progress', count: counts.inYourReview, color: GREEN },
            { name: 'Review completed', count: counts.reviewed, color: TEAL },
          ]}
        />
        <DonutCard
          title="Employee self-evaluation status"
          ariaLabel="Employee self-evaluation status"
          centerTop={String(total)}
          centerSub="employees"
          segments={[
            { name: 'Yet to start', count: counts.notStarted, color: TEAL_LIGHT },
            { name: 'In progress', count: counts.selfInProgress, color: TEAL },
            { name: 'Submitted to you', count: submitted, color: TEAL_DEEP },
          ]}
        />
        {delegated.length > 0 ? (
          <DonutCard
            title="Delegated to me"
            ariaLabel="Delegated to me"
            centerTop={String(delegated.length)}
            centerSub="delegated"
            segments={[
              { name: 'Awaiting review', count: delegatedCounts.toReview, color: TEAL_DEEP },
              { name: 'Review in progress', count: delegatedCounts.inReview, color: GREEN },
              { name: 'Review completed', count: delegatedCounts.reviewed, color: TEAL },
            ]}
          />
        ) : null}
      </div>
      {toolbar !== undefined ? <div className="mgr-overview__toolbar">{toolbar}</div> : null}
      {filtersShown ? (
        <>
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
            <button
              type="button"
              className="mgr-overview__tile mgr-overview__tile--delegated"
              onClick={onOpenDelegated}
            >
              <span className="mgr-overview__tile-num">{delegated.length}</span>
              <span className="mgr-overview__tile-label">Delegated to me</span>
            </button>
          </div>
          <div className="mgr-overview__chips">
            <FacetChip
              label="Account"
              value={facets.account}
              options={facetOptions.account}
              onChange={(value) => onFacetChange('account', value)}
            />
            <FacetChip
              label="Project"
              value={facets.project}
              options={facetOptions.project}
              onChange={(value) => onFacetChange('project', value)}
            />
            <FacetChip
              label="Business Unit"
              value={facets.businessUnit}
              options={facetOptions.businessUnit}
              onChange={(value) => onFacetChange('businessUnit', value)}
            />
            <FacetChip
              label="Location"
              value={facets.location}
              options={facetOptions.location}
              onChange={(value) => onFacetChange('location', value)}
            />
            <button
              type="button"
              className="mgr-overview__clear"
              aria-label="Clear filters"
              onClick={() => {
                onFacetChange('account', '')
                onFacetChange('project', '')
                onFacetChange('businessUnit', '')
                onFacetChange('location', '')
                onSelectStatuses(null)
                onQueryChange('')
              }}
            >
              <svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                <path d="M3 5h14l-5.5 7v6l-3-2v-4L3 5z" />
                <path d="M17 14l4 4m0-4l-4 4" />
              </svg>
            </button>
          </div>
        </>
      ) : null}
    </section>
  )
}

function tileMatches(tile: readonly ReviewStatus[], active: readonly ReviewStatus[] | null): boolean {
  return active !== null && tile.length === active.length && tile.every((status) => active.includes(status))
}

function uniqueValues(
  reportees: readonly ReviewStatusWire[],
  read: (employee: ReviewStatusWire['employee']) => string,
): readonly string[] {
  const values = new Set<string>()
  for (const reportee of reportees) {
    const value = read(reportee.employee).trim()
    if (value !== '') values.add(value)
  }
  return [...values].sort((a, b) => a.localeCompare(b))
}

export function DonutCard({
  title,
  ariaLabel,
  centerTop,
  centerSub,
  segments,
}: {
  title: string
  ariaLabel: string
  centerTop: string
  centerSub: string
  segments: readonly OverviewDonutSegment[]
}) {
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
    <div className="mgr-overview__card">
      <b className="mgr-overview__card-title">{title}</b>
      <div className="mgr-overview__card-body">
        <div
          role="img"
          aria-label={ariaLabel}
          className="mgr-overview__donut"
          style={{ background: filled === 0 ? TEAL_LIGHT : `conic-gradient(${stops.join(',')})` }}
        >
          <div className="mgr-overview__donut-hole">
            <b>{centerTop}</b>
            <span>{centerSub}</span>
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

function FacetChip({
  label,
  value,
  options,
  onChange,
}: {
  label: string
  value: string
  options: readonly string[]
  onChange: (value: string) => void
}) {
  return (
    <label className="mgr-overview__facet">
      <select value={value} aria-label={`Filter by ${label.toLowerCase()}`} onChange={(event) => onChange(event.target.value)}>
        <option value="">{label}</option>
        {options.map((option) => (
          <option key={option} value={option}>
            {option}
          </option>
        ))}
      </select>
      <svg aria-hidden="true" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5">
        <path d="M6 9l6 6 6-6" />
      </svg>
    </label>
  )
}
