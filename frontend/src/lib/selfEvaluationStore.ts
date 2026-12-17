/** The employee view's domain layer: wire → record translation, status
    derivation, and the draft → patch payload. All reads and writes are API
    calls on /api/evaluations/me (api.ts); this module holds no storage of its
    own — except the wizard's resume position, which is pure client-side UI
    state and never belongs in the record the server keeps. */

import { BASELINE_COMMITMENTS, REVIEW_QUESTIONS } from './selfEvaluationContent'
import type {
  ForwardCommitment,
  RatingValue,
  ReviewStatus,
  SelfEvaluationDraft,
  SelfEvaluationEmployee,
  SelfEvaluationPartial,
  SelfEvaluationWire,
  TopicResponses,
} from './types'

export interface SelfEvaluationRecord {
  draft: SelfEvaluationDraft
  submittedAt: string | null
  employeeSignedAt: string | null
  submissionDeadline: string
  /** Server-owned "the form is closed" verdict: after this moment the page
      renders the closed state, and saves/refusals come from the server too. */
  deadlinePassed: boolean
  /** Server-owned lock flag: open reviews and post-submit-before-manager-end. */
  commitmentsEditable: boolean
  /** The server's day the submitted review's commitments lock — the date the
      submitted view's note quotes; null when the cycle dates none. */
  goalSubmissionDeadline: string | null
  /** The commitments as last answered to the server: the Update action stays
      idle until the sheet differs from this snapshot. */
  commitmentsBaseline: readonly ForwardCommitment[]
  /** Server-owned last-save stamp for the "Last saved at" display. */
  lastSavedAt: string | null
}

/** Where the wizard resumes on reload; keyed to its own storage entry so the
    API record stays free of view-only fields, and namespaced per signed-in
    email so one account's position never leaks into another's on sign-out. */
export interface ResumeIndices {
  lastStepIndex: number | null
}

const RESUME_STORAGE_KEY = 'performance-review.employee.resume.v1'

function resumeKey(email: string): string {
  return `${RESUME_STORAGE_KEY}:${email.toLowerCase()}`
}

export function loadResumeIndices(email: string): ResumeIndices {
  try {
    const raw = window.localStorage.getItem(resumeKey(email))
    if (raw === null) return { lastStepIndex: null }
    const parsed: unknown = JSON.parse(raw)
    if (typeof parsed !== 'object' || parsed === null) {
      return { lastStepIndex: null }
    }
    const candidate = parsed as Record<string, unknown>
    return {
      lastStepIndex: typeof candidate.lastStepIndex === 'number' ? candidate.lastStepIndex : null,
    }
  } catch {
    return { lastStepIndex: null }
  }
}

export function saveResumeIndices(email: string, indices: ResumeIndices): void {
  try {
    window.localStorage.setItem(resumeKey(email), JSON.stringify(indices))
  } catch {
    // Persistence is a view concern; navigation keeps working without it.
  }
}

export function buildFreshDraft(employee: SelfEvaluationEmployee): SelfEvaluationDraft {
  return {
    employee,
    questions: REVIEW_QUESTIONS.map((question) => ({ ...question, employeeResponse: '' })),
    overallRating: null,
    overallSummary: '',
    priorManagerReview: null,
    commitments: BASELINE_COMMITMENTS.map((commitment) => ({ ...commitment })),
    acknowledged: false,
  }
}

function ratingOf(value: number | null): RatingValue | null {
  return value !== null && value >= 1 && value <= 5 ? (value as RatingValue) : null
}

/** The pre-placeholder baseline rows were saved with the old N/A default
    text; reading it back as empty lets the placeholder stand in again. */
const LEGACY_BASELINE_TEXT = 'N/A (Not Applicable)'

function legacyBlank(cell: string): string {
  return cell.trim() === LEGACY_BASELINE_TEXT ? '' : cell
}

function commitmentsFromApi(
  values: readonly { commitment: string; support: string; managerComment?: string }[],
): readonly ForwardCommitment[] {
  // Positional ids only: the wire list is authoritative and the ids exist so
  // the form's React keys and change handlers can address a row. Rows are
  // padded up to the baseline so the form never shows fewer than the form's
  // three slots.
  const rows: ForwardCommitment[] = values.map((entry, index) => ({
    ...entry,
    commitment: legacyBlank(entry.commitment),
    support: legacyBlank(entry.support),
    managerComment: entry.managerComment ?? '',
    id: index + 1,
  }))
  return rows.concat(BASELINE_COMMITMENTS.slice(Math.min(rows.length, BASELINE_COMMITMENTS.length)))
}

function managerCommentOf(value: string): string | null {
  return value === '' ? null : value
}

/** Workflow-state refresh after a save. The server echo is at most as new as
    the client draft (typing continued during the request), so only the
    server-owned fields — dates, deadline, lock flag — are taken back; the
    local draft keeps every unsaved keystroke instead of being clobbered.
    The commitments baseline does NOT follow the echo: an autosave's echo
    would otherwise re-arm the Update action by matching the mid-typing text
    the request just stored. Only a page load rebuilds the baseline. */
export function mergeRecordFromApi(
  record: SelfEvaluationRecord,
  data: SelfEvaluationWire,
): SelfEvaluationRecord {
  return {
    ...record,
    submittedAt: data.submittedAt,
    employeeSignedAt: data.employeeSignedAt,
    submissionDeadline: data.submissionDeadline,
    deadlinePassed: data.deadlinePassed,
    commitmentsEditable: data.commitmentsEditable,
    goalSubmissionDeadline: data.goalSubmissionDeadline,
  }
}

/** The record is rebuilt from every API answer — GET, PATCH, and POST all
    return the same wire shape, so the page always ends on server truth. */
export function recordFromApi(data: SelfEvaluationWire): SelfEvaluationRecord {
  const draft: SelfEvaluationDraft = {
    ...buildFreshDraft(data.employee),
    questions: REVIEW_QUESTIONS.map((question) => ({
      ...question,
      employeeResponse: data.responses[question.id],
      managerComment: managerCommentOf(data.managerComments[question.id]),
    })),
    overallRating: ratingOf(data.overallRating),
    overallSummary: data.overallSummary,
    priorManagerReview: data.priorManagerReview,
    commitments: commitmentsFromApi(data.forwardCommitments),
    acknowledged: data.employeeSignedAt !== null,
  }
  return {
    draft,
    submittedAt: data.submittedAt,
    employeeSignedAt: data.employeeSignedAt,
    submissionDeadline: data.submissionDeadline,
    deadlinePassed: data.deadlinePassed,
    commitmentsEditable: data.commitmentsEditable,
    goalSubmissionDeadline: data.goalSubmissionDeadline,
    commitmentsBaseline: draft.commitments,
    lastSavedAt: data.lastSavedAt,
  }
}

/** Draft → the presence-shaped patch. While the review is open this sends the
    whole employee-owned subset; after submit the caller reduces it to
    commitments only (the server rejects the frozen members either way). */
export function payloadFromDraft(draft: SelfEvaluationDraft): SelfEvaluationPartial {
  const responses = {} as TopicResponses
  for (const question of draft.questions) {
    responses[question.id] = question.employeeResponse
  }
  return {
    responses,
    // The patch's wire key (backend contract) is selfRating; the GET's is
    // overallRating. Using the GET's key here was silently dropped by the
    // backend — the regression test pins the body's key name.
    selfRating: draft.overallRating,
    overallSummary: draft.overallSummary,
    priorManagerReview: draft.priorManagerReview,
    forwardCommitments: filledCommitmentsOf(draft),
  }
}

/** Blank scratch rows stay out of the wire: the persisted list counts
    against the backend's commitment cap and rows past it are refused. */
function filledCommitmentsOf(draft: SelfEvaluationDraft): { commitment: string; support: string }[] {
  return draft.commitments
    .filter((commitment) => commitment.commitment.trim() !== '' || commitment.support.trim() !== '')
    .map(({ commitment, support }) => ({ commitment, support }))
}

export function commitmentsPayloadFromDraft(draft: SelfEvaluationDraft): SelfEvaluationPartial {
  return {
    forwardCommitments: filledCommitmentsOf(draft),
  }
}

/** Status derives from what the API persisted, so the strip never invents
    review state. The employee's own record cannot see the manager phase — a
    submitted form reads `self_evaluation_completed` and stops there; the
    later lifecycle words are the manager side's business. */
export function deriveReviewStatus(record: SelfEvaluationRecord): ReviewStatus {
  if (record.submittedAt !== null || record.employeeSignedAt !== null) {
    return 'self_evaluation_completed'
  }
  const answered = record.draft.questions.some((question) => question.employeeResponse !== '')
  return answered ? 'self_evaluation_in_progress' : 'not_started'
}

/** The stored lifecycle words as the board's vocabulary mirrors them; keyed
    by the wire word, verbatim — lib/reviewStatusStore owns the same
    vocabulary's workflow order and filter nouns. All six entries render;
    only the dead in_manager_review folds through reviewStatusDisplayWord
    before this map is read. */
export const REVIEW_STATUS_LABELS: Record<ReviewStatus, string> = {
  not_started: 'Self-evaluation not started',
  self_evaluation_in_progress: 'Self-evaluation in progress',
  self_evaluation_completed: 'Self-evaluation completed',
  in_manager_review: 'In manager review',
  manager_evaluation_in_progress: 'Manager evaluation in progress',
  manager_evaluation_completed: 'Manager evaluation completed',
}

/** The pill's display word: only the dead `in_manager_review` folds onto
    self_evaluation_completed (nothing ever stores it) — the manager-phase
    words the workflow actually moves through render as themselves, so the
    board's pill reads Manager evaluation in progress / completed the way
    the pie already charts them. The wire word itself never collapses:
    rows, exports, and the lib layer parse and ship the stored word. */
export const REVIEW_STATUS_DISPLAY_WORD: Record<ReviewStatus, ReviewStatus> = {
  not_started: 'not_started',
  self_evaluation_in_progress: 'self_evaluation_in_progress',
  self_evaluation_completed: 'self_evaluation_completed',
  in_manager_review: 'self_evaluation_completed',
  manager_evaluation_in_progress: 'manager_evaluation_in_progress',
  manager_evaluation_completed: 'manager_evaluation_completed',
}

export function reviewStatusDisplayWord(status: ReviewStatus): ReviewStatus {
  return REVIEW_STATUS_DISPLAY_WORD[status]
}

/** Fixed pill vocabulary only (ui.md §4.1): approved / pending / cancelled wash+text pairs.
    The tone follows the display word, not the stored one: the never-opened
    word wears cancelled; both completed words wear approved (the manager
    phase never un-submits the employee's half); the still-open words wear
    pending. */
export type ReviewStatusTone = 'approved' | 'pending' | 'cancelled'

export function reviewStatusTone(status: ReviewStatus): ReviewStatusTone {
  const word = reviewStatusDisplayWord(status)
  if (word === 'not_started') return 'cancelled'
  if (word === 'self_evaluation_completed' || word === 'manager_evaluation_completed') {
    return 'approved'
  }
  return 'pending'
}
