import { useState } from 'react'
import { Button } from '../atoms/Button'
import { Card } from '../atoms/Card'
import { FormField } from '../molecules/FormField'
import { ManagerCommentsField } from '../molecules/ManagerCommentsField'
import { ReviewQuestionPanel } from './ReviewQuestionPanel'
import { ReviewScoreSelector } from '../molecules/ReviewScoreSelector'
import { Textarea } from '../atoms/Textarea'
import { OverallRatingPanel } from './OverallRatingPanel'
import { QUESTION_LABELS, REVIEW_QUESTIONS } from '../../lib/selfEvaluationContent'
import type {
  AssessmentQuestionId,
  ManagerCommentsPartial,
  RatingValue,
  SelfEvaluationWire,
} from '../../lib/types'

/** Same five-point scale the wizard uses, top first. */
const RATING_VALUES: readonly RatingValue[] = [5, 4, 3, 2, 1]

export interface ManagerSubmissionViewProps {
  data: SelfEvaluationWire
  busy: boolean
  onBack: () => void
  onSchedule: (employeeId: string) => void
  onSave: (patch: ManagerCommentsPartial) => Promise<{ ok: true } | { ok: false; detail: string }>
}

/** One reportee's submitted review, laid out like the Employee Form the
    writer saw: each question's card shows the employee's response and, in
    the second column, the manager's comments field with its own save. The
    employee's overall rating stays read-only; the manager's rating and
    overall comments are the saveable pair beneath it — the last tokens of
    the same record the admin download renders. */
export function ManagerSubmissionView({
  data,
  busy,
  onBack,
  onSchedule,
  onSave,
}: ManagerSubmissionViewProps) {
  const [comments, setComments] = useState<Record<AssessmentQuestionId, string>>({
    contribution: data.managerComments.contribution,
    strengths: data.managerComments.strengths,
    development: data.managerComments.development,
    support: data.managerComments.support,
  })
  const [savedTopics, setSavedTopics] = useState<ReadonlySet<AssessmentQuestionId>>(new Set())
  const [dirtyTopics, setDirtyTopics] = useState<ReadonlySet<AssessmentQuestionId>>(new Set())
  const [topicErrors, setTopicErrors] = useState<Partial<Record<AssessmentQuestionId, string>>>({})
  const [overall, setOverall] = useState(data.managerOverallComments)
  const [rating, setRating] = useState<number | null>(data.managerRating)
  const [overallError, setOverallError] = useState<string | null>(null)
  const [overallSaved, setOverallSaved] = useState(false)

  const markTopic = (id: AssessmentQuestionId): void => {
    setDirtyTopics((current) => new Set(current).add(id))
    setSavedTopics((current) => {
      const next = new Set(current)
      next.delete(id)
      return next
    })
  }

  const saveTopic = (id: AssessmentQuestionId): void => {
    void onSave({ managerComments: comments }).then((outcome) => {
      if (outcome.ok) {
        setTopicErrors((current) => ({ ...current, [id]: null }))
        setSavedTopics((current) => new Set(current).add(id))
        setDirtyTopics((current) => {
          const next = new Set(current)
          next.delete(id)
          return next
        })
      } else {
        setTopicErrors((current) => ({ ...current, [id]: outcome.detail }))
      }
    })
  }

  const saveOverall = (): void => {
    if (rating === null) return
    void onSave({ managerRating: rating, managerOverallComments: overall }).then((outcome) => {
      setOverallError(outcome.ok ? null : outcome.detail)
      setOverallSaved(outcome.ok)
    })
  }

  return (
    <>
      <div className="form-actions wizard-actions">
        <Button variant="ghost" onClick={onBack}>
          Back to team
        </Button>
        <Button variant="ghost" onClick={() => onSchedule(data.employee.employeeId)}>
          Schedule meeting
        </Button>
      </div>
      {REVIEW_QUESTIONS.map((formQuestion) => (
        <ReviewQuestionPanel
          key={formQuestion.id}
          question={{
            ...formQuestion,
            employeeResponse: data.responses[formQuestion.id],
          }}
          heading={`${QUESTION_LABELS[formQuestion.id]}. ${formQuestion.title}`}
          readOnly
          aside={
            <ManagerCommentsField
              questionId={formQuestion.id}
              value={comments[formQuestion.id]}
              busy={busy}
              dirty={dirtyTopics.has(formQuestion.id)}
              error={topicErrors[formQuestion.id] ?? null}
              onChange={(value) => {
                setComments((current) => ({ ...current, [formQuestion.id]: value }))
                markTopic(formQuestion.id)
              }}
              onSave={() => saveTopic(formQuestion.id)}
            />
          }
        />
      ))}
      <OverallRatingPanel
        ratingValues={RATING_VALUES}
        overallRating={(data.overallRating as RatingValue | null) ?? null}
        overallSummary={data.overallSummary}
        readOnly
      />
      <Card caption={'Manager rating & overall comments'} captionAccent>
        <div className="rating-panel">
          <FormField
            id="manager-rating"
            label="Overall manager rating"
            required
            error={overallError}
          >
            <ReviewScoreSelector
              values={RATING_VALUES}
              value={rating}
              onChange={(value) => setRating(value === null ? null : (value as RatingValue))}
              ariaLabel="Overall manager rating from 5 to 1"
            />
          </FormField>
          <FormField id="manager-overall-comments" label="Overall manager comments">
            <Textarea
              id="manager-overall-comments"
              value={overall}
              onChange={(event) => setOverall(event.target.value)}
            />
          </FormField>
          <div className="form-actions">
            <Button
              size="sm"
              variant="ghost"
              busy={busy}
              disabled={rating === null}
              onClick={saveOverall}
            >
              Save rating &amp; comments
            </Button>
          </div>
        </div>
      </Card>
      {(savedTopics.size > 0 || overallSaved) && (
        <p className="muted" role="status">
          {overallSaved && savedTopics.size > 0 ? 'Comments and rating saved.' : overallSaved ? 'Rating saved.' : 'Comment saved.'}
        </p>
      )}
    </>
  )
}
