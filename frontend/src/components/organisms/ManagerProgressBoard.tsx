import { useMemo } from 'react'
import { Card } from '../atoms/Card'
import { Skeleton } from '../atoms/Skeleton'
import { formatIsoDate } from '../../lib/dates'
import type { ManagerProgressEntry } from '../../lib/types'
import { DonutCard, GREEN, TEAL, TEAL_DEEP } from './ManagerOverviewHeader'

/** The Manager Progress page's board: the managers reporting to the signed-in
    manager, each beside their team's review counts, under the roll-up KPI
    cards. Counts-only by the backend's design — no employee rows of another
    manager ever cross the wire — so the rows read the same wire words the
    team board tallies and the buckets derive here with the same switch the
    overview header owns. */
export interface ManagerProgressBoardProps {
  /** One entry per manager-report, in the listing order the backend serves.
      Empty while the read is in flight or the manager has no manager-reports
      — `loaded` tells the two apart. */
  managers: readonly ManagerProgressEntry[]
  loaded: boolean
  error: string | null
  /** The manager-review window's end, from the cycle's published calendar —
      the KPI strip's due line, the same date the overview header shows. */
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
    buckets the overview header's tally builds from reportee rows. The KPI
    cards derive from this alone — the wire carries the tallies once, the
    totals are never a second backend derivation. */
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

/** The row's coverage tail: "N covered by <delegate>" while an active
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
      {count} covered by {who}
    </span>
  )
}

export function ManagerProgressBoard({
  managers,
  loaded,
  error,
  dueDate,
}: ManagerProgressBoardProps) {
  const tally = useMemo(() => rollUp(managers), [managers])
  const submitted = tally.waitingYou + tally.inYourReview + tally.reviewed
  const submittedPercent =
    tally.employees === 0 ? 0 : Math.round((submitted / tally.employees) * 100)

  if (!loaded) {
    return (
      <Card caption="Your managers" captionAccent role="status">
        <span className="sr-only">Loading your managers' progress.</span>
        <Skeleton height="38.4px" />
        <Skeleton height="120px" />
      </Card>
    )
  }
  return (
    <>
      {error !== null ? (
        <p className="muted" role="alert">
          {error}
        </p>
      ) : null}
      {managers.length === 0 && error === null ? (
        <Card caption="Your managers" captionAccent>
          <div className="table__empty">No reporting managers under you yet.</div>
        </Card>
      ) : null}
      {managers.length > 0 && error === null ? (
        <>
          <div className="mgr-overview__cards">
            <DonutCard
              title="Reviews by your managers"
              ariaLabel="Reviews by your managers"
              centerTop={`${tally.reviewed}/${submitted}`}
              centerSub="reviewed"
              segments={[
                { name: 'Awaiting review', count: tally.waitingYou, color: TEAL_DEEP },
                { name: 'Review in progress', count: tally.inYourReview, color: GREEN },
                { name: 'Review completed', count: tally.reviewed, color: TEAL },
              ]}
            />
            <div className="mgr-overview__card mgr-progress__summary">
              <b className="mgr-overview__card-title">
                Self-evaluations across your managers
              </b>
              <div className="mgr-progress__summary-body">
                <div className="mgr-progress__summary-head">
                  <span>
                    <b>
                      {submitted} / {tally.employees}
                    </b>{' '}
                    <b className="mgr-progress__summary-pct">{submittedPercent}%</b>
                  </span>
                </div>
                <div
                  role="img"
                  aria-label={`${submittedPercent} percent submitted across your managers' teams`}
                  className="mgr-progress__summary-track"
                >
                  <div
                    className="mgr-progress__summary-fill"
                    style={{ width: `${submittedPercent}%` }}
                  />
                </div>
                <span className="mgr-progress__summary-note">
                  {tally.employees - submitted} employee
                  {tally.employees - submitted === 1 ? '' : 's'} still to submit
                </span>
                {dueDate !== null ? (
                  <span className="mgr-progress__summary-due">
                    Manager reviews due {formatIsoDate(dueDate.slice(0, 10))}
                  </span>
                ) : null}
              </div>
            </div>
          </div>
          <Card caption="Your managers" captionAccent>
            {managers.map((manager) => {
              const counts = rollUp([manager])
              const rowSubmitted =
                counts.waitingYou + counts.inYourReview + counts.reviewed
              return (
                <div
                  key={manager.employee.employeeId}
                  className="mgr-progress__row"
                >
                  <div className="mgr-progress__row-who">
                    <b>{manager.employee.name}</b>
                    <span className="mgr-progress__row-meta">
                      {metaLine(manager.employee)}
                    </span>
                    {coverageLine(manager)}
                  </div>
                  <div className="mgr-progress__row-counts">
                    <span>
                      <i
                        aria-hidden="true"
                        className="mgr-progress__dot"
                        style={{ background: TEAL_DEEP }}
                      />
                      Awaiting review <b>{counts.waitingYou}</b>
                    </span>
                    <span>
                      <i
                        aria-hidden="true"
                        className="mgr-progress__dot"
                        style={{ background: GREEN }}
                      />
                      In progress <b>{counts.inYourReview}</b>
                    </span>
                    <span>
                      <i
                        aria-hidden="true"
                        className="mgr-progress__dot"
                        style={{ background: TEAL }}
                      />
                      Completed <b>{counts.reviewed}</b>
                    </span>
                    <b className="mgr-progress__row-share">
                      {rowSubmitted}/{counts.employees} submitted
                    </b>
                  </div>
                </div>
              )
            })}
          </Card>
        </>
      ) : null}
    </>
  )
}
