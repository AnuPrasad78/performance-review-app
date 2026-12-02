import { useState } from 'react'
import { Icon } from '../atoms/Icon'
import { QUESTION_LABELS, RATING_SCALE_REFERENCE } from '../../lib/selfEvaluationContent'
import { formatIsoDate, todayIsoDate } from '../../lib/dates'
import type { SelfEvaluationDraft } from '../../lib/types'

export interface ReviewSignoffPanelProps {
  draft: SelfEvaluationDraft
  signedAt: string | null
  readOnly: boolean
  acknowledged: boolean
  onAcknowledgeChange?: (value: boolean) => void
}

interface SignoffSectionProps {
  title: string
  children: React.ReactNode
}

/** A blank review line is not whitespace to sign: it reads as the missing
    answer, flagged where the eyes are. */
const MISSING_ANSWER = 'Please complete the required fields before submitting.'

function SummaryAnswer({ value }: { value: string }) {
  const missing = value.trim() === ''
  return missing ? (
    <p className="review-summary__answer review-summary__answer--missing" role="alert">
      {MISSING_ANSWER}
    </p>
  ) : (
    <p className="review-summary__answer">{value}</p>
  )
}

/** One collapsible rung of the sign-off summary; open by default since an
    unpeeked section would hide the content the employee is signing. */
function SignoffSection({ title, children }: SignoffSectionProps) {
  const [open, setOpen] = useState(true)
  return (
    <section className="review-summary__section">
      <button
        type="button"
        className="review-summary__toggle"
        aria-expanded={open}
        onClick={() => setOpen((current) => !current)}
      >
        <span className="review-summary__title">{title}</span>
        <Icon name={open ? 'chevron-up' : 'chevron-down'} size={16} />
      </button>
      {open ? <div className="review-summary__body">{children}</div> : null}
    </section>
  )
}

/** The review-in-review the employee signs at the final wizard step: every
    section collapsed under a heading the employee can re-open, closing with
    the mandatory acknowledgment of the discussion having taken place. */
export function ReviewSignoffPanel({
  draft,
  signedAt,
  readOnly,
  acknowledged,
  onAcknowledgeChange,
}: ReviewSignoffPanelProps) {
  const rating = RATING_SCALE_REFERENCE.find((entry) => entry.value === draft.overallRating)
  // Every baseline row shows — a blank cell reads the form's N/A placeholder,
  // never a gap the employee did sign off on.
  const commitments = draft.commitments

  return (
    <div className="review-summary">
      <SignoffSection title="Self-Evaluation">
        {draft.questions.map((question) => {
          const hasManagerComment =
            question.managerComment !== null && question.managerComment.trim() !== ''
          return (
            <div key={question.id} className="review-summary__entry">
              <p className="review-summary__prompt">
                {QUESTION_LABELS[question.id]}. {question.question}
              </p>
              <SummaryAnswer value={question.employeeResponse} />
              {hasManagerComment ? (
                <div className="review-summary__entry">
                  <p className="review-summary__prompt">Manager comment</p>
                  <p className="review-summary__answer">{question.managerComment}</p>
                </div>
              ) : null}
            </div>
          )
        })}
      </SignoffSection>

      <SignoffSection title="Rating">
        <div className="review-summary__entry">
          <p className="review-summary__prompt">Overall self-rating</p>
          <p className="review-summary__answer">
            You rate{' '}
            <strong>{rating === undefined ? '—' : `${draft.overallRating} — ${rating.name}`}</strong>
          </p>
        </div>
        <div className="review-summary__entry">
          <p className="review-summary__prompt">Overall comments</p>
          <SummaryAnswer value={draft.overallSummary} />
        </div>
      </SignoffSection>

      <SignoffSection title="Forward Commitments">
        <div className="review-summary__entry">
          <table className="review-summary__goals">
            <thead>
              <tr>
                <th scope="col">Commitments</th>
                <th scope="col">Support required</th>
                <th scope="col">Manager Comments</th>
              </tr>
            </thead>
            <tbody>
              {commitments.map((commitment, index) => (
                <tr key={commitment.id}>
                  <td>
                    <strong>{index + 1}.</strong>{' '}
                    {commitment.commitment.trim() !== '' ? commitment.commitment : 'N/A'}
                  </td>
                  <td>{commitment.support.trim() !== '' ? commitment.support : 'N/A'}</td>
                  <td>{commitment.managerComment ?? ''}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </SignoffSection>

      <label className="review-summary__ack">
        <input
          type="checkbox"
          className="input checkbox"
          checked={readOnly ? true : acknowledged}
          disabled={readOnly}
          aria-label="Acknowledge the review discussion"
          onChange={(event) => onAcknowledgeChange?.(event.target.checked)}
        />
        <span>
          I, {draft.employee.name}, {draft.employee.designation}, acknowledge that the review
          discussion took place on{' '}
          <strong>{formatIsoDate(signedAt ?? todayIsoDate())}</strong> and that the rating and
          comments were shared with me. <span className="req">*</span>
        </span>
      </label>
    </div>
  )
}
