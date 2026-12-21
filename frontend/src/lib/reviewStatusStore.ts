/** The admin review board's shared vocabulary: the entry shape the API feeds,
    the form-status filter nouns, and the distribution counts. Status words
    come from the backend's stored six-word lifecycle (GET /api/evaluations),
    parsed verbatim in lib/api — nothing is fabricated or merged here; the
    backend's statusCounts already covers the whole roster. The board's
    employee-facing display reads five of the six words: `in_manager_review`
    stays legal on the wire but is not offered or charted — it alone folds
    onto self_evaluation_completed for display (lib/selfEvaluationStore
    reviewStatusDisplayWord); the manager-phase words render as themselves. */

import type { Employee, ReviewStatus, StatusFilter } from './types'

export type EmployeeReviewStatus = {
  employee: Employee
  status: ReviewStatus
  /** Submissions stamp from evaluations.employee_signed_at; null while open. */
  submittedAt: string | null
}

export type CompletionFilter = StatusFilter

/** The vocabulary's single ordered list — the lifecycle words in workflow
    order, wire form. lib/api parses board rows against it (so it must hold
    the backend's full six), and rosterTotal walks it so no live row is
    uncounted. Display lists derive from it below. */
export const REVIEW_STATUS_WORDS: readonly ReviewStatus[] = [
  'not_started',
  'self_evaluation_in_progress',
  'self_evaluation_completed',
  'in_manager_review',
  'manager_evaluation_in_progress',
  'manager_evaluation_completed',
]

/** The board's pie order: five slices — the employee-facing words plus the
    manager phase charted separately. One slice is not a plain word count:
    the completed slice also holds in_manager_review (the one word the
    display collapse still renders as completed), so the five slices always
    cover the roster while the manager phase stays visible.
    ReviewStatusBoard builds the pie data from it. */
export const BOARD_STATUS_WORDS: readonly ReviewStatus[] = [
  'not_started',
  'self_evaluation_in_progress',
  'self_evaluation_completed',
  'manager_evaluation_in_progress',
  'manager_evaluation_completed',
]

/** The form-status filter's nouns: `all` plus one lifecycle word per choice —
    the stored word *is* the query — except `in_manager_review`, which the
    board doesn't offer while the flow stays employee-facing. The backend
    resolves `self_evaluation_completed` to the whole submitted bucket, so
    the funnel matches what the pills show. Naming mirrors the backend's
    FILTER_STATUS_WORDS (services/self_evaluation). */
export const COMPLETION_FILTERS: readonly { value: CompletionFilter; label: string }[] = [
  { value: 'all', label: 'All' },
  { value: 'not_started', label: 'Self-evaluation not started' },
  { value: 'self_evaluation_in_progress', label: 'Self-evaluation in progress' },
  { value: 'self_evaluation_completed', label: 'Self-evaluation completed' },
  { value: 'manager_evaluation_in_progress', label: 'Manager evaluation in progress' },
  { value: 'manager_evaluation_completed', label: 'Manager evaluation completed' },
]

/** The Notify page's extra status noun: the forms still with the employee
    (not started + in progress) — the backend's `self_evaluation_open`
    bucket, i.e. exactly who a reminder is for. */
export const PENDING_STATUS_FILTER = {
  value: 'self_evaluation_open',
  label: 'Pending (not yet submitted)',
} as const satisfies { value: CompletionFilter; label: string }

/** COMPLETION_FILTERS with the pending bucket after "All" — the Notify
    page's status choices. */
export const NOTIFY_STATUS_FILTERS: readonly { value: CompletionFilter; label: string }[] = [
  ...COMPLETION_FILTERS.slice(0, 1),
  PENDING_STATUS_FILTER,
  ...COMPLETION_FILTERS.slice(1),
]

/** The past-submission side of the flow — the frontend mirror of the
    backend's PAST_SUBMISSION_WORDS, and deliberately NOT a filter noun: the
    boards' download affordances key off it ("a finished review, wherever it
    sits in the manager phase") while the filter stays exact. */
export const PAST_SUBMISSION_STATUSES: readonly ReviewStatus[] = [
  'self_evaluation_completed',
  'in_manager_review',
  'manager_evaluation_in_progress',
  'manager_evaluation_completed',
]

/** Did the row leave the employee's hands? The one predicate the board's
    detail card switches on (download affordance, form-status pair). */
export function isPastSubmission(status: ReviewStatus): boolean {
  return PAST_SUBMISSION_STATUSES.includes(status)
}

/** Employees who submitted their evaluation — every word at or past
    `self_evaluation_completed`, whatever the manager phase did next. The
    board's completed tile counts this: "completed" means the employee
    submitted the form, and what the manager phase is doing afterwards does
    not un-submit the employee's half. */
export function submittedTotal(
  counts: Partial<Record<ReviewStatus, number>>,
): number {
  return PAST_SUBMISSION_STATUSES.reduce((total, word) => total + (counts[word] ?? 0), 0)
}

/** The roster's whole size from the server's whole-roster distribution —
    summing here keeps the board from re-counting rows it only ever sees a
    server slice of. */
export function rosterTotal(counts: Partial<Record<ReviewStatus, number>>): number {
  return REVIEW_STATUS_WORDS.reduce((total, word) => total + (counts[word] ?? 0), 0)
}
