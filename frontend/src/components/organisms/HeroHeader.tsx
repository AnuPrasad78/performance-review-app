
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

export function HeroHeader({ greeting, deadline, submitted = false, submittedAt = null }: HeroHeaderProps) {
  return (
    <header className="hero">
      <div className="hero__lead">
        {greeting ? <p className="hero__greeting">{greeting}</p> : null}
        <h1 className="hero__title">Annual Performance Review <span className="hero__title-year">2026</span></h1>
        <p className="hero__subtitle">Employee Self-Evaluation &amp; Manager Assessment</p>
        <p className="hero__meta">Review Period: <span className="hero__meta-period">1-Jan-2026 to 31-Dec-2026</span></p>
      </div>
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
