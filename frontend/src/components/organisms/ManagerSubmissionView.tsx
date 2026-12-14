import { useEffect, useState } from 'react'
import { Button } from '../atoms/Button'
import { Card } from '../atoms/Card'
import { FormField } from '../molecules/FormField'
import { RatingScaleInfo, RATING_TOOLTIPS } from '../molecules/RatingScaleInfo'
import { ManagerCommentsField } from '../molecules/ManagerCommentsField'
import { ReviewQuestionPanel } from './ReviewQuestionPanel'
import { ReviewScoreSelector } from '../molecules/ReviewScoreSelector'
import { Textarea } from '../atoms/Textarea'
import { OverallRatingPanel } from './OverallRatingPanel'
import { ForwardCommitmentsPanel } from './ForwardCommitmentsPanel'
import { SupportingDocumentsPanel } from './SupportingDocumentsPanel'
import { DocumentSummariesPanel } from './DocumentSummariesPanel'
import { REVIEW_QUESTIONS } from '../../lib/selfEvaluationContent'
import type {
  AssessmentQuestionId,
  EvaluationDocumentSummary,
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
  /** The manager's Submit — closes the review for good once the rating and
      overall comment are saved. Offered only where the backend endpoint
      exists (the team review; the delegated flow has none yet). */
  onSubmit?: () => Promise<{ ok: true } | { ok: false; detail: string }>
  /** The reportee's attached documents, fetched beside the review — the
      same read-only panel the employee's submitted form renders. */
  documents: readonly SupportingDocument[]
  docsLoading: boolean
  docsBusy: boolean
  docsError: string | null
  onDownload: (document: SupportingDocument) => void
  /** The on-demand AI summaries, opened from the "View summary" action that
      rides the attachments card; the first open fetches, nothing is
      persisted. */
  summary: EvaluationDocumentSummary | null
  summaryLoading: boolean
  summaryError: string | null
  summaryOpen: boolean
  onToggleSummary: () => void
  /** The opt-in consolidated summary over the individual ones; generated
      only when the manager clicks the card's header button. */
  consolidated: string | null
  consolidatedLoading: boolean
  consolidatedError: string | null
  onRequestConsolidated: () => void
}

/** One reportee's submitted review, laid out like the Employee Form the
    writer saw: each question's card shows the employee's response and,
    in the second column, the manager's comments field. Every saveable
    surface — the four comment maps, the manager's rating and overall
    comment (the comment being the gated pair member, matching the rule
    that a rating cannot be left without its words), and the goal sheet's
    positional words (rule 1: saveable while the review is open; the
    employee may still move the rows until the Submit) — sends through one
    Save comments action at the page's end, in the record's own order, so a
    refusal deep in the list never blocks the work in front of it. The
    Submit review action closes the manager's evaluation for good once the
    rating and overall comment are saved; a submitted review renders its
    words read-only under a "Review done." line. The employee's overall
    rating stays read-only; the reportee's attachments ride the same wire. */
export function ManagerSubmissionView({
  data,
  busy,
  onBack,
  onSchedule,
  onSave,
  onSubmit,
  documents,
  docsLoading,
  docsBusy,
  docsError,
  onDownload,
  summary,
  summaryLoading,
  summaryError,
  summaryOpen,
  onToggleSummary,
  consolidated,
  consolidatedLoading,
  consolidatedError,
  onRequestConsolidated,
}: ManagerSubmissionViewProps) {
  const [comments, setComments] = useState<Record<AssessmentQuestionId, string>>({
    contribution: data.managerComments.contribution,
    strengths: data.managerComments.strengths,
    development: data.managerComments.development,
    support: data.managerComments.support,
  })
  const [commentsDirty, setCommentsDirty] = useState(false)
  const [overall, setOverall] = useState(data.managerOverallComments)
  const [rating, setRating] = useState<number | null>(data.managerRating)
  const [ratingDirty, setRatingDirty] = useState(false)

  /** The goal sheet's words, held per row id; the save sends them
      positionally — one entry per stored row, blanks allowed. */
  const [commitmentComments, setCommitmentComments] = useState<Record<number, string>>(
    () => Object.fromEntries(data.forwardCommitments.map((entry, index) => [index + 1, entry.managerComment ?? ''])),
  )
  const [commitmentsDirty, setCommitmentsDirty] = useState(false)

  const [saveBusy, setSaveBusy] = useState(false)
  const [saveError, setSaveError] = useState<string | null>(null)
  const [saved, setSaved] = useState(false)

  /** The Submit's lifecycle: the arm step asks for the second click, the
      attempt rides to the backend, and a done review renders read-only. */
  const [confirming, setConfirming] = useState(false)
  const [submitBusy, setSubmitBusy] = useState(false)
  const [submitError, setSubmitError] = useState<string | null>(null)
  const reviewDone = data.status === 'manager_evaluation_completed'

  const unsavedChanges = commentsDirty || ratingDirty || commitmentsDirty
  /** The rating travels with its explanation: a chosen number without the
      required comment (or the reverse) stays an unsaved rating, and while it
      does the whole save holds — a save that skipped it would drop the user's
      pick when the page re-mounts on the server's new lastSavedAt. */
  const ratingReadyToSave = rating !== null && overall.trim() !== ''
  const ratingBlocks = ratingDirty && !ratingReadyToSave

  /** The Submit's own gate: the server state already holds the rating and
      its words, and nothing the manager typed is still unsaved — a dirty
      field would either slip past the backend or vanish on the remount. */
  const submitReady =
    !reviewDone &&
    !unsavedChanges &&
    data.managerRating !== null &&
    data.managerOverallComments.trim() !== ''

  const changeComment = (id: AssessmentQuestionId, value: string): void => {
    setComments((current) => ({ ...current, [id]: value }))
    setCommentsDirty(true)
    setSaved(false)
  }

  const changeOverall = (value: string): void => {
    setOverall(value)
    setRatingDirty(true)
    setSaved(false)
  }

  const changeRating = (value: number | null): void => {
    setRating(value)
    setRatingDirty(true)
    setSaved(false)
  }

  const changeCommitment = (id: number, value: string): void => {
    setCommitmentComments((current) => ({ ...current, [id]: value }))
    setCommitmentsDirty(true)
    setSaved(false)
  }

  const saveAll = (): void => {
    void (async () => {
      setSaveBusy(true)
      setSaveError(null)
      try {
        if (commentsDirty) {
          const outcome = await onSave({ managerComments: comments })
          if (!outcome.ok) throw new Error(outcome.detail)
        }
        if (ratingDirty && ratingReadyToSave) {
          const outcome = await onSave({ managerRating: rating, managerOverallComments: overall })
          if (!outcome.ok) throw new Error(outcome.detail)
        }
        if (commitmentsDirty) {
          const outcome = await onSave({
            commitmentComments: data.forwardCommitments.map((_entry, index) => commitmentComments[index + 1] ?? ''),
          })
          if (!outcome.ok) throw new Error(outcome.detail)
        }
        // The page re-mounts on the server's new lastSavedAt, clearing any state.
        setSaved(true)
        setSaveBusy(false)
      } catch (error) {
        setSaveError(error instanceof Error ? error.message : 'Save failed.')
        setSaveBusy(false)
      }
    })()
  }

  /** A fresh keystroke or a remount disarms the confirm step — the words the
      manager just moved must be saved before the review can close. */
  useEffect(() => {
    setConfirming(false)
  }, [unsavedChanges, data])

  const submitReview = (): void => {
    void (async () => {
      setSubmitBusy(true)
      setSubmitError(null)
      try {
        const outcome = await onSubmit?.()
        if (outcome !== undefined && !outcome.ok) throw new Error(outcome.detail)
        // The page re-mounts on the server's answer — the review reads done.
      } catch (error) {
        setSubmitError(error instanceof Error ? error.message : 'Submit failed.')
        setSubmitBusy(false)
      }
    })()
  }

  /** The wire list is positional; the panel's rows want ids, and each
      carries the manager's word read-only except through this view. */
  const commitments: readonly ForwardCommitment[] = data.forwardCommitments.map(
    (commitment, index) => ({ id: index + 1, ...commitment }),
  )

  /** The summary action rides the attachments card (the reader's entry
      point for what the summaries summarize), offered exactly when the
      employee attached documents; the first open fetches them. */
  const hasDocuments = !docsLoading && documents.length > 0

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
      <Card caption="Employee self-evaluation & Manager comments" captionAccent className="manager-questions">
        {REVIEW_QUESTIONS.map((formQuestion) => (
          <ReviewQuestionPanel
            key={formQuestion.id}
            question={{
              ...formQuestion,
              employeeResponse: data.responses[formQuestion.id],
            }}
            readOnly
            responseLabel="Employee comments"
            aside={
              <ManagerCommentsField
                questionId={formQuestion.id}
                value={comments[formQuestion.id]}
                disabled={reviewDone}
                onChange={(value) => changeComment(formQuestion.id, value)}
              />
            }
          />
        ))}
      </Card>
      <Card>
        <OverallRatingPanel
          ratingValues={RATING_VALUES}
          overallRating={(data.overallRating as RatingValue | null) ?? null}
          overallSummary={data.overallSummary}
          readOnly
          managerNote={false}
        />
      </Card>
      <Card caption="Manager rating & overall comments" captionAccent>
        <div className="rating-panel">
          <FormField
            id="manager-rating"
            label="Overall manager rating"
            required
          >
            <div className="rating-row">
              <ReviewScoreSelector
                values={RATING_VALUES}
                value={rating}
                tooltips={RATING_VALUES.map((value) => RATING_TOOLTIPS[value])}
                disabled={reviewDone}
                onChange={(value) => changeRating(value)}
                ariaLabel="Overall manager rating from 5 to 1"
              />
              <RatingScaleInfo />
            </div>
          </FormField>
          <FormField
            id="manager-overall-comments"
            label="Overall manager comments"
            required
          >
            <Textarea
              id="manager-overall-comments"
              value={overall}
              aria-required="true"
              disabled={reviewDone}
              onChange={(event) => changeOverall(event.target.value)}
            />
          </FormField>
        </div>
      </Card>
      <Card caption="Forward commitments for 2027" captionAccent>
        {commitments.length === 0 ? (
          <p className="muted" role="status">
            No forward commitments recorded.
          </p>
        ) : (
          <ForwardCommitmentsPanel
            commitments={commitments.map((commitment) => ({
              ...commitment,
              managerComment: commitmentComments[commitment.id] ?? '',
            }))}
            readOnly
            managerEditable={!reviewDone}
            heading={false}
            onAdd={() => undefined}
            onRemove={() => undefined}
            onManagerChange={changeCommitment}
          />
        )}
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
          actionSlot={
            hasDocuments ? (
              <Button variant="ghost" onClick={onToggleSummary}>
                {summaryOpen ? 'Hide summary' : 'Generate summary'}
              </Button>
            ) : undefined
          }
        />
      ) : null}
      {summaryOpen ? (
        <DocumentSummariesPanel
          summary={summary}
          loading={summaryLoading}
          error={summaryError}
          consolidated={consolidated}
          consolidatedLoading={consolidatedLoading}
          consolidatedError={consolidatedError}
          onRequestConsolidated={onRequestConsolidated}
        />
      ) : null}
      <div className="form-actions">
        {reviewDone ? (
          <p className="muted" role="status">
            Review done.
          </p>
        ) : (
          <>
            {ratingBlocks && !saveError ? (
              <p className="muted" role="status">
                Pick a rating and post the overall comment to save it.
              </p>
            ) : null}
            {saveError !== null ? (
              <p className="field__error" role="alert">
                {saveError}
              </p>
            ) : saved ? (
              <p className="muted" role="status">
                Comments saved.
              </p>
            ) : null}
            {submitError !== null ? (
              <p className="field__error" role="alert">
                {submitError}
              </p>
            ) : null}
            {onSubmit !== undefined && !submitReady ? (
              <p className="muted" role="status">
                Save the rating and overall comment to submit the review.
              </p>
            ) : null}
            <Button
              variant="ghost"
              busy={saveBusy || busy}
              disabled={!unsavedChanges || ratingBlocks}
              onClick={saveAll}
            >
              Save comments
            </Button>
            {onSubmit !== undefined ? (
              <Button
                variant="primary"
                busy={submitBusy || busy}
                disabled={!submitReady}
                onClick={() => (confirming ? submitReview() : setConfirming(true))}
              >
                {confirming ? 'Confirm submit' : 'Submit review'}
              </Button>
            ) : null}
          </>
        )}
      </div>
    </>
  )
}
