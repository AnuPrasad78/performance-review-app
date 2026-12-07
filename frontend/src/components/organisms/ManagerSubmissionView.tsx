import { useState } from 'react'
import { Button } from '../atoms/Button'
import { Card } from '../atoms/Card'
import { FormField } from '../molecules/FormField'
import { ManagerCommentsField } from '../molecules/ManagerCommentsField'
import { ReviewQuestionPanel } from './ReviewQuestionPanel'
import { ReviewScoreSelector } from '../molecules/ReviewScoreSelector'
import { Textarea } from '../atoms/Textarea'
import { OverallRatingPanel } from './OverallRatingPanel'
import { ForwardCommitmentsPanel } from './ForwardCommitmentsPanel'
import { SupportingDocumentsPanel } from './SupportingDocumentsPanel'
import { QUESTION_LABELS, REVIEW_QUESTIONS } from '../../lib/selfEvaluationContent'
import type {
  AssessmentQuestionId,
  ForwardCommitment,
  ManagerCommentsPartial,
  RatingValue,
  SelfEvaluationWire,
  SupportingDocument,
} from '../../lib/types'

/** Same five-point scale the wizard uses, top first. */
const RATING_VALUES: readonly RatingValue[] = [5, 4, 3, 2, 1]

export interface ManagerSubmissionViewProps {
  data: SelfEvaluationWire
  busy: boolean
  onBack: () => void
  onSchedule: (employeeId: string) => void
  onSave: (patch: ManagerCommentsPartial) => Promise<{ ok: true } | { ok: false; detail: string }>
  /** The reportee's attached documents, fetched beside the review — the
      same read-only panel the employee's submitted form renders. */
  documents: readonly SupportingDocument[]
  docsLoading: boolean
  docsBusy: boolean
  docsError: string | null
  onDownload: (document: SupportingDocument) => void
}

/** One reportee's submitted review, laid out like the Employee Form the
    writer saw: each question's card shows the employee's response and, in
    the second column, the manager's comments field with its own save. The
    employee's overall rating stays read-only; the manager's rating and
    overall comments are the saveable pair beneath it — the last tokens of
    the same record the admin download renders. The goal sheet's third
    column is the manager's own editable surface (rule 1: the backend
    accepts the words only after the goal deadline closed the sheet), and
    the reportee's attachments ride the same wire read-only. */
export function ManagerSubmissionView({
  data,
  busy,
  onBack,
  onSchedule,
  onSave,
  documents,
  docsLoading,
  docsBusy,
  docsError,
  onDownload,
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

  /** The goal sheet's words, held per row id; the save sends them
      positionally — one entry per stored row, blanks allowed. */
  const [commitmentComments, setCommitmentComments] = useState<Record<number, string>>(
    () => Object.fromEntries(data.forwardCommitments.map((entry, index) => [index + 1, entry.managerComment ?? ''])),
  )
  const [commitmentSaved, setCommitmentSaved] = useState(false)
  const [commitmentError, setCommitmentError] = useState<string | null>(null)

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

  /** The wire list is positional; the panel's rows want ids, and each
      carries the manager's word read-only except through this view. */
  const commitments: readonly ForwardCommitment[] = data.forwardCommitments.map(
    (commitment, index) => ({ id: index + 1, ...commitment }),
  )

  const changeCommitment = (id: number, value: string): void => {
    setCommitmentComments((current) => ({ ...current, [id]: value }))
    setCommitmentSaved(false)
    setCommitmentError(null)
  }

  const saveCommitments = (): void => {
    void onSave({
      commitmentComments: data.forwardCommitments.map((_entry, index) => commitmentComments[index + 1] ?? ''),
    }).then((outcome) => {
      setCommitmentError(outcome.ok ? null : outcome.detail)
      setCommitmentSaved(outcome.ok)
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
      <Card caption="Forward commitments" captionAccent>
        {commitments.length === 0 ? (
          <p className="muted" role="status">
            No forward commitments recorded.
          </p>
        ) : (
          <>
            <ForwardCommitmentsPanel
              commitments={commitments.map((commitment) => ({
                ...commitment,
                managerComment: commitmentComments[commitment.id] ?? '',
              }))}
              readOnly
              managerEditable
              onAdd={() => undefined}
              onRemove={() => undefined}
              onManagerChange={changeCommitment}
            />
            <div className="form-actions">
              <Button size="sm" variant="ghost" busy={busy} onClick={saveCommitments}>
                Save commitment comments
              </Button>
            </div>
            {(commitmentSaved || commitmentError !== null) && (
              <p className={commitmentError !== null ? 'field__error' : 'muted'} role={commitmentError !== null ? 'alert' : 'status'}>
                {commitmentError ?? 'Commitment comments saved.'}
              </p>
            )}
          </>
        )}
      </Card>
      <Card caption="Manager rating & overall comments" captionAccent>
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
      {docsLoading || documents.length > 0 || docsError !== null ? (
        <SupportingDocumentsPanel
          caption="Attached documents"
          prompt="Uploaded by the employee with this self-evaluation."
          documents={documents}
          loading={docsLoading}
          busy={docsBusy}
          actionError={docsError}
          readOnly
          onUpload={() => undefined}
          onDelete={() => undefined}
          onDownload={onDownload}
        />
      ) : null}
      {(savedTopics.size > 0 || overallSaved) && (
        <p className="muted" role="status">
          {overallSaved && savedTopics.size > 0 ? 'Comments and rating saved.' : overallSaved ? 'Rating saved.' : 'Comment saved.'}
        </p>
      )}
    </>
  )
}
