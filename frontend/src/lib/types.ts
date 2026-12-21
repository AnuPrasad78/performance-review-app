/** Mirrors the roster CSV the backend validates (see POST /api/employees/import):
    Employee ID, Employee Name, Email, Designation, Date of Joining, Location,
    Org, Business Unit, Current Account, Project, Reporting Manager,
    Reporting Manager Email, Delivery Manager, Delivery Manager Email,
    Delivery Head, Delivery Head Email, Business Partner, Business Partner
    Email, Status. The leader-role columns may each hold a comma-separated
    list; each email column pairs positionally with its role's names. */
export type EmployeeStatus = 'Active' | 'Inactive'

export interface Employee {
  employeeId: string
  name: string
  email: string
  designation: string
  location: string
  org: string
  businessUnit: string
  currentAccount: string
  project: string
  deliveryHead: string
  deliveryHeadEmail: string
  deliveryManager: string
  deliveryManagerEmail: string
  businessPartner: string
  businessPartnerEmail: string
  reportingManager: string
  reportingManagerEmail: string
  status: EmployeeStatus
  /** ISO date ('' when the roster cell is blank) — the review-form
      eligibility gate compares this against the cycle's cutoff date. */
  joiningDate: string
}

/** One cycle's settings as the admin API serves them (GET/PUT /api/cycle-settings).
    The submission deadline is an explicit-offset instant (UTC on the wire);
    the windows stay plain dates because those phases operate on whole days. */
export interface CycleSettings {
  reviewYear: number
  submissionDeadline: string
  /** The day the forward-commitments section locks for every employee —
      goal setting rides past each employee's own submission by design. */
  goalSubmissionDeadline: string
  managerReviewStart: string
  managerReviewEnd: string
  hrApprovalReleaseBy: string
  /** The joining-date cutoff — employees whose Date of Joining comes after
      it cannot access this cycle's form (they see the next-cycle welcome). */
  employeeEligibilityDate: string
}

/** The admin form's editable view of CycleSettings: the deadline split into a
    date and a (UTC) time input, the year kept as text until validation turns
    it into the wire's number. */
export interface CycleSettingsDraft {
  reviewYear: string
  deadlineDate: string
  deadlineTime: string
  goalDeadline: string
  managerReviewStart: string
  managerReviewEnd: string
  hrApprovalReleaseBy: string
  eligibilityDate: string
}

export interface RosterRowError {
  line: number
  message: string
}

/** One uploaded row whose email identity is already stored (case-insensitive
    match) — the admin decides per row whether the stored employee is
    overwritten (Update) or kept. */
export interface RosterConflict {
  email: string
  existing: Employee
  incoming: Employee
  changedFields: string[]
}

export type RosterImportReport = {
  importedCount: number
  duplicatesSkipped: number
  conflicts: RosterConflict[]
  /** Non-blocking pairing notes: rows stored with fewer leader emails than
      names; the client reads them as advice on the success toast. Absent in
      copies that predate the field. */
  pairingNotes?: RosterRowError[]
  /** Every validated row; the client echoes the new ones back in the apply
      call (rows the admin decided to keep simply stay out). */
  employees: Employee[]
  /** Rows parsed, then set aside: their BU/BP/DH answer no token of the
      signed-in admin's data scope. Absent in copies that predate the
      field — reads as 0 when missing. */
  outOfScopeCount?: number
  /** Update rows the fence-post lock refused: they would move a dimension
      the admin's scope pins. Absent in copies that predate the field. */
  boundaryChangedCount?: number
}

export type RosterImportResult =
  | { ok: true; report: RosterImportReport }
  | { ok: false; detail: string; code: string; rowErrors: RosterRowError[] }

export type RosterApplyResult =
  | {
      ok: true
      importedCount: number
      updatedCount: number
      /** The apply-side scope counts: rows set aside because they answer
          no token of the admin's scope, and update rows the fence-post
          lock refused. Absent in copies that predate the fields. */
      outOfScopeCount?: number
      boundaryChangedCount?: number
    }
  | { ok: false; detail: string; code: string }

export type EmployeeListResult =
  | { ok: true; employees: readonly Employee[]; total: number; page: number; pageSize: number }
  | { ok: false; detail: string; code: string }

/** GET /api/employees/export: the server's roster CSV of every employee the
    composed query matches (admin-gated; fetched as a blob for the browser's
    download seam). */
export type RosterCsvExportResult =
  | { ok: true; blob: Blob }
  | { ok: false; detail: string; code: string }

/** Sort words the backend whitelists for the two admin tables (camelCase wire,
    mirror of schemas/table_query.py); `status` exists on the board only,
    ordering by the server's workflow rank. */
export type RosterSortField =
  | 'employeeName'
  | 'employeeId'
  | 'email'
  | 'designation'
  | 'location'
  | 'org'
  | 'businessUnit'
  | 'currentAccount'
  | 'reportingManager'
  | 'employmentStatus'
  | 'project'
  | 'deliveryHead'
  | 'deliveryManager'
  | 'businessPartner'
  | 'joiningDate'

export type SortOrder = 'asc' | 'desc'

/** The Users table's composed read: every word is optional and blank
    means "any" — search (name or designation), the dropdown filters, the
    form-status word (all | one lifecycle word), and the sort; the page rides
    along as `{ page }`. */
export interface RosterQuery {
  search?: string
  designation?: string
  location?: string
  org?: string
  businessUnit?: string
  currentAccount?: string
  project?: string
  businessPartner?: string
  businessPartnerEmail?: string
  reportingManager?: string
  reportingManagerEmail?: string
  employmentStatus?: string
  deliveryHead?: string
  deliveryHeadEmail?: string
  deliveryManager?: string
  deliveryManagerEmail?: string
  status?: StatusFilter
  sortBy?: RosterSortField
  sortOrder?: SortOrder
}

/** The admin board's composed read: the form-status word always travels (its
    default "all" is shipped like any other choice); the page rides along
    like the roster's does, and a read may widen the slice up to the
    backend's paging cap (100) — the Logs page pulls the whole filtered
    roster in one read to join the ledger against it. */
export type ReviewBoardQuery = RosterQuery & { status: StatusFilter; page: number; pageSize?: number }

/** The whole-roster dropdown option lists behind GET /api/employees/facets. */
export interface RosterFacets {
  designations: string[]
  locations: string[]
  orgs: string[]
  businessUnits: string[]
  businessPartners: string[]
  reportingManagers: string[]
  employmentStatuses: string[]
  currentAccounts: string[]
  projects: string[]
  deliveryHeads: string[]
  deliveryManagers: string[]
}

export type RosterFacetsResult =
  | { ok: true; facets: RosterFacets }
  | { ok: false; detail: string; code: string }

export type CycleSettingsFieldErrors = {
  reviewYear: string | null
  deadlineDate: string | null
  deadlineTime: string | null
  goalDeadline: string | null
  managerReviewStart: string | null
  managerReviewEnd: string | null
  hrApprovalReleaseBy: string | null
  eligibilityDate: string | null
}

export type CycleSettingsResult =
  | { ok: true; settings: CycleSettings }
  | { ok: false; detail: string; code: string }

export type CycleSettingsValidation = {
  fieldErrors: CycleSettingsFieldErrors
  dateError: string | null
  isValid: boolean
}

export type RatingValue = 1 | 2 | 3 | 4 | 5

/** One published rating level as the rating-scale reference table renders it. */
export interface RatingScaleEntry {
  value: RatingValue
  name: string
  description: string
}

/** The board's status vocabulary is the stored lifecycle verbatim — six wire
    words (lower-cased stored word; backend BoardStatus in
    schemas/self_evaluation.py). The admin board renders these words as
    written: pills, filter options, pie, and tiles all speak exactly the word
    a row stores — the display-only collapse that once turned them into three
    pill words is gone (lib/reviewStatusStore is the vocabulary module). */
export type ReviewStatus =
  | 'not_started'
  | 'self_evaluation_in_progress'
  | 'self_evaluation_completed'
  | 'in_manager_review'
  | 'manager_evaluation_in_progress'
  | 'manager_evaluation_completed'

export type AssessmentQuestionId = 'contribution' | 'strengths' | 'development' | 'support'

export interface AssessmentQuestion {
  id: AssessmentQuestionId
  /** Short heading from the 2026 form, e.g. "Key contributions and achievements". */
  title: string
  /** Full prompt the employee answers. */
  question: string
  employeeResponse: string
  managerComment: string | null
}

export interface ForwardCommitment {
  id: number
  commitment: string
  support: string
  /** The manager's word on the row — read-only to the employee, and absent
      until the wire carries it. */
  managerComment?: string
}

/** Employee identity is composed from the existing Employee type — never redefined here. */
export interface SelfEvaluationEmployee extends Employee {
  employeeId: string
  location: string
  deliveryManager: string
  deliveryManagerEmail: string
  deliveryHead: string
  deliveryHeadEmail: string
}

export type SelfEvaluationEmployeeField = keyof SelfEvaluationEmployee

export interface SelfEvaluationDraft {
  employee: SelfEvaluationEmployee
  questions: readonly AssessmentQuestion[]
  overallRating: RatingValue | null
  overallSummary: string
  /** The yes/no gate above the attachments panel: unanswered until the
      employee picks one; the panel itself renders only on `true`. Stored
      with the evaluation, so the answer reads back in any browser. */
  priorManagerReview: boolean | null
  commitments: readonly ForwardCommitment[]
  acknowledged: boolean
}

export interface SelfEvaluationFieldErrors {
  questionErrors: Partial<Record<AssessmentQuestionId, string>>
  overallRating: string | null
  overallSummary: string | null
  priorManagerReview: string | null
  /** The Yes answer's evidence rule: set when the gate is Yes but no
      supporting document is attached (the count rides the hook, not the
      draft, so it is the page's input to the rules). */
  priorManagerDocs: string | null
}

export interface SelfEvaluationValidation {
  fieldErrors: SelfEvaluationFieldErrors
  isValid: boolean
}

export type ReviewSaveResult = { ok: true } | { ok: false; error: string }

/** Identity the API reports for the signed-in address — wire mirror of
    backend SessionOut; `role` duplicates AuthRole's union inline because
    types.ts must not import the auth module back. */
export interface SessionWire {
  employeeId: string
  name: string
  email: string
  role: 'master_admin' | 'admin' | 'employee'
  /** The Users-surface capability word (module D); console personas only —
      the backend omits it for employees, and a session remembered before
      it landed reads as full. */
  accessLevel?: AdminAccessLevel | null
  /** The admin's data scope (pr_0023/pr_0024): the business unit, business
      partner and delivery head every employee-data surface narrows to
      (AND-composed). The backend omits them for employees AND for unscoped
      admins — absent/null means "no constraint on that dimension". */
  businessUnit?: string | null
  businessPartner?: string | null
  deliveryHead?: string | null
  /** pr_0030 — whether the persona may download employees' evaluation
      forms (the review status page's bulk ZIP and the profile card's PDF);
      console personas only — the backend omits it for employees. */
  canDownloadReviews?: boolean | null
}

export type SessionApiResult =
  | { ok: true; session: SessionWire }
  | { ok: false; detail: string; code: string }

/** Per-topic answer values as the review form names them; the backend maps
    q1..q4 storage columns onto these ids. */
export interface TopicResponses {
  contribution: string
  strengths: string
  development: string
  support: string
}

/** Wire mirror of GET/PATCH/POST(/submit) responses: one payload mixing
    profile, the evaluation row, and cycle settings. Dates are ISO
    yyyy-mm-dd or null; the summary deadline is an ISO instant (with offset).
    `deadlinePassed` is the server's own "form is closed" verdict — the UI
    renders the closed state and the countdown from the pair, never its own
    clock math for open/closed decisions. */
export interface SelfEvaluationWire {
  employee: Employee
  /** The stored lifecycle word in wire form — the review's stage as the
      server stores it (the manager view's "Review done" reads it). */
  status: ReviewStatus
  reviewYear: number
  submissionDeadline: string
  /** The day the submitted review's forward commitments lock — the date the
      submitted view's note quotes, owned by the server's calendar. null when
      the cycle dates none; the note keeps its fallback phrasing. */
  goalSubmissionDeadline: string | null
  deadlinePassed: boolean
  submittedAt: string | null
  employeeSignedAt: string | null
  responses: TopicResponses
  managerComments: TopicResponses
  /** The manager's overall verdict — rides the wire with managerComments
      (schemas/self_evaluation.py); the manager's comments page edits it. */
  managerRating: number | null
  managerOverallComments: string
  /** The promotion panel's stored answer and reasoning — absent/null/"" are
      the unset readings an empty rating and comment carry. */
  promotionRecommendation?: 'YES' | 'NO' | null
  promotionJustification?: string
  overallRating: number | null
  overallSummary: string
  priorManagerReview: boolean | null
  forwardCommitments: { commitment: string; support: string; managerComment?: string }[]
  /** The server owns the commitment-lock window (open review, or post-submit
      until manager review end); the UI never re-derives it. */
  commitmentsEditable: boolean
  /** Server-computed: today has not passed the cycle's manager review end —
      a submitted review stays editable (and resubmittable) while this is
      true. */
  managerWindowOpen?: boolean
  /** The stored row's updated_at — the "last draft saved" stamp the client
      displays. None until the first save opened a row. */
  lastSavedAt: string | null
  /** One touch of the manager columns on this review — who, when, and
      whether the touch rode a delegation. Newest first; absent until a
      manager save has touched the row. */
  editHistory?: EditHistoryEntryWire[] | null
  /** The newest editHistory entry's timestamp — the "last edited at" the
      manager views display. */
  managerEditedAt?: string | null
}

/** Wire mirror of schemas/self_evaluation.EditHistoryEntry. */
export interface EditHistoryEntryWire {
  by: string
  name: string
  at: string
  viaDelegation: boolean
}

export type SelfEvaluationApiResult =
  | { ok: true; data: SelfEvaluationWire }
  | { ok: false; detail: string; code: string }

/** One supporting attachment of the self-evaluation, as GET /documents
    serves it: metadata only — the bytes ride the content route. */
export interface SupportingDocument {
  documentId: number
  fileName: string
  contentType: string
  sizeBytes: number
  uploadedAt: string | null
}

export type SupportingDocumentListResult =
  | { ok: true; documents: SupportingDocument[] }
  | { ok: false; detail: string; code: string }

export type SupportingDocumentUploadResult =
  | { ok: true; document: SupportingDocument }
  | { ok: false; detail: string; code: string }

export type SupportingDocumentDeleteResult =
  | { ok: true }
  | { ok: false; detail: string; code: string }

export type SupportingDocumentDownloadResult =
  | { ok: true; blob: Blob }
  | { ok: false; detail: string; code: string }

/** An attached .eml/.msg read in place — the backend's parsed fields. `html`
    (when present) is the message's own markup, sanitized server-side and
    rendered in a script-less sandboxed frame; `body` is the plain-text
    fallback render. */
export interface EmailPreview {
  subject: string | null
  sender: string | null
  recipients: string | null
  sentAt: string | null
  body: string
  html: string | null
}

export type SupportingDocumentEmailPreviewResult =
  | { ok: true; preview: EmailPreview }
  | { ok: false; detail: string; code: string }

/** What a preview action may answer: browser-renderable bytes for the
    PDF/image family, parsed fields for the email family. */
export type SupportingDocumentPreviewResult =
  | SupportingDocumentDownloadResult
  | SupportingDocumentEmailPreviewResult

/** One document's outcome from the on-demand AI summary (GET
    …/documents/summary): the skips are statuses the manager reads, never
    errors, and nothing is stored server-side. */
export type DocumentSummaryStatus =
  | 'summarized'
  | 'document_not_summarizable'
  | 'document_empty'

export interface DocumentSummary {
  documentId: number
  fileName: string
  status: DocumentSummaryStatus
  summary: string | null
}

export interface EvaluationDocumentSummary {
  documents: DocumentSummary[]
  /** The consolidated lead summary; absent/null when fewer than two
      documents produced summaries. */
  consolidatedSummary?: string | null
}

export type ReporteeDocumentSummaryResult =
  | { ok: true; data: EvaluationDocumentSummary }
  | { ok: false; detail: string; code: string }

/** The opt-in consolidated summary (POST …/documents/consolidated-summary):
    generated only when the manager asks for it, never stored. */
export type ConsolidatedSummaryResult =
  | { ok: true; data: string }
  | { ok: false; detail: string; code: string }

/** Presence-shaped partial update: provided members move, omitted ones stand.
    Mirrors backend SelfEvaluationPatch, employee-owned fields only. Note the
    patch's wire key is `selfRating` (backend SelfEvaluationPatch.self_rating)
    even though the GET response calls the same value `overallRating` —
    writing and reading models differ on this side of the seam. */
export interface SelfEvaluationPartial {
  responses?: TopicResponses
  selfRating?: number | null
  overallSummary?: string
  priorManagerReview?: boolean | null
  forwardCommitments?: { commitment: string; support: string }[]
}

/** One roster row as the admin board sees it: the profile the board renders
    (the full roster wire shape, reused) plus the row's stored workflow word. */
export interface ReviewStatusWire {
  employee: Employee
  status: ReviewStatus
  /** The employee's submission stamp, from evaluations.employee_signed_at. */
  submittedAt: string | null
  /** The server-computed fill percentage of the self-evaluation's required
      slots — present only while the employee still owns the form; a
      submitted row reads null and its status pill stands alone. */
  progressPercent?: number | null
}

/** One server page of the admin board. `total` counts the rows under the
    applied status filter; `statusCounts` is the whole-roster distribution in
    the stored lifecycle's wire words (snake_case, matching `status`). */
export interface ReviewBoardPage {
  readonly reviews: readonly ReviewStatusWire[]
  readonly total: number
  readonly page: number
  readonly pageSize: number
  readonly statusCounts: Partial<Record<ReviewStatus, number>>
}

export type ReviewBoardResult =
  | { ok: true; board: ReviewBoardPage }
  | { ok: false; detail: string; code: string }

/** One selected employee the reminder skipped — already submitted, gone
    from the roster, or roster-deactivated (backend ReminderSkipReason). */
export type ReminderSkipReason = 'already_submitted' | 'not_found' | 'inactive'

export interface ReminderSkip {
  employeeId: string
  email: string
  name: string
  reason: ReminderSkipReason
}

/** POST /api/notifications/self-eval-reminders: the send's honest read-back
    — what went out, what Graph refused, and every skipped selection with
    its reason, plus the deadline facts the email stated. */
export interface NotifySummary {
  reviewYear: number
  deadline: string
  sentCount: number
  failedCount: number
  skipped: ReminderSkip[]
}

export type NotifyRemindersResult =
  | { ok: true; summary: NotifySummary }
  | { ok: false; detail: string; code: string }

/** One promise the admin scheduled: the moment it fires, who asked, how
    big the batch is, and — once dispatched — the send's read-back. */
export interface ScheduledReminder {
  id: number
  scheduledAt: string
  adminEmail: string
  employeeCount: number
  status: 'pending' | 'sent' | 'cancelled' | 'failed'
  sentSummary: SentSummaryWire | null
}

export interface SentSummaryWire {
  review_year: number
  deadline: string
  sent_count: number
  failed_count: number
  skipped: ReminderSkip[]
}

export type ScheduledReminderListResult =
  | { ok: true; reminders: ScheduledReminder[] }
  | { ok: false; detail: string; code: string }

/** GET /api/evaluations/reminder-recipients: every employee the board's
    filters match who would get a reminder (open form, active), unpaged. */
export type ReminderRecipientsResult =
  | { ok: true; employeeIds: string[] }
  | { ok: false; detail: string; code: string }

export type ScheduleRemindersResult =
  | { ok: true; reminder: ScheduledReminder }
  | { ok: false; detail: string; code: string }

export type CancelScheduledResult =
  | { ok: true; reminder: ScheduledReminder }
  | { ok: false; detail: string; code: string }

/** One listed notification event on the Logs page: a receipt whose mail
    left (state `sent`, with the moment it left) or a scheduled promise
    still counting down (state `scheduled`, with its moment). A sent entry
    also carries the progress the email quoted — frozen at the send, never
    today's number; null on receipts predating the snapshot and on
    promises (nothing has left the building yet). The entry's evaluation
    status and submission stamp ride along too, so the Logs table renders
    its lifecycle pill and Submitted date straight off the event. */
export interface NotifiedEntry {
  employee: Employee
  state: 'sent' | 'scheduled'
  emailedAt: string | null
  sendAt: string | null
  progressPercent?: number | null
  evaluationStatus: ReviewStatus
  submittedAt: string | null
}

export type NotifiedListResult =
  | { ok: true; entries: NotifiedEntry[] }
  | { ok: false; detail: string; code: string }

/** GET /api/evaluations/export/count: how many reviews the composed roster
    query would download — the bulk button's live number. */
export type ReviewCountResult =
  | { ok: true; count: number }
  | { ok: false; detail: string; code: string }

/** GET /api/evaluations/export: every completed review document the composed
    roster query matches, each in the /evaluations/me wire shape so one
    parser covers the review board's downloads and the employee's own read. */
export type ReviewDocumentsResult =
  | { ok: true; reviews: readonly SelfEvaluationWire[] }
  | { ok: false; detail: string; code: string }

/** The Users page's form-status nouns (GET /api/evaluations/{id}/status) —
    completed covers every past-submission word, pending the open ones. The
    profile card reads it as its probe; the endpoint answers 200 either way. */
export type FormStatus = 'pending' | 'completed'

export type FormStatusResult =
  | { ok: true; formStatus: FormStatus }
  | { ok: false; detail: string; code: string }

/** The admin's one-employee roster write over PATCH /api/employees/{id} —
    any subset of the roster record; an omitted field leaves the stored
    column alone, so the Status column's flip and the edit form share it. */
export interface EmployeePatch {
  employeeId?: string
  name?: string
  email?: string
  designation?: string
  location?: string
  org?: string
  businessUnit?: string
  currentAccount?: string
  project?: string
  deliveryHead?: string
  deliveryHeadEmail?: string
  deliveryManager?: string
  deliveryManagerEmail?: string
  businessPartner?: string
  businessPartnerEmail?: string
  reportingManager?: string
  reportingManagerEmail?: string
  status?: EmployeeStatus
  joiningDate?: string
}

/** PATCH /api/employees/{id}: the stored roster row comes back, already
    re-written — including the post-write identity when the patch moved
    employee ID or email. */
export type EmployeePatchResult =
  | { ok: true; employee: Employee }
  | { ok: false; detail: string; code: string }

/** The board's form-status filter words: `all` plus one option per lifecycle
    word — the filter names the stored word itself (backend BoardStatusFilter
    mirrors it verbatim; the old bucket nouns pending/completed are gone). */
export type StatusFilter = 'all' | 'self_evaluation_open' | ReviewStatus

/** The Manager View's wire contracts — the reportee board reuses ReviewStatusWire,
    the document read reuses SelfEvaluationWire, so only the writes and the
    meeting schedule need their own shapes (backend schemas/manager.py). */
export type ManagerMeetingMode = 'ONLINE' | 'IN_PERSON'

export type ManagerMeetingStatus = 'SCHEDULED' | 'CANCELLED'

export interface ManagerMeeting {
  meetingId: number
  employee: Employee
  startsAt: string
  endsAt: string
  mode: ManagerMeetingMode
  title: string
  note: string
  status: ManagerMeetingStatus
}

export type ManagerMeetingsResult =
  | { ok: true; meetings: readonly ManagerMeeting[] }
  | { ok: false; detail: string; code: string }

/** POST /api/manager/meetings — instants carry their timezone offset so the
    backend's conflict comparison is server-side UTC math. */
export interface ManagerMeetingDraft {
  employeeId: string
  startsAt: string
  endsAt: string
  mode: ManagerMeetingMode
  title: string
  note: string
  /** The warning modal's second attempt: the manager confirmed through the
      conflict dialog, and the backend skips its overlap probe. */
  overrideConflict?: boolean
}

/** The 409 meeting_conflict payload — the busy meeting the server's probe
    found, for the scheduler's warning modal. The client never derives
    conflicts itself; it renders what the server found. */
export interface MeetingConflictOffer {
  busyEmployeeName: string
  busyStartsAt: string
  busyEndsAt: string
  sameReportee: boolean
}

export type ManagerMeetingCreateResult =
  | { ok: true; meeting: ManagerMeeting }
  | { ok: false; detail: string; code: string; conflict?: MeetingConflictOffer }

export type ManagerReporteesResult =
  | { ok: true; reportees: readonly ReviewStatusWire[]; total: number }
  | { ok: false; detail: string; code: string }

/** GET /api/manager/status — the route-shell gate probe: the roster decides
    whether the signed-in employee is a reporting manager. */
export type ManagerStatusResult =
  | { ok: true; isManager: boolean; managesManagers: boolean }
  | { ok: false; detail: string; code: string }

/** GET /api/manager/manager-progress — the manager-of-managers roll-up:
    one entry per manager-report, counts keyed by the board's wire words
    (the awaiting/in-progress/completed buckets derive client-side; the
    tallies cross the wire once). */
export interface ManagerProgressEntry {
  employee: Employee
  teamSize: number
  statusCounts: Record<string, number>
  /** How many of this manager's reportees an active coverage grant
      covers today — 0 while the manager reviews their own team. */
  delegatedCount?: number
  /** The covering delegate(s)' names, newest grant first — the display
      pair for delegatedCount. Empty when nothing is covered. */
  delegates?: string[]
}

export type ManagerProgressResult =
  | { ok: true; managers: readonly ManagerProgressEntry[] }
  | { ok: false; detail: string; code: string }

/** POST /api/manager/reportees/{id}/reminder — the manager-sent nudge: the
    admin reminder's email under the manager's mailbox. A backend skip
    (already submitted, inactive) answers sent=false and reads as a failure
    carrying the skip reason spelled out. */
export type ManagerReminderResult =
  | { ok: true }
  | { ok: false; detail: string; code: string }

/** PATCH /api/manager/reportees/{id}/manager-comments — presence-shaped, the
    manager-owned members only (the mirror of SelfEvaluationPartial). */
export interface ManagerCommentsPartial {
  managerComments?: TopicResponses
  managerRating?: number
  managerOverallComments?: string
  /** Positional against forwardCommitments — rule 1: accepted by the
      backend only after the goal deadline closed the sheet. */
  commitmentComments?: string[]
  /** The promotion panel's answer and — on a YES — its justification. */
  promotionRecommendation?: 'YES' | 'NO'
  promotionJustification?: string
}


/** The coverage configuration — GET/POST /api/manager/delegations. */
export interface DelegationWire {
  delegationId: number
  delegate: Employee
  /** False = the whole direct-report team; true = the named employees. */
  teamWide: boolean
  coveringEmployees: Employee[]
  startsOn: string | null
  endsOn: string | null
  assignedBy: 'MANAGER' | 'HR' | 'ADMIN'
  status: 'ACTIVE' | 'ENDED'
}

export interface DelegationPeerWire {
  employee: Employee
  /** The roles the person holds on the roster — Reporting Manager,
      Delivery Head, Delivery Manager. */
  roles: string[]
}

export type DelegationsResult =
  | { ok: true; delegations: DelegationWire[]; peers: DelegationPeerWire[] }
  | { ok: false; detail: string; code: string }

export type DelegationAssignResult =
  | { ok: true; delegation: DelegationWire }
  | { ok: false; detail: string; code: string }

/** One covered review — GET /api/manager/delegated-reviews. */
export interface DelegatedReviewWire {
  employee: Employee
  status: ReviewStatus
  submittedAt: string | null
  delegatedBy: string
  assignedBy: 'MANAGER' | 'HR' | 'ADMIN'
  coveredUntil: string | null
}

export type DelegatedReviewsResult =
  | { ok: true; reviews: DelegatedReviewWire[]; total: number }
  | { ok: false; detail: string; code: string }


/** ---------- Master admin: admin accounts + the activity ledger ----------
    (backend routers/admin_users.py and routers/admin_activity.py). */

/** One row of the merged admin-users view: `source: "config"` rows are the
    env master admins (read-only, no id, untouchable from the app);
    "database" rows are the admin_accounts rows the master manages. */
/** The Users-surface capability ladder the master assigns (module D). */
export type AdminAccessLevel = 'view_only' | 'edit' | 'full'

export interface AdminUserRecord {
  email: string
  displayName: string | null
  source: 'database' | 'config'
  status: 'ACTIVE' | 'INACTIVE'
  accessLevel: AdminAccessLevel
  /** pr_0023/pr_0024 — null = no constraint on that dimension (unscoped;
      every config row). */
  businessUnit: string | null
  businessPartner: string | null
  deliveryHead: string | null
  /** pr_0030 — whether the admin may download employees' evaluation forms
      (the review status page's bulk ZIP and the profile card's PDF).
      Masters are true by definition; every config row reads true. */
  canDownloadReviews: boolean
  createdBy: string | null
  createdAt: string | null
  deactivatedAt: string | null
  deactivatedBy: string | null
  adminAccountId: number | null
}

export type AdminUsersResult =
  | { ok: true; admins: AdminUserRecord[] }
  | { ok: false; detail: string; code: string }

export type AdminUserActionResult =
  | { ok: true; admin: AdminUserRecord }
  | { ok: false; detail: string; code: string }

/** One activity ledger row: what an admin did, when, and (for uploads) the
    name of the stored file whose exact bytes the download answers. */
export interface AdminActivityEntry {
  logId: number
  actorEmail: string
  actorRole: string
  action: string
  detail: Record<string, unknown> | null
  csvFilename: string | null
  csvAvailable: boolean
  createdAt: string | null
}

export type AdminActivityResult =
  | {
      ok: true
      entries: AdminActivityEntry[]
      total: number
      limit: number
      offset: number
    }
  | { ok: false; detail: string; code: string }

export type AdminActivityCsvResult =
  | { ok: true; blob: Blob }
  | { ok: false; detail: string; code: string }
