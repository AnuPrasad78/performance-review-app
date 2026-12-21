import { useEffect, useRef, useState } from 'react'
import { Button } from '../atoms/Button'
import { Card } from '../atoms/Card'
import { FormField } from '../molecules/FormField'
import { RatingScaleInfo, RATING_TOOLTIPS } from '../molecules/RatingScaleInfo'
import { ManagerCommentsField } from '../molecules/ManagerCommentsField'
import { ReviewQuestionPanel } from './ReviewQuestionPanel'
import { ReviewScoreSelector } from '../molecules/ReviewScoreSelector'
import { Textarea } from '../atoms/Textarea'
import { AUTO_SAVE_DELAY_MS, useAutoSave } from '../../hooks/useAutoSave'
import { formatInstant } from '../../lib/dates'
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
  SupportingDocumentPreviewResult,
} from '../../lib/types'

/** Same five-point scale the wizard uses, top first. */
const RATING_VALUES: readonly RatingValue[] = [5, 4, 3, 2, 1]

/** How long the checked "Saved" rests on the label rows before it fades —
    matched to the chip's pop 0.25s + rest 1.6s + fade 0.6s CSS clock. */
const SAVED_CHIP_MS = 2200

export interface ManagerSubmissionViewProps {
  data: SelfEvaluationWire
  busy: boolean
  onBack: () => void
  onSchedule: (employeeId: string) => void
  onSave: (patch: ManagerCommentsPartial) => Promise<{ ok: true } | { ok: false; detail: string }>
  /** The manager's Submit — closes the review for good once the rating and
      overall comment are saved. Offered on both the team review and the
      delegated one; absent where no endpoint exists. */
  onSubmit?: () => Promise<{ ok: true } | { ok: false; detail: string }>
  /** The reportee's attached documents, fetched beside the review — the
      same read-only panel the employee's submitted form renders. */
  documents: readonly SupportingDocument[]
  docsLoading: boolean
  docsBusy: boolean
  docsError: string | null
  onDownload: (document: SupportingDocument) => void
  /** The attachments' in-place preview: the page fetches the bytes (or the
      email family's parsed fields), the panel opens its own reader over
      them. */
  onPreview?: (document: SupportingDocument) => Promise<SupportingDocumentPreviewResult>
  /** The on-demand AI summaries for the attached documents, fetched when the
      review opens and shown in the always-present card below it; nothing is
      persisted. */
  summary: EvaluationDocumentSummary | null
  summaryLoading: boolean
  summaryError: string | null
  /** The consolidated summary over the individual ones — generated with
      them (two or more summaries reduce into it) and led by the card. */
  consolidated: string | null
  consolidatedError: string | null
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
  onPreview,
  summary,
  summaryLoading,
  summaryError,
  consolidated,
  consolidatedError,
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
  const [promotion, setPromotion] = useState<'YES' | 'NO' | null>(
    data.promotionRecommendation ?? null,
  )
  const [justification, setJustification] = useState(data.promotionJustification ?? '')
  const [promotionDirty, setPromotionDirty] = useState(false)

  /** The goal sheet's words, held per row id; the save sends them
      positionally — one entry per stored row, blanks allowed. */
  const [commitmentComments, setCommitmentComments] = useState<Record<number, string>>(
    () => Object.fromEntries(data.forwardCommitments.map((entry, index) => [index + 1, entry.managerComment ?? ''])),
  )
  const [commitmentsDirty, setCommitmentsDirty] = useState(false)

  const [saveBusy, setSaveBusy] = useState(false)
  const [saveError, setSaveError] = useState<string | null>(null)
  const [saved, setSaved] = useState(false)
  /** The comment boxes' save acknowledgement: the question ids this save
      carries, shown on their label rows while the patch travels and for
      the brief moment the checked "Saved" rests before fading. */
  const [commentChip, setCommentChip] = useState<{
    phase: 'saving' | 'saved'
    ids: readonly AssessmentQuestionId[]
  } | null>(null)
  const pendingCommentIds = useRef<ReadonlySet<AssessmentQuestionId>>(new Set())
  const chipClearTimer = useRef<number | null>(null)

  /** The Submit's lifecycle: the attempt rides to the backend (a stray
      click is cheap to fix — the review stays editable until the window
      closes), and a done review renders read-only. */
  const [submitBusy, setSubmitBusy] = useState(false)
  const [submitError, setSubmitError] = useState<string | null>(null)
  /** The red "what's missing" line only speaks after the manager asked — a
      Submit review click. Any edit re-arms the form and hides it again. */
  const [submitAttempted, setSubmitAttempted] = useState(false)
  /** A submitted review hides its Submit button until the manager touches
      the form again — the window stays open for edits, but until something
      changes the button has nothing to do. */
  const [suppressSubmit, setSuppressSubmit] = useState(
    data.status === 'manager_evaluation_completed',
  )
  /** A submitted review stays editable until the manager window closes —
      the server's window flag says whether this one still can be. */
  const reviewDone =
    data.status === 'manager_evaluation_completed' && (data.managerWindowOpen ?? false) === false

  const unsavedChanges = commentsDirty || ratingDirty || commitmentsDirty || promotionDirty
  /** The rating travels with its explanation: a chosen number without the
      required comment (or the reverse) stays an unsaved rating, and while it
      does the whole save holds — a save that skipped it would drop the user's
      pick when the page re-mounts on the server's new lastSavedAt. */
  const ratingReadyToSave = rating !== null && overall.trim() !== ''
  const ratingBlocks = ratingDirty && !ratingReadyToSave

  /** The Submit's own gate: the server state already holds the rating and
      its words, the promotion verdict is answered (justified on a YES), and
      nothing the manager typed is still unsaved — a dirty field would either
      slip past the backend or vanish on the remount. */
  /** The mandatory slots still missing, read from the manager's own edits —
      the submit line names them in red instead of a vague nudge, in the
      page's own order (the four questions first, then the rating panel). */
  const missingForSubmit: readonly string[] = reviewDone
    ? []
    : [
        ...(comments.contribution.trim() === ''
          ? ['manager comments on the contributions question']
          : []),
        ...(comments.strengths.trim() === '' ? ['manager comments on the strengths question'] : []),
        ...(comments.development.trim() === ''
          ? ['manager comments on the development question']
          : []),
        ...(comments.support.trim() === '' ? ['manager comments on the support question'] : []),
        ...(rating === null ? ['overall manager rating'] : []),
        ...(overall.trim() === '' ? ['overall manager comments'] : []),
        ...(promotion === null ? ['promotion recommendation'] : []),
        ...(promotion === 'YES' && justification.trim() === '' ? ['promotion justification'] : []),
      ]

  /** Where each missing slot lives, so Submit walks the manager to the field
      instead of just refusing. */
  const MISSING_SELECTORS: Record<string, string> = {
    'manager comments on the contributions question': '#manager-comment-contribution',
    'manager comments on the strengths question': '#manager-comment-strengths',
    'manager comments on the development question': '#manager-comment-development',
    'manager comments on the support question': '#manager-comment-support',
    'overall manager rating': '.rating-row',
    'overall manager comments': '#manager-overall-comments',
    'promotion recommendation': '[aria-label="Promotion recommendation"]',
    'promotion justification': '#promotion-justification',
  }

  const requestSubmit = async (): Promise<void> => {
    // The click never loses the manager's words: the pending autosave drains
    // first (a half-picked rating keeps its pick and walks to the comment
    // that completes it instead of saving the dangling pair).
    if (unsavedChanges && !ratingBlocks) {
      await autoSave.flush()
    }
    const firstMissing = missingForSubmit[0]
    if (firstMissing !== undefined) {
      setSubmitAttempted(true)
      const selector = MISSING_SELECTORS[firstMissing]
      const target = selector !== undefined ? document.querySelector(selector) : null
      target?.scrollIntoView({ behavior: 'smooth', block: 'center' })
      if (target instanceof HTMLElement) target.focus({ preventScroll: true })
      return
    }
    await submitReview()
  }

  const changeComment = (id: AssessmentQuestionId, value: string): void => {
    setComments((current) => ({ ...current, [id]: value }))
    setCommentsDirty(true)
    setSaved(false)
    setSuppressSubmit(false)
    // A fresh edit while the "Saved" chip still rests cancels it — the next
    // save owns the label row again.
    setCommentChip((current) =>
      current?.phase === 'saving'
        ? current.ids.includes(id)
          ? current
          : { phase: 'saving', ids: [...current.ids, id] }
        : null,
    )
    pendingCommentIds.current = new Set(pendingCommentIds.current).add(id)
    autoSave.requestSave()
  }

  const changeOverall = (value: string): void => {
    setOverall(value)
    setRatingDirty(true)
    setSaved(false)
    setSuppressSubmit(false)
    autoSave.requestSave()
  }

  const changeRating = (value: number | null): void => {
    setRating(value)
    setRatingDirty(true)
    setSaved(false)
    setSuppressSubmit(false)
    autoSave.requestSave()
  }

  const changeCommitment = (id: number, value: string): void => {
    setCommitmentComments((current) => ({ ...current, [id]: value }))
    setCommitmentsDirty(true)
    setSaved(false)
    setSuppressSubmit(false)
    autoSave.requestSave()
  }

  const changePromotion = (answer: 'YES' | 'NO' | null): void => {
    setPromotion(answer)
    setPromotionDirty(true)
    setSaved(false)
    setSuppressSubmit(false)
    autoSave.requestSave()
  }

  const changeJustification = (value: string): void => {
    setJustification(value)
    setPromotionDirty(true)
    setSaved(false)
    setSuppressSubmit(false)
    autoSave.requestSave()
  }

  /** The one save action at the page end: every dirty group rides its own
      patch in save order — a group's dirty flag clears only when its patch
      actually left (an incomplete rating pair stays dirty for the next
      save). Answers true when every due patch reached the server. */
  const persist = async (): Promise<boolean> => {
    setSaveBusy(true)
    setSaveError(null)
    try {
      if (commentsDirty) {
        const ids = [...pendingCommentIds.current]
        if (ids.length > 0) setCommentChip({ phase: 'saving', ids })
        const outcome = await onSave({ managerComments: comments })
        if (!outcome.ok) {
          setCommentChip(null)
          throw new Error(outcome.detail)
        }
        pendingCommentIds.current = new Set()
        setCommentsDirty(false)
        if (ids.length > 0) {
          setCommentChip({ phase: 'saved', ids })
          if (chipClearTimer.current !== null) clearTimeout(chipClearTimer.current)
          chipClearTimer.current = window.setTimeout(() => {
            setCommentChip(null)
            chipClearTimer.current = null
          }, SAVED_CHIP_MS)
        }
      }
      if (ratingDirty && ratingReadyToSave) {
        const outcome = await onSave({ managerRating: rating, managerOverallComments: overall })
        if (!outcome.ok) throw new Error(outcome.detail)
        setRatingDirty(false)
      }
      if (commitmentsDirty) {
        const outcome = await onSave({
          commitmentComments: data.forwardCommitments.map((_entry, index) => commitmentComments[index + 1] ?? ''),
        })
        if (!outcome.ok) throw new Error(outcome.detail)
        setCommitmentsDirty(false)
      }
      if (promotionDirty) {
        const outcome = await onSave({
          promotionRecommendation: promotion ?? undefined,
          promotionJustification: justification,
        })
        if (!outcome.ok) throw new Error(outcome.detail)
        setPromotionDirty(false)
      }
      setSaved(true)
      setSaveBusy(false)
      return true
    } catch (error) {
      setSaveError(error instanceof Error ? error.message : 'Save failed.')
      setCommentChip(null)
      setSaveBusy(false)
      return false
    }
  }

  /** A fresh keystroke hides the red missing-slots line — the words the
      manager just moved must be saved before the review can close, and the
      next Submit click re-judges. */
  useEffect(() => {
    setSubmitAttempted(false)
  }, [unsavedChanges, data])

  // The fade timer never outlives the review it belongs to.
  useEffect(
    () => () => {
      if (chipClearTimer.current !== null) clearTimeout(chipClearTimer.current)
    },
    [],
  )

  /** Pausing auto-save, the employee form's shape: every edit arms the
      pause window, a field blur drains it sooner, and persist's own group
      rules decide what a drain sends — the dirty flag survives a skipped
      group so the next save retries it. */
  const autoSave = useAutoSave<null, { ok: true } | { ok: false; detail: string }>({
    delayMs: AUTO_SAVE_DELAY_MS,
    currentPayload: () => null,
    perform: async () => {
      const ok = await persist()
      return ok ? { ok: true } : { ok: false, detail: 'Save failed.' }
    },
    onSaved: () => undefined,
    onError: () => undefined,
  })

  const submitReview = (): void => {
    void (async () => {
      setSubmitBusy(true)
      setSubmitError(null)
      try {
        const outcome = await onSubmit?.()
        if (outcome !== undefined && !outcome.ok) throw new Error(outcome.detail)
        // The parent updates the document from the answer — the review reads
        // done, and the Submit button rests until the form changes again.
        setSuppressSubmit(true)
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

  /** The edit trail's newest entry — "last edited by X at Y" — and the
      rest of the trail for the expandable history. Absent until a
      manager save has touched the review. */
  const editHistory = data.editHistory ?? []
  const lastEdit = editHistory[0] ?? null

  return (
    <div className="manager-submission" onBlur={() => autoSave.settle()}>
      <div className="form-actions wizard-actions">
        <Button variant="ghost" onClick={onBack}>
          Back to team
        </Button>
        <Button variant="ghost" onClick={() => onSchedule(data.employee.employeeId)}>
          Schedule meeting
        </Button>
      </div>
      {lastEdit !== null ? (
        <Card caption="Reviewing manager" captionAccent>
          <p className="muted" role="status">
            Last edited by <strong>{lastEdit.name}</strong> at{' '}
            {formatInstant(lastEdit.at)}
            {lastEdit.viaDelegation ? ' (via delegation)' : ''}.
          </p>
          {editHistory.length > 1 ? (
            <details className="edit-history">
              <summary>Edit history ({editHistory.length})</summary>
              <ul className="edit-history__list">
                {editHistory.map((entry, index) => (
                  <li key={`${entry.by}-${entry.at}-${index}`}>
                    {entry.name} — {formatInstant(entry.at)}
                    {entry.viaDelegation ? ' (via delegation)' : ''}
                  </li>
                ))}
              </ul>
            </details>
          ) : null}
        </Card>
      ) : null}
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
                saveState={
                  commentChip !== null && commentChip.ids.includes(formQuestion.id)
                    ? commentChip.phase
                    : null
                }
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
      <Card caption="Promotion recommendation" captionAccent>
        <div className="rating-panel">
          <FormField
            id="promotion-recommendation"
            label={`Would you recommend promoting ${data.employee.name}?`}
            required
          >
            <div className="seg" role="group" aria-label="Promotion recommendation">
              {(
                [
                  { value: 'YES', label: 'Yes' },
                  { value: 'NO', label: 'No' },
                ] as const
              ).map((option) => (
                <button
                  key={option.value}
                  type="button"
                  className={`chip${promotion === option.value ? ' chip--on' : ''}`}
                  aria-pressed={promotion === option.value}
                  disabled={reviewDone}
                  onClick={() => changePromotion(option.value)}
                >
                  {option.label}
                </button>
              ))}
            </div>
          </FormField>
          {promotion === 'YES' ? (
            <FormField id="promotion-justification" label="Justify" required>
              <Textarea
                id="promotion-justification"
                value={justification}
                aria-required="true"
                placeholder="Add the points that support this promotion."
                disabled={reviewDone}
                onChange={(event) => changeJustification(event.target.value)}
              />
            </FormField>
          ) : null}
          {promotion === 'NO' ? (
            <FormField id="promotion-no-reason" label="Reason (optional)">
              <Textarea
                id="promotion-no-reason"
                value={justification}
                placeholder="Add the reason this promotion is not recommended (optional)."
                disabled={reviewDone}
                onChange={(event) => changeJustification(event.target.value)}
              />
            </FormField>
          ) : null}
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
          onPreview={onPreview}
        />
      ) : null}
      {hasDocuments ? (
        <DocumentSummariesPanel
          summary={summary}
          loading={summaryLoading}
          error={summaryError}
          consolidated={consolidated}
          consolidatedError={consolidatedError}
        />
      ) : null}
      <div className="form-actions">
        {reviewDone ? (
          <p className="muted" role="status">
            Review done.
          </p>
        ) : (
          <>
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
            {submitAttempted && missingForSubmit.length > 0 ? (
              <p className="submit-missing" role="alert">
                Complete before submitting: {missingForSubmit.join(', ')}.
              </p>
            ) : null}
            <Button
              variant="ghost"
              busy={saveBusy || busy}
              disabled={!unsavedChanges || ratingBlocks}
              onClick={() => void autoSave.flush()}
            >
              Save comments
            </Button>
            {onSubmit !== undefined && !suppressSubmit ? (
              <Button
                variant="primary"
                busy={submitBusy || busy}
                disabled={reviewDone || submitBusy || busy}
                onClick={() => void requestSubmit()}
              >
                Submit review
              </Button>
            ) : null}
          </>
        )}
      </div>
    </div>
  )
}
