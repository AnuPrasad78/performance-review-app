import { Textarea } from '../atoms/Textarea'
import type { AssessmentQuestion } from '../../lib/types'

export interface ReviewQuestionPanelProps {
  question: AssessmentQuestion
  /** Optional bold lead line, e.g. "Let's start with your performance";
      unset when the prompt text alone identifies the question. */
  heading?: string | null
  readOnly: boolean
  error?: string | null
  /** Absent on display-only renders (backend-served answer states). */
  onResponseChange?: (questionId: AssessmentQuestion['id'], value: string) => void
}

/** The manager's column is deliberately absent here: manager comments exist
    on the record but are disclosed to the employee only after the manager
    review window closes (or HR releases them) — when that gate ships, the
    two-column layout comes back alongside it. */
export function ReviewQuestionPanel({
  question,
  heading,
  readOnly,
  error,
  onResponseChange,
}: ReviewQuestionPanelProps) {
  return (
    <div className="question-panel">
      {heading ? <h3 className="question-panel__title">{heading}</h3> : null}
      <p className="question-panel__prompt">
        {question.question} <span className="req">*</span>
      </p>
      {readOnly ? (
        <Textarea
          id={`response-${question.id}`}
          value={question.employeeResponse}
          disabled
          readOnly
          aria-label={`${heading ?? question.title} — employee response`}
        />
      ) : (
        <Textarea
          id={`response-${question.id}`}
          value={question.employeeResponse}
          placeholder="Share your thoughts here..."
          onChange={(event) => onResponseChange?.(question.id, event.target.value)}
        />
      )}
      {error ? (
        <span className="field__error" role="alert">
          {error}
        </span>
      ) : null}
    </div>
  )
}
