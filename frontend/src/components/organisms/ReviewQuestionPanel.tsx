import type { ReactNode } from 'react'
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
  /** Optional second column beside the employee response (the manager view's
      comments field rides in here); the panel lays out identically without it. */
  aside?: ReactNode
}

export function ReviewQuestionPanel({
  question,
  heading,
  readOnly,
  error,
  onResponseChange,
  aside,
}: ReviewQuestionPanelProps) {
  const responseField = readOnly ? (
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
  )
  return (
    <div className="question-panel">
      {heading ? <h3 className="question-panel__title">{heading}</h3> : null}
      <p className="question-panel__prompt">
        {question.question} <span className="req">*</span>
      </p>
      {aside !== undefined ? (
        <div className="question-panel__columns">
          {responseField}
          {aside}
        </div>
      ) : (
        responseField
      )}
      {error ? (
        <span className="field__error" role="alert">
          {error}
        </span>
      ) : null}
    </div>
  )
}
