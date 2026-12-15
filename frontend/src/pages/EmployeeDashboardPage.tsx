import { useEffect, useRef, useState, type ReactNode } from 'react'
import { useLocation } from 'react-router-dom'
import { HeroHeader } from '../components/organisms/HeroHeader'

import { ReviewQuestionPanel } from '../components/organisms/ReviewQuestionPanel'
import { OverallRatingPanel } from '../components/organisms/OverallRatingPanel'
import { SupportingDocumentsPanel } from '../components/organisms/SupportingDocumentsPanel'
import { ForwardCommitmentsPanel } from '../components/organisms/ForwardCommitmentsPanel'
import { ReviewSignoffPanel } from '../components/organisms/ReviewSignoffPanel'
import { BinaryChoice } from '../components/molecules/BinaryChoice'
import { SubmittedBanner } from '../components/molecules/SubmittedBanner'
import { Button } from '../components/atoms/Button'
import { Skeleton } from '../components/atoms/Skeleton'
import { Card } from '../components/atoms/Card'
import { Modal } from '../components/molecules/Modal'
import {
  SESSION_EXPIRED_CODE,
  fetchSelfEvaluation,
  saveSelfEvaluation,
  submitSelfEvaluation,
} from '../lib/api'
import { holdUnsavedDraft, takeUnsavedDraft } from '../lib/unsavedDraftStore'
import { daysUntilDeadlineUtc, formatInstant } from '../lib/dates'
import { downloadSelfEvaluationPdf } from '../lib/selfEvaluationPdf'
import { useDeadlineClock } from '../hooks/useDeadlineClock'
import {
  commitmentsPayloadFromDraft,
  loadResumeIndices,
  mergeRecordFromApi,
  payloadFromDraft,
  recordFromApi,
  saveResumeIndices,
  type SelfEvaluationRecord,
} from '../lib/selfEvaluationStore'
import { validateSelfEvaluation } from '../lib/selfEvaluationValidation'
import { PRIOR_MANAGER_REVIEW_STEPS, WIZARD_QUESTION_HEADINGS } from '../lib/selfEvaluationContent'
import { useAutoSave } from '../hooks/useAutoSave'
import { useSupportingDocuments } from '../hooks/useSupportingDocuments'
import { useDelaySkeleton } from '../hooks/useDelaySkeleton'
import { useSessionProfile } from '../state/SessionProfileContext'
import { useAuth } from '../state/AuthContext'
import { greetingFor } from '../lib/greeting'
import clockExclamationUrl from '../assets/clock-exclamation.svg'
import type {
  SelfEvaluationApiResult,
  SelfEvaluationPartial,
  SelfEvaluationWire,
  AssessmentQuestionId,
  ForwardCommitment,
  RatingValue,
  SelfEvaluationDraft,
  SelfEvaluationValidation,
} from '../lib/types'

const RATING_VALUES: readonly RatingValue[] = [5, 4, 3, 2, 1]
/** The autosave ceiling, in role since the settle change: the primary save
    trigger is the field's blur (one PATCH per field left), and this pause
    timer is only the worst case — an edit that never leaves its field, e.g.
    typed then the tab was closed without a blur, is still committed. */
const AUTO_SAVE_DELAY_MS = 9000

/** The four numbered review sections of the wizard. */
interface WizardStep {
  key: 'questions' | 'overall' | 'commitments' | 'signoff'
  title: string
}

const STEPS: readonly WizardStep[] = [
  { key: 'questions', title: 'Self-Evaluation' },
  { key: 'overall', title: 'Rating' },
  { key: 'commitments', title: 'Forward Commitments' },
  { key: 'signoff', title: 'Review & Submit' },
]

export function EmployeeDashboardPage() {
  // The manager route shell's gate redirect lands here with one navigation
  // state: why the manager view did not open. Navigation state, not a
  // session flag, so the notice lives exactly one bounce.
  const location = useLocation()
  const state = location.state
  const gateNotice =
    typeof state === 'object' && state !== null && 'managerGateNotice' in state
      ? (state as { managerGateNotice: unknown }).managerGateNotice
      : null
  return (
    <>
      {typeof gateNotice === 'string' ? <ManagerGateNotice text={gateNotice} /> : null}
      <EmployeeDashboardBody />
    </>
  )
}

/** The not-open-yet card the bounced manager reads, in the same visual
    shape as the submission-closed card — clock icon, one heading, one line. */
function ManagerGateNotice({ text }: { text: string }): ReactNode {
  return (
    <div className="hero-page">
      <div className="hero-card brand-frame">
        <div className="hero-card__body">
          <Card>
            <div className="submission-closed" role="status">
              <img
                src={clockExclamationUrl}
                alt=""
                className="submission-closed__icon"
                aria-hidden="true"
              />
              <div>
                <h2 className="submission-closed__title">The manager view is not open yet</h2>
                <p className="submission-closed__copy">{text}</p>
              </div>
            </div>
          </Card>
        </div>
      </div>
    </div>
  )
}

function EmployeeDashboardBody() {
  const now = useDeadlineClock()
  const { session } = useAuth()
  // The minute tick that drives the countdown also rolls the greeting over.
  const greeting = session === null ? null : greetingFor(session.name, now)
  const [record, setRecord] = useState<SelfEvaluationRecord | null>(null)
  const [loadError, setLoadError] = useState<string | null>(null)
  /** Placeholder bands wait 180ms before showing — fast answers never flash. */
  const skeletonVisible = useDelaySkeleton(record === null)
  const [notEligible, setNotEligible] = useState<string | null>(null)
  /** The SSO-verified person the roster does not carry: a welcome card of
      its own — "MyPerformance Hub" — distinct from the recent joiner's. */
  const [notEnrolled, setNotEnrolled] = useState<string | null>(null)
  const [submitting, setSubmitting] = useState(false)
  const [notice, setNotice] = useState<string | null>(null)
  /** Wording and colour travel together: submission refusals read red, draft
      stamps stay the quiet gray. */
  const [noticeKind, setNoticeKind] = useState<'info' | 'error'>('info')
  const setNoticeInfo = (text: string): void => {
    setNotice(text)
    setNoticeKind('info')
  }
  const setNoticeError = (text: string): void => {
    setNotice(text)
    setNoticeKind('error')
  }
  const [validation, setValidation] = useState<SelfEvaluationValidation | null>(null)
  const [confirmingSubmit, setConfirmingSubmit] = useState(false)
  const [submitOutcome, setSubmitOutcome] = useState<'success' | 'failed' | null>(null)
  const [sectionIndex, setSectionIndex] = useState(0)
  const [acknowledged, setAcknowledged] = useState(false)
  /** Submit without the tick flags the acknowledgment itself so the reader
      sees the missing checkbox, not just the words at the button. */
  const [acknowledgeError, setAcknowledgeError] = useState<string | null>(null)
  /** After submission the page shows only the editable goals; Submit swaps
      them for the read-only preview they sign to. */
  const [goalsPreviewOpen, setGoalsPreviewOpen] = useState(false)
  /** Choosing Yes opens the guidance the attachments section hangs on; OK
      hands the reader onward to the upload card. It never gates the
      answer itself — a returning employee goes straight to the panel. */
  const [gateGuideOpen, setGateGuideOpen] = useState(false)
  const lastResumeRef = useRef('')

  // The hook reads the payload through this ref, so its closures stay stable
  // while page state moves; the mirror is one effect behind the state.
  const recordRef = useRef<SelfEvaluationRecord | null>(null)
  useEffect(() => {
    recordRef.current = record
  }, [record])

  const autoSave = useAutoSave({
    delayMs: AUTO_SAVE_DELAY_MS,
    currentPayload: () => {
      const current = recordRef.current
      if (current === null) return {}
      // Post-submit saves may only carry commitments — the server rejects
      // every other member with the freeze envelope.
      return current.submittedAt === null
        ? payloadFromDraft(current.draft)
        : commitmentsPayloadFromDraft(current.draft)
    },
    perform: async (payload: SelfEvaluationPartial): Promise<SelfEvaluationApiResult> => {
      const result = await saveSelfEvaluation(payload)
      // Expiry is about to route the employee to sign-in, unmounting this
      // page and its unsaved edits; hold them so signing back in restores
      // them instead of losing them. Read from the ref — the session may
      // already be gone by the time this answer lands.
      const current = recordRef.current
      if (!result.ok && result.code === SESSION_EXPIRED_CODE && current !== null) {
        holdUnsavedDraft(current.draft.employee.email, {
          baselineSavedAt: current.lastSavedAt,
          payload,
        })
      }
      return result
    },
    onSaved: (result) => {
      const stamp = result.data.lastSavedAt === null ? null : formatInstant(result.data.lastSavedAt)
      setRecord((current) =>
        current === null ? current : mergeRecordFromApi(current, result.data),
      )
      setNoticeInfo(`Draft saved on ${stamp ?? '—'}`)
    },
    onError: (detail) => setNoticeError(`Save failed — ${detail}`),
  })

  /** Supporting attachments are their own server concern — the hook keeps
      them outside the draft record; the panel decides from readOnly whether
      it serves writes at all. */
  const supports = useSupportingDocuments()

  useEffect(() => {
    let cancelled = false
    void fetchSelfEvaluation().then(async (loaded) => {
      if (cancelled) return
      const { result, restoreNotice } = await restoringHeldDraft(loaded)
      if (cancelled) return
      if (result.ok) {
        const initial = recordFromApi(result.data)
        // Resume position is per-employee, keyed by the record's own identity.
        const resume = loadResumeIndices(result.data.employee.email)
        const resumedSection =
          resume.lastStepIndex === null
            ? 0
            : Math.min(Math.max(resume.lastStepIndex, 0), STEPS.length - 1)
        setSectionIndex(resumedSection)
        // The yes/no gate's answer lives on the server record now; only the
        // wizard's step is restored from the browser's per-employee entry.
        setRecord(initial)
        // Returning is when the last-draft stamp matters: a fresh login
        // carries no client-side save history, so the server's is displayed.
        if (restoreNotice !== null) {
          if (restoreNotice.kind === 'error') setNoticeError(restoreNotice.text)
          else setNoticeInfo(restoreNotice.text)
        } else if (initial.submittedAt === null && initial.lastSavedAt !== null) {
          setNoticeInfo(`Draft saved on ${formatInstant(initial.lastSavedAt)}`)
        }
      } else if (result.code === 'not_eligible') {
        // The cycle's joining-date cutoff: the welcome the recent joiner
        // sees at sign-in, in the server's own wording.
        setNotEligible(result.detail)
      } else if (result.code === 'not_enrolled') {
        // SSO-verified but not on the roster: the person is in the app, the
        // cycle just is not theirs — the MyPerformance Hub welcome card.
        setNotEnrolled(result.detail)
      } else {
        setLoadError(result.detail)
      }
    })
    return () => {
      cancelled = true
    }
  }, [])

  /** The wizard's position is a pure view concern: it persists to local
      storage only, never into the record the server keeps. */
  useEffect(() => {
    if (record === null) return
    const indices = { lastStepIndex: sectionIndex }
    const json = JSON.stringify(indices)
    if (json === lastResumeRef.current) return
    lastResumeRef.current = json
    saveResumeIndices(record.draft.employee.email, indices)
  }, [record, sectionIndex])

  /** Every section opens from its own top: a switch never lands mid-form
      with the previous section's scroll position, so the read starts at the
      page start. Smooth unless the user asked the browser for reduced
      motion — the jump lands the same place either way. A refused submit
      jumps sections too, but it owns its own scroll (the flagged field);
      its switch opts out of the trip to the top. */
  const suppressTopScrollRef = useRef(false)
  useEffect(() => {
    if (suppressTopScrollRef.current) {
      suppressTopScrollRef.current = false
      return
    }
    const reduced =
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches
    window.scrollTo({ top: 0, behavior: reduced ? 'auto' : 'smooth' })
  }, [sectionIndex])

  /** The layout's brand bar shows the session chip; it learns the real
      roster row from this page, the only place that loads it. */
  const { setProfile } = useSessionProfile()
  const loadedEmployee = record?.draft.employee ?? null
  useEffect(() => {
    setProfile(loadedEmployee)
  }, [loadedEmployee, setProfile])
  useEffect(() => () => setProfile(null), [setProfile])

  if (notEligible !== null) {
    return (
      <div className="hero-page">
        <HeroHeader greeting={greeting} />
        <div className="hero-card brand-frame">
          <div className="hero-card__body">
            <Card caption="Welcome to Emids" captionAccent className="card--welcome">
              <p>{notEligible}</p>
            </Card>
          </div>
        </div>
      </div>
    )
  }

  if (notEnrolled !== null) {
    return (
      <div className="hero-page">
        <HeroHeader greeting={greeting} />
        <div className="hero-card brand-frame">
          <div className="hero-card__body">
            <Card caption="Welcome to MyPerformance Hub" captionAccent className="card--welcome card--welcome--off-roster">
              <p>{notEnrolled}</p>
            </Card>
          </div>
        </div>
      </div>
    )
  }

  if (loadError !== null) {
    return (
      <div className="hero-page">
        <HeroHeader greeting={greeting} />
        <div className="hero-card brand-frame">
          <div className="hero-card__body">
            <p className="muted">{loadError}</p>
          </div>
        </div>
      </div>
    )
  }

  if (record === null) {
    // The skeleton mirrors the wizard's first screen: section chips, the
    // step's description and counter, the question card, and the actions row.
    return (
      <div className="hero-page">
        <HeroHeader greeting={greeting} />
        <div className="hero-card brand-frame">
          <div className="hero-card__body" role="status">
            <span className="sr-only">Loading your review.</span>
            {skeletonVisible ? (
              <div className="page-stack dashboard-skeleton">
                <div className="skeleton-row">
                  {Array.from({ length: 4 }).map((_, index) => (
                    <Skeleton key={index} height="35.2px" width="120px" />
                  ))}
                </div>
                <Skeleton height="14.4px" width="60%" />
                <Skeleton height="11.2px" width="38%" />
                <div className="card card--padded">
                  <Skeleton height="11.2px" width="32%" />
                  <div className="dashboard-skeleton__question">
                    <Skeleton height="32px" width="38%" />
                    <Skeleton height="140.8px" />
                  </div>
                </div>
                <div className="form-actions" style={{ paddingTop: '4.8px' }}>
                  <Skeleton height="32px" width="104px" />
                  <Skeleton height="32px" width="88px" />
                </div>
              </div>
            ) : null}
          </div>
        </div>
      </div>
    )
  }

  // The server's deadline verdict decides what this page is at all: an open,
  // unsubmitted review past its moment renders the closed state instead of
  // the wizard. An already-submitted review keeps its submitted view — the
  // freeze, and the commitments window, are its own rules.
  if (record.deadlinePassed && record.submittedAt === null) {
    return (
      <div className="hero-page hero-page--closed">
        <HeroHeader greeting={greeting} />
        <div className="hero-card brand-frame">
          <div className="hero-card__body">
            <Card>
              <div className="submission-closed" role="status">
                <img
                  src={clockExclamationUrl}
                  alt=""
                  className="submission-closed__icon"
                  aria-hidden="true"
                />
                <h2 className="submission-closed__title">Submission Closed</h2>
                <p className="submission-closed__copy">
                  The submission period for this review has ended.
                </p>
                <p className="submission-closed__copy submission-closed__copy--muted">
                  You can no longer fill out or submit your review
                </p>
              </div>
            </Card>
          </div>
        </div>
      </div>
    )
  }

  const draft = record.draft
  const answersEditable = record.submittedAt === null
  /** Both submitted views quote the same lock fact: the rows stay editable
      until the manager's review closes — the server's commitmentsEditable
      flag decides, never a client-computed date. */
  const commitmentsEditableNote = (
    <>
      Note: <strong>Forward commitments</strong> stay editable until your manager
      completes their review.
    </>
  )
  const busy = autoSave.saving || submitting
  /** The Update action sends what the sheet holds; it stays idle until some
      commitment's own text left the last answered state — rows the form pads
      for display do not count as news. An accepted Update re-arms the idle
      state: the sent rows become the next answered baseline. */
  const reBaselineCommitments = (): void =>
    setRecord((current) =>
      current === null ? current : { ...current, commitmentsBaseline: current.draft.commitments },
    )
  const commitmentsDirty =
    draft.commitments.length !== record.commitmentsBaseline.length ||
    draft.commitments.some((commitment, index) => {
      const answered = record.commitmentsBaseline[index]
      return (
        answered === undefined ||
        answered.commitment !== commitment.commitment ||
        answered.support !== commitment.support
      )
    })
  const errorFor = (questionId: AssessmentQuestionId): string | null =>
    validation?.fieldErrors.questionErrors[questionId] ?? null

  /** Edits land in local state; the hook decides when they go to the API.
      A fresh edit clears the validation display — the next Submit click
      re-runs the rules. */
  const updateDraft = (mutate: (draft: SelfEvaluationDraft) => SelfEvaluationDraft): void => {
    setRecord((current) =>
      current === null ? current : { ...current, draft: mutate(current.draft) },
    )
    setValidation(null)
    autoSave.requestSave()
  }

  const step = STEPS[Math.min(Math.max(sectionIndex, 0), STEPS.length - 1)]
  if (step === undefined) return null
  const isQuestionsSection = sectionIndex === 0
  const isLastSection = step.key === 'signoff'

  const goToPrevious = (): void => {
    // Navigation is a boundary: whatever field was open behind the click is
    // committed here as well — settle is a no-op when blur already saved.
    autoSave.settle()
    setSectionIndex((index) => Math.max(0, index - 1))
  }

  const goToNext = (): void => {
    // Navigation is free; only Submit runs the validation rules. The field
    // behind the click is committed on the way out (see goToPrevious).
    autoSave.settle()
    setSectionIndex((index) => Math.min(STEPS.length - 1, index + 1))
  }

  const goToSection = (index: number): void => {
    // The steps-nav chips jump sections directly; commit the open field.
    autoSave.settle()
    setSectionIndex(Math.min(Math.max(index, 0), STEPS.length - 1))
  }

  const showPrevious = !isQuestionsSection
  const showNext = !isLastSection

  /** Send the reader to the first unanswered mandatory item, so the "Mandatory
      field" errors written by openPreview/submit are where the eyes are. The
      questions sit one above another now, so the flagged errors are already
      in view once the Self-Evaluation section is active. */
  /** The rules take the attachment count beside the draft: a Yes on the
      gate makes its document a mandatory field, and the count is the
      attachments hook's fact, not the record's. */
  const runValidation = (): SelfEvaluationValidation =>
    validateSelfEvaluation(draft, draft.priorManagerReview === true ? supports.documents.length : null)

  const jumpToFirstInvalid = (outcome: SelfEvaluationValidation): void => {
    if (draft.questions.some((question) => outcome.fieldErrors.questionErrors[question.id] !== undefined)) {
      suppressTopScrollRef.current = true
      setSectionIndex(0)
    } else if (
      outcome.fieldErrors.overallRating !== null ||
      outcome.fieldErrors.overallSummary !== null ||
      outcome.fieldErrors.priorManagerReview !== null ||
      outcome.fieldErrors.priorManagerDocs !== null
    ) {
      suppressTopScrollRef.current = true
      setSectionIndex(1)
    }
    // Section first, then the flag itself, one frame after the section-top
    // effect had its chance: the first flag in reading order is the missing
    // field, and the reader lands on it — never back at the page top.
    requestAnimationFrame(() =>
      requestAnimationFrame(() => {
        document.querySelector('.field__error')?.scrollIntoView({ behavior: 'smooth', block: 'center' })
      }),
    )
  }

  /** Submitting starts from the sign-off step: the form must be
      mandatory-complete and the acknowledgment ticked before the confirm
      dialog opens. */
  const requestSubmit = (): void => {
    if (answersEditable) {
      const outcome = runValidation()
      if (!outcome.isValid) {
        setValidation(outcome)
        jumpToFirstInvalid(outcome)
        setAcknowledgeError(null)
        // The refused words never reach the button strip: the red flags on the
        // fields themselves carry the whole message.
        setNotice(null)
        return
      }
      if (!acknowledged) {
        setAcknowledgeError(ACKNOWLEDGMENT_NOTICE)
        // The flagged checkbox lives on the sign-off step: make sure the
        // reader is standing on it, then bring it into its view — the same
        // owns-its-scroll contract as the missing-field jumps above.
        suppressTopScrollRef.current = true
        setSectionIndex(STEPS.length - 1)
        requestAnimationFrame(() =>
          requestAnimationFrame(() => {
            document
              .querySelector('.review-summary__ack--error')
              ?.scrollIntoView({ behavior: 'smooth', block: 'center' })
          }),
        )
        setNotice(null)
        return
      }
    }
    setValidation(null)
    setConfirmingSubmit(true)
  }

  /** Save immediately, then submit — an un-flushed draft would submit
      incomplete even though the form looks complete locally. A preamble save
      that fails stops the submission: the server never saw the draft, so its
      verdict on what "complete" means would read a stale record. */
  const submit = (): void => {
    const outcome = runValidation()
    setValidation(outcome)
    if (!outcome.isValid) {
      jumpToFirstInvalid(outcome)
      // Same rule as requestSubmit: the field flags carry the message; the
      // button strip keeps its stamps.
      setNotice(null)
      return
    }
    setSubmitting(true)
    void autoSave
      .flush()
      .then((saveOutcome) => {
        if (saveOutcome !== null && !saveOutcome.ok) {
          // The preamble save failed: the server never saw the draft, so the
          // submission must not fire. onError already surfaced the save's
          // own detail; the popup states the submission never completed.
          setSubmitOutcome('failed')
          return null
        }
        return submitSelfEvaluation()
      })
      .then((result) => {
        if (result === null) return
        if (result.ok) {
          setRecord(mergeRecordFromApi(recordRef.current ?? record, result.data))
          setNoticeInfo('Submitted successfully.')
          setSubmitOutcome('success')
        } else {
          setNoticeError(result.detail)
          setSubmitOutcome('failed')
        }
      })
      .finally(() => setSubmitting(false))
  }

  /** The counter tops out at 4 — the questions, the overall rating, the
      commitments section, and the submitted truth as the fourth rung. The
      Forward Commitments chip only ticks once the employee typed something
      in a commitment cell — an untouched sheet shows just 3 — and the
      server's submitted truth counts as done by definition. The Sign-off
      row itself stays its own line. */
  const questionsDone = draft.questions.every((q) => q.employeeResponse.trim() !== '')
  /** The gate's tick reads its whole rule: a Yes is only done with its
      mandatory document attached (the same rule Submit enforces); a No stands
      alone. While the attachments read is still loading the tick withholds. */
  const priorManagerGateDone =
    draft.priorManagerReview === false ||
    (draft.priorManagerReview === true && supports.loading === false && supports.documents.length > 0)
  const overallDone =
    draft.overallRating !== null &&
    draft.overallSummary.trim() !== '' &&
    draft.priorManagerReview !== null &&
    priorManagerGateDone
  const commitmentStarted = draft.commitments.some(
    (row) => row.commitment.trim() !== '' || row.support.trim() !== '',
  )
  /** The nav's tick means the section is actually filled out, not merely
      visited — except past submission: the signed review is complete as a
      whole, so every chip ticks from the record (a submitted form can carry
      no unfinished section, even one whose live facts can't be re-derived). */
  const stepDone: readonly boolean[] =
    record.submittedAt !== null
      ? [true, true, true, true]
      : [questionsDone, overallDone, commitmentStarted, false]

  // Banner only while the form is both open and unsubmitted — a submitted
  // review has nothing left to close.
  const deadline =
    record.submittedAt === null ? { daysRemaining: daysUntilDeadlineUtc(record.submissionDeadline, now) } : null
  return (
    <div className="hero-page">
      <HeroHeader
        greeting={greeting}
        deadline={deadline}
        submitted={record.submittedAt !== null}
        submittedAt={record.submittedAt}
      />
      <div className="hero-card brand-frame">
        <div className="hero-card__body">
          {/* The boundary save: React's onBlur is delegated focusout, so one
              handler here catches every field, chip and nav button inside the
              wizard. settle() is a no-op when no edit is pending, which is
              what keeps tabbing through untouched fields free. */}
          <div className="page-stack" onBlur={autoSave.settle}>
            {answersEditable ? (
              <>
                <p className="mandatory-note">Fields marked with <span className="req">*</span> are mandatory.</p>
                <nav className="steps-nav" aria-label="Review sections">
              {STEPS.map((stepEntry, index) => {
                const classes = [
                  'steps-nav__step',
                  index === sectionIndex ? 'is-active' : '',
                  stepDone[index] ? 'is-done' : '',
                ]
                  .filter(Boolean)
                  .join(' ')
                return (
                  <button
                    key={stepEntry.key}
                    type="button"
                    className={classes}
                    aria-current={index === sectionIndex ? 'step' : undefined}
                    onClick={() => goToSection(index)}
                  >
                    <span className="steps-nav__num" aria-hidden="true">
                      {stepDone[index] ? '✓' : index + 1}
                    </span>
                    <span className="steps-nav__label">{stepEntry.title}</span>
                  </button>
                )
              })}
            </nav>
            {isQuestionsSection ? (
              <div className="question-stack">
                {draft.questions.map((question) => (
                  <ReviewQuestionPanel
                    key={question.id}
                    question={question}
                    heading={WIZARD_QUESTION_HEADINGS[question.id]}
                    readOnly={!answersEditable}
                    error={errorFor(question.id)}
                    onResponseChange={(questionId, value) =>
                      updateDraft((current) => updateQuestion(current, questionId, value))
                    }
                  />
                ))}
              </div>
            ) : null}
            {step.key === 'overall' ? (
              <>
                <OverallRatingPanel
                  ratingValues={RATING_VALUES}
                  overallRating={draft.overallRating}
                  overallSummary={draft.overallSummary}
                  readOnly={!answersEditable}
                  ratingError={validation?.fieldErrors.overallRating ?? null}
                  summaryError={validation?.fieldErrors.overallSummary ?? null}
                  onRatingSelect={(rating) => updateDraft((current) => ({ ...current, overallRating: rating }))}
                  onSummaryChange={(summary) => updateDraft((current) => ({ ...current, overallSummary: summary }))}
                />
                <BinaryChoice
                  question="Did you work under any manager other than your current manager during the period from Jan. 1, 2026 to Dec. 31, 2026?"
                  value={draft.priorManagerReview}
                  disabled={!answersEditable}
                  error={validation?.fieldErrors.priorManagerReview ?? null}
                  onChange={(value) => {
                    updateDraft((current) => ({ ...current, priorManagerReview: value }))
                    if (value) setGateGuideOpen(true)
                  }}
                />
                {draft.priorManagerReview !== null ? (
                  <SupportingDocumentsPanel
                    purpose={draft.priorManagerReview ? 'prior-manager' : 'additional-evidence'}
                    documents={supports.documents}
                    loading={supports.loading}
                    busy={supports.busy}
                    actionError={supports.actionError}
                    submitError={validation?.fieldErrors.priorManagerDocs ?? null}
                    readOnly={!answersEditable}
                    onUpload={supports.handleUpload}
                    onDelete={supports.handleDelete}
                    onDownload={supports.handleDownload}
                  />
                ) : null}
              </>
            ) : null}
            {step.key === 'commitments' ? (
              <ForwardCommitmentsPanel
                commitments={draft.commitments}
                readOnly={!record.commitmentsEditable}
                onCommitmentChange={(id, field, value) =>
                  updateDraft((current) => updateCommitment(current, id, field, value))
                }
                onAdd={() => updateDraft(addCommitment)}
                onRemove={(id) => updateDraft((current) => removeCommitment(current, id))}
              />
            ) : null}
            {step.key === 'signoff' ? (
              <ReviewSignoffPanel
                draft={draft}
                signedAt={record.employeeSignedAt}
                readOnly={!answersEditable}
                acknowledged={acknowledged}
                documents={supports.documents}
                error={acknowledgeError}
                onAcknowledgeChange={(value) => {
                  setAcknowledged(value)
                  if (value) setAcknowledgeError(null)
                }}
              />
            ) : null}
            <div className="form-actions wizard-actions form-actions--split">
              <div>
                {showPrevious ? (
                  <Button variant="ghost" className="btn--back" onClick={goToPrevious}>
                    ← Back
                  </Button>
                ) : null}
              </div>
              <div>
                {/* The save word belongs on every step: auto saves report
                    their time, and the login screen shows the last stamp. */}
                <SaveNotice notice={notice} kind={noticeKind} />
                {answersEditable ? (
                  <Button variant="link" busy={busy} onClick={() => void autoSave.flush()}>
                    Save draft
                  </Button>
                ) : null}
                {!answersEditable && record.commitmentsEditable && step.key === 'commitments' ? (
                  <Button variant="link" busy={busy} onClick={() => void autoSave.flush()}>
                    Save draft
                  </Button>
                ) : null}
                {showNext ? (
                  <Button className="btn--sentence" onClick={goToNext}>
                    Next →
                  </Button>
                ) : null}
                {isLastSection && answersEditable ? (
                  <Button className="btn--sentence" busy={busy} onClick={requestSubmit}>
                    Submit my review
                  </Button>
                ) : null}
                {isLastSection && !answersEditable ? (
                  <Button className="btn--sentence" onClick={() =>
                    downloadSelfEvaluationPdf(
                      draft,
                      'Self Evaluation',
                    )
                  }>
                    Download
                  </Button>
                ) : null}
              </div>
            </div>
              </>
            ) : (
              <>
                {record.commitmentsEditable ? (
                  goalsPreviewOpen ? (
                    <>
                      <SubmittedBanner
                        heading="Forward commitments updated successfully."
                        note={commitmentsEditableNote}
                        onDownload={() => downloadSelfEvaluationPdf(draft, 'Self Evaluation')}
                      />
                      <div className="form-actions wizard-actions form-actions--split">
                        <div>
                          <Button variant="ghost" className="btn--back" onClick={() => setGoalsPreviewOpen(false)}>
                            ← Back
                          </Button>
                        </div>
                      </div>
                    </>
                  ) : (
                    <>
                      <SubmittedBanner
                        heading="Self-evaluation submitted successfully."
                        note={commitmentsEditableNote}
                        onDownload={() => downloadSelfEvaluationPdf(draft, 'Self Evaluation')}
                      />
                      <ForwardCommitmentsPanel
                        commitments={draft.commitments}
                        readOnly={false}
                        onCommitmentChange={(id, field, value) =>
                          updateDraft((current) => updateCommitment(current, id, field, value))
                        }
                        onAdd={() => updateDraft(addCommitment)}
                        onRemove={(id) => updateDraft((current) => removeCommitment(current, id))}
                      />
                      <div className="form-actions wizard-actions form-actions--split">
                        <div />
                        <div>
                          <SaveNotice notice={notice} kind={noticeKind} />
                          <Button variant="link" busy={busy} onClick={() => void autoSave.flush()}>
                            Save draft
                          </Button>
                          <Button
                            className="btn--sentence commitments-update"
                            busy={busy}
                            disabled={!commitmentsDirty}
                            onClick={() => {
                              void autoSave.flush().then((result) => {
                                if (result === null || result.ok) {
                                  reBaselineCommitments()
                                  setGoalsPreviewOpen(true)
                                }
                              })
                            }}
                          >
                            Update commitments
                          </Button>
                        </div>
                      </div>
                    </>
                  )
                ) : (
                  <>
                    <Card caption="Submitted" captionAccent>
                      <p className="muted">Your self-evaluation was submitted. The form is read-only now.</p>
                    </Card>
                    <ReviewSignoffPanel
                      draft={draft}
                      signedAt={record.employeeSignedAt ?? record.submittedAt}
                      readOnly
                      acknowledged
                      documents={supports.documents}
                    />
                    <div className="form-actions wizard-actions form-actions--split">
                      <div />
                      <div>
                        <SaveNotice notice={notice} kind={noticeKind} />
                        <Button className="btn--sentence" onClick={() =>
                          downloadSelfEvaluationPdf(
                            draft,
                            'Self Evaluation',
                          )
                        }>
                          Download
                        </Button>
                      </div>
                    </div>
                  </>
                )}
              </>
            )}
          </div>
        </div>
      </div>
      <Modal
        open={confirmingSubmit}
        label="Confirm submission"
        onClose={() => setConfirmingSubmit(false)}
      >
        <div className="modal__body">
          <p>
            Once submitted, your self-evaluation can no longer be edited by you. It
            goes to your manager for the review discussion and sign-off.
          </p>
        </div>
        <div className="modal__actions modal__actions--split">
          <Button variant="ghost" onClick={() => setConfirmingSubmit(false)}>
            Cancel
          </Button>
          <Button
            onClick={() => {
              setConfirmingSubmit(false)
              submit()
            }}
          >
            OK
          </Button>
        </div>
      </Modal>
      <Modal
        open={submitOutcome === 'success'}
        label="Submission complete"
        onClose={() => setSubmitOutcome(null)}
      >
        <div className="modal__body">
          <p>Your self-evaluation has been successfully submitted!</p>
          <p className="muted">You can now download your submitted self-evaluation form.</p>
          <p className="muted">
            It has been forwarded to your manager for review, discussion, and sign-off.
          </p>
        </div>
        <div className="modal__actions">
          <Button onClick={() => setSubmitOutcome(null)}>OK</Button>
        </div>
      </Modal>
      <Modal
        open={submitOutcome === 'failed'}
        label="Submission failed"
        onClose={() => setSubmitOutcome(null)}
      >
        <div className="modal__body">
          <p className="modal__error-title">Your self-evaluation was not submitted. Please try again.</p>
          {notice !== null ? (
            <p className="modal__error-detail">{notice}</p>
          ) : null}
        </div>
        <div className="modal__actions">
          <Button onClick={() => setSubmitOutcome(null)}>OK</Button>
        </div>
      </Modal>
      <Modal
        open={gateGuideOpen}
        label="How to attach a prior manager review"
        onClose={() => setGateGuideOpen(false)}
      >
        <div className="modal__body">
          <p>
            If you reported to a manager at any time during the review period of
            Jan.–Dec. 2026, please follow these steps, then click OK to continue.
          </p>
          <ol className="guide-steps">
            {PRIOR_MANAGER_REVIEW_STEPS.map((step) => (
              <li key={step}>{step}</li>
            ))}
          </ol>
        </div>
        <div className="modal__actions">
          <Button onClick={() => setGateGuideOpen(false)}>OK</Button>
        </div>
      </Modal>
    </div>
  )
}

const ACKNOWLEDGMENT_NOTICE = 'Tick the acknowledgment at the bottom of the page before submitting.'

function SaveNotice({
  notice,
  kind = 'info',
}: {
  notice: string | null
  kind?: 'info' | 'error'
}): ReactNode {
  if (notice === null) return null
  return (
    <p
      className={kind === 'error' ? 'save-stamp save-stamp--error' : 'muted save-stamp'}
      role="status"
    >
      {notice}
    </p>
  )
}

function updateQuestion(
  draft: SelfEvaluationDraft,
  id: AssessmentQuestionId,
  response: string,
): SelfEvaluationDraft {
  return {
    ...draft,
    questions: draft.questions.map((question) =>
      question.id === id ? { ...question, employeeResponse: response } : question,
    ),
  }
}

function addCommitment(draft: SelfEvaluationDraft): SelfEvaluationDraft {
  const nextId = draft.commitments.reduce((max, commitment) => Math.max(max, commitment.id), 0) + 1
  return { ...draft, commitments: [...draft.commitments, { id: nextId, commitment: '', support: '' }] }
}

/** Rows past the baseline can go; the remaining guard never empties the list. */
function removeCommitment(draft: SelfEvaluationDraft, id: number): SelfEvaluationDraft {
  const remaining = draft.commitments.filter((commitment) => commitment.id !== id)
  return remaining.length > 0 ? { ...draft, commitments: remaining } : draft
}

function updateCommitment(
  draft: SelfEvaluationDraft,
  id: number,
  field: keyof ForwardCommitment,
  value: string,
): SelfEvaluationDraft {
  return {
    ...draft,
    commitments: draft.commitments.map((commitment) =>
      commitment.id === id ? { ...commitment, [field]: value } : commitment,
    ),
  }
}

interface RestoreNotice {
  kind: 'info' | 'error'
  text: string
}

/** Replays edits held back when the session expired mid-save
    (unsavedDraftStore), once the review loads for the same employee again.
    The draft is only replayed onto the record it was typed against: if the
    server record was saved since, replaying would silently overwrite the
    newer text, so the held draft is dropped and the employee is told. */
async function restoringHeldDraft(
  loaded: SelfEvaluationApiResult,
): Promise<{ result: SelfEvaluationApiResult; restoreNotice: RestoreNotice | null }> {
  if (!loaded.ok) return { result: loaded, restoreNotice: null }
  const held = takeUnsavedDraft(loaded.data.employee.email)
  if (held === null) return { result: loaded, restoreNotice: null }
  if (held.baselineSavedAt !== loaded.data.lastSavedAt) {
    return {
      result: loaded,
      restoreNotice: {
        kind: 'error',
        text: 'Changes made before your session expired were not restored — this review was saved elsewhere since.',
      },
    }
  }
  const replayed = await saveSelfEvaluation(held.payload)
  if (!replayed.ok) {
    return {
      result: loaded,
      restoreNotice: {
        kind: 'error',
        text: `Changes made before your session expired could not be restored — ${replayed.detail}`,
      },
    }
  }
  return { result: replayed, restoreNotice: restoredNotice(replayed.data) }
}

function restoredNotice(data: SelfEvaluationWire): RestoreNotice {
  const stamp = data.lastSavedAt === null ? '—' : formatInstant(data.lastSavedAt)
  return {
    kind: 'info',
    text: `Restored the changes you made before your session expired — draft saved on ${stamp}`,
  }
}
