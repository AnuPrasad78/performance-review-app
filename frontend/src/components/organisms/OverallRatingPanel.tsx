import { useEffect, useRef, useState } from 'react'
import { Icon } from '../atoms/Icon'
import { ReviewScoreSelector } from '../molecules/ReviewScoreSelector'
import { Textarea } from '../atoms/Textarea'
import { RATING_SCALE_REFERENCE } from '../../lib/selfEvaluationContent'
import type { RatingValue } from '../../lib/types'

export interface OverallRatingPanelProps {
  ratingValues: readonly RatingValue[]
  overallRating: RatingValue | null
  overallSummary: string
  readOnly: boolean
  ratingError?: string | null
  summaryError?: string | null
  /** Absent on display-only renders; null deselects the active chip. */
  onRatingSelect?: (rating: RatingValue | null) => void
  onSummaryChange?: (summary: string) => void
}

/** Per-rating guidance revealed on hover or keyboard focus, one chip at a time. */
const RATING_TOOLTIPS: Record<RatingValue, string> = {
  5: 'Significantly Exceeds Expectations: Significantly exceeded targets; contributed to process improvement.',
  4: 'Exceeds Expectations: Delivered and exceeded targets and results.',
  3: 'Meets Expectations: Meets expected targets; achieved intended results.',
  2: 'Partially Meets Expectations: Partially met expected targets; needs improvement.',
  1: 'Needs Improvement: Did not meet expected targets; needs improvement.',
}

/** The published scale, revealed on hover or keyboard focus beside the
    rating chips — the table card it replaced took a whole page section
    for the same five lines. */
function RatingScaleInfo() {
  const [open, setOpen] = useState(false)
  const [offsetLeft, setOffsetLeft] = useState(0)
  const anchorRef = useRef<HTMLButtonElement | null>(null)
  const popoverRef = useRef<HTMLDivElement | null>(null)

  // Measured after each open so a popover near the window's right edge
  // flips inside instead of clipping (the offset is relative to the anchor).
  const measureOnOpen = (): void => {
    const anchor = anchorRef.current
    const popover = popoverRef.current
    if (anchor === null || popover === null) return
    const left = anchor.getBoundingClientRect().left
    const maxLeft = window.innerWidth - 16 - popover.offsetWidth
    const clampedLeft = Math.min(Math.max(left, 8), Math.max(maxLeft, 8))
    setOffsetLeft(Math.round(clampedLeft - left))
  }

  useEffect(() => {
    if (open) measureOnOpen()
  }, [open])

  return (
    <span
      className="rating-info"
      onMouseEnter={() => setOpen(true)}
      onMouseLeave={() => setOpen(false)}
    >
      <button
        ref={anchorRef}
        type="button"
        className="rating-info__trigger"
        aria-label="Rating scale reference"
        aria-expanded={open}
        onFocus={() => setOpen(true)}
        onBlur={() => setOpen(false)}
      >
        {/* the atom scales icons 0.8x; 27.5 lands at the 22px the spec asks */}
        <Icon name="info" size={27.5} />
      </button>
      {open ? (
        <div
          ref={popoverRef}
          role="group"
          aria-label="Rating scale (5 to 1)"
          className="rating-info__popover"
          style={{ left: offsetLeft }}
        >
          <p className="rating-info__title mono">Rating scale</p>
          {[...RATING_SCALE_REFERENCE]
            .sort((a, b) => b.value - a.value)
            .map((entry) => (
              <div key={entry.value} className="rating-info__row">
                <span className="mono rating-info__value">{entry.value}</span>
                <span>
                  <strong className="rating-info__name">{entry.name}</strong>
                  {' — '}
                  {entry.description}
                </span>
              </div>
            ))}
          <p className="rating-info__note muted">
            The self-rating is a discussion input, not a verdict. The manager chooses the
            overall rating after reading the responses and the review conversation.
          </p>
        </div>
      ) : null}
    </span>
  )
}

export function OverallRatingPanel({
  ratingValues,
  overallRating,
  overallSummary,
  readOnly,
  ratingError,
  summaryError,
  onRatingSelect,
  onSummaryChange,
}: OverallRatingPanelProps) {
  const tooltips = ratingValues.map((value) => RATING_TOOLTIPS[value])
  return (
    <div className="rating-panel">
      <h3 className="question-panel__title">Overall self-rating</h3>
      <p className="question-panel__prompt">
        Self-rate and explain your rating with specific examples from throughout the
        year, considering your responses and role responsibilities{' '}
        <span className="req">*</span>
      </p>
      {readOnly ? (
        <span className="rating-panel__value mono">{overallRating ?? '—'}</span>
      ) : (
        <div className="rating-row">
          <ReviewScoreSelector
            values={ratingValues}
            value={overallRating}
            disabled={false}
            onChange={(value) => onRatingSelect?.(value === null ? null : (value as RatingValue))}
            ariaLabel="Overall self-rating from 5 to 1"
            tooltips={tooltips}
          />
          <RatingScaleInfo />
        </div>
      )}
      {ratingError ? (
        <span className="field__error" role="alert">
          {ratingError}
        </span>
      ) : null}
      <Textarea
        id="overall-summary"
        aria-label="Overall comments"
        placeholder="Share your justification here..."
        value={overallSummary}
        disabled={readOnly}
        onChange={(event) => onSummaryChange?.(event.target.value)}
      />
      {summaryError ? (
        <span className="field__error" role="alert">
          {summaryError}
        </span>
      ) : null}
      <p className="rating-panel__manager-note">
        <strong>Manager Rating:</strong> Your manager's rating is based on your performance and the role's responsibilities.
      </p>
    </div>
  )
}
