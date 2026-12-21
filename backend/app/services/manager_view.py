"""Manager use cases: reportee board, a reportee's submitted document with
its forward commitments and attached documents, and the saving of the
manager's columns on it.

Reuse rules this module lives for: the cycle is the same current_cycle the
employee view and the admin board read, the wire status word and submitted
stamp are the same mappings the board renders, the document is the same
render_document the employee GET and the admin download serve — one client
parser covers all three — and the attachment list/download are the same
wire models and download headers the employee's own documents endpoints
serve, so no second documents vocabulary exists.

The gates beyond get_manager_user are object-level (CLAUDE.md's security
rule): a manager may only touch evaluations of rows that name them as
reporting manager, and only once the review left the employee's hands (the
shared PAST_SUBMISSION_WORDS bucket). The same two gates cover the
attachments: a reportee's documents list answers like the review read —
409 until submission, 403 for anyone else's report — and a document id is
looked up against the evaluation it hangs off, so another employee's
attachment id answers with the same 404 as a missing one. Opening the
saved form advances the lifecycle word (open_for_review); saving the
manager's columns and the submit carry it the rest of the way.
"""

import datetime
import posixpath
from collections.abc import Sequence

import nh3

from app.core.ai.base import LlmProvider
from app.core.auth import AuthUser
from app.core.config import Settings
from app.core.errors import AppError
from app.models.document import SupportingDocument
from app.models.document_summary import DocumentSummaryRecord
from app.models.employee import Employee
from app.models.evaluation import (
    EDIT_HISTORY_LIMIT,
    RESPONSE_TOPICS,
    STATUS_IN_MANAGER_REVIEW,
    STATUS_MANAGER_EVALUATION_COMPLETED,
    STATUS_MANAGER_EVALUATION_IN_PROGRESS,
    STATUS_SELF_EVALUATION_COMPLETED,
    Evaluation,
)
from app.models.review_cycle import ReviewCycle
from app.repositories.document_repository import DocumentRepository
from app.repositories.document_summary_repository import DocumentSummaryRepository
from app.repositories.employee_repository import EmployeeRepository
from app.repositories.evaluation_repository import EvaluationRepository
from app.repositories.manager_delegation_repository import (
    ManagerDelegationRepository,
)
from app.repositories.review_cycle_repository import ReviewCycleRepository
from app.schemas.ai_summary import (
    ConsolidatedSummaryIn,
    ConsolidatedSummaryOut,
    DocumentSummaryOut,
    EvaluationDocumentSummaryOut,
)
from app.schemas.documents import EmailPreviewOut, SupportingDocumentList
from app.schemas.manager import (
    ManagerCommentsPatch,
    ManagerReporteeList,
    ReporteeReminderOut,
)
from app.schemas.self_evaluation import (
    BoardStatus,
    ReviewDocumentList,
    ReviewStatusEntry,
    SelfEvaluationOut,
)
from app.services.document_summarizer import (
    consolidate_document_summaries,
    summarize_evaluation_documents,
)
from app.services.notify import send_self_eval_reminders
from app.services.roster_mapping import to_row
from app.services.roster_read import EXPORT_COLUMNS, export_csv, roster_cells
from app.services.self_evaluation import (
    PAST_SUBMISSION_WORDS,
    _board_status,
    _signed_at,
    current_cycle,
    enforce_commitment_comments,
    manager_window_open,
    render_document,
)
from app.services.email_parsing import parse_email
from app.services.supporting_documents import document_out, download_headers


def _not_a_direct_reportee() -> AppError:
    return AppError(
        "Only your direct reports' reviews are visible here.",
        code="not_a_direct_reportee",
        status_code=403,
    )


def _document_missing() -> AppError:
    return AppError(
        "That document is not on this self-evaluation.",
        code="document_missing",
        status_code=404,
    )


def _record_edit(
    evaluation: Evaluation,
    *,
    editor_id: str,
    editor_name: str,
    via_delegation: bool,
) -> None:
    """Record one touch of the manager columns in the review's edit trail —
    one entry per editor, keyed by employee id, so repeated edits by the
    same person update their timestamp in place instead of stacking
    duplicate rows. The name is stored at edit time so the display list
    survives roster renames; the list keeps the most recently active
    editors first and drops the stalest beyond EDIT_HISTORY_LIMIT.
    manager_edited_at mirrors the newest entry's timestamp so reads never
    parse JSON to answer "last edited when"."""
    now = datetime.datetime.now(datetime.UTC)
    entry = {
        "by": editor_id,
        "name": editor_name,
        "at": now.isoformat(),
        "viaDelegation": via_delegation,
    }
    history = [e for e in (evaluation.edit_history or []) if e.get("by") != editor_id]
    history.insert(0, entry)
    evaluation.edit_history = history[:EDIT_HISTORY_LIMIT]
    evaluation.manager_edited_at = now


async def _manager_employee(
    user: AuthUser, employee_repository: EmployeeRepository
) -> Employee:
    employee = await employee_repository.get(user.employee_id)
    if employee is None:
        raise AppError(
            "Your roster entry could not be loaded.",
            code="employee_missing",
            status_code=500,
        )
    return employee


async def reportee_pairs(
    user: AuthUser,
    employee_repository: EmployeeRepository,
    cycle_repository: ReviewCycleRepository,
) -> tuple[ReviewCycle, list[tuple[Employee, Evaluation | None]]]:
    """The cycle and the manager's direct reports beside their evaluations —
    the shared read behind the board, the document and the comments save.
    The cycle returns with the pairs so a save can render its document
    without another await after the mutation (the flush's own business)."""
    manager = await _manager_employee(user, employee_repository)
    cycle = await current_cycle(cycle_repository)
    pairs = await employee_repository.direct_reportees(
        manager.employee_name, user.employee_id, cycle.review_year
    )
    return cycle, pairs


def _reportee_pair(
    employee_id: str, reportees: list[tuple[Employee, Evaluation | None]]
) -> tuple[Employee, Evaluation | None]:
    pair = next((pair for pair in reportees if pair[0].employee_id == employee_id), None)
    if pair is None:
        raise _not_a_direct_reportee()
    return pair


def _submitted_evaluation(evaluation: Evaluation | None) -> Evaluation:
    if evaluation is None or evaluation.status.lower() not in PAST_SUBMISSION_WORDS:
        raise AppError(
            "This self-evaluation has not been submitted yet.",
            code="review_not_completed",
            status_code=409,
        )
    return evaluation


def open_for_review(evaluation: Evaluation, cycle: ReviewCycle) -> None:
    """Opening the saved form for review advances the lifecycle word: the
    moment the manager (or their delegate) opens it while the review window
    is open, the row reads manager_evaluation_in_progress — the first save
    is no longer what opens the stage. A review reopened from
    manager_evaluation_completed stays completed until an edit saves."""
    if not manager_window_open(cycle):
        return
    if evaluation.status in (STATUS_SELF_EVALUATION_COMPLETED, STATUS_IN_MANAGER_REVIEW):
        evaluation.status = STATUS_MANAGER_EVALUATION_IN_PROGRESS
    if evaluation.manager_started_at is None:
        evaluation.manager_started_at = datetime.datetime.now(datetime.UTC)


async def reportees(
    user: AuthUser,
    employee_repository: EmployeeRepository,
    cycle_repository: ReviewCycleRepository,
    status: Sequence[BoardStatus] | None = None,
    page: int | None = None,
    page_size: int | None = None,
    search: str | None = None,
    account: str | None = None,
    project: str | None = None,
    business_unit: str | None = None,
    location: str | None = None,
) -> ManagerReporteeList:
    """The direct-report board. `status` (the wire words, repeated query
    params) narrows the board server-side; the stored lifecycle word decides
    membership, so a row is exactly one tile's concern and the union params
    carry the merged-tile cases.

    The board's paging round is server-side: `search` (name or designation
    contains — the same words the header's search box narrows) and the four
    roster facet picks narrow the entries first, `total` counts what
    survives, and only then does the page slice cut the response. Omitting
    the page params keeps the whole filtered list — the header's counts,
    facet option lists and the scheduler read it whole."""
    _cycle, pairs = await reportee_pairs(user, employee_repository, cycle_repository)
    entries = [
        ReviewStatusEntry(
            employee=to_row(employee),
            status=_board_status(evaluation),
            submitted_at=_signed_at(evaluation),
        )
        for employee, evaluation in pairs
    ]
    if status is not None:
        wanted = set(status)
        entries = [entry for entry in entries if entry.status in wanted]
    entries = _narrow_board(entries, search, account, project, business_unit, location)
    total = len(entries)
    if page is not None and page_size is not None:
        start = (page - 1) * page_size
        entries = entries[start : start + page_size]
    return ManagerReporteeList(reportees=entries, total=total)


def _narrow_board(
    entries: list[ReviewStatusEntry],
    search: str | None,
    account: str | None,
    project: str | None,
    business_unit: str | None,
    location: str | None = None,
) -> list[ReviewStatusEntry]:
    """The board's text and roster narrowing, one pass — the same match
    words the header UI offers, mirrored server-side so the paged slice can
    never disagree with what the manager asked for."""
    needle = (search or "").strip().lower()
    filters = (
        ("current_account", (account or "").strip()),
        ("project", (project or "").strip()),
        ("business_unit", (business_unit or "").strip()),
        ("location", (location or "").strip()),
    )
    narrowed: list[ReviewStatusEntry] = []
    for entry in entries:
        employee = entry.employee
        if needle != "" and f"{employee.name} {employee.designation}".lower().find(needle) < 0:
            continue
        if any(
            value != "" and getattr(employee, stored_field) != value
            for stored_field, value in filters
        ):
            continue
        narrowed.append(entry)
    return narrowed


#: The board's tag words (lib/managerStatus's descriptors, mirrored server
#: side) — the status CSV speaks exactly the words the tiles render, so the
#: download never introduces a second status vocabulary.
_MANAGER_STATUS_WORDS: dict[str, str] = {
    "not_started": "Self-evaluation not started",
    "self_evaluation_in_progress": "Self-evaluation in progress",
    "self_evaluation_completed": "Ready for your review",
    "in_manager_review": "Ready for your review",
    "manager_evaluation_in_progress": "You're reviewing",
    "manager_evaluation_completed": "Review done",
}


async def _filtered_reportee_pairs(
    user: AuthUser,
    employee_repository: EmployeeRepository,
    cycle_repository: ReviewCycleRepository,
    *,
    status: Sequence[BoardStatus] | None,
    search: str | None,
    account: str | None,
    project: str | None,
    business_unit: str | None,
    location: str | None,
    employee_ids: Sequence[str] | None,
) -> tuple[ReviewCycle, list[tuple[Employee, Evaluation | None]]]:
    """The board's narrowing over the raw pairs — the same status-word
    membership, text and facet narrowing the paged board read applies, then
    the optional explicit employee picks (the selection mode's checkboxes).
    Both exports narrow through this one read, so a download can never
    answer a different question than the list on screen."""
    cycle, pairs = await reportee_pairs(user, employee_repository, cycle_repository)
    if status is not None:
        wanted = set(status)
        pairs = [pair for pair in pairs if _board_status(pair[1]) in wanted]
    entries = [
        ReviewStatusEntry(
            employee=to_row(employee),
            status=_board_status(evaluation),
            submitted_at=_signed_at(evaluation),
        )
        for employee, evaluation in pairs
    ]
    narrowed_ids = {
        entry.employee.employee_id
        for entry in _narrow_board(entries, search, account, project, business_unit, location)
    }
    pairs = [pair for pair in pairs if pair[0].employee_id in narrowed_ids]
    if employee_ids is not None:
        wanted_ids = set(employee_ids)
        pairs = [pair for pair in pairs if pair[0].employee_id in wanted_ids]
    return cycle, pairs


async def reportee_completed_documents(
    user: AuthUser,
    *,
    employee_repository: EmployeeRepository,
    cycle_repository: ReviewCycleRepository,
    status: Sequence[BoardStatus] | None = None,
    search: str | None = None,
    account: str | None = None,
    project: str | None = None,
    business_unit: str | None = None,
    location: str | None = None,
    employee_ids: Sequence[str] | None = None,
) -> ReviewDocumentList:
    """The bulk ZIP's payload: every submitted review document the filtered
    reportee set holds, rendered through the same render_document wire the
    employee read and the admin export serve — one client parser covers all.
    Only past-submission evaluations answer; a filtered set holding none
    simply answers empty, which the client's button turns into its notice."""
    cycle, pairs = await _filtered_reportee_pairs(
        user,
        employee_repository,
        cycle_repository,
        status=status,
        search=search,
        account=account,
        project=project,
        business_unit=business_unit,
        location=location,
        employee_ids=employee_ids,
    )
    documents = [
        render_document(employee, cycle, evaluation)
        for employee, evaluation in pairs
        if evaluation is not None and evaluation.status.lower() in PAST_SUBMISSION_WORDS
    ]
    return ReviewDocumentList(evaluations=documents, total=len(documents))


async def reportee_status_csv(
    user: AuthUser,
    *,
    employee_repository: EmployeeRepository,
    cycle_repository: ReviewCycleRepository,
    status: Sequence[BoardStatus] | None = None,
    search: str | None = None,
    account: str | None = None,
    project: str | None = None,
    business_unit: str | None = None,
    location: str | None = None,
    employee_ids: Sequence[str] | None = None,
    delegation_repository: ManagerDelegationRepository,
) -> str:
    """CSV text of the whole filtered reportee set — the roster columns the
    admin exports use, then the board's tag word, the employee's submitted
    date (blank while the form is still theirs), and the manager phase's
    edit trail: every editor's name newest first plus the newest touch's
    timestamp, both blank until a save has touched the row."""
    _cycle, pairs = await _filtered_reportee_pairs(
        user,
        employee_repository,
        cycle_repository,
        status=status,
        search=search,
        account=account,
        project=project,
        business_unit=business_unit,
        location=location,
        employee_ids=employee_ids,
    )
    # The "Reviewing Manager" column: the manager's own name by default —
    # except where an active coverage grant hands the review to a delegate.
    # At most one ACTIVE grant per delegating manager exists (the assign
    # flow supersedes), so the coverage decision is one row, not a stack;
    # the window rule is the one the covered board resolves by.
    coverage = await delegation_repository.active_for_delegating(
        user.employee_id, datetime.datetime.now(datetime.UTC).date()
    )
    covered_ids: set[str] = set()
    delegate_name: str | None = None
    if coverage:
        grant = coverage[-1]  # the newest grant wins by the assign rule
        delegates = await employee_repository.get_many([grant.delegate_id])
        delegate = delegates.get(grant.delegate_id)
        if delegate is not None:
            delegate_name = delegate.employee_name
            covered_ids = (
                {employee.employee_id for employee, _evaluation in pairs}
                if grant.employee_ids is None
                else set(grant.employee_ids)
            )
    # Beyond the active grant, the stamp: a review whose manager phase was
    # last saved by a delegate keeps their name after the cover ends — and
    # the owner's own edit re-stamps, so the column follows the last touch.
    reviewer_ids = {
        evaluation.manager_reviewed_by
        for _employee, evaluation in pairs
        if evaluation is not None and evaluation.manager_reviewed_by is not None
    }
    reviewer_names: dict[str, str] = (
        {
            reviewer_id: employee.employee_name
            for reviewer_id, employee in (
                await employee_repository.get_many(sorted(reviewer_ids))
            ).items()
        }
        if reviewer_ids
        else {}
    )
    headers = [header for header, _field in EXPORT_COLUMNS]
    headers.extend(
        ("Reviewing Manager", "Form Status", "Submitted Date", "Edited By", "Last Edited At")
    )
    rows: list[list[object]] = []
    for employee, evaluation in pairs:
        if evaluation is None:
            status_word = _MANAGER_STATUS_WORDS["not_started"]
            submitted = ""
        else:
            status_word = _MANAGER_STATUS_WORDS.get(
                evaluation.status.lower(), evaluation.status
            )
            submitted = (
                "" if evaluation.employee_signed_at is None
                else evaluation.employee_signed_at.date().isoformat()
            )
        if delegate_name is not None and employee.employee_id in covered_ids:
            reviewing = delegate_name
        elif (
            evaluation is not None
            and evaluation.manager_reviewed_by is not None
        ):
            reviewing = reviewer_names.get(
                evaluation.manager_reviewed_by, user.name
            )
        else:
            reviewing = user.name
        # The edit trail: the stored entries already carry the denormalized
        # roster name at edit time, so the column needs no roster lookups —
        # newest first (the stored order), joined with "; " so a name with a
        # comma still parses as one cell. The timestamp is the newest
        # entry's, the same instant manager_edited_at mirrors.
        edited_by = ""
        last_edited = ""
        if evaluation is not None and evaluation.edit_history:
            edited_by = "; ".join(
                str(entry.get("name") or "").strip()
                for entry in evaluation.edit_history
                if str(entry.get("name") or "").strip() != ""
            )
            newest = evaluation.edit_history[0]
            stamp = newest.get("at")
            if isinstance(stamp, str) and stamp != "":
                last_edited = stamp
        rows.append(
            [
                *roster_cells(employee),
                reviewing,
                status_word,
                submitted,
                edited_by,
                last_edited,
            ]
        )
    return export_csv(headers, rows)


async def reportee_evaluation(
    user: AuthUser,
    employee_id: str,
    *,
    employee_repository: EmployeeRepository,
    cycle_repository: ReviewCycleRepository,
) -> SelfEvaluationOut:
    cycle, pairs = await reportee_pairs(user, employee_repository, cycle_repository)
    reportee, evaluation = _reportee_pair(employee_id, pairs)
    evaluation = _submitted_evaluation(evaluation)
    open_for_review(evaluation, cycle)
    return render_document(reportee, cycle, evaluation)


async def reportee_documents(
    user: AuthUser,
    employee_id: str,
    *,
    employee_repository: EmployeeRepository,
    cycle_repository: ReviewCycleRepository,
    document_repository: DocumentRepository,
) -> SupportingDocumentList:
    """A submitted reportee's attached documents — the same SupportingDocumentList
    wire the employee's own documents list serves; metadata only, the bytes
    ride the content route below."""
    _cycle, pairs = await reportee_pairs(user, employee_repository, cycle_repository)
    evaluation = _reportee_pair(employee_id, pairs)[1]
    evaluation = _submitted_evaluation(evaluation)
    rows = await document_repository.list_for_evaluation(evaluation.evaluation_id)
    return SupportingDocumentList(documents=[document_out(row) for row in rows])


async def _load_reportee_document(
    user: AuthUser,
    employee_id: str,
    document_id: int,
    *,
    employee_repository: EmployeeRepository,
    cycle_repository: ReviewCycleRepository,
    document_repository: DocumentRepository,
) -> tuple[SupportingDocument, bytes]:
    """The reportee document read's shared resolution: the same pair/submission
    gates as every sibling read, and the id hangs off the reportee's own
    evaluation so a cross-ownership id resolves to the missing shape."""
    _cycle, pairs = await reportee_pairs(user, employee_repository, cycle_repository)
    evaluation = _reportee_pair(employee_id, pairs)[1]
    evaluation = _submitted_evaluation(evaluation)
    document = await document_repository.get_for_evaluation(
        evaluation.evaluation_id, document_id
    )
    if document is None:
        raise _document_missing()
    data = await document_repository.load_data(document)
    return document, data


async def reportee_document_content(
    user: AuthUser,
    employee_id: str,
    document_id: int,
    *,
    employee_repository: EmployeeRepository,
    cycle_repository: ReviewCycleRepository,
    document_repository: DocumentRepository,
) -> tuple[str, str, bytes]:
    """One attachment's bytes for the manager — looked up against the
    reportee's own evaluation so an id from another employee's row resolves
    to the missing shape, never a cross-ownership read."""
    document, data = await _load_reportee_document(
        user,
        employee_id,
        document_id,
        employee_repository=employee_repository,
        cycle_repository=cycle_repository,
        document_repository=document_repository,
    )
    return download_headers(document, data)


async def reportee_document_preview(
    user: AuthUser,
    employee_id: str,
    document_id: int,
    *,
    employee_repository: EmployeeRepository,
    cycle_repository: ReviewCycleRepository,
    document_repository: DocumentRepository,
) -> EmailPreviewOut:
    """An attached email (.eml/.msg) read in place: the shared reportee
    resolution, then the parser's structured fields. Only the email family
    previews — a document type the browser can render itself (PDF, images)
    keeps its own route, and the rest answer the same unavailable code the
    frontend never reaches them from."""
    document, data = await _load_reportee_document(
        user,
        employee_id,
        document_id,
        employee_repository=employee_repository,
        cycle_repository=cycle_repository,
        document_repository=document_repository,
    )
    if posixpath.splitext(document.file_name)[1].lower() not in (".eml", ".msg"):
        raise AppError(
            "Only .eml and .msg attachments have an in-place preview.",
            code="document_preview_unavailable",
            status_code=406,
        )
    parsed = parse_email(document.file_name, data)
    html_body = None
    if parsed.html:
        html_body = nh3.clean(
            parsed.html,
            tags=set(nh3.ALLOWED_TAGS)
            | {"html", "head", "body", "meta", "table", "tbody", "thead", "tfoot", "td", "tr", "center"},
            attributes={
                "*": {"style", "class", "align", "width", "height", "bgcolor", "role", "cellpadding", "cellspacing", "border", "dir"},
                "a": {"href", "title"},
                "img": {"src", "alt", "width", "height"},
            },
            url_schemes={"http", "https", "mailto", "cid"},
        )
    return EmailPreviewOut(
        subject=parsed.subject,
        sender=parsed.sender,
        recipients=parsed.recipients,
        sent_at=parsed.sent_at,
        body=parsed.body,
        html=html_body,
    )


async def reportee_documents_summary(
    user: AuthUser,
    employee_id: str,
    *,
    employee_repository: EmployeeRepository,
    cycle_repository: ReviewCycleRepository,
    document_repository: DocumentRepository,
    document_summary_repository: DocumentSummaryRepository,
    ai_client: LlmProvider,
    settings: Settings,
) -> EvaluationDocumentSummaryOut:
    """The AI summaries of a submitted reportee's attachments — the same
    reportee/submission gates as the sibling document reads, with the
    pipeline delegated to the document summarizer. Stored with a
    fingerprint: a read whose stored attachment ids still match serves the
    row without touching the AI; a changed set (or nothing stored)
    regenerates and overwrites, and two or more produced summaries reduce
    into the consolidated lead in the same pass."""
    _cycle, pairs = await reportee_pairs(user, employee_repository, cycle_repository)
    evaluation = _reportee_pair(employee_id, pairs)[1]
    evaluation = _submitted_evaluation(evaluation)
    attachments = await document_repository.list_for_evaluation(evaluation.evaluation_id)
    document_ids = sorted(attachment.document_id for attachment in attachments)
    stored = await document_summary_repository.get_for_evaluation(evaluation.evaluation_id)
    if (
        stored is not None
        and list(stored.document_ids or []) == document_ids
        and stored.documents
    ):
        return _render_stored_summary(stored)
    summary = await summarize_evaluation_documents(
        evaluation.evaluation_id, document_repository, ai_client, settings
    )
    summaries = [
        outcome.summary
        for outcome in summary.documents
        if outcome.summary is not None
    ]
    consolidated: str | None = None
    if len(summaries) >= 2:
        consolidated = await consolidate_document_summaries(
            summaries, ai_client, settings
        )
    await document_summary_repository.save(
        DocumentSummaryRecord(
            evaluation_id=evaluation.evaluation_id,
            document_ids=document_ids,
            documents=[
                {
                    "documentId": outcome.document_id,
                    "fileName": outcome.file_name,
                    "status": outcome.status,
                    "summary": outcome.summary,
                }
                for outcome in summary.documents
            ],
            consolidated_summary=consolidated,
        )
    )
    return EvaluationDocumentSummaryOut(
        documents=[
            DocumentSummaryOut(
                document_id=outcome.document_id,
                file_name=outcome.file_name,
                status=outcome.status,
                summary=outcome.summary,
            )
            for outcome in summary.documents
        ],
        consolidated_summary=consolidated,
    )


def _render_stored_summary(
    stored: DocumentSummaryRecord,
) -> EvaluationDocumentSummaryOut:
    """The stored row back onto the wire — the JSONB keeps the camelCase
    keys the wire model's aliases accept."""
    return EvaluationDocumentSummaryOut(
        documents=[
            DocumentSummaryOut(
                document_id=entry["documentId"],
                file_name=entry["fileName"],
                status=entry["status"],
                summary=entry["summary"],
            )
            for entry in stored.documents
        ],
        consolidated_summary=stored.consolidated_summary,
    )


async def stored_reportee_documents_summary(
    user: AuthUser,
    employee_id: str,
    *,
    employee_repository: EmployeeRepository,
    cycle_repository: ReviewCycleRepository,
    document_repository: DocumentRepository,
    document_summary_repository: DocumentSummaryRepository,
) -> EvaluationDocumentSummaryOut | None:
    """The read-only probe the review page opens with: the stored summaries
    when their fingerprint is fresh, None when nothing is stored or the
    attachments changed. Never generates — the AI routes own that."""
    _cycle, pairs = await reportee_pairs(user, employee_repository, cycle_repository)
    evaluation = _reportee_pair(employee_id, pairs)[1]
    evaluation = _submitted_evaluation(evaluation)
    attachments = await document_repository.list_for_evaluation(evaluation.evaluation_id)
    document_ids = sorted(attachment.document_id for attachment in attachments)
    stored = await document_summary_repository.get_for_evaluation(evaluation.evaluation_id)
    if (
        stored is None
        or list(stored.document_ids or []) != document_ids
        or not stored.documents
    ):
        return None
    return _render_stored_summary(stored)


async def reportee_documents_consolidated_summary(
    user: AuthUser,
    employee_id: str,
    payload: ConsolidatedSummaryIn,
    *,
    employee_repository: EmployeeRepository,
    cycle_repository: ReviewCycleRepository,
    document_summary_repository: DocumentSummaryRepository,
    ai_client: LlmProvider,
    settings: Settings,
) -> ConsolidatedSummaryOut:
    """The opt-in consolidated summary: the same reportee/submission gates as
    the sibling document reads, then one reduce over the individual summaries
    the caller already holds. The result is stored on the evaluation's
    summary row (the lead block of the card) alongside the individuals."""
    _cycle, pairs = await reportee_pairs(user, employee_repository, cycle_repository)
    evaluation = _reportee_pair(employee_id, pairs)[1]
    _submitted_evaluation(evaluation)
    consolidated = await consolidate_document_summaries(
        payload.summaries, ai_client, settings
    )
    stored = await document_summary_repository.get_for_evaluation(evaluation.evaluation_id)
    if stored is None:
        await document_summary_repository.save(
            DocumentSummaryRecord(
                evaluation_id=evaluation.evaluation_id,
                document_ids=[],
                documents=[],
                consolidated_summary=consolidated,
            )
        )
    else:
        await document_summary_repository.save(
            DocumentSummaryRecord(
                evaluation_id=evaluation.evaluation_id,
                document_ids=list(stored.document_ids or []),
                documents=list(stored.documents or []),
                consolidated_summary=consolidated,
            )
        )

    return ConsolidatedSummaryOut(consolidated_summary=consolidated)


async def save_manager_comments(
    user: AuthUser,
    employee_id: str,
    patch: ManagerCommentsPatch,
    *,
    employee_repository: EmployeeRepository,
    cycle_repository: ReviewCycleRepository,
) -> SelfEvaluationOut:
    # The validation lives once, in save_columns — the pre-check here
    # predates the extracted rule set and would refuse a patch that carries
    # only commitment comments (an empty-looking batch, but not).
    cycle, pairs = await reportee_pairs(user, employee_repository, cycle_repository)
    reportee, evaluation = _reportee_pair(employee_id, pairs)
    evaluation = _submitted_evaluation(evaluation)
    return save_columns(
        reportee,
        cycle,
        evaluation,
        patch,
        reviewed_by=user.employee_id,
        reviewer_name=user.name,
    )


def save_columns(
    reportee: Employee,
    cycle: ReviewCycle,
    evaluation: Evaluation,
    patch: ManagerCommentsPatch,
    *,
    reviewed_by: str,
    reviewer_name: str = "",
    via_delegation: bool = False,
) -> SelfEvaluationOut:
    """The manager columns' rule set the two authorized paths share — the
    owner's save here and the covered save through the delegations
    service — so the stamps and validations exist once, in save order.
    reviewer_name and via_delegation ride along for the edit trail: the
    owner path passes its own name, the covered path the delegate's."""
    if (
        patch.manager_comments is None
        and patch.manager_rating is None
        and patch.manager_overall_comments is None
        and patch.commitment_comments is None
        and patch.promotion_recommendation is None
        and patch.promotion_justification is None
    ):
        raise AppError("Nothing to save.", code="empty_update", status_code=400)
    if evaluation.status == STATUS_MANAGER_EVALUATION_COMPLETED:
        if not manager_window_open(cycle):
            raise AppError(
                "This review was submitted and the manager review window has closed.",
                code="review_done_locked",
                status_code=409,
            )
        # The window is still open: an edit reopens the submitted review —
        # the manager reworks the words and Submit closes it again.
        evaluation.status = STATUS_MANAGER_EVALUATION_IN_PROGRESS
    if patch.manager_rating is not None and not (1 <= patch.manager_rating <= 5):
        raise AppError(
            "The overall manager rating must be between 1 and 5.",
            code="manager_rating_range",
            status_code=400,
        )
    if evaluation.manager_started_at is None:
        evaluation.manager_started_at = datetime.datetime.now(datetime.UTC)
    # Every save is a reviewer's touch: the stamp says who — the owner here,
    # the delegate on the covered path (both callers pass their own id).
    evaluation.manager_reviewed_by = reviewed_by
    _record_edit(
        evaluation,
        editor_id=reviewed_by,
        editor_name=reviewer_name,
        via_delegation=via_delegation,
    )
    if evaluation.status in (STATUS_SELF_EVALUATION_COMPLETED, STATUS_IN_MANAGER_REVIEW):
        # The first save opens the manager's own stage of the lifecycle, so
        # the board reads "You're reviewing" from the moment work begins.
        evaluation.status = STATUS_MANAGER_EVALUATION_IN_PROGRESS
    if patch.manager_comments is not None:
        by_id = patch.manager_comments.model_dump()
        for _topic, _employee_column, manager_column in RESPONSE_TOPICS:
            setattr(evaluation, manager_column, by_id[_topic])
    if patch.manager_rating is not None:
        evaluation.manager_rating = patch.manager_rating
    if patch.manager_overall_comments is not None:
        evaluation.manager_overall_comments = patch.manager_overall_comments
    if patch.commitment_comments is not None:
        enforce_commitment_comments(evaluation, patch.commitment_comments)
        evaluation.manager_commitment_comments = list(patch.commitment_comments)
    if patch.promotion_recommendation is not None:
        evaluation.promotion_recommendation = patch.promotion_recommendation
    if patch.promotion_justification is not None:
        evaluation.promotion_justification = patch.promotion_justification

    return render_document(reportee, cycle, evaluation)


async def submit_reportee_review(
    user: AuthUser,
    employee_id: str,
    *,
    employee_repository: EmployeeRepository,
    cycle_repository: ReviewCycleRepository,
) -> SelfEvaluationOut:
    """The manager's Submit: closes their evaluation of one reportee for
    good — the row's lifecycle word becomes MANAGER_EVALUATION_COMPLETED and
    both sides' goal-sheet editing locks behind it."""
    cycle, pairs = await reportee_pairs(user, employee_repository, cycle_repository)
    reportee, evaluation = _reportee_pair(employee_id, pairs)
    evaluation = _submitted_evaluation(evaluation)
    return submit_columns(
        reportee,
        cycle,
        evaluation,
        reviewed_by=user.employee_id,
        reviewer_name=user.name,
    )


def submit_columns(
    reportee: Employee,
    cycle: ReviewCycle,
    evaluation: Evaluation,
    *,
    reviewed_by: str,
    reviewer_name: str = "",
    via_delegation: bool = False,
) -> SelfEvaluationOut:
    """The submit's rule set the two authorized paths share — the owner's
    submit here and the covered submit through the delegations service —
    so the refusals and stamps exist once, in submit order. The per-
    question manager comments, the rating, the overall comment, and the
    promotion verdict (justified on a YES) are the submit's required
    slots; a resubmit works while the manager window is open and is
    final once it closes."""
    # A submitted review resubmits while the manager window is open — an
    # edited review closes again; once the window closes it is final.
    if evaluation.status == STATUS_MANAGER_EVALUATION_COMPLETED and not manager_window_open(
        cycle
    ):
        raise AppError(
            "This review was already submitted and the manager review window has closed.",
            code="review_done_locked",
            status_code=409,
        )
    missing_comments = [
        topic
        for topic, _employee_column, manager_column in RESPONSE_TOPICS
        if (getattr(evaluation, manager_column) or "").strip() == ""
    ]
    if missing_comments:
        raise AppError(
            "Complete the manager comments for these questions before "
            "submitting: " + ", ".join(missing_comments) + ".",
            code="review_incomplete",
            status_code=409,
        )
    if evaluation.manager_rating is None or (
        evaluation.manager_overall_comments or ""
    ).strip() == "":
        raise AppError(
            "Complete your manager rating and overall comments before submitting.",
            code="review_incomplete",
            status_code=409,
        )
    # The promotion question closes with the review: an unanswered verdict —
    # or a YES whose justification never arrived — holds the submit the same
    # way an unfinished rating does.
    if evaluation.promotion_recommendation is None:
        raise AppError(
            "Answer the promotion recommendation before submitting.",
            code="review_incomplete",
            status_code=409,
        )
    if evaluation.promotion_recommendation == "YES" and (
        evaluation.promotion_justification or ""
    ).strip() == "":
        raise AppError(
            "Add the promotion justification before submitting.",
            code="review_incomplete",
            status_code=409,
        )
    # The submit is the reviewer's last word: whoever signs the review off
    # is stamped — owner or, under an active grant, delegate alike.
    evaluation.manager_reviewed_by = reviewed_by
    _record_edit(
        evaluation,
        editor_id=reviewed_by,
        editor_name=reviewer_name,
        via_delegation=via_delegation,
    )
    evaluation.status = STATUS_MANAGER_EVALUATION_COMPLETED
    return render_document(reportee, cycle, evaluation)


async def send_reportee_reminder(
    user: AuthUser,
    employee_id: str,
    *,
    employee_repository: EmployeeRepository,
    cycle_repository: ReviewCycleRepository,
    evaluation_repository: EvaluationRepository,
    settings: Settings,
) -> ReporteeReminderOut:
    """Nudge one direct reportee whose self-evaluation is still theirs: the
    admin reminder's one code path — same skip rule, same email, same
    progress figures — leaving under the manager's own mailbox instead of
    the no-reply one. Manager nudges stay out of the admin Notified ledger
    (its receipts carry no sender, so they would read as admin facts)."""
    _cycle, reportees = await reportee_pairs(user, employee_repository, cycle_repository)
    reportee, _evaluation = _reportee_pair(employee_id, reportees)
    if reportee is None:
        raise _not_a_direct_reportee()
    manager = await _manager_employee(user, employee_repository)
    summary = await send_self_eval_reminders(
        [reportee.employee_id],
        employee_repository=employee_repository,
        evaluation_repository=evaluation_repository,
        cycle_repository=cycle_repository,
        settings=settings,
        sender_address=manager.email,
    )
    return ReporteeReminderOut(
        sent=summary.sent_count > 0,
        skipped=summary.skipped[0].reason if summary.skipped else None,
    )
