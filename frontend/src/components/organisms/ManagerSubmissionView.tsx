import { useState } from 'react'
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
import { QUESTION_LABELS, REVIEW_QUESTIONS } from '../../lib/selfEvaluationContent'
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
    positional words (rule 1: accepted only after the goal deadline
    closed the sheet) — sends through one Save comments action at the
    page's end, in the record's own order, so a refusal deep in the list
    never blocks the work in front of it. The employee's overall rating
    stays read-only; the reportee's attachments ride the same wire. */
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

  const unsavedChanges = commentsDirty || ratingDirty || commitmentsDirty
  /** The rating travels with its explanation: a chosen number without the
      required comment (or the reverse) stays an unsaved rating, and while it
      does the whole save holds — a save that skipped it would drop the user's
      pick when the page re-mounts on the server's new lastSavedAt. */
  const ratingReadyToSave = rating !== null && overall.trim() !== ''
  const ratingBlocks = ratingDirty && !ratingReadyToSave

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
      <Card>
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
              onChange={(event) => changeOverall(event.target.value)}
            />
          </FormField>
        </div>
      </Card>
      <Card caption="Forward commitments" captionAccent>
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
            managerEditable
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
                {summaryOpen ? 'Hide summary' : 'View summary'}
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
        <Button
          variant="ghost"
          busy={saveBusy || busy}
          disabled={!unsavedChanges || ratingBlocks}
          onClick={saveAll}
        >
          Save comments
        </Button>
      </div>
    </>
  )
}
