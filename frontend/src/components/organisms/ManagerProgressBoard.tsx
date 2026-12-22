import { useMemo, useState } from 'react'
import { Skeleton } from '../atoms/Skeleton'
import { BoardFooter } from '../molecules/BoardFooter'
import { DonutCard, HeroProgressCard, AMBER, BLUE, GREEN } from './ManagerOverviewHeader'
import { HeroLead } from './HeroHeader'
import type { ManagerProgressEntry } from '../../lib/types'

/** The Manager Overview page's board: the hero band with the roll-up progress
    card, then the white sheet carrying the reviews donut and the per-manager
    rows with their pager. Counts-only by the backend's design — no employee
    rows of another manager ever cross the wire — so the rows read the same
    wire words the team board tallies and the buckets derive here with the
    same switch the overview header owns. */
export interface ManagerProgressBoardProps {
  /** One entry per manager-report, in the listing order the backend serves.
      Empty while the read is in flight or the manager has no manager-reports
      — `loaded` tells the two apart. */
  managers: readonly ManagerProgressEntry[]
  loaded: boolean
  error: string | null
  /** The manager-review window's end, from the cycle's published calendar —
      the hero card's due line, the same date the overview header shows. */
  dueDate: string | null
}

interface ProgressTally {
  notStarted: number
  selfInProgress: number
  waitingYou: number
  inYourReview: number
  reviewed: number
  employees: number
}

/** The roll-up: every manager's statusCounts summed into the same five
    buckets the overview header's tally builds from reportee rows. The hero
    card and the rows derive from this alone — the wire carries the tallies
    once, the totals are never a second backend derivation. */
function rollUp(managers: readonly ManagerProgressEntry[]): ProgressTally {
  const tally: ProgressTally = {
    notStarted: 0,
    selfInProgress: 0,
    waitingYou: 0,
    inYourReview: 0,
    reviewed: 0,
    employees: 0,
  }
  for (const manager of managers) {
    tally.employees += manager.teamSize
    for (const [word, count] of Object.entries(manager.statusCounts)) {
      switch (word) {
        case 'not_started':
          tally.notStarted += count
          break
        case 'self_evaluation_in_progress':
          tally.selfInProgress += count
          break
        case 'self_evaluation_completed':
          tally.waitingYou += count
          break
        case 'in_manager_review':
        case 'manager_evaluation_in_progress':
          tally.inYourReview += count
          break
        case 'manager_evaluation_completed':
          tally.reviewed += count
          break
      }
    }
  }
  return tally
}

function metaLine(employee: ManagerProgressEntry['employee']): string {
  return [employee.employeeId, employee.designation, employee.org]
    .map((part) => part.trim())
    .filter((part) => part !== '')
    .join(' · ')
}

function initialsOf(name: string): string {
  return name
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((word) => word.charAt(0).toUpperCase())
    .join('')
}

/** The row's coverage tail: "N delegated to <delegate>" while an active
    grant covers this manager's reportees, null when they review their
    own team. The names ride the wire denormalized (the same roster
    render the banner reads), so no second lookup happens here. */
function coverageLine(manager: ManagerProgressEntry) {
  const count = manager.delegatedCount ?? 0
  const delegates = manager.delegates ?? []
  if (count === 0 || delegates.length === 0) return null
  const who = delegates.filter((name) => name.trim() !== '').join(', ')
  if (who === '') return null
  return (
    <span className="mgr-progress__row-coverage">
      {count} delegated to {who}
    </span>
  )
}

/** The hero band the page opens with: the cycle title and meta on the dark
    backdrop, the roll-up progress card at the right edge. */
function ProgressHero({
  managers,
  error,
  dueDate,
}: {
  managers: readonly ManagerProgressEntry[]
  error: string | null
  dueDate: string | null
}) {
  const tally = useMemo(() => rollUp(managers), [managers])
  const submitted = tally.waitingYou + tally.inYourReview + tally.reviewed
  return (
    <header className="hero mgr-progress__hero" aria-label="Manager review overview">
      <HeroLead title="Manager Annual Review" />
      {managers.length > 0 && error === null ? (
        <HeroProgressCard
          label="Manager self-evaluations submitted"
          submitted={submitted}
          total={tally.employees}
          dueDate={dueDate}
        />
      ) : null}
    </header>
  )
}

export function ManagerProgressBoard({
  managers,
  loaded,
  error,
  dueDate,
}: ManagerProgressBoardProps) {
  const [page, setPage] = useState(1)
  const [pageSize, setPageSize] = useState(10)
  const pageRows = managers.slice((page - 1) * pageSize, page * pageSize)

  if (!loaded) {
    return (
      <>
        <ProgressHero managers={managers} error={error} dueDate={dueDate} />
        <div role="status">
          <span className="sr-only">Loading your managers' progress.</span>
          <Skeleton height="38.4px" />
          <Skeleton height="120px" />
        </div>
      </>
    )
  }
  if (error !== null) {
    return (
      <>
        <ProgressHero managers={managers} error={error} dueDate={dueDate} />
        <p className="muted" role="alert">
          {error}
        </p>
      </>
    )
  }
  if (managers.length === 0) {
    return (
      <>
        <ProgressHero managers={managers} error={error} dueDate={dueDate} />
        <div className="table__empty">No reporting managers under you yet.</div>
      </>
    )
  }

  const tally = rollUp(managers)
  return (
    <>
      <ProgressHero managers={managers} error={error} dueDate={dueDate} />
      <div className="mgr-frame">
        <div className="mgr-overview__summary">
          <div className="mgr-overview__cards">
            <DonutCard
              variant="lg"
              title="Managers' evaluation progress"
              ariaLabel="Managers' evaluation progress"
              segments={[
                { name: 'Awaiting review', count: tally.waitingYou, color: AMBER },
                { name: 'Review in progress', count: tally.inYourReview, color: BLUE },
                { name: 'Review completed', count: tally.reviewed, color: GREEN },
              ]}
            />
          </div>
          <div className="mgr-progress__board">
            <b className="mgr-progress__board-title">Managers' evaluation progress</b>
            <div className="mgr-progress__rows">
              {pageRows.map((manager) => {
                const counts = rollUp([manager])
                const rowSubmitted =
                  counts.waitingYou + counts.inYourReview + counts.reviewed
                return (
                  <div
                    key={manager.employee.employeeId}
                    className="mgr-progress__row"
                  >
                    <div className="mgr-progress__row-who">
                      <span aria-hidden="true" className="mgr-progress__row-av">
                        {initialsOf(manager.employee.name)}
                      </span>
                      <div className="mgr-progress__row-id">
                        <b>{manager.employee.name}</b>
                        <span className="mgr-progress__row-meta">
                          {metaLine(manager.employee)}
                        </span>
                        {coverageLine(manager)}
                      </div>
                    </div>
                    <div className="mgr-progress__row-counts">
                      <span>
                        <i
                          aria-hidden="true"
                          className="mgr-progress__dot"
                          style={{ background: AMBER }}
                        />
                        Awaiting your review <b>{counts.waitingYou}</b>
                      </span>
                      <span>
                        <i
                          aria-hidden="true"
                          className="mgr-progress__dot"
                          style={{ background: BLUE }}
                        />
                        In progress <b>{counts.inYourReview}</b>
                      </span>
                      <span>
                        <i
                          aria-hidden="true"
                          className="mgr-progress__dot"
                          style={{ background: GREEN }}
                        />
                        Completed <b>{counts.reviewed}</b>
                      </span>
                      <span className="mgr-progress__row-share">
                        <i aria-hidden="true" className="mgr-progress__disc" />
                        Submitted <b>{rowSubmitted}/{counts.employees}</b>
                      </span>
                    </div>
                  </div>
                )
              })}
            </div>
            <BoardFooter
              label="Rows per page"
              total={managers.length}
              page={page}
              pageSize={pageSize}
              onPageChange={setPage}
              onPageSizeChange={(size) => {
                setPageSize(size)
                setPage(1)
              }}
            />
          </div>
        </div>
      </div>
    </>
  )
}
