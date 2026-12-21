
/** The submission-window banner, while the form is still open. */
export interface HeroDeadline {
  daysRemaining: number
}

export interface HeroHeaderProps {
  /** Time-of-day welcome line shown above the title. */
  greeting?: string | null
  /** Submission countdown for the open form; absent once submitted or closed. */
  deadline?: HeroDeadline | null
  /** The self-evaluation is submitted: the announcement card confirms it in
      the countdown's place, so the cards row keeps its shape. */
  submitted?: boolean
  /** The submission date the submitted-state card dates itself with. */
  submittedAt?: string | null
}

import clockBadgeUrl from '../../assets/clock-badge.svg'
import checkBadgeUrl from '../../assets/check-badge.svg'
import { formatIsoDate } from '../../lib/dates'

/** The lead block both dashboards open with: the time-of-day greeting, the
    cycle title and the review period. Shared with the manager overview, which
    composes it beside its own progress card and retitles it for the team. */
export function HeroLead({
  greeting,
  title = 'Annual Performance Review',
}: {
  greeting?: string | null
  title?: string
}) {
  return (
    <div className="hero__lead">
      {greeting ? <p className="hero__greeting">{greeting}</p> : null}
      <h1 className="hero__title">{title} <span className="hero__title-year">2026</span></h1>
      <p className="hero__meta">Review Period: <span className="hero__meta-period">Jan. 1–Dec. 31, 2026</span></p>
    </div>
  )
}

export function HeroHeader({ greeting, deadline, submitted = false, submittedAt = null }: HeroHeaderProps) {
  return (
    <header className="hero">
      <HeroLead greeting={greeting} />
      {deadline || submitted ? (
        <div className="hero__cards">
          {deadline ? (
            <p className="hero__card hero__deadline hero__deadline--open" role="status">
              <img className="hero__deadline-icon" src={clockBadgeUrl} alt="" />
              <span className="hero__deadline-lines">
                <span className="hero__deadline-count">
                  {deadline.daysRemaining} {deadline.daysRemaining === 1 ? 'day' : 'days'} left
                </span>
                <span className="hero__deadline-action">to complete your self-evaluation</span>
              </span>
            </p>
          ) : (
            <p className="hero__card hero__deadline hero__deadline--submitted" role="status">
              <img className="hero__deadline-icon" src={checkBadgeUrl} alt="" />
              <span className="hero__deadline-lines">
                <span className="hero__deadline-count">Self-evaluation Submitted</span>
                {submittedAt ? (
                  <span className="hero__deadline--submitted-on">on {formatIsoDate(submittedAt)}</span>
                ) : null}
              </span>
            </p>
          )}
        </div>
      ) : null}
    </header>
  )
}
