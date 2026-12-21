/** The Manager View's API client — one file because the manager view's calls
    are one concern; every shared seam (identity header, credentials, the
    envelope parsers, the review wire parser) is imported from api.ts rather
    than re-derived here. Cross-shape parsing follows the api.ts contract:
    the wire payload is only trusted field by field. */

import {
  apiFetch,
  employeeFrom,
  envelopeFields,
  envelopeOf,
  isRecord,
  reviewStatusFrom,
  selfEvaluationFrom,
  selfEvaluationResponse,
  supportingDocumentFrom,
} from './api'
import type {
  DelegatedReviewWire,
  DelegatedReviewsResult,
  DelegationAssignResult,
  DelegationWire,
  DelegationsResult,
  DocumentSummary,
  DocumentSummaryStatus,
  EvaluationDocumentSummary,
  ManagerCommentsPartial,
  ManagerMeeting,
  ManagerMeetingCreateResult,
  ManagerMeetingDraft,
  ManagerMeetingMode,
  ManagerMeetingStatus,
  ManagerMeetingsResult,
  ManagerReminderResult,
  ManagerProgressEntry,
  ManagerProgressResult,
  ManagerReporteesResult,
  ManagerStatusResult,
  MeetingConflictOffer,
  ReporteeDocumentSummaryResult,
  ReviewDocumentsResult,
  ReviewStatus,
  ReviewStatusWire,
  RosterCsvExportResult,
  SelfEvaluationApiResult,
  SelfEvaluationWire,
  SupportingDocument,
  SupportingDocumentDownloadResult,
  SupportingDocumentEmailPreviewResult,
  SupportingDocumentListResult,
} from './types'

const NETWORK_UNAVAILABLE = {
  detail: 'Could not reach the review API. Check that the backend is running.',
  code: 'network_error',
}

const MANAGER_UNAVAILABLE = {
  detail: 'The manager view is only available where the review API is running.',
  code: 'unsupported_environment',
}

function meetingModeOf(value: unknown): ManagerMeetingMode | null {
  return value === 'ONLINE' || value === 'IN_PERSON' ? value : null
}

function meetingFrom(value: unknown): ManagerMeeting | null {
  if (!isRecord(value)) return null
  const employee = employeeFrom(value.employee)
  if (employee === null) return null
  const mode = meetingModeOf(value.mode)
  if (
    typeof value.meetingId !== 'number' ||
    mode === null ||
    typeof value.startsAt !== 'string' ||
    typeof value.endsAt !== 'string'
  ) {
    return null
  }
  return {
    meetingId: value.meetingId,
    employee,
    startsAt: value.startsAt,
    endsAt: value.endsAt,
    mode,
    title: typeof value.title === 'string' ? value.title : '',
    note: typeof value.note === 'string' ? value.note : '',
    status: value.status === 'CANCELLED' ? 'CANCELLED' : 'SCHEDULED',
  }
}

/** GET /api/manager/reportees — the board read. `statuses` (the wire words,
    repeated query params), the header's search word, the three roster facet
    picks and the page slice all narrow server-side; the response's `total`
    counts what the filters kept before the slice, so the board footer reads
    the server's own count. Omitting page keeps the whole filtered list —
    the header's counts, facet lists and the scheduler read it whole. */
export interface ManagerReporteesQuery {
  statuses?: readonly ReviewStatus[]
  page?: number
  pageSize?: number
  search?: string
  account?: string
  project?: string
  businessUnit?: string
  location?: string
}

export async function fetchManagerReportees(
  query: ManagerReporteesQuery = {},
): Promise<ManagerReporteesResult> {
  const params = new URLSearchParams()
  for (const status of query.statuses ?? []) params.append('status', status)
  if (query.page !== undefined) params.set('page', String(query.page))
  if (query.pageSize !== undefined) params.set('pageSize', String(query.pageSize))
  if ((query.search ?? '').trim() !== '') params.set('search', query.search!.trim())
  if ((query.account ?? '') !== '') params.set('account', query.account!)
  if ((query.project ?? '') !== '') params.set('project', query.project!)
  if ((query.businessUnit ?? '') !== '') params.set('businessUnit', query.businessUnit!)
  if ((query.location ?? '') !== '') params.set('location', query.location!)
  const queryString = params.size > 0 ? `?${params.toString()}` : ''
  let response: Response
  try {
    response = await apiFetch(`/api/manager/reportees${queryString}`)
  } catch {
    return { ok: false, ...NETWORK_UNAVAILABLE }
  }
  const parsed = await envelopeOf(response)
  if (parsed === null) return { ok: false, ...MANAGER_UNAVAILABLE }
  if (!response.ok) return { ok: false, ...envelopeFields(parsed) }
  if (!Array.isArray(parsed.reportees)) return { ok: false, ...MANAGER_UNAVAILABLE }
  const reportees = parsed.reportees.flatMap((entry: unknown) => {
    const one = reviewStatusFrom(entry)
    return one !== null ? [one] : []
  }) as ReviewStatusWire[]
  const total = typeof parsed.total === 'number' ? parsed.total : reportees.length
  return { ok: true, reportees, total }
}

/** The two team-board exports' query: the board's narrowing (the tile
    statuses, the search word, the three roster facets) plus, when the
    selection mode has explicit picks, those employee ids — repeated query
    params both, so the server answers exactly the list on screen. */
export interface ManagerExportQuery {
  statuses?: readonly ReviewStatus[]
  search?: string
  account?: string
  project?: string
  businessUnit?: string
  location?: string
  employeeIds?: readonly string[]
}

function managerExportParams(query: ManagerExportQuery): string {
  const params = new URLSearchParams()
  for (const status of query.statuses ?? []) params.append('status', status)
  if ((query.search ?? '').trim() !== '') params.set('search', query.search!.trim())
  if ((query.account ?? '') !== '') params.set('account', query.account!)
  if ((query.project ?? '') !== '') params.set('project', query.project!)
  if ((query.businessUnit ?? '') !== '') params.set('businessUnit', query.businessUnit!)
  if ((query.location ?? '') !== '') params.set('location', query.location!)
  for (const employeeId of query.employeeIds ?? []) params.append('employeeId', employeeId)
  return params.size > 0 ? `?${params.toString()}` : ''
}

/** GET /api/manager/reportees/export/forms — the bulk ZIP's payload: every
    submitted review document the composed narrowing matches (no paging), in
    the /evaluations/me wire shape — one parser covers the document family.
    Forms still in the employee's hands never ride the answer, so an empty
    selection of pending rows simply returns zero documents. */
export async function fetchReporteeExportForms(
  query: ManagerExportQuery = {},
): Promise<ReviewDocumentsResult> {
  let response: Response
  try {
    response = await apiFetch(`/api/manager/reportees/export/forms${managerExportParams(query)}`)
  } catch {
    return { ok: false, ...NETWORK_UNAVAILABLE }
  }
  const parsed = await envelopeOf(response)
  if (parsed === null) return { ok: false, ...MANAGER_UNAVAILABLE }
  if (!response.ok) return { ok: false, ...envelopeFields(parsed) }
  if (!Array.isArray(parsed.evaluations)) return { ok: false, ...MANAGER_UNAVAILABLE }
  const reviews = parsed.evaluations.flatMap((entry: unknown) => {
    const document = selfEvaluationFrom(entry)
    return document !== null ? [document] : []
  }) as SelfEvaluationWire[]
  return { ok: true, reviews }
}

/** GET /api/manager/reportees/export/status — the team status CSV: every
    employee row the composed narrowing matches (no paging), the roster
    columns the admin exports use plus the board's tag word and the
    submitted date. Served as a blob through the browser's download seam,
    with the content-type check the other CSV reads run. */
export async function fetchReporteeStatusCsv(
  query: ManagerExportQuery = {},
): Promise<RosterCsvExportResult> {
  let response: Response
  try {
    response = await apiFetch(`/api/manager/reportees/export/status${managerExportParams(query)}`)
  } catch {
    return { ok: false, ...NETWORK_UNAVAILABLE }
  }
  if (!response.ok) {
    const parsed = await envelopeOf(response)
    if (parsed === null) return { ok: false, ...MANAGER_UNAVAILABLE }
    return { ok: false, ...envelopeFields(parsed) }
  }
  if (!(response.headers.get('content-type') ?? '').startsWith('application/csv')) {
    return { ok: false, ...MANAGER_UNAVAILABLE }
  }
  return { ok: true, blob: await response.blob() }
}

/** POST /api/manager/reportees/{id}/reminder — the board's Send reminder:
    the admin reminder's one email path, sent under this manager's own
    mailbox. A backend skip (already submitted since the page loaded, an
    inactive row) answers 200 with sent=false; the client reads it as a
    failure whose detail says why, so the card never flips to "Reminder
    sent" for mail that did not leave. */
const REMINDER_SKIP_WORDS: Record<string, string> = {
  already_submitted: 'The self-evaluation was already submitted.',
  inactive: 'This employee is inactive in the roster.',
  not_found: 'This employee is no longer in the roster.',
}

export async function sendReporteeReminder(
  employeeId: string,
): Promise<ManagerReminderResult> {
  let response: Response
  try {
    response = await apiFetch(
      `/api/manager/reportees/${encodeURIComponent(employeeId)}/reminder`,
      { method: 'POST' },
    )
  } catch {
    return { ok: false, ...NETWORK_UNAVAILABLE }
  }
  const parsed = await envelopeOf(response)
  if (parsed === null) return { ok: false, ...MANAGER_UNAVAILABLE }
  if (!response.ok) return { ok: false, ...envelopeFields(parsed) }
  if (parsed.sent === true) return { ok: true }
  const skip =
    typeof parsed.skipped === 'string' ? REMINDER_SKIP_WORDS[parsed.skipped] : undefined
  return {
    ok: false,
    detail: skip ?? 'The reminder could not be sent. Please try again.',
    code: typeof parsed.skipped === 'string' ? parsed.skipped : 'reminder_not_sent',
  }
}

/** GET /api/manager/status — the route shell's gate probe. FALSE is a real
    answer (a signed-in employee who is not a reporting manager); only an
    unreachable API refuses the question. */
export async function fetchManagerStatus(): Promise<ManagerStatusResult> {
  let response: Response
  try {
    response = await apiFetch('/api/manager/status')
  } catch {
    return { ok: false, ...NETWORK_UNAVAILABLE }
  }
  const parsed = await envelopeOf(response)
  if (parsed === null) return { ok: false, ...MANAGER_UNAVAILABLE }
  if (!response.ok) return { ok: false, ...envelopeFields(parsed) }
  if (typeof parsed.isManager !== 'boolean') return { ok: false, ...MANAGER_UNAVAILABLE }
  // The flag is additive: an older backend that omits it reads false, so
  // the SPA's shell stays today's shape until the endpoint ships it.
  return { ok: true, isManager: parsed.isManager, managesManagers: parsed.managesManagers === true }
}

export async function fetchReporteeEvaluation(
  employeeId: string,
): Promise<SelfEvaluationApiResult> {
  let response: Response
  try {
    response = await apiFetch(`/api/manager/reportees/${encodeURIComponent(employeeId)}/evaluation`)
  } catch {
    return { ok: false, ...NETWORK_UNAVAILABLE }
  }
  return selfEvaluationResponse(response)
}

/** GET /api/manager/reportees/{id}/documents — the reportee's attached
    documents, the same wire shape the employee's own documents list serves.
    A 409/403 answers the review's own gates; only an unreachable API refuses
    the question outright. */
export async function fetchReporteeDocuments(
  employeeId: string,
): Promise<SupportingDocumentListResult> {
  let response: Response
  try {
    response = await apiFetch(`/api/manager/reportees/${encodeURIComponent(employeeId)}/documents`)
  } catch {
    return { ok: false, ...NETWORK_UNAVAILABLE }
  }
  const parsed = await envelopeOf(response)
  if (parsed === null) return { ok: false, ...MANAGER_UNAVAILABLE }
  if (!response.ok) return { ok: false, ...envelopeFields(parsed) }
  if (!Array.isArray(parsed.documents)) return { ok: false, ...MANAGER_UNAVAILABLE }
  return {
    ok: true,
    documents: parsed.documents.flatMap((entry: unknown) => {
      const document = supportingDocumentFrom(entry)
      return document !== null ? [document] : []
    }),
  }
}

/** GET /api/manager/reportees/{id}/documents/{documentId}/content — the
    attachment's bytes, read through the same reportee gates; the browser
    consumes the returned blob (inline view or download anchor). */
export async function downloadReporteeDocument(
  employeeId: string,
  documentId: number,
): Promise<SupportingDocumentDownloadResult> {
  let response: Response
  try {
    response = await apiFetch(`/api/manager/reportees/${encodeURIComponent(employeeId)}/documents/${documentId}/content`)
  } catch {
    return { ok: false, ...NETWORK_UNAVAILABLE }
  }
  if (!response.ok) {
    const parsed = await envelopeOf(response)
    if (parsed === null) return { ok: false, ...MANAGER_UNAVAILABLE }
    return { ok: false, ...envelopeFields(parsed) }
  }
  return { ok: true, blob: await response.blob() }
}

/** GET /api/manager/reportees/{id}/documents/{documentId}/preview — an
    attached .eml/.msg as its parsed fields, read through the same reportee
    gates; the body is plain text by the time it reaches the browser. */
export async function previewReporteeDocument(
  employeeId: string,
  documentId: number,
): Promise<SupportingDocumentEmailPreviewResult> {
  let response: Response
  try {
    response = await apiFetch(`/api/manager/reportees/${encodeURIComponent(employeeId)}/documents/${documentId}/preview`)
  } catch {
    return { ok: false, ...NETWORK_UNAVAILABLE }
  }
  if (!response.ok) {
    const parsed = await envelopeOf(response)
    if (parsed === null) return { ok: false, ...MANAGER_UNAVAILABLE }
    return { ok: false, ...envelopeFields(parsed) }
  }
  const parsed = await envelopeOf(response)
  if (parsed === null) return { ok: false, ...MANAGER_UNAVAILABLE }
  if (
    !isRecord(parsed) ||
    typeof parsed.body !== 'string' ||
    !(parsed.subject === null || typeof parsed.subject === 'string') ||
    !(parsed.sender === null || typeof parsed.sender === 'string') ||
    !(parsed.recipients === null || typeof parsed.recipients === 'string') ||
    !(parsed.sentAt === null || typeof parsed.sentAt === 'string') ||
    !(parsed.html === null || typeof parsed.html === 'string')
  ) {
    return { ok: false, ...MANAGER_UNAVAILABLE }
  }
  return {
    ok: true,
    preview: {
      subject: parsed.subject,
      sender: parsed.sender,
      recipients: parsed.recipients,
      sentAt: parsed.sentAt,
      body: parsed.body,
      html: parsed.html,
    },
  }
}

function documentSummaryFrom(value: unknown): DocumentSummary | null {
  if (!isRecord(value)) return null
  const status = value.status
  if (
    typeof value.documentId !== 'number' ||
    typeof value.fileName !== 'string' ||
    (status !== 'summarized' &&
      status !== 'document_not_summarizable' &&
      status !== 'document_empty')
  ) {
    return null
  }
  const summary = value.summary
  if (!(summary === null || typeof summary === 'string')) return null
  return {
    documentId: value.documentId,
    fileName: value.fileName,
    status: status as DocumentSummaryStatus,
    summary,
  }
}

/** GET /api/manager/reportees/{id}/documents/summary — the AI summaries:
    served from the stored row while its fingerprint is fresh, generated
    (and stored) when the attachments changed. The consolidated lead rides
    the same payload when two or more documents produced summaries. A skip
    (an image, an empty file) is a status inside the payload, never an
    error; the backend's own envelopes (not configured, unavailable,
    context ceiling, the reportee gates) ride the error branch field by
    field. */
export async function fetchReporteeDocumentSummary(
  employeeId: string,
): Promise<ReporteeDocumentSummaryResult> {
  const parsed = await rawDocumentSummary(employeeId, '')
  if (parsed === null) return { ok: false, ...MANAGER_UNAVAILABLE }
  return documentSummaryPayload(parsed)
}

/** GET /api/manager/reportees/{id}/documents/summary/stored — the read-only
    probe the review page opens with: the stored summaries when fresh, an
    empty documents list when nothing is stored or the attachments changed.
    Never generates, so it is safe to call on every open. */
export async function fetchStoredReporteeDocumentSummary(
  employeeId: string,
): Promise<ReporteeDocumentSummaryResult> {
  const parsed = await rawDocumentSummary(employeeId, '/stored')
  if (parsed === null) return { ok: false, ...MANAGER_UNAVAILABLE }
  return documentSummaryPayload(parsed)
}

async function rawDocumentSummary(
  employeeId: string,
  suffix: string,
): Promise<Record<string, unknown> | null> {
  let response: Response
  try {
    response = await apiFetch(
      `/api/manager/reportees/${encodeURIComponent(employeeId)}/documents/summary${suffix}`,
    )
  } catch {
    return { ...NETWORK_UNAVAILABLE }
  }
  const parsed = await envelopeOf(response)
  if (parsed === null) return null
  if (!response.ok) return { ...envelopeFields(parsed) }
  return isRecord(parsed) ? parsed : null
}

function documentSummaryPayload(parsed: Record<string, unknown>): ReporteeDocumentSummaryResult {
  if (!Array.isArray(parsed.documents)) return { ok: false, ...MANAGER_UNAVAILABLE }
  return {
    ok: true,
    data: {
      documents: parsed.documents.flatMap((entry: unknown) => {
        const one = documentSummaryFrom(entry)
        return one !== null ? [one] : []
      }),
      consolidatedSummary:
        typeof parsed.consolidatedSummary === 'string' ? parsed.consolidatedSummary : null,
    } satisfies EvaluationDocumentSummary,
  }
}

export async function saveManagerComments(
  employeeId: string,
  patch: ManagerCommentsPartial,
): Promise<SelfEvaluationApiResult> {
  let response: Response
  try {
    response = await apiFetch(
      `/api/manager/reportees/${encodeURIComponent(employeeId)}/manager-comments`,
      {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(patch),
      },
    )
  } catch {
    return { ok: false, ...NETWORK_UNAVAILABLE }
  }
  return selfEvaluationResponse(response)
}

/** POST /api/manager/reportees/{id}/submit-review — the manager's Submit:
    closes their evaluation for good; the backend refuses with its own
    envelopes when the review is done or the required slots are empty. */
export async function submitReporteeReview(
  employeeId: string,
): Promise<SelfEvaluationApiResult> {
  let response: Response
  try {
    response = await apiFetch(
      `/api/manager/reportees/${encodeURIComponent(employeeId)}/submit-review`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
      },
    )
  } catch {
    return { ok: false, ...NETWORK_UNAVAILABLE }
  }
  return selfEvaluationResponse(response)
}

/** GET /api/manager/meetings — the manager's upcoming schedule, ascending. */
export async function fetchManagerMeetings(): Promise<ManagerMeetingsResult> {
  let response: Response
  try {
    response = await apiFetch('/api/manager/meetings')
  } catch {
    return { ok: false, ...NETWORK_UNAVAILABLE }
  }
  const parsed = await envelopeOf(response)
  if (parsed === null) return { ok: false, ...MANAGER_UNAVAILABLE }
  if (!response.ok) return { ok: false, ...envelopeFields(parsed) }
  if (!Array.isArray(parsed.meetings)) return { ok: false, ...MANAGER_UNAVAILABLE }
  const meetings = parsed.meetings.flatMap((entry: unknown) => {
    const one = meetingFrom(entry)
    return one !== null ? [one] : []
  })
  return { ok: true, meetings }
}

/** The 409 meeting_conflict payload rides the error envelope as camelCase
    keys; absent on every other failure. */
function conflictOfferFrom(parsed: Record<string, unknown>): MeetingConflictOffer | null {
  if (
    typeof parsed.busyEmployeeName !== 'string' ||
    typeof parsed.busyStartsAt !== 'string' ||
    typeof parsed.busyEndsAt !== 'string' ||
    typeof parsed.sameReportee !== 'boolean'
  ) {
    return null
  }
  return {
    busyEmployeeName: parsed.busyEmployeeName,
    busyStartsAt: parsed.busyStartsAt,
    busyEndsAt: parsed.busyEndsAt,
    sameReportee: parsed.sameReportee,
  }
}

export async function createManagerMeeting(
  draft: ManagerMeetingDraft,
): Promise<ManagerMeetingCreateResult> {
  let response: Response
  try {
    response = await apiFetch('/api/manager/meetings', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(draft),
    })
  } catch {
    return { ok: false, ...NETWORK_UNAVAILABLE }
  }
  const parsed = await envelopeOf(response)
  if (parsed === null) return { ok: false, ...MANAGER_UNAVAILABLE }
  if (!response.ok) {
    // The conflict payload rides the same envelope; other failures carry
    // none, so the field stays optional on the result for the scheduler.
    const conflict = conflictOfferFrom(parsed)
    return {
      ok: false,
      ...envelopeFields(parsed),
      ...(conflict === null ? {} : { conflict }),
    }
  }
  const meeting = meetingFrom(parsed)
  if (meeting === null) return { ok: false, ...MANAGER_UNAVAILABLE }
  return { ok: true, meeting }
}

export async function cancelManagerMeeting(
  meetingId: number,
): Promise<ManagerMeetingCreateResult> {
  let response: Response
  try {
    response = await apiFetch(`/api/manager/meetings/${meetingId}/cancel`, {
      method: 'POST',
    })
  } catch {
    return { ok: false, ...NETWORK_UNAVAILABLE }
  }
  const parsed = await envelopeOf(response)
  if (parsed === null) return { ok: false, ...MANAGER_UNAVAILABLE }
  if (!response.ok) return { ok: false, ...envelopeFields(parsed) }
  const meeting = meetingFrom(parsed)
  if (meeting === null) return { ok: false, ...MANAGER_UNAVAILABLE }
  return { ok: true, meeting }
}

function delegationFrom(value: unknown): DelegationWire | null {
  if (!isRecord(value)) return null
  const delegate = employeeFrom(value.delegate)
  if (delegate === null || typeof value.delegationId !== 'number') return null
  if (!Array.isArray(value.coveringEmployees)) return null
  if (!(value.startsOn === null || typeof value.startsOn === 'string')) return null
  if (!(value.endsOn === null || typeof value.endsOn === 'string')) return null
  const assignedBy = value.assignedBy
  const status = value.status
  if (assignedBy !== 'MANAGER' && assignedBy !== 'HR' && assignedBy !== 'ADMIN') return null
  if (status !== 'ACTIVE' && status !== 'ENDED') return null
  return {
    delegationId: value.delegationId,
    delegate,
    teamWide: value.teamWide === true,
    coveringEmployees: value.coveringEmployees.flatMap((entry: unknown) => {
      const one = employeeFrom(entry)
      return one !== null ? [one] : []
    }),
    startsOn: value.startsOn,
    endsOn: value.endsOn,
    assignedBy,
    status,
  }
}

/** GET /api/manager/delegations — the active coverage configuration beside
    the roster's reporting managers (the assign modal's delegate list). */
export async function fetchMyCoverage(): Promise<DelegationsResult> {
  let response: Response
  try {
    response = await apiFetch('/api/manager/delegations')
  } catch {
    return { ok: false, ...NETWORK_UNAVAILABLE }
  }
  const parsed = await envelopeOf(response)
  if (parsed === null) return { ok: false, ...MANAGER_UNAVAILABLE }
  if (!response.ok) return { ok: false, ...envelopeFields(parsed) }
  if (!Array.isArray(parsed.delegations) || !Array.isArray(parsed.peers)) {
    return { ok: false, ...MANAGER_UNAVAILABLE }
  }
  return {
    ok: true,
    delegations: parsed.delegations.flatMap((entry: unknown) => {
      const one = delegationFrom(entry)
      return one !== null ? [one] : []
    }),
    peers: parsed.peers.flatMap((entry: unknown) => {
      if (!isRecord(entry)) return []
      const employee = employeeFrom(entry.employee)
      if (employee === null) return []
      const roles = Array.isArray(entry.roles)
        ? entry.roles.filter((role: unknown): role is string => typeof role === 'string')
        : []
      return [{ employee, roles }]
    }),
  }
}

/** POST /api/manager/delegations — hand coverage to a peer; assigning
    supersedes the previous active configuration. */
export async function assignCoverage(
  draft: { delegateId: string; employeeIds: string[] | null; startsOn: string | null; endsOn: string | null },
): Promise<DelegationAssignResult> {
  let response: Response
  try {
    response = await apiFetch('/api/manager/delegations', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(draft),
    })
  } catch {
    return { ok: false, ...NETWORK_UNAVAILABLE }
  }
  const parsed = await envelopeOf(response)
  if (parsed === null) return { ok: false, ...MANAGER_UNAVAILABLE }
  if (!response.ok) return { ok: false, ...envelopeFields(parsed) }
  const delegation = delegationFrom(parsed)
  if (delegation === null) return { ok: false, ...MANAGER_UNAVAILABLE }
  return { ok: true, delegation }
}

/** POST /api/manager/delegations/{id}/end — owner-only, idempotent. */
export async function endManagerCoverage(delegationId: number): Promise<DelegationAssignResult> {
  let response: Response
  try {
    response = await apiFetch(`/api/manager/delegations/${delegationId}/end`, {
      method: 'POST',
    })
  } catch {
    return { ok: false, ...NETWORK_UNAVAILABLE }
  }
  const parsed = await envelopeOf(response)
  if (parsed === null) return { ok: false, ...MANAGER_UNAVAILABLE }
  if (!response.ok) return { ok: false, ...envelopeFields(parsed) }
  const delegation = delegationFrom(parsed)
  if (delegation === null) return { ok: false, ...MANAGER_UNAVAILABLE }
  return { ok: true, delegation }
}

function delegatedReviewFrom(value: unknown): DelegatedReviewWire | null {
  if (!isRecord(value)) return null
  const employee = employeeFrom(value.employee)
  const delegatedBy = typeof value.delegatedBy === 'string' ? value.delegatedBy : null
  const assignedBy = value.assignedBy
  const status = typeof value.status === 'string' ? (value.status as ReviewStatus) : null
  if (employee === null || delegatedBy === null || status === null) return null
  if (assignedBy !== 'MANAGER' && assignedBy !== 'HR' && assignedBy !== 'ADMIN') return null
  const submittedAt = value.submittedAt
  const coveredUntil = value.coveredUntil
  if (!(submittedAt === null || typeof submittedAt === 'string')) return null
  if (!(coveredUntil === null || typeof coveredUntil === 'string')) return null
  return { employee, status, submittedAt, delegatedBy, assignedBy, coveredUntil }
}

/** GET /api/manager/delegated-reviews — the "Delegated to me" board. With
    page params the server slices like the direct-report board; without them
    the whole covered list answers (the overview header's counts read it). */
export async function fetchDelegatedReviews(
  query: { page?: number; pageSize?: number } = {},
): Promise<DelegatedReviewsResult> {
  const params = new URLSearchParams()
  if (query.page !== undefined) params.set('page', String(query.page))
  if (query.pageSize !== undefined) params.set('pageSize', String(query.pageSize))
  const queryString = params.size > 0 ? `?${params.toString()}` : ''
  let response: Response
  try {
    response = await apiFetch(`/api/manager/delegated-reviews${queryString}`)
  } catch {
    return { ok: false, ...NETWORK_UNAVAILABLE }
  }
  const parsed = await envelopeOf(response)
  if (parsed === null) return { ok: false, ...MANAGER_UNAVAILABLE }
  if (!response.ok) return { ok: false, ...envelopeFields(parsed) }
  if (!Array.isArray(parsed.reviews)) return { ok: false, ...MANAGER_UNAVAILABLE }
  const reviews = parsed.reviews.flatMap((entry: unknown) => {
    const one = delegatedReviewFrom(entry)
    return one !== null ? [one] : []
  }) as DelegatedReviewWire[]
  const total = typeof parsed.total === 'number' ? parsed.total : reviews.length
  return { ok: true, reviews, total }
}

/** GET /api/manager/manager-progress — the Manager Progress tab's read:
    the direct reports who are themselves reporting managers, each beside
    their team's status counts keyed by the board's wire words. */
export async function fetchManagerProgress(): Promise<ManagerProgressResult> {
  let response: Response
  try {
    response = await apiFetch('/api/manager/manager-progress')
  } catch {
    return { ok: false, ...NETWORK_UNAVAILABLE }
  }
  const parsed = await envelopeOf(response)
  if (parsed === null) return { ok: false, ...MANAGER_UNAVAILABLE }
  if (!response.ok) return { ok: false, ...envelopeFields(parsed) }
  if (!Array.isArray(parsed.managers)) return { ok: false, ...MANAGER_UNAVAILABLE }
  const managers = parsed.managers.flatMap((entry: unknown) => {
    const one = managerProgressEntryFrom(entry)
    return one !== null ? [one] : []
  }) as ManagerProgressEntry[]
  return { ok: true, managers }
}

function managerProgressEntryFrom(value: unknown): ManagerProgressEntry | null {
  if (!isRecord(value)) return null
  const employee = employeeFrom(value.employee)
  if (employee === null) return null
  if (typeof value.teamSize !== 'number' || !isRecord(value.statusCounts)) return null
  const statusCounts: Record<string, number> = {}
  for (const [word, count] of Object.entries(value.statusCounts)) {
    if (typeof count !== 'number') return null
    statusCounts[word] = count
  }
  // The coverage pair: optional on the wire (older backends omit it), and
  // only trusted when every element is a name string.
  let delegatedCount: number | undefined
  let delegates: string[] | undefined
  if (typeof value.delegatedCount === 'number') delegatedCount = value.delegatedCount
  if (Array.isArray(value.delegates) && value.delegates.every((one) => typeof one === 'string')) {
    delegates = value.delegates as string[]
  }
  return { employee, teamSize: value.teamSize, statusCounts, delegatedCount, delegates }
}

/** GET /api/manager/delegated-reviews/{id}/evaluation — the covered read. */
export async function fetchDelegatedEvaluation(
  employeeId: string,
): Promise<SelfEvaluationApiResult> {
  let response: Response
  try {
    response = await apiFetch(`/api/manager/delegated-reviews/${encodeURIComponent(employeeId)}/evaluation`)
  } catch {
    return { ok: false, ...NETWORK_UNAVAILABLE }
  }
  return selfEvaluationResponse(response)
}

/** PATCH /api/manager/delegated-reviews/{id}/manager-comments — the covered
    columns save, rule-set identical to the owner's. */
export async function saveDelegatedComments(
  employeeId: string,
  patch: ManagerCommentsPartial,
): Promise<SelfEvaluationApiResult> {
  let response: Response
  try {
    response = await apiFetch(
      `/api/manager/delegated-reviews/${encodeURIComponent(employeeId)}/manager-comments`,
      {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(patch),
      },
    )
  } catch {
    return { ok: false, ...NETWORK_UNAVAILABLE }
  }
  return selfEvaluationResponse(response)
}

/** POST /api/manager/delegated-reviews/{id}/submit-review — the covered
    Submit: closes the covered evaluation the same way the owner's does;
    the backend refuses with its own envelopes when the review is done or
    the required slots are empty. */
export async function submitDelegatedReview(
  employeeId: string,
): Promise<SelfEvaluationApiResult> {
  let response: Response
  try {
    response = await apiFetch(
      `/api/manager/delegated-reviews/${encodeURIComponent(employeeId)}/submit-review`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
      },
    )
  } catch {
    return { ok: false, ...NETWORK_UNAVAILABLE }
  }
  return selfEvaluationResponse(response)
}

/** Narrow keep-alive export of the status word type the list renders. */
export type { ManagerMeetingStatus }
export type { SupportingDocument }
