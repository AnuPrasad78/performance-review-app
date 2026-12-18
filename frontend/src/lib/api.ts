import type {
  AdminAccessLevel,
  AdminActivityCsvResult,
  AdminActivityEntry,
  AdminActivityResult,
  AdminUserActionResult,
  AdminUserRecord,
  AdminUsersResult,
  CycleSettings,
  CycleSettingsResult,
  EditHistoryEntryWire,
  Employee,
  EmployeeListResult,
  EmployeePatch,
  EmployeePatchResult,
  FormStatus,
  FormStatusResult,
  RosterApplyResult,
  RosterCsvExportResult,
  RosterFacets,
  RosterFacetsResult,
  RosterImportResult,
  RosterQuery,
  ReviewBoardPage,
  ReviewBoardQuery,
  ReviewBoardResult,
  ReviewCountResult,
  ReviewDocumentsResult,
  ReviewStatus,
  ReviewStatusWire,
  ReminderSkip,
  ReminderSkipReason,
  NotifyRemindersResult,
  NotifySummary,
  CancelScheduledResult,
  ReminderRecipientsResult,
  ScheduleRemindersResult,
  ScheduledReminder,
  ScheduledReminderListResult,
  NotifiedEntry,
  NotifiedListResult,
  SelfEvaluationApiResult,
  SelfEvaluationPartial,
  SelfEvaluationWire,
  SessionApiResult,
  SessionWire,
  SupportingDocument,
  SupportingDocumentDeleteResult,
  SupportingDocumentDownloadResult,
  SupportingDocumentListResult,
  SupportingDocumentUploadResult,
  TopicResponses,
} from './types'
import { isIsoDate, isIsoInstant } from './dates'
import { REVIEW_STATUS_WORDS } from './reviewStatusStore'

/** Same-origin /api by default (Vite dev proxy in dev); VITE_API_URL points at
    a direct, absolute API base where the frontend is served separately. */
const API_BASE = import.meta.env.VITE_API_URL !== undefined ? import.meta.env.VITE_API_URL : ''

/** Carries the acting user while the backend runs its stub-identity phase.
    Must match the backend's default stub header (app/core/config.py); with
    SSO enabled the server-side session cookie is what the backend reads,
    which 'include' makes the browser send on every call. */
const STUB_IDENTITY_HEADER = 'X-Stub-User'
const CREDENTIALS: RequestCredentials = 'include'

const UNSUPPORTED_ENV_ERROR = {
  ok: false as const,
  detail: 'The employee data upload is only available where the review API is running.',
  code: 'unsupported_environment',
  rowErrors: [],
}

const ROSTER_TOO_LARGE_AT_PROXY = {
  detail: 'The roster file exceeds the request size limit.',
  code: 'roster_too_large',
}

const REVIEW_UNAVAILABLE = {
  detail: 'Your review is only available where the review API is running.',
  code: 'unsupported_environment',
}

const SUPPORT_UNAVAILABLE = {
  detail: 'Cycle settings are only available where the review API is running.',
  code: 'unsupported_environment',
}

const NETWORK_UNAVAILABLE = {
  detail: 'Could not reach the review API. Check that the backend is running.',
  code: 'network_error',
}

/** Session-scoped identity: set on sign-in / restore, cleared on sign-out. */
let identityEmail: string | null = null

export function setApiIdentity(email: string | null): void {
  identityEmail = email
}

function identityHeaders(): Record<string, string> {
  return identityEmail !== null ? { [STUB_IDENTITY_HEADER]: identityEmail } : {}
}

/** The backend's one "no valid session" answer (app/core/auth.py
    get_current_user): the cookie is missing, expired, or unsigned. Form
    sign-in refusals carry their own codes, so they never read as expiry. */
export const SESSION_EXPIRED_CODE = 'auth_required'

type SessionExpiredListener = () => void
const sessionExpiredListeners = new Set<SessionExpiredListener>()

/** Subscribe to "the server no longer recognises this browser's session";
    returns the unsubscribe. Every call goes through apiFetch, so a page
    never has to recognise expiry itself. */
export function onSessionExpired(listener: SessionExpiredListener): () => void {
  sessionExpiredListeners.add(listener)
  return () => {
    sessionExpiredListeners.delete(listener)
  }
}

async function announceIfSessionExpired(response: Response): Promise<void> {
  if (response.status !== 401) return
  // A clone, so the caller still reads the envelope from the original body.
  const parsed = await envelopeOf(response.clone())
  if (parsed?.code !== SESSION_EXPIRED_CODE) return
  for (const listener of sessionExpiredListeners) listener()
}

interface ApiRequestInit extends Omit<RequestInit, 'credentials' | 'headers'> {
  headers?: Record<string, string>
}

/** The single door to the review API: every call carries the session cookie
    (cross-origin VITE_API_URL deployments drop it without 'include') and the
    stub identity, and every 401 is checked for session expiry. */
export async function apiFetch(path: string, init: ApiRequestInit = {}): Promise<Response> {
  const response = await fetch(`${API_BASE}${path}`, {
    ...init,
    credentials: CREDENTIALS,
    headers: { ...identityHeaders(), ...init.headers },
  })
  await announceIfSessionExpired(response)
  return response
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}

/** Cross-shape boundary: the wire payload is only trusted field by field. */
export function employeeFrom(value: unknown): Employee | null {
  if (!isRecord(value)) return null
  if (typeof value.employeeId !== 'string' || typeof value.name !== 'string') return null
  if (typeof value.email !== 'string') return null
  const stringField = (key: string): string =>
    typeof value[key] === 'string' ? (value[key] as string) : ''
  return {
    employeeId: value.employeeId,
    name: value.name,
    email: value.email.toLowerCase(),
    designation: stringField('designation'),
    location: stringField('location'),
    org: stringField('org'),
    businessUnit: stringField('businessUnit'),
    currentAccount: stringField('currentAccount'),
    project: stringField('project'),
    deliveryHead: stringField('deliveryHead'),
    deliveryManager: stringField('deliveryManager'),
    businessPartner: stringField('businessPartner'),
    reportingManager: stringField('reportingManager'),
    reportingManagerEmail: stringField('reportingManagerEmail'),
    deliveryManagerEmail: stringField('deliveryManagerEmail'),
    deliveryHeadEmail: stringField('deliveryHeadEmail'),
    businessPartnerEmail: stringField('businessPartnerEmail'),
    status: value.status === 'Inactive' ? 'Inactive' : 'Active',
    joiningDate: stringField('joiningDate'),
  }
}

function employeesFrom(list: unknown): Employee[] {
  return (Array.isArray(list) ? list : [])
    .map((value) => employeeFrom(value))
    .filter((employee): employee is Employee => employee !== null)
}

/** Both per-topic maps on the wire hold exactly the form's four topic ids. */
function topicResponsesFrom(value: unknown): TopicResponses | null {
  if (!isRecord(value)) return null
  const answer = (key: string): string =>
    typeof value[key] === 'string' ? (value[key] as string) : ''
  return {
    contribution: answer('contribution'),
    strengths: answer('strengths'),
    development: answer('development'),
    support: answer('support'),
  }
}

function sessionFrom(value: unknown): SessionWire | null {
  if (!isRecord(value)) return null
  if (typeof value.employeeId !== 'string') return null
  if (typeof value.name !== 'string' || typeof value.email !== 'string') return null
  if (
    value.role !== 'master_admin' &&
    value.role !== 'admin' &&
    value.role !== 'employee'
  ) {
    return null
  }
  return {
    employeeId: value.employeeId,
    name: value.name,
    email: value.email.toLowerCase(),
    role: value.role,
    accessLevel:
      value.accessLevel === 'view_only' ||
      value.accessLevel === 'edit' ||
      value.accessLevel === 'full'
        ? value.accessLevel
        : null,
    businessUnit:
      typeof value.businessUnit === 'string' && value.businessUnit !== ''
        ? value.businessUnit
        : null,
    businessPartner:
      typeof value.businessPartner === 'string' && value.businessPartner !== ''
        ? value.businessPartner
        : null,
    deliveryHead:
      typeof value.deliveryHead === 'string' && value.deliveryHead !== ''
        ? value.deliveryHead
        : null,
    canDownloadReviews: value.canDownloadReviews === true,
  }
}

export function selfEvaluationFrom(value: unknown): SelfEvaluationWire | null {
  if (!isRecord(value)) return null
  const employee = employeeFrom(value.employee)
  if (employee === null) return null
  const responses = topicResponsesFrom(value.responses)
  const managerComments = topicResponsesFrom(value.managerComments)
  if (responses === null || managerComments === null) return null
  const status = value.status as ReviewStatus
  if (!BOARD_STATUSES.includes(status)) return null
  if (!(value.managerRating === null || typeof value.managerRating === 'number')) return null
  if (typeof value.managerOverallComments !== 'string') return null
  if (
    !(
      value.promotionRecommendation === undefined ||
      value.promotionRecommendation === null ||
      value.promotionRecommendation === 'YES' ||
      value.promotionRecommendation === 'NO'
    )
  ) {
    return null
  }
  if (!(value.promotionJustification === undefined || typeof value.promotionJustification === 'string')) {
    return null
  }
  if (typeof value.commitmentsEditable !== 'boolean') return null
  if (typeof value.deadlinePassed !== 'boolean') return null
  if (
    !(
      value.managerWindowOpen === undefined ||
      value.managerWindowOpen === null ||
      typeof value.managerWindowOpen === 'boolean'
    )
  ) {
    return null
  }
  if (typeof value.reviewYear !== 'number' || typeof value.submissionDeadline !== 'string') {
    return null
  }
  // null is the backend's word for a cycle that dates no lock day
  // (SelfEvaluationOut.goal_submission_deadline).
  if (
    !(
      value.goalSubmissionDeadline === null ||
      (typeof value.goalSubmissionDeadline === 'string' && isIsoDate(value.goalSubmissionDeadline))
    )
  ) {
    return null
  }
  if (!isIsoInstant(value.submissionDeadline)) return null
  if (typeof value.overallSummary !== 'string') return null
  if (!(value.priorManagerReview === null || typeof value.priorManagerReview === 'boolean')) {
    return null
  }
  if (!(value.overallRating === null || typeof value.overallRating === 'number')) return null
  if (!(value.submittedAt === null || typeof value.submittedAt === 'string')) return null
  if (!(value.employeeSignedAt === null || typeof value.employeeSignedAt === 'string')) return null
  if (!(value.lastSavedAt === null || typeof value.lastSavedAt === 'string')) return null
  // The manager edit trail: absent/null until a manager save has touched
  // the row; each entry carries who, when, and whether it rode a
  // delegation. Malformed entries are dropped, not fatal.
  let editHistory: EditHistoryEntryWire[] | null = null
  if (Array.isArray(value.editHistory)) {
    const entries = value.editHistory.flatMap((entry: unknown) =>
      isRecord(entry) &&
      typeof entry.by === 'string' &&
      typeof entry.name === 'string' &&
      typeof entry.at === 'string' &&
      (entry.viaDelegation === undefined || typeof entry.viaDelegation === 'boolean')
        ? [
            {
              by: entry.by,
              name: entry.name,
              at: entry.at,
              viaDelegation: entry.viaDelegation === true,
            },
          ]
        : [],
    )
    editHistory = entries
  }
  return {
    employee,
    status,
    reviewYear: value.reviewYear,
    submissionDeadline: value.submissionDeadline,
    goalSubmissionDeadline: value.goalSubmissionDeadline,
    deadlinePassed: value.deadlinePassed,
    submittedAt: value.submittedAt,
    employeeSignedAt: value.employeeSignedAt,
    responses,
    managerComments,
    managerRating: value.managerRating,
    managerOverallComments: value.managerOverallComments,
    promotionRecommendation: value.promotionRecommendation ?? null,
    promotionJustification: value.promotionJustification ?? '',
    overallRating: value.overallRating,
    overallSummary: value.overallSummary,
    priorManagerReview: value.priorManagerReview,
    forwardCommitments: (Array.isArray(value.forwardCommitments) ? value.forwardCommitments : [])
      .flatMap((entry: unknown) =>
        isRecord(entry) && typeof entry.commitment === 'string' && typeof entry.support === 'string'
          ? [
              {
                commitment: entry.commitment,
                support: entry.support,
                managerComment:
                  typeof entry.managerComment === 'string' ? entry.managerComment : undefined,
              },
            ]
          : [],
      ),
    commitmentsEditable: value.commitmentsEditable,
    managerWindowOpen: value.managerWindowOpen ?? false,
    lastSavedAt: value.lastSavedAt,
    editHistory,
    managerEditedAt:
      value.managerEditedAt === null || typeof value.managerEditedAt === 'string'
        ? value.managerEditedAt
        : null,
  }
}

export async function envelopeOf(response: Response): Promise<Record<string, unknown> | null> {
  let parsed: unknown
  try {
    parsed = await response.json()
  } catch {
    return null
  }
  return isRecord(parsed) ? parsed : null
}

export function envelopeFields(parsed: Record<string, unknown>): { detail: string; code: string } {
  return {
    detail: typeof parsed.detail === 'string' ? parsed.detail : 'Request failed.',
    code: typeof parsed.code === 'string' ? parsed.code : 'request_failed',
  }
}

/** The wire form of the roster contract — camelCase keys of POST/apply bodies.
    joiningDate is the one date: a blank roster cell goes on the wire as null
    (the backend's date contract), never as an empty string. */
function employeeToWire(employee: Employee): Record<string, string | null> {
  return {
    employeeId: employee.employeeId,
    name: employee.name,
    email: employee.email,
    designation: employee.designation,
    location: employee.location,
    org: employee.org,
    businessUnit: employee.businessUnit,
    currentAccount: employee.currentAccount,
    project: employee.project,
    deliveryHead: employee.deliveryHead,
    deliveryManager: employee.deliveryManager,
    businessPartner: employee.businessPartner,
    reportingManager: employee.reportingManager,
    reportingManagerEmail: employee.reportingManagerEmail,
    deliveryManagerEmail: employee.deliveryManagerEmail,
    deliveryHeadEmail: employee.deliveryHeadEmail,
    businessPartnerEmail: employee.businessPartnerEmail,
    status: employee.status,
    joiningDate: employee.joiningDate === '' ? null : employee.joiningDate,
  }
}

/** One parser for every self-evaluation read/write response: the same wire
    schema comes back from GET, PATCH, and POST /submit, so the reviewer
    contract only exists once. */
export async function selfEvaluationResponse(response: Response): Promise<SelfEvaluationApiResult> {
  const parsed = await envelopeOf(response)
  if (parsed === null) {
    return { ok: false, detail: REVIEW_UNAVAILABLE.detail, code: REVIEW_UNAVAILABLE.code }
  }
  if (!response.ok) return { ok: false, ...envelopeFields(parsed) }
  const data = selfEvaluationFrom(parsed)
  if (data === null) {
    return { ok: false, detail: REVIEW_UNAVAILABLE.detail, code: REVIEW_UNAVAILABLE.code }
  }
  return { ok: true, data }
}

/** Diff-then-decide upload: reports new rows and per-row conflicts; nothing is
    written until the admin confirms through applyRosterImport. */
export async function importRosterCsv(file: File): Promise<RosterImportResult> {
  const body = new FormData()
  body.append('file', file, file.name)
  let response: Response
  try {
    response = await apiFetch('/api/employees/import', {
      method: 'POST',
      body,
    })
  } catch {
    return {
      ok: false,
      detail: NETWORK_UNAVAILABLE.detail,
      code: NETWORK_UNAVAILABLE.code,
      rowErrors: [],
    }
  }
  const parsed = await envelopeOf(response)
  if (parsed === null) {
    if (response.status === 413) {
      return { ...ROSTER_TOO_LARGE_AT_PROXY, ok: false as const, rowErrors: [] }
    }
    return UNSUPPORTED_ENV_ERROR
  }

  if (!response.ok) {
    const rowErrors = Array.isArray(parsed.errors) ? parsed.errors : []
    return {
      ok: false,
      ...envelopeFields(parsed),
      rowErrors: rowErrors.flatMap((error: unknown) =>
        isRecord(error) && typeof error.line === 'number' && typeof error.message === 'string'
          ? [{ line: error.line, message: error.message }]
          : [],
      ),
    }
  }

  if (typeof parsed.importedCount !== 'number' || !Array.isArray(parsed.conflicts)) {
    return UNSUPPORTED_ENV_ERROR
  }
  return {
    ok: true,
    report: {
      importedCount: parsed.importedCount,
      duplicatesSkipped: typeof parsed.duplicatesSkipped === 'number' ? parsed.duplicatesSkipped : 0,
      outOfScopeCount: typeof parsed.outOfScopeCount === 'number' ? parsed.outOfScopeCount : 0,
      boundaryChangedCount:
        typeof parsed.boundaryChangedCount === 'number' ? parsed.boundaryChangedCount : 0,
      employees: employeesFrom(parsed.employees),
      pairingNotes: Array.isArray(parsed.pairingNotes)
        ? parsed.pairingNotes.flatMap((note: unknown) =>
            isRecord(note) && typeof note.line === 'number' && typeof note.message === 'string'
              ? [{ line: note.line, message: note.message }]
              : [],
          )
        : [],
      conflicts: parsed.conflicts.flatMap((conflict: unknown) => {
        if (!isRecord(conflict)) return []
        const existing = employeeFrom(conflict.existing)
        const incoming = employeeFrom(conflict.incoming)
        if (existing === null || incoming === null) return []
        if (typeof conflict.email !== 'string') return []
        return [
          {
            email: conflict.email,
            existing,
            incoming,
            changedFields: (Array.isArray(conflict.changedFields)
              ? conflict.changedFields
              : []
            ).filter((field): field is string => typeof field === 'string'),
          },
        ]
      }),
    },
  }
}

export async function applyRosterImport(payload: {
  inserts: Employee[]
  updates: Employee[]
}): Promise<RosterApplyResult> {
  let response: Response
  try {
    response = await apiFetch('/api/employees/import/apply', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        inserts: payload.inserts.map(employeeToWire),
        updates: payload.updates.map(employeeToWire),
      }),
    })
  } catch {
    return { ok: false, ...{ detail: UNSUPPORTED_ENV_ERROR.detail, code: 'unsupported_environment' } }
  }
  const parsed = await envelopeOf(response)
  if (parsed === null) {
    return { ok: false, ...{ detail: UNSUPPORTED_ENV_ERROR.detail, code: 'unsupported_environment' } }
  }
  if (!response.ok) return { ok: false, ...envelopeFields(parsed) }
  if (typeof parsed.importedCount !== 'number' || typeof parsed.updatedCount !== 'number') {
    return { ok: false, ...{ detail: UNSUPPORTED_ENV_ERROR.detail, code: 'unsupported_environment' } }
  }
  return {
    ok: true,
    importedCount: parsed.importedCount,
    updatedCount: parsed.updatedCount,
    outOfScopeCount: typeof parsed.outOfScopeCount === 'number' ? parsed.outOfScopeCount : 0,
    boundaryChangedCount:
      typeof parsed.boundaryChangedCount === 'number' ? parsed.boundaryChangedCount : 0,
  }
}

/** The board parse trusts exactly the backend's six wire words and keeps
    each word verbatim — the row's status *is* the display word now; the
    vocabulary's single ordered list lives once (lib/reviewStatusStore). */
const BOARD_STATUSES = REVIEW_STATUS_WORDS

export function reviewStatusFrom(value: unknown): ReviewStatusWire | null {
  if (!isRecord(value)) return null
  const employee = employeeFrom(value.employee)
  if (employee === null) return null
  const status = value.status as ReviewStatus
  if (!BOARD_STATUSES.includes(status)) return null
  const submittedAt = typeof value.submittedAt === 'string' ? value.submittedAt : null
  const progressPercent =
    typeof value.progressPercent === 'number' ? value.progressPercent : null
  return { employee, status, submittedAt, progressPercent }
}

/** Wire words the backend treats as defaults — omitting them keeps the query
    string honest about what the admin actually chose. */
const QUERY_OMITTED_WORDS: Record<string, string | undefined> = {
  sortBy: 'employeeName',
  sortOrder: 'asc',
  status: 'all',
}

/** One encoder for both admin tables' composed reads: blank words and the
    backend's default words are dropped, everything else stays camelCase. */
function tableQueryParams(query: object): string {
  const params = new URLSearchParams()
  for (const [key, value] of Object.entries(query)) {
    if (typeof value !== 'string' && typeof value !== 'number') continue
    if (value === '' || QUERY_OMITTED_WORDS[key] === value) continue
    params.set(key, String(value))
  }
  return params.toString()
}

function boardPageFrom(parsed: Record<string, unknown>): ReviewBoardPage | null {
  if (!Array.isArray(parsed.reviews)) return null
  const isCount = (value: unknown): value is number => typeof value === 'number'
  const counts: Partial<Record<ReviewStatus, number>> = {}
  if (isRecord(parsed.statusCounts)) {
    for (const [key, value] of Object.entries(parsed.statusCounts)) {
      const word = key as ReviewStatus
      if (BOARD_STATUSES.includes(word) && isCount(value)) counts[word] = value
    }
  }
  const reviews = parsed.reviews.flatMap((entry: unknown) => {
    const review = reviewStatusFrom(entry)
    return review !== null ? [review] : []
  })
  if (!isCount(parsed.total) || !isCount(parsed.page) || !isCount(parsed.pageSize)) return null
  return {
    reviews,
    total: parsed.total,
    page: parsed.page,
    pageSize: parsed.pageSize,
    statusCounts: counts,
  }
}

export async function fetchReviewBoard(query: ReviewBoardQuery): Promise<ReviewBoardResult> {  let response: Response
  try {
    response = await apiFetch(`/api/evaluations?${tableQueryParams(query)}`)
  } catch {
    return { ok: false, detail: NETWORK_UNAVAILABLE.detail, code: NETWORK_UNAVAILABLE.code }
  }
  const parsed = await envelopeOf(response)
  if (parsed === null) {
    return { ok: false, detail: REVIEW_UNAVAILABLE.detail, code: REVIEW_UNAVAILABLE.code }
  }
  if (!response.ok) return { ok: false, ...envelopeFields(parsed) }
  const board = boardPageFrom(parsed)
  if (board === null) {
    return { ok: false, detail: REVIEW_UNAVAILABLE.detail, code: REVIEW_UNAVAILABLE.code }
  }
  return { ok: true, board }
}

/** The reminder's skip words — the backend's ReminderSkipReason, verbatim.
    lib/api parses the send's summary against them, so the vocabulary has
    one list (schemas/notifications.py names their meanings). */
const REMINDER_SKIP_REASONS: readonly ReminderSkipReason[] = [
  'already_submitted',
  'not_found',
  'inactive',
]

/** Admin Notify: nudge the selected employees still holding their
    self-evaluation. The server decides who actually goes (skip rule) and
    counts transport failures per recipient; the response is the read-back
    the page's toasts render. */
export async function sendSelfEvalReminders(payload: {
  employeeIds: string[]
}): Promise<NotifyRemindersResult> {
  let response: Response
  try {
    response = await apiFetch('/api/notifications/self-eval-reminders', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ employeeIds: payload.employeeIds }),
    })
  } catch {
    return { ok: false, detail: NETWORK_UNAVAILABLE.detail, code: NETWORK_UNAVAILABLE.code }
  }
  const parsed = await envelopeOf(response)
  if (parsed === null) {
    return { ok: false, detail: UNSUPPORTED_ENV_ERROR.detail, code: UNSUPPORTED_ENV_ERROR.code }
  }
  if (!response.ok) return { ok: false, ...envelopeFields(parsed) }
  if (
    typeof parsed.reviewYear !== 'number' ||
    typeof parsed.deadline !== 'string' ||
    typeof parsed.sentCount !== 'number' ||
    typeof parsed.failedCount !== 'number' ||
    !Array.isArray(parsed.skipped)
  ) {
    return { ok: false, detail: UNSUPPORTED_ENV_ERROR.detail, code: UNSUPPORTED_ENV_ERROR.code }
  }
  const summary: NotifySummary = {
    reviewYear: parsed.reviewYear,
    deadline: parsed.deadline,
    sentCount: parsed.sentCount,
    failedCount: parsed.failedCount,
    skipped: parsed.skipped.flatMap((skip: unknown): ReminderSkip[] => {
      if (!isRecord(skip)) return []
      if (
        typeof skip.employeeId !== 'string' ||
        typeof skip.email !== 'string' ||
        typeof skip.name !== 'string' ||
        typeof skip.reason !== 'string' ||
        !REMINDER_SKIP_REASONS.includes(skip.reason as ReminderSkipReason)
      ) {
        return []
      }
      return [
        {
          employeeId: skip.employeeId,
          email: skip.email,
          name: skip.name,
          reason: skip.reason as ReminderSkipReason,
        },
      ]
    }),
  }
  return { ok: true, summary }
}

/** Parse one scheduled-reminder wire row — defensive like every read. */
function scheduledReminderFrom(value: unknown): ScheduledReminder | null {
  if (!isRecord(value)) return null
  if (
    typeof value.id !== 'number' ||
    typeof value.scheduledAt !== 'string' ||
    typeof value.adminEmail !== 'string' ||
    typeof value.employeeCount !== 'number' ||
    typeof value.status !== 'string' ||
    !['pending', 'sent', 'cancelled', 'failed'].includes(value.status)
  ) {
    return null
  }
  let sentSummary = null
  if (isRecord(value.sentSummary)) {
    const counts = value.sentSummary
    sentSummary =
      typeof counts.sent_count === 'number' && typeof counts.failed_count === 'number'
        ? {
            review_year: typeof counts.review_year === 'number' ? counts.review_year : 0,
            deadline: typeof counts.deadline === 'string' ? counts.deadline : '',
            sent_count: counts.sent_count,
            failed_count: counts.failed_count,
            skipped: Array.isArray(counts.skipped)
              ? counts.skipped.flatMap((skip: unknown): ReminderSkip[] => {
                  if (!isRecord(skip)) return []
                  return typeof skip.employeeId === 'string' &&
                    typeof skip.email === 'string' &&
                    typeof skip.name === 'string' &&
                    typeof skip.reason === 'string' &&
                    REMINDER_SKIP_REASONS.includes(skip.reason as ReminderSkipReason)
                    ? [
                        {
                          employeeId: skip.employeeId,
                          email: skip.email,
                          name: skip.name,
                          reason: skip.reason as ReminderSkipReason,
                        },
                      ]
                    : []
                })
              : [],
          }
        : null
  }
  return {
    id: value.id,
    scheduledAt: value.scheduledAt,
    adminEmail: value.adminEmail,
    employeeCount: value.employeeCount,
    status: value.status as ScheduledReminder['status'],
    sentSummary,
  }
}

/** The Notify page's pending strip: what is still coming. */
/** The Notify page's "select all matching": the board's own filters, minus
    the page slice, answered as the ids a send would mail. */
export async function fetchReminderRecipients(
  query: ReviewBoardQuery,
): Promise<ReminderRecipientsResult> {
  // tableQueryParams drops undefined words, so the page slice never ships.
  const filters = { ...query, page: undefined, pageSize: undefined }
  let response: Response
  try {
    response = await apiFetch(`/api/evaluations/reminder-recipients?${tableQueryParams(filters)}`)
  } catch {
    return { ok: false, detail: NETWORK_UNAVAILABLE.detail, code: NETWORK_UNAVAILABLE.code }
  }
  const parsed = await envelopeOf(response)
  if (parsed === null) {
    return { ok: false, detail: UNSUPPORTED_ENV_ERROR.detail, code: UNSUPPORTED_ENV_ERROR.code }
  }
  if (!response.ok) return { ok: false, ...envelopeFields(parsed) }
  const ids = parsed.employeeIds
  if (!Array.isArray(ids) || !ids.every((id): id is string => typeof id === 'string')) {
    return { ok: false, detail: UNSUPPORTED_ENV_ERROR.detail, code: UNSUPPORTED_ENV_ERROR.code }
  }
  return { ok: true, employeeIds: ids }
}

export async function fetchScheduledReminders(): Promise<ScheduledReminderListResult> {
  let response: Response
  try {
    response = await apiFetch('/api/notifications/self-eval-reminders/scheduled')
  } catch {
    return { ok: false, detail: NETWORK_UNAVAILABLE.detail, code: NETWORK_UNAVAILABLE.code }
  }
  const parsed = await envelopeOf(response)
  if (parsed === null) {
    return { ok: false, detail: UNSUPPORTED_ENV_ERROR.detail, code: UNSUPPORTED_ENV_ERROR.code }
  }
  if (!response.ok) return { ok: false, ...envelopeFields(parsed) }
  if (!Array.isArray(parsed.reminders)) {
    return { ok: false, detail: UNSUPPORTED_ENV_ERROR.detail, code: UNSUPPORTED_ENV_ERROR.code }
  }
  return {
    ok: true,
    reminders: parsed.reminders.flatMap((row: unknown) => {
      const reminder = scheduledReminderFrom(row)
      return reminder !== null ? [reminder] : []
    }),
  }
}

/** Promise the reminders at a future one-shot moment (ISO instant). */
export async function scheduleSelfEvalReminders(payload: {
  employeeIds: string[]
  scheduledAt: string
}): Promise<ScheduleRemindersResult> {
  let response: Response
  try {
    response = await apiFetch('/api/notifications/self-eval-reminders/schedule', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ employeeIds: payload.employeeIds, scheduledAt: payload.scheduledAt }),
    })
  } catch {
    return { ok: false, detail: NETWORK_UNAVAILABLE.detail, code: NETWORK_UNAVAILABLE.code }
  }
  const parsed = await envelopeOf(response)
  if (parsed === null) {
    return { ok: false, detail: UNSUPPORTED_ENV_ERROR.detail, code: UNSUPPORTED_ENV_ERROR.code }
  }
  if (!response.ok) return { ok: false, ...envelopeFields(parsed) }
  const reminder = scheduledReminderFrom(parsed)
  if (reminder === null) {
    return { ok: false, detail: UNSUPPORTED_ENV_ERROR.detail, code: UNSUPPORTED_ENV_ERROR.code }
  }
  return { ok: true, reminder }
}

/** Take a pending promise back. */
export async function cancelScheduledReminder(reminderId: number): Promise<CancelScheduledResult> {  let response: Response
  try {
    response = await apiFetch(`/api/notifications/self-eval-reminders/scheduled/${reminderId}`, {
      method: 'DELETE',
    })
  } catch {
    return { ok: false, detail: NETWORK_UNAVAILABLE.detail, code: NETWORK_UNAVAILABLE.code }
  }
  const parsed = await envelopeOf(response)
  if (parsed === null) {
    return { ok: false, detail: UNSUPPORTED_ENV_ERROR.detail, code: UNSUPPORTED_ENV_ERROR.code }
  }
  if (!response.ok) return { ok: false, ...envelopeFields(parsed) }
  const reminder = scheduledReminderFrom(parsed)
  if (reminder === null) {
    return { ok: false, detail: UNSUPPORTED_ENV_ERROR.detail, code: UNSUPPORTED_ENV_ERROR.code }
  }
  return { ok: true, reminder }
}

/** The notification ledger: one entry per triggered reminder — scanned mail
    (kind sent, its moment) and pending promises (kind scheduled, theirs) —
    joined against the roster so the Logs page reads whom a mail went to and
    when. */
export async function fetchNotifiedReminders(): Promise<NotifiedListResult> {
  let response: Response
  try {
    response = await apiFetch('/api/notifications/reminders/notified')
  } catch {
    return { ok: false, detail: NETWORK_UNAVAILABLE.detail, code: NETWORK_UNAVAILABLE.code }
  }
  const parsed = await envelopeOf(response)
  if (parsed === null) {
    return { ok: false, detail: UNSUPPORTED_ENV_ERROR.detail, code: UNSUPPORTED_ENV_ERROR.code }
  }
  if (!response.ok) return { ok: false, ...envelopeFields(parsed) }
  if (!Array.isArray(parsed.entries)) {
    return { ok: false, detail: UNSUPPORTED_ENV_ERROR.detail, code: UNSUPPORTED_ENV_ERROR.code }
  }
  return {
    ok: true,
    entries: parsed.entries.flatMap((entry: unknown): NotifiedEntry[] => {
      if (!isRecord(entry)) return []
      const employee = employeeFrom(entry.employee)
      if (employee === null) return []
      const state = entry.state
      if (state !== 'sent' && state !== 'scheduled') return []
      // The entry's own lifecycle word, held to the board's vocabulary like
      // the roster rows are.
      const evaluationStatus = entry.evaluationStatus as ReviewStatus
      if (!BOARD_STATUSES.includes(evaluationStatus)) return []
      return [
        {
          employee,
          state,
          emailedAt: typeof entry.emailedAt === 'string' ? entry.emailedAt : null,
          sendAt: typeof entry.sendAt === 'string' ? entry.sendAt : null,
          progressPercent: typeof entry.progressPercent === 'number' ? entry.progressPercent : null,
          evaluationStatus,
          submittedAt: typeof entry.submittedAt === 'string' ? entry.submittedAt : null,
        },
      ]
    }),
  }
}

export async function fetchEmployees(query: RosterQuery & { page: number }): Promise<EmployeeListResult> {
  let response: Response
  try {
    response = await apiFetch(`/api/employees?${tableQueryParams(query)}`)
  } catch {
    return { ok: false, detail: NETWORK_UNAVAILABLE.detail, code: NETWORK_UNAVAILABLE.code }
  }
  const parsed = await envelopeOf(response)
  if (parsed === null) {
    return { ok: false, detail: UNSUPPORTED_ENV_ERROR.detail, code: 'unsupported_environment' }
  }
  if (!response.ok) return { ok: false, ...envelopeFields(parsed) }
  if (!Array.isArray(parsed.employees) || typeof parsed.total !== 'number' || typeof parsed.page !== 'number' || typeof parsed.pageSize !== 'number') {
    return { ok: false, detail: UNSUPPORTED_ENV_ERROR.detail, code: 'unsupported_environment' }
  }
  return { ok: true, employees: employeesFrom(parsed.employees), total: parsed.total, page: parsed.page, pageSize: parsed.pageSize }
}

/** A whole-set read's wire: the composed query without the page slice —
    the roster CSV keeps its status word (the export honors it); the review
    exports serve a fixed past-submission bucket server-side, so their word
    has to drop lest it pretend to narrow the download. */
function wholesetQuery(
  query: RosterQuery,
  { dropStatus = false }: { dropStatus?: boolean } = {},
): Record<string, string | number | undefined> {
  const { page: _page, ...matched } = query as Record<string, string | number | undefined>
  if (!dropStatus) return matched
  const { status: _status, ...reviewed } = matched
  return reviewed
}

/** One whole-set CSV read for both admin exports: the composed query
    without the page slice, an identity-bearing fetch, and the content type
    check before the blob — the same failure envelopes either table's button
    turns into a toast. */
async function csvBlob(path: string, query: RosterQuery): Promise<RosterCsvExportResult> {
  let response: Response
  try {
    // The export covers the whole matched set — the page slice never rides it.
    response = await apiFetch(`${path}?${tableQueryParams(wholesetQuery(query))}`)
  } catch {
    return { ok: false, detail: NETWORK_UNAVAILABLE.detail, code: NETWORK_UNAVAILABLE.code }
  }
  if (!response.ok) {
    const parsed = await envelopeOf(response)
    if (parsed === null) {
      return { ok: false, detail: UNSUPPORTED_ENV_ERROR.detail, code: 'unsupported_environment' }
    }
    return { ok: false, ...envelopeFields(parsed) }
  }
  if (!(response.headers.get('content-type') ?? '').startsWith('application/csv')) {
    return { ok: false, detail: UNSUPPORTED_ENV_ERROR.detail, code: 'unsupported_environment' }
  }
  return { ok: true, blob: await response.blob() }
}

export function fetchRosterCsvExport(query: RosterQuery): Promise<RosterCsvExportResult> {
  return csvBlob('/api/employees/export', query)
}

/** The review board's Download CSV read: every employee the composed board
    query matches — roster columns plus form status and submitted date —
    with the query's status word riding along (the board's own status filter
    narrows this download, unlike the review documents'). */
export function fetchReviewStatusCsvExport(query: RosterQuery): Promise<RosterCsvExportResult> {
  return csvBlob('/api/evaluations/export/status', query)
}

/** The review document exports name the same failure apart from the roster
    one: the documents, not the roster, are missing when these 404/500. */
const REVIEW_EXPORT_UNAVAILABLE = {
  detail: 'The review exports are only available where the review API is running.',
  code: 'unsupported_environment',
}

/** The bulk button's number: completed reviews under the composed roster
    query (the status word rides out — the export always reads the finished
    bucket). */
export async function fetchCompletedCount(query: RosterQuery): Promise<ReviewCountResult> {
  let response: Response
  try {
    response = await apiFetch(`/api/evaluations/export/count?${tableQueryParams(wholesetQuery(query, { dropStatus: true }))}`)
  } catch {
    return { ok: false, detail: NETWORK_UNAVAILABLE.detail, code: NETWORK_UNAVAILABLE.code }
  }
  const parsed = await envelopeOf(response)
  if (parsed === null) {
    return { ok: false, ...REVIEW_EXPORT_UNAVAILABLE }
  }
  if (!response.ok) return { ok: false, ...envelopeFields(parsed) }
  if (typeof parsed.completedCount !== 'number') {
    return { ok: false, ...REVIEW_EXPORT_UNAVAILABLE }
  }
  return { ok: true, count: parsed.completedCount }
}

function reviewDocumentsFrom(parsed: Record<string, unknown>): SelfEvaluationWire[] | null {
  if (!Array.isArray(parsed.evaluations)) return null
  const reviews: SelfEvaluationWire[] = []
  for (const entry of parsed.evaluations) {
    const document = isRecord(entry) ? selfEvaluationFrom(entry) : null
    if (document === null) return null
    reviews.push(document)
  }
  return reviews
}

/** The bulk download's read: every completed review document the composed
    roster query matches, each in the /evaluations/me wire shape — one
    parser (selfEvaluationFrom) covers the whole document family. */
export async function fetchCompletedReviews(query: RosterQuery): Promise<ReviewDocumentsResult> {
  let response: Response
  try {
    response = await apiFetch(`/api/evaluations/export?${tableQueryParams(wholesetQuery(query, { dropStatus: true }))}`)
  } catch {
    return { ok: false, detail: NETWORK_UNAVAILABLE.detail, code: NETWORK_UNAVAILABLE.code }
  }
  const parsed = await envelopeOf(response)
  if (parsed === null) {
    return { ok: false, ...REVIEW_EXPORT_UNAVAILABLE }
  }
  if (!response.ok) return { ok: false, ...envelopeFields(parsed) }
  const reviews = reviewDocumentsFrom(parsed)
  if (reviews === null) {
    return { ok: false, ...REVIEW_EXPORT_UNAVAILABLE }
  }
  return { ok: true, reviews }
}

/** One employee's review document for the admin profile card's download; an
    in-progress review is a 409 `review_not_completed` envelope — the word the
    card hides its button on. */
export async function fetchEmployeeEvaluation(
  employeeId: string,
): Promise<SelfEvaluationApiResult> {
  let response: Response
  try {
    response = await apiFetch(`/api/evaluations/${encodeURIComponent(employeeId)}`)
  } catch {
    return { ok: false, detail: NETWORK_UNAVAILABLE.detail, code: NETWORK_UNAVAILABLE.code }
  }
  return selfEvaluationResponse(response)
}

/** The profile card's status probe — one GET per open card. The endpoint
    answers 200 for both nouns, so an open review never reads as an HTTP
    error the way the document read's 409 would. */
export async function fetchEmployeeFormStatus(
  employeeId: string,
): Promise<FormStatusResult> {
  let response: Response
  try {
    response = await apiFetch(`/api/evaluations/${encodeURIComponent(employeeId)}/status`)
  } catch {
    return { ok: false, detail: NETWORK_UNAVAILABLE.detail, code: NETWORK_UNAVAILABLE.code }
  }
  const parsed = await envelopeOf(response)
  if (parsed === null) {
    return { ok: false, detail: REVIEW_UNAVAILABLE.detail, code: REVIEW_UNAVAILABLE.code }
  }
  if (!response.ok) return { ok: false, ...envelopeFields(parsed) }
  if (parsed.formStatus !== 'pending' && parsed.formStatus !== 'completed') {
    return { ok: false, detail: REVIEW_UNAVAILABLE.detail, code: REVIEW_UNAVAILABLE.code }
  }
  return { ok: true, formStatus: parsed.formStatus as FormStatus }
}

/** One employee's roster write — the Users Status column's flip and the
    profile card's field form send subsets of the same patch; the stored row
    — with the post-write identity — comes back. */
export async function patchEmployee(
  employeeId: string,
  patch: EmployeePatch,
): Promise<EmployeePatchResult> {
  let response: Response
  try {
    response = await apiFetch(`/api/employees/${encodeURIComponent(employeeId)}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(patch),
    })
  } catch {
    return { ok: false, detail: NETWORK_UNAVAILABLE.detail, code: NETWORK_UNAVAILABLE.code }
  }
  const parsed = await envelopeOf(response)
  if (parsed === null) {
    return { ok: false, detail: UNSUPPORTED_ENV_ERROR.detail, code: 'unsupported_environment' }
  }
  if (!response.ok) return { ok: false, ...envelopeFields(parsed) }
  const employee = employeeFrom(parsed)
  if (employee === null) {
    return { ok: false, detail: UNSUPPORTED_ENV_ERROR.detail, code: 'unsupported_environment' }
  }
  return { ok: true, employee }
}

function facetsFrom(parsed: Record<string, unknown>): RosterFacets | null {
  const wordList = (key: string): string[] | null => {
    if (!Array.isArray(parsed[key])) return null
    if (!parsed[key].every((word) => typeof word === 'string')) return null
    return parsed[key] as string[]
  }
  const designations = wordList('designations')
  const locations = wordList('locations')
  const orgs = wordList('orgs')
  const businessUnits = wordList('businessUnits')
  const businessPartners = wordList('businessPartners')
  const reportingManagers = wordList('reportingManagers')
  const employmentStatuses = wordList('employmentStatuses')
  const currentAccounts = wordList('currentAccounts')
  const projects = wordList('projects')
  const deliveryHeads = wordList('deliveryHeads')
  const deliveryManagers = wordList('deliveryManagers')
  if (
    designations === null ||
    locations === null ||
    orgs === null ||
    businessUnits === null ||
    businessPartners === null ||
    reportingManagers === null ||
    employmentStatuses === null ||
    currentAccounts === null ||
    projects === null ||
    deliveryHeads === null ||
    deliveryManagers === null
  ) {
    return null
  }
  return {
    designations,
    locations,
    orgs,
    businessUnits,
    businessPartners,
    reportingManagers,
    employmentStatuses,
    currentAccounts,
    projects,
    deliveryHeads,
    deliveryManagers,
  }
}

export async function fetchEmployeeFacets(): Promise<RosterFacetsResult> {
  let response: Response
  try {
    response = await apiFetch('/api/employees/facets')
  } catch {
    return { ok: false, detail: NETWORK_UNAVAILABLE.detail, code: NETWORK_UNAVAILABLE.code }
  }
  const parsed = await envelopeOf(response)
  if (parsed === null) {
    return { ok: false, detail: UNSUPPORTED_ENV_ERROR.detail, code: 'unsupported_environment' }
  }
  if (!response.ok) return { ok: false, ...envelopeFields(parsed) }
  const facets = facetsFrom(parsed)
  if (facets === null) {
    return { ok: false, detail: UNSUPPORTED_ENV_ERROR.detail, code: 'unsupported_environment' }
  }
  return { ok: true, facets }
}

export async function fetchSession(email: string, password: string): Promise<SessionApiResult> {
  let response: Response
  try {
    response = await apiFetch('/api/auth/session', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, password }),
    })
  } catch {
    return { ok: false, detail: NETWORK_UNAVAILABLE.detail, code: NETWORK_UNAVAILABLE.code }
  }
  const parsed = await envelopeOf(response)
  if (parsed === null) {
    return { ok: false, detail: REVIEW_UNAVAILABLE.detail, code: REVIEW_UNAVAILABLE.code }
  }
  if (!response.ok) return { ok: false, ...envelopeFields(parsed) }
  const session = sessionFrom(parsed)
  if (session === null) {
    return { ok: false, detail: REVIEW_UNAVAILABLE.detail, code: REVIEW_UNAVAILABLE.code }
  }
  return { ok: true, session }
}

/** Identify the holder of the server-side session cookie: what the SPA calls
    on boot to adopt a completed SSO login (backend GET /api/auth/session). */
export async function fetchCookieSession(): Promise<SessionApiResult> {
  let response: Response
  try {
    response = await apiFetch('/api/auth/session')
  } catch {
    return { ok: false, detail: NETWORK_UNAVAILABLE.detail, code: NETWORK_UNAVAILABLE.code }
  }
  const parsed = await envelopeOf(response)
  if (parsed === null) {
    return { ok: false, detail: REVIEW_UNAVAILABLE.detail, code: REVIEW_UNAVAILABLE.code }
  }
  if (!response.ok) return { ok: false, ...envelopeFields(parsed) }
  const session = sessionFrom(parsed)
  if (session === null) {
    return { ok: false, detail: REVIEW_UNAVAILABLE.detail, code: REVIEW_UNAVAILABLE.code }
  }
  return { ok: true, session }
}

/** Tell the backend to drop its session cookie (backend POST /api/auth/logout). */
export async function closeServerSession(): Promise<void> {
  try {
    await apiFetch('/api/auth/logout', {
      method: 'POST',
    })
  } catch {
    // Sign-out succeeds for the local session regardless; the cookie drop is
    // the server's half and is retried on the next sign-in attempt.
  }
}

/** Full-page navigation to the backend's Entra ID hand-off; the SSO callback
    (backend routers/auth.py) eventually bounces the browser back here with
    the session cookie set. */
export function startSsoLogin(): void {
  window.location.assign(`${API_BASE}/api/auth/sso/login`)
}

export async function fetchSelfEvaluation(): Promise<SelfEvaluationApiResult> {
  let response: Response
  try {
    response = await apiFetch('/api/evaluations/me')
  } catch {
    return { ok: false, detail: NETWORK_UNAVAILABLE.detail, code: NETWORK_UNAVAILABLE.code }
  }
  return selfEvaluationResponse(response)
}

export async function saveSelfEvaluation(
  payload: SelfEvaluationPartial,
): Promise<SelfEvaluationApiResult> {
  let response: Response
  try {
    response = await apiFetch('/api/evaluations/me', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    })
  } catch {
    return { ok: false, detail: NETWORK_UNAVAILABLE.detail, code: NETWORK_UNAVAILABLE.code }
  }
  return selfEvaluationResponse(response)
}

export async function submitSelfEvaluation(): Promise<SelfEvaluationApiResult> {
  let response: Response
  try {
    response = await apiFetch('/api/evaluations/me/submit', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        clientTimezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
      }),
    })
  } catch {
    return { ok: false, detail: NETWORK_UNAVAILABLE.detail, code: NETWORK_UNAVAILABLE.code }
  }
  return selfEvaluationResponse(response)
}

const CYCLE_DATE_KEYS = [
  'submissionDeadline',
  'goalSubmissionDeadline',
  'managerReviewStart',
  'managerReviewEnd',
  'hrApprovalReleaseBy',
] as const

function cycleSettingsFrom(value: unknown): CycleSettings | null {
  if (!isRecord(value)) return null
  if (typeof value.reviewYear !== 'number') return null
  const dateField = (key: (typeof CYCLE_DATE_KEYS)[number]): string =>
    typeof value[key] === 'string' ? (value[key] as string) : ''
  if (CYCLE_DATE_KEYS.some((key) => dateField(key) === '')) return null
  const submissionDeadline = dateField('submissionDeadline')
  if (!isIsoInstant(submissionDeadline)) return null
  // The eligibility date is required on the PUT; a GET payload absent it
  // only for a legacy null row, which reads '' so the admin fills it in.
  const eligibility =
    typeof value.employeeEligibilityDate === 'string' ? value.employeeEligibilityDate : ''
  return {
    reviewYear: value.reviewYear,
    submissionDeadline,
    goalSubmissionDeadline: dateField('goalSubmissionDeadline'),
    managerReviewStart: dateField('managerReviewStart'),
    managerReviewEnd: dateField('managerReviewEnd'),
    hrApprovalReleaseBy: dateField('hrApprovalReleaseBy'),
    employeeEligibilityDate: eligibility,
  }
}

export async function fetchCycleSettings(): Promise<CycleSettingsResult> {
  let response: Response
  try {
    response = await apiFetch('/api/cycle-settings')
  } catch {
    return { ok: false, detail: NETWORK_UNAVAILABLE.detail, code: NETWORK_UNAVAILABLE.code }
  }
  const parsed = await envelopeOf(response)
  if (parsed === null) {
    return { ok: false, detail: SUPPORT_UNAVAILABLE.detail, code: SUPPORT_UNAVAILABLE.code }
  }
  if (!response.ok) return { ok: false, ...envelopeFields(parsed) }
  const settings = cycleSettingsFrom(parsed)
  if (settings === null) {
    return { ok: false, detail: SUPPORT_UNAVAILABLE.detail, code: SUPPORT_UNAVAILABLE.code }
  }
  return { ok: true, settings }
}

export async function saveCycleSettings(
  settings: CycleSettings,
): Promise<CycleSettingsResult> {
  let response: Response
  try {
    response = await apiFetch('/api/cycle-settings', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(settings),
    })
  } catch {
    return { ok: false, detail: NETWORK_UNAVAILABLE.detail, code: NETWORK_UNAVAILABLE.code }
  }
  const parsed = await envelopeOf(response)
  if (parsed === null) {
    return { ok: false, detail: SUPPORT_UNAVAILABLE.detail, code: SUPPORT_UNAVAILABLE.code }
  }
  if (!response.ok) return { ok: false, ...envelopeFields(parsed) }
  const saved = cycleSettingsFrom(parsed)
  if (saved === null) {
    return { ok: false, detail: SUPPORT_UNAVAILABLE.detail, code: SUPPORT_UNAVAILABLE.code }
  }
  return { ok: true, settings: saved }
}

/** One supporting attachment's metadata as GET /documents serves it — the
    wire keys are camelCase (ApiModel), and uploadAt never carries bytes. */
export function supportingDocumentFrom(value: unknown): SupportingDocument | null {
  if (!isRecord(value)) return null
  if (typeof value.documentId !== 'number' || typeof value.fileName !== 'string') return null
  if (typeof value.contentType !== 'string' || typeof value.sizeBytes !== 'number') return null
  if (!(value.uploadedAt === null || typeof value.uploadedAt === 'string')) return null
  return {
    documentId: value.documentId,
    fileName: value.fileName,
    contentType: value.contentType,
    sizeBytes: value.sizeBytes,
    uploadedAt: value.uploadedAt,
  }
}

const DOCUMENTS_UNAVAILABLE = {
  detail: 'Supporting documents are only available where the review API is running.',
  code: 'unsupported_environment',
}

/** A reverse proxy (the web container's nginx, an ingress in front of the
    environment) can reject an oversized upload before the API ever sees it,
    answering 413 with its own non-JSON error page. Such a body IS over the
    app's ceiling — anything the proxy refused, the API would refuse — so
    the client answers with the ceiling's own verdict, the backend's
    wording, rather than the environment lesson. */
const DOCUMENT_TOO_LARGE_AT_PROXY = {
  detail: 'The attachments together exceed the 5 MB limit.',
  code: 'document_too_large',
}

export async function fetchSupportingDocuments(): Promise<SupportingDocumentListResult> {
  let response: Response
  try {
    response = await apiFetch('/api/evaluations/me/documents')
  } catch {
    return { ok: false, detail: NETWORK_UNAVAILABLE.detail, code: NETWORK_UNAVAILABLE.code }
  }
  const parsed = await envelopeOf(response)
  if (parsed === null) {
    return { ok: false, ...DOCUMENTS_UNAVAILABLE }
  }
  if (!response.ok) return { ok: false, ...envelopeFields(parsed) }
  if (!Array.isArray(parsed.documents)) {
    return { ok: false, ...DOCUMENTS_UNAVAILABLE }
  }
  return {
    ok: true,
    documents: parsed.documents.flatMap((entry: unknown) => {
      const document = supportingDocumentFrom(entry)
      return document !== null ? [document] : []
    }),
  }
}

/** The self-evaluation's one-attachment upload: multipart like the roster
    import (the browser sets the boundary), no Content-Type of our own. */
export async function uploadSupportingDocument(file: File): Promise<SupportingDocumentUploadResult> {
  const body = new FormData()
  body.append('file', file, file.name)
  let response: Response
  try {
    response = await apiFetch('/api/evaluations/me/documents', {
      method: 'POST',
      body,
    })
  } catch {
    return { ok: false, detail: NETWORK_UNAVAILABLE.detail, code: NETWORK_UNAVAILABLE.code }
  }
  const parsed = await envelopeOf(response)
  if (parsed === null) {
    if (response.status === 413) return { ok: false, ...DOCUMENT_TOO_LARGE_AT_PROXY }
    return { ok: false, ...DOCUMENTS_UNAVAILABLE }
  }
  if (!response.ok) return { ok: false, ...envelopeFields(parsed) }
  const document = supportingDocumentFrom(parsed)
  if (document === null) {
    return { ok: false, ...DOCUMENTS_UNAVAILABLE }
  }
  return { ok: true, document }
}

export async function deleteSupportingDocument(
  documentId: number,
): Promise<SupportingDocumentDeleteResult> {
  let response: Response
  try {
    response = await apiFetch(
      `/api/evaluations/me/documents/${documentId}`,
      {
        method: 'DELETE',
      },
    )
  } catch {
    return { ok: false, detail: NETWORK_UNAVAILABLE.detail, code: NETWORK_UNAVAILABLE.code }
  }
  if (!response.ok) {
    const parsed = await envelopeOf(response)
    if (parsed === null) return { ok: false, ...DOCUMENTS_UNAVAILABLE }
    return { ok: false, ...envelopeFields(parsed) }
  }
  return { ok: true }
}

/** The attachment download: the content route's bytes as a Blob, named by
    the anchor call the panel performs from the returned blob. */
export async function downloadSupportingDocument(
  documentId: number,
): Promise<SupportingDocumentDownloadResult> {
  let response: Response
  try {
    response = await apiFetch(`/api/evaluations/me/documents/${documentId}/content`)
  } catch {
    return { ok: false, detail: NETWORK_UNAVAILABLE.detail, code: NETWORK_UNAVAILABLE.code }
  }
  if (!response.ok) {
    const parsed = await envelopeOf(response)
    if (parsed === null) return { ok: false, ...DOCUMENTS_UNAVAILABLE }
    return { ok: false, ...envelopeFields(parsed) }
  }
  return { ok: true, blob: await response.blob() }
}


/** ---------- Master admin: admin accounts + the activity ledger ----------
    Every call here is master-gated on the backend (get_master_admin_user);
    a plain admin's calls answer the 403 master_admin_required envelope. */

const MASTER_UNAVAILABLE = {
  detail: 'The administration surface is only available where the review API is running.',
  code: 'unsupported_environment',
}

function adminUserFrom(value: unknown): AdminUserRecord | null {
  if (!isRecord(value)) return null
  if (typeof value.email !== 'string') return null
  if (value.source !== 'database' && value.source !== 'config') return null
  if (value.status !== 'ACTIVE' && value.status !== 'INACTIVE') return null
  if (
    value.accessLevel !== 'view_only' &&
    value.accessLevel !== 'edit' &&
    value.accessLevel !== 'full'
  ) {
    return null
  }
  const optionalString = (key: string): string | null =>
    typeof value[key] === 'string' ? (value[key] as string) : null
  const optionalNumber = (key: string): number | null =>
    typeof value[key] === 'number' ? (value[key] as number) : null
  return {
    email: value.email,
    displayName: optionalString('displayName'),
    source: value.source,
    status: value.status,
    accessLevel: value.accessLevel,
    businessUnit: optionalString('businessUnit'),
    businessPartner: optionalString('businessPartner'),
    deliveryHead: optionalString('deliveryHead'),
    canDownloadReviews: value.canDownloadReviews !== false,
    createdBy: optionalString('createdBy'),
    createdAt: optionalString('createdAt'),
    deactivatedAt: optionalString('deactivatedAt'),
    deactivatedBy: optionalString('deactivatedBy'),
    adminAccountId: optionalNumber('adminAccountId'),
  }
}

function adminActivityFrom(value: unknown): AdminActivityEntry | null {
  if (!isRecord(value)) return null
  if (
    typeof value.logId !== 'number' ||
    typeof value.actorEmail !== 'string' ||
    typeof value.actorRole !== 'string' ||
    typeof value.action !== 'string'
  ) {
    return null
  }
  return {
    logId: value.logId,
    actorEmail: value.actorEmail,
    actorRole: value.actorRole,
    action: value.action,
    detail: isRecord(value.detail) ? value.detail : null,
    csvFilename: typeof value.csvFilename === 'string' ? value.csvFilename : null,
    csvAvailable: value.csvAvailable === true,
    createdAt: typeof value.createdAt === 'string' ? value.createdAt : null,
  }
}

/** The master admin's merged view of the console's admin carriers. */
export async function fetchAdminUsers(): Promise<AdminUsersResult> {
  let response: Response
  try {
    response = await apiFetch('/api/admin-users')
  } catch {
    return { ok: false, detail: NETWORK_UNAVAILABLE.detail, code: NETWORK_UNAVAILABLE.code }
  }
  const parsed = await envelopeOf(response)
  if (parsed === null) {
    return { ok: false, detail: MASTER_UNAVAILABLE.detail, code: MASTER_UNAVAILABLE.code }
  }
  if (!response.ok) return { ok: false, ...envelopeFields(parsed) }
  if (!Array.isArray(parsed.admins)) {
    return { ok: false, detail: MASTER_UNAVAILABLE.detail, code: MASTER_UNAVAILABLE.code }
  }
  return {
    ok: true,
    admins: parsed.admins.flatMap((row: unknown) => {
      const admin = adminUserFrom(row)
      return admin !== null ? [admin] : []
    }),
  }
}

/** Create an ordinary admin (POST /api/admin-users); the backend refuses
    malformed addresses, master-listed ones and duplicates by envelope. */
export async function createAdminUser(
  email: string,
  accessLevel: AdminAccessLevel = 'full',
  /** The new admin's data scope (pr_0024); undefined = no constraint on
      that dimension (JSON drops undefined, and the backend reads absent
      as unconstrained). */
  businessUnit?: string,
  businessPartner?: string,
  deliveryHead?: string,
  /** pr_0030 — whether the new admin may download employees' evaluation
      forms; true is the create-time default. */
  canDownloadReviews: boolean = true,
): Promise<AdminUserActionResult> {
  let response: Response
  try {
    response = await apiFetch('/api/admin-users', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email,
        accessLevel,
        businessUnit,
        businessPartner,
        deliveryHead,
        canDownloadReviews,
      }),
    })
  } catch {
    return { ok: false, detail: NETWORK_UNAVAILABLE.detail, code: NETWORK_UNAVAILABLE.code }
  }
  const parsed = await envelopeOf(response)
  if (parsed === null) {
    return { ok: false, detail: MASTER_UNAVAILABLE.detail, code: MASTER_UNAVAILABLE.code }
  }
  if (!response.ok) return { ok: false, ...envelopeFields(parsed) }
  const admin = adminUserFrom(parsed)
  if (admin === null) {
    return { ok: false, detail: MASTER_UNAVAILABLE.detail, code: MASTER_UNAVAILABLE.code }
  }
  return { ok: true, admin }
}

async function setAdminUserStatus(
  adminAccountId: number,
  action: 'deactivate' | 'reactivate',
): Promise<AdminUserActionResult> {
  let response: Response
  try {
    response = await apiFetch(`/api/admin-users/${adminAccountId}/${action}`, {
      method: 'POST',
    })
  } catch {
    return { ok: false, detail: NETWORK_UNAVAILABLE.detail, code: NETWORK_UNAVAILABLE.code }
  }
  const parsed = await envelopeOf(response)
  if (parsed === null) {
    return { ok: false, detail: MASTER_UNAVAILABLE.detail, code: MASTER_UNAVAILABLE.code }
  }
  if (!response.ok) return { ok: false, ...envelopeFields(parsed) }
  const admin = adminUserFrom(parsed)
  if (admin === null) {
    return { ok: false, detail: MASTER_UNAVAILABLE.detail, code: MASTER_UNAVAILABLE.code }
  }
  return { ok: true, admin }
}

/** Take an admin's console access away; the loss applies at their next
    request (the backend re-resolves the role every time). */
export function deactivateAdminUser(adminAccountId: number): Promise<AdminUserActionResult> {
  return setAdminUserStatus(adminAccountId, 'deactivate')
}

/** Resume a deactivated admin row, clearing its deactivation stamps. */
export function reactivateAdminUser(adminAccountId: number): Promise<AdminUserActionResult> {
  return setAdminUserStatus(adminAccountId, 'reactivate')
}

/** The master admin's ledger: newest first, windowed, filterable by action
    and actor (the page reads it one window at a time). */
export async function fetchAdminActivity(query: {
  limit: number
  offset: number
  /** ISO instant; only ledger rows at or after it come back (the When
      filter). Absent/null = the ledger's whole history. */
  since?: string | null
}): Promise<AdminActivityResult> {
  let response: Response
  try {
    const params = new URLSearchParams({
      limit: String(query.limit),
      offset: String(query.offset),
    })
    if (query.since !== undefined && query.since !== null && query.since !== '') {
      params.set('since', query.since)
    }
    response = await apiFetch(`/api/admin-activity?${params}`)
  } catch {
    return { ok: false, detail: NETWORK_UNAVAILABLE.detail, code: NETWORK_UNAVAILABLE.code }
  }
  const parsed = await envelopeOf(response)
  if (parsed === null) {
    return { ok: false, detail: MASTER_UNAVAILABLE.detail, code: MASTER_UNAVAILABLE.code }
  }
  if (!response.ok) return { ok: false, ...envelopeFields(parsed) }
  if (!Array.isArray(parsed.entries) || typeof parsed.total !== 'number') {
    return { ok: false, detail: MASTER_UNAVAILABLE.detail, code: MASTER_UNAVAILABLE.code }
  }
  return {
    ok: true,
    entries: parsed.entries.flatMap((row: unknown) => {
      const entry = adminActivityFrom(row)
      return entry !== null ? [entry] : []
    }),
    total: parsed.total,
    limit: typeof parsed.limit === 'number' ? parsed.limit : query.limit,
    offset: typeof parsed.offset === 'number' ? parsed.offset : query.offset,
  }
}

/** The exact uploaded file behind a ledger row — byte-for-byte what the
    admin submitted (rows over the storage cap answer csv_absent instead). */
export async function downloadAdminActivityCsv(
  logId: number,
): Promise<AdminActivityCsvResult> {
  let response: Response
  try {
    response = await apiFetch(`/api/admin-activity/${logId}/csv`)
  } catch {
    return { ok: false, detail: NETWORK_UNAVAILABLE.detail, code: NETWORK_UNAVAILABLE.code }
  }
  if (!response.ok) {
    const parsed = await envelopeOf(response)
    if (parsed === null) return { ok: false, ...MASTER_UNAVAILABLE }
    return { ok: false, ...envelopeFields(parsed) }
  }
  return { ok: true, blob: await response.blob() }
}


/** Set (or clear — null = no constraint on that dimension) an admin's
    data scope (pr_0024): the three dimensions every employee-data surface
    narrows to, AND-composed. The payload IS the scope — full replace, the
    same rule the access ladder follows. The change applies at their next
    request, like the access ladder above. */
export async function setAdminUserScope(
  adminAccountId: number,
  scope: {
    businessUnit: string | null
    businessPartner: string | null
    deliveryHead: string | null
  },
): Promise<AdminUserActionResult> {
  let response: Response
  try {
    response = await fetch(`${API_BASE}/api/admin-users/${adminAccountId}/scope`, {
      method: 'POST',
      credentials: CREDENTIALS,
      headers: { 'Content-Type': 'application/json', ...identityHeaders() },
      body: JSON.stringify(scope),
    })
  } catch {
    return { ok: false, detail: NETWORK_UNAVAILABLE.detail, code: NETWORK_UNAVAILABLE.code }
  }
  const parsed = await envelopeOf(response)
  if (parsed === null) {
    return { ok: false, detail: MASTER_UNAVAILABLE.detail, code: MASTER_UNAVAILABLE.code }
  }
  if (!response.ok) return { ok: false, ...envelopeFields(parsed) }
  const admin = adminUserFrom(parsed)
  if (admin === null) {
    return { ok: false, detail: MASTER_UNAVAILABLE.detail, code: MASTER_UNAVAILABLE.code }
  }
  return { ok: true, admin }
}

/** Move an admin along the Users-surface ladder (module D): the change
    applies at the admin's next request — every capability gate re-reads the
    column, so no re-sign-in is needed. */
export async function setAdminUserAccess(
  adminAccountId: number,
  accessLevel: AdminAccessLevel,
  /** pr_0030 — the download permission rides the same dialog: the master
      flips it alongside the ladder word, one request records both. */
  canDownloadReviews: boolean = true,
): Promise<AdminUserActionResult> {
  let response: Response
  try {
    response = await apiFetch(`/api/admin-users/${adminAccountId}/access`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ accessLevel, canDownloadReviews }),
    })
  } catch {
    return { ok: false, detail: NETWORK_UNAVAILABLE.detail, code: NETWORK_UNAVAILABLE.code }
  }
  const parsed = await envelopeOf(response)
  if (parsed === null) {
    return { ok: false, detail: MASTER_UNAVAILABLE.detail, code: MASTER_UNAVAILABLE.code }
  }
  if (!response.ok) return { ok: false, ...envelopeFields(parsed) }
  const admin = adminUserFrom(parsed)
  if (admin === null) {
    return { ok: false, detail: MASTER_UNAVAILABLE.detail, code: MASTER_UNAVAILABLE.code }
  }
  return { ok: true, admin }
}
