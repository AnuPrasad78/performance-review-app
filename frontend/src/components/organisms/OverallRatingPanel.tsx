import { ReviewScoreSelector } from '../molecules/ReviewScoreSelector'
import { RatingScaleInfo, RATING_TOOLTIPS } from '../molecules/RatingScaleInfo'
import { Textarea } from '../atoms/Textarea'
import type { RatingValue } from '../../lib/types'

export interface OverallRatingPanelProps {
  ratingValues: readonly RatingValue[]
  overallRating: RatingValue | null
  overallSummary: string
  readOnly: boolean
  ratingError?: string | null
  summaryError?: string | null
  /** The employee-facing "Manager Rating" note reads only where the manager's
      word is not on the same page already (the manager workspace drops it). */
  managerNote?: boolean
  /** Absent on display-only renders; null deselects the active chip. */
  onRatingSelect?: (rating: RatingValue | null) => void
  onSummaryChange?: (summary: string) => void
}

export function OverallRatingPanel({
  ratingValues,
  overallRating,
  overallSummary,
  readOnly,
  ratingError,
  summaryError,
  managerNote = true,
  onRatingSelect,
  onSummaryChange,
}: OverallRatingPanelProps) {
  const tooltips = ratingValues.map((value) => RATING_TOOLTIPS[value])
  return (
    <div className="rating-panel">
      <h3 className="question-panel__title">Overall self-rating</h3>
      <p className="question-panel__prompt">
        Self rate and explain the rating with specific examples from throughout the year,
        considering the employee's responses and role responsibilities.{' '}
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
      {managerNote ? (
        <p className="rating-panel__manager-note">
          <strong>Manager Rating:</strong> Your manager's rating is based on your performance and the role's responsibilities.
        </p>
      ) : null}
    </div>
  )
}
