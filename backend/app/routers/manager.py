"""Manager View endpoints — the reporting manager's surface.

Every route stacks get_manager_user on top; the object-level gates (only
direct reports, only submitted reviews, only the owner cancels) live in the
services this router delegates to.
"""

import datetime
from typing import Annotated

from fastapi import APIRouter, Depends, Query, Response

from app.core.ai import get_ai_client
from app.core.ai.base import LlmProvider
from app.core.auth import AuthUser, get_manager_user, get_roster_user
from app.core.config import Settings, get_settings
from app.repositories.document_repository import (
    DocumentRepository,
    get_document_repository,
)
from app.repositories.document_summary_repository import (
    DocumentSummaryRepository,
    get_document_summary_repository,
)
from app.repositories.employee_repository import (
    EmployeeRepository,
    get_employee_repository,
)
from app.repositories.evaluation_repository import (
    EvaluationRepository,
    get_evaluation_repository,
)
from app.repositories.manager_delegation_repository import (
    ManagerDelegationRepository,
    get_manager_delegation_repository,
)
from app.repositories.meeting_repository import (
    MeetingRepository,
    get_meeting_repository,
)
from app.repositories.review_cycle_repository import (
    ReviewCycleRepository,
    get_review_cycle_repository,
)
from app.schemas.ai_summary import (
    ConsolidatedSummaryIn,
    ConsolidatedSummaryOut,
    EvaluationDocumentSummaryOut,
)
from app.schemas.delegations import (
    DelegatedReviewList,
    DelegationAssignDraft,
    DelegationListOut,
    DelegationOut,
)
from app.schemas.documents import EmailPreviewOut, SupportingDocumentList
from app.schemas.manager import (
    ManagerCommentsPatch,
    ManagerProgressList,
    ManagerReporteeList,
    ManagerStatusOut,
    MeetingCreate,
    MeetingList,
    MeetingOut,
    ReporteeReminderOut,
)
from app.schemas.self_evaluation import BoardStatus, ReviewDocumentList, SelfEvaluationOut
from app.services import (
    delegation_service,
    manager_progress,
    manager_view,
    meeting_service,
)
from app.services.manager_access import ensure_manager_window, is_manager
from app.services.self_evaluation import current_cycle


async def require_manager_window(
    cycle_repository: Annotated[
        ReviewCycleRepository, Depends(get_review_cycle_repository)
    ],
) -> None:
    """Every /manager action route's shared window gate (router-level, so the
    endpoints stay single-purpose): manager-review actions (delegation, review
    reads and writes, scheduling, exports) exist only once the cycle's
    manager window has begun — the business word is services'
    ensure_manager_window's to give. The window never hides the view itself:
    the board and coverage reads, and the self-evaluation nudge, sit on
    status_router — a manager watches their team and reminders unfinished
    forms from the cycle's start, with the SPA locking the rest."""
    cycle = await current_cycle(cycle_repository)
    ensure_manager_window(cycle, datetime.datetime.now(datetime.UTC).date())


router = APIRouter(tags=["manager"], dependencies=[Depends(require_manager_window)])
status_router = APIRouter(tags=["manager"])


@status_router.get("/manager/status", response_model=ManagerStatusOut)
async def read_manager_status(
    user: Annotated[AuthUser, Depends(get_roster_user)],
    employee_repository: Annotated[
        EmployeeRepository, Depends(get_employee_repository)
    ],
) -> ManagerStatusOut:
    """The gate probe the SPA's route shell calls before rendering the
    manager view, so a non-manager is redirected instead of shown tabs.
    `managesManagers` rides the same probe — the flag decides whether the
    shell renders the Manager Progress tab, and like the role flag it is
    the roster's verdict, not a setting anyone flips."""
    return ManagerStatusOut(
        is_manager=await is_manager(user.name, user.employee_id, employee_repository),
        manages_managers=await employee_repository.has_manager_reportees(
            user.name, exclude_employee_id=user.employee_id
        ),
    )


@status_router.get("/manager/reportees", response_model=ManagerReporteeList)
async def list_reportees(
    user: Annotated[AuthUser, Depends(get_manager_user)],
    employee_repository: Annotated[
        EmployeeRepository, Depends(get_employee_repository)
    ],
    cycle_repository: Annotated[
        ReviewCycleRepository, Depends(get_review_cycle_repository)
    ],
    status: Annotated[list[BoardStatus] | None, Query()] = None,
    page: Annotated[int | None, Query(ge=1)] = None,
    page_size: Annotated[int | None, Query(alias="pageSize", ge=1, le=100)] = None,
    search: Annotated[str | None, Query()] = None,
    account: Annotated[str | None, Query()] = None,
    project: Annotated[str | None, Query()] = None,
    business_unit: Annotated[str | None, Query(alias="businessUnit")] = None,
    location: Annotated[str | None, Query()] = None,
) -> ManagerReporteeList:
    return await manager_view.reportees(
        user,
        employee_repository=employee_repository,
        cycle_repository=cycle_repository,
        status=status,
        page=page,
        page_size=page_size,
        search=search,
        account=account,
        project=project,
        business_unit=business_unit,
        location=location,
    )


@router.get("/manager/manager-progress", response_model=ManagerProgressList)
async def read_manager_progress(
    user: Annotated[AuthUser, Depends(get_manager_user)],
    employee_repository: Annotated[
        EmployeeRepository, Depends(get_employee_repository)
    ],
    cycle_repository: Annotated[
        ReviewCycleRepository, Depends(get_review_cycle_repository)
    ],
    delegation_repository: Annotated[
        ManagerDelegationRepository,
        Depends(get_manager_delegation_repository),
    ],
) -> ManagerProgressList:
    """The Manager Progress tab's read: the direct reports who are
    themselves reporting managers, each beside their team's status counts
    and their active coverage (how many reportees a delegate covers, and
    who). The role gate is the same get_manager_user every /manager route
    stacks (a plain manager passing it finds their list empty — no special
    gate for this one), and the window gate is the router-level one every
    /manager data route shares."""
    return await manager_progress.manager_progress(
        user,
        employee_repository=employee_repository,
        cycle_repository=cycle_repository,
        delegation_repository=delegation_repository,
    )


@router.get("/manager/reportees/export/forms", response_model=ReviewDocumentList)
async def export_reportee_forms(
    user: Annotated[AuthUser, Depends(get_manager_user)],
    employee_repository: Annotated[
        EmployeeRepository, Depends(get_employee_repository)
    ],
    cycle_repository: Annotated[
        ReviewCycleRepository, Depends(get_review_cycle_repository)
    ],
    status: Annotated[list[BoardStatus] | None, Query()] = None,
    search: Annotated[str | None, Query()] = None,
    account: Annotated[str | None, Query()] = None,
    project: Annotated[str | None, Query()] = None,
    business_unit: Annotated[str | None, Query(alias="businessUnit")] = None,
    location: Annotated[str | None, Query()] = None,
    employee_id: Annotated[list[str] | None, Query(alias="employeeId")] = None,
) -> ReviewDocumentList:
    """The team board's bulk forms export: every submitted review document
    the composed board narrowing (and, when the client sends them, the
    selection's explicit picks) matches — no paging — in the same wire shape
    the /evaluations/me read serves, so the ZIP builder needs no second
    parser."""
    return await manager_view.reportee_completed_documents(
        user,
        employee_repository=employee_repository,
        cycle_repository=cycle_repository,
        status=status,
        search=search,
        account=account,
        project=project,
        business_unit=business_unit,
        location=location,
        employee_ids=employee_id,
    )


@router.get("/manager/reportees/export/status")
async def export_reportee_status_csv(
    user: Annotated[AuthUser, Depends(get_manager_user)],
    employee_repository: Annotated[
        EmployeeRepository, Depends(get_employee_repository)
    ],
    cycle_repository: Annotated[
        ReviewCycleRepository, Depends(get_review_cycle_repository)
    ],
    delegation_repository: Annotated[
        ManagerDelegationRepository,
        Depends(get_manager_delegation_repository),
    ],
    status: Annotated[list[BoardStatus] | None, Query()] = None,
    search: Annotated[str | None, Query()] = None,
    account: Annotated[str | None, Query()] = None,
    project: Annotated[str | None, Query()] = None,
    business_unit: Annotated[str | None, Query(alias="businessUnit")] = None,
    location: Annotated[str | None, Query()] = None,
    employee_id: Annotated[list[str] | None, Query(alias="employeeId")] = None,
) -> Response:
    """The team board's status export: every employee row the composed
    board narrowing matches (no paging) — the roster CSV columns the admin
    exports use, plus the board's own tag word and the submitted date."""
    content = await manager_view.reportee_status_csv(
        user,
        employee_repository=employee_repository,
        cycle_repository=cycle_repository,
        delegation_repository=delegation_repository,
        status=status,
        search=search,
        account=account,
        project=project,
        business_unit=business_unit,
        location=location,
        employee_ids=employee_id,
    )
    return Response(
        content=content,
        media_type="application/csv;charset=utf-8",
        headers={"Content-Disposition": 'attachment; filename="team-review-status.csv"'},
    )


@status_router.post(
    "/manager/reportees/{employee_id}/reminder",
    response_model=ReporteeReminderOut,
)
async def send_reportee_reminder(
    employee_id: str,
    user: Annotated[AuthUser, Depends(get_manager_user)],
    employee_repository: Annotated[
        EmployeeRepository, Depends(get_employee_repository)
    ],
    cycle_repository: Annotated[
        ReviewCycleRepository, Depends(get_review_cycle_repository)
    ],
    evaluation_repository: Annotated[
        EvaluationRepository, Depends(get_evaluation_repository)
    ],
    settings: Annotated[Settings, Depends(get_settings)],
) -> ReporteeReminderOut:
    """The board's Send reminder: the admin reminder's one email path under
    the manager's own mailbox."""
    return await manager_view.send_reportee_reminder(
        user,
        employee_id,
        employee_repository=employee_repository,
        cycle_repository=cycle_repository,
        evaluation_repository=evaluation_repository,
        settings=settings,
    )


@router.get(
    "/manager/reportees/{employee_id}/evaluation",
    response_model=SelfEvaluationOut,
)
async def read_reportee_evaluation(
    employee_id: str,
    user: Annotated[AuthUser, Depends(get_manager_user)],
    employee_repository: Annotated[
        EmployeeRepository, Depends(get_employee_repository)
    ],
    cycle_repository: Annotated[
        ReviewCycleRepository, Depends(get_review_cycle_repository)
    ],
) -> SelfEvaluationOut:
    return await manager_view.reportee_evaluation(
        user,
        employee_id,
        employee_repository=employee_repository,
        cycle_repository=cycle_repository,
    )


@router.get(
    "/manager/reportees/{employee_id}/documents",
    response_model=SupportingDocumentList,
)
async def list_reportee_documents(
    employee_id: str,
    user: Annotated[AuthUser, Depends(get_manager_user)],
    employee_repository: Annotated[
        EmployeeRepository, Depends(get_employee_repository)
    ],
    cycle_repository: Annotated[
        ReviewCycleRepository, Depends(get_review_cycle_repository)
    ],
    document_repository: Annotated[
        DocumentRepository, Depends(get_document_repository)
    ],
) -> SupportingDocumentList:
    return await manager_view.reportee_documents(
        user,
        employee_id,
        employee_repository=employee_repository,
        cycle_repository=cycle_repository,
        document_repository=document_repository,
    )


@router.get(
    "/manager/reportees/{employee_id}/documents/{document_id}/content",
)
async def read_reportee_document_content(
    employee_id: str,
    document_id: int,
    user: Annotated[AuthUser, Depends(get_manager_user)],
    employee_repository: Annotated[
        EmployeeRepository, Depends(get_employee_repository)
    ],
    cycle_repository: Annotated[
        ReviewCycleRepository, Depends(get_review_cycle_repository)
    ],
    document_repository: Annotated[
        DocumentRepository, Depends(get_document_repository)
    ],
) -> Response:
    media_type, disposition, data = await manager_view.reportee_document_content(
        user,
        employee_id,
        document_id,
        employee_repository=employee_repository,
        cycle_repository=cycle_repository,
        document_repository=document_repository,
    )
    return Response(
        content=data,
        media_type=media_type,
        headers={"Content-Disposition": disposition},
    )


@router.get(
    "/manager/reportees/{employee_id}/documents/{document_id}/preview",
    response_model=EmailPreviewOut,
    response_model_exclude_none=True,
)
async def preview_reportee_document(
    employee_id: str,
    document_id: int,
    user: Annotated[AuthUser, Depends(get_manager_user)],
    employee_repository: Annotated[
        EmployeeRepository, Depends(get_employee_repository)
    ],
    cycle_repository: Annotated[
        ReviewCycleRepository, Depends(get_review_cycle_repository)
    ],
    document_repository: Annotated[
        DocumentRepository, Depends(get_document_repository)
    ],
) -> EmailPreviewOut:
    """An attached .eml/.msg read in place by the manager — the same
    reportee resolution as the content route, rendered as parsed fields
    instead of the raw bytes (the browser never sees the email's markup)."""
    return await manager_view.reportee_document_preview(
        user,
        employee_id,
        document_id,
        employee_repository=employee_repository,
        cycle_repository=cycle_repository,
        document_repository=document_repository,
    )


@router.get(
    "/manager/reportees/{employee_id}/documents/summary",
    response_model=EvaluationDocumentSummaryOut,
)
async def summarize_reportee_documents(
    employee_id: str,
    user: Annotated[AuthUser, Depends(get_manager_user)],
    ai_client: Annotated[LlmProvider, Depends(get_ai_client)],
    settings: Annotated[Settings, Depends(get_settings)],
    employee_repository: Annotated[
        EmployeeRepository, Depends(get_employee_repository)
    ],
    cycle_repository: Annotated[
        ReviewCycleRepository, Depends(get_review_cycle_repository)
    ],
    document_repository: Annotated[
        DocumentRepository, Depends(get_document_repository)
    ],
    document_summary_repository: Annotated[
        DocumentSummaryRepository, Depends(get_document_summary_repository)
    ],
) -> EvaluationDocumentSummaryOut:
    """AI summaries of a submitted reportee's attachments: served from the
    stored row while its fingerprint is fresh, generated (and stored) when
    the attachments changed."""
    return await manager_view.reportee_documents_summary(
        user,
        employee_id,
        employee_repository=employee_repository,
        cycle_repository=cycle_repository,
        document_repository=document_repository,
        document_summary_repository=document_summary_repository,
        ai_client=ai_client,
        settings=settings,
    )


@router.get(
    "/manager/reportees/{employee_id}/documents/summary/stored",
    response_model=EvaluationDocumentSummaryOut,
)
async def read_stored_reportee_documents_summary(
    employee_id: str,
    user: Annotated[AuthUser, Depends(get_manager_user)],
    employee_repository: Annotated[
        EmployeeRepository, Depends(get_employee_repository)
    ],
    cycle_repository: Annotated[
        ReviewCycleRepository, Depends(get_review_cycle_repository)
    ],
    document_repository: Annotated[
        DocumentRepository, Depends(get_document_repository)
    ],
    document_summary_repository: Annotated[
        DocumentSummaryRepository, Depends(get_document_summary_repository)
    ],
) -> EvaluationDocumentSummaryOut | None:
    """The read-only probe the review page opens with: the stored summaries
    when fresh, an empty documents list when nothing is stored or the
    attachments changed. Never generates."""
    stored = await manager_view.stored_reportee_documents_summary(
        user,
        employee_id,
        employee_repository=employee_repository,
        cycle_repository=cycle_repository,
        document_repository=document_repository,
        document_summary_repository=document_summary_repository,
    )
    return (
        stored
        if stored is not None
        else EvaluationDocumentSummaryOut(documents=[], consolidated_summary=None)
    )


@router.post(
    "/manager/reportees/{employee_id}/documents/consolidated-summary",
    response_model=ConsolidatedSummaryOut,
)
async def consolidate_reportee_document_summaries(
    employee_id: str,
    payload: ConsolidatedSummaryIn,
    user: Annotated[AuthUser, Depends(get_manager_user)],
    ai_client: Annotated[LlmProvider, Depends(get_ai_client)],
    settings: Annotated[Settings, Depends(get_settings)],
    employee_repository: Annotated[
        EmployeeRepository, Depends(get_employee_repository)
    ],
    cycle_repository: Annotated[
        ReviewCycleRepository, Depends(get_review_cycle_repository)
    ],
    document_summary_repository: Annotated[
        DocumentSummaryRepository, Depends(get_document_summary_repository)
    ],
) -> ConsolidatedSummaryOut:
    """The opt-in consolidated summary over the individual summaries the
    client already holds; the result is stored on the evaluation's summary
    row alongside the individuals."""
    return await manager_view.reportee_documents_consolidated_summary(
        user,
        employee_id,
        payload,
        employee_repository=employee_repository,
        cycle_repository=cycle_repository,
        document_summary_repository=document_summary_repository,
        ai_client=ai_client,
        settings=settings,
    )


@status_router.get("/manager/delegations", response_model=DelegationListOut)
async def read_my_coverage(
    user: Annotated[AuthUser, Depends(get_manager_user)],
    employee_repository: Annotated[
        EmployeeRepository, Depends(get_employee_repository)
    ],
    delegation_repository: Annotated[
        ManagerDelegationRepository,
        Depends(get_manager_delegation_repository),
    ],
) -> DelegationListOut:
    return await delegation_service.my_coverage(
        user,
        employee_repository=employee_repository,
        delegation_repository=delegation_repository,
    )


@router.post("/manager/delegations", response_model=DelegationOut, status_code=201)
async def assign_coverage(
    draft: DelegationAssignDraft,
    user: Annotated[AuthUser, Depends(get_manager_user)],
    employee_repository: Annotated[
        EmployeeRepository, Depends(get_employee_repository)
    ],
    cycle_repository: Annotated[
        ReviewCycleRepository, Depends(get_review_cycle_repository)
    ],
    delegation_repository: Annotated[
        ManagerDelegationRepository,
        Depends(get_manager_delegation_repository),
    ],
    settings: Annotated[Settings, Depends(get_settings)],
) -> DelegationOut:
    return await delegation_service.assign(
        user,
        draft,
        employee_repository=employee_repository,
        cycle_repository=cycle_repository,
        delegation_repository=delegation_repository,
        settings=settings,
    )


@router.post(
    "/manager/delegations/{delegation_id}/end", response_model=DelegationOut
)
async def end_coverage(
    delegation_id: int,
    user: Annotated[AuthUser, Depends(get_manager_user)],
    employee_repository: Annotated[
        EmployeeRepository, Depends(get_employee_repository)
    ],
    delegation_repository: Annotated[
        ManagerDelegationRepository,
        Depends(get_manager_delegation_repository),
    ],
) -> DelegationOut:
    return await delegation_service.end(
        user,
        delegation_id,
        employee_repository=employee_repository,
        delegation_repository=delegation_repository,
    )


@status_router.get("/manager/delegated-reviews", response_model=DelegatedReviewList)
async def list_delegated_reviews(
    user: Annotated[AuthUser, Depends(get_manager_user)],
    employee_repository: Annotated[
        EmployeeRepository, Depends(get_employee_repository)
    ],
    cycle_repository: Annotated[
        ReviewCycleRepository, Depends(get_review_cycle_repository)
    ],
    delegation_repository: Annotated[
        ManagerDelegationRepository,
        Depends(get_manager_delegation_repository),
    ],
    page: Annotated[int | None, Query(ge=1)] = None,
    page_size: Annotated[int | None, Query(alias="pageSize", ge=1, le=100)] = None,
) -> DelegatedReviewList:
    return await delegation_service.delegated_reviews(
        user,
        employee_repository=employee_repository,
        cycle_repository=cycle_repository,
        delegation_repository=delegation_repository,
        page=page,
        page_size=page_size,
    )


@router.get(
    "/manager/delegated-reviews/{employee_id}/evaluation",
    response_model=SelfEvaluationOut,
)
async def read_delegated_evaluation(
    employee_id: str,
    user: Annotated[AuthUser, Depends(get_manager_user)],
    employee_repository: Annotated[
        EmployeeRepository, Depends(get_employee_repository)
    ],
    cycle_repository: Annotated[
        ReviewCycleRepository, Depends(get_review_cycle_repository)
    ],
    delegation_repository: Annotated[
        ManagerDelegationRepository,
        Depends(get_manager_delegation_repository),
    ],
) -> SelfEvaluationOut:
    return await delegation_service.delegated_evaluation(
        user,
        employee_id,
        employee_repository=employee_repository,
        cycle_repository=cycle_repository,
        delegation_repository=delegation_repository,
    )


@router.patch(
    "/manager/delegated-reviews/{employee_id}/manager-comments",
    response_model=SelfEvaluationOut,
)
async def save_delegated_comments(
    employee_id: str,
    patch: ManagerCommentsPatch,
    user: Annotated[AuthUser, Depends(get_manager_user)],
    employee_repository: Annotated[
        EmployeeRepository, Depends(get_employee_repository)
    ],
    cycle_repository: Annotated[
        ReviewCycleRepository, Depends(get_review_cycle_repository)
    ],
    delegation_repository: Annotated[
        ManagerDelegationRepository,
        Depends(get_manager_delegation_repository),
    ],
) -> SelfEvaluationOut:
    return await delegation_service.covered_save(
        user,
        employee_id,
        patch,
        employee_repository=employee_repository,
        cycle_repository=cycle_repository,
        delegation_repository=delegation_repository,
    )


@router.post(
    "/manager/delegated-reviews/{employee_id}/submit-review",
    response_model=SelfEvaluationOut,
)
async def submit_delegated_review(
    employee_id: str,
    user: Annotated[AuthUser, Depends(get_manager_user)],
    employee_repository: Annotated[
        EmployeeRepository, Depends(get_employee_repository)
    ],
    cycle_repository: Annotated[
        ReviewCycleRepository, Depends(get_review_cycle_repository)
    ],
    delegation_repository: Annotated[
        ManagerDelegationRepository,
        Depends(get_manager_delegation_repository),
    ],
) -> SelfEvaluationOut:
    """The covered Submit: the delegate closes the covered evaluation the
    same way the owner does — same required slots, same window lock — with
    the delegate stamped as the reviewer."""
    return await delegation_service.covered_submit(
        user,
        employee_id,
        employee_repository=employee_repository,
        cycle_repository=cycle_repository,
        delegation_repository=delegation_repository,
    )


@router.patch(
    "/manager/reportees/{employee_id}/manager-comments",
    response_model=SelfEvaluationOut,
)
async def save_reportee_manager_comments(
    employee_id: str,
    patch: ManagerCommentsPatch,
    user: Annotated[AuthUser, Depends(get_manager_user)],
    employee_repository: Annotated[
        EmployeeRepository, Depends(get_employee_repository)
    ],
    cycle_repository: Annotated[
        ReviewCycleRepository, Depends(get_review_cycle_repository)
    ],
) -> SelfEvaluationOut:
    return await manager_view.save_manager_comments(
        user,
        employee_id,
        patch,
        employee_repository=employee_repository,
        cycle_repository=cycle_repository,
    )


@router.post(
    "/manager/reportees/{employee_id}/submit-review",
    response_model=SelfEvaluationOut,
)
async def submit_reportee_review(
    employee_id: str,
    user: Annotated[AuthUser, Depends(get_manager_user)],
    employee_repository: Annotated[
        EmployeeRepository, Depends(get_employee_repository)
    ],
    cycle_repository: Annotated[
        ReviewCycleRepository, Depends(get_review_cycle_repository)
    ],
) -> SelfEvaluationOut:
    """The manager's Submit: closes their evaluation of the reportee — the
    lifecycle word becomes manager_evaluation_completed and the goal sheet
    locks on both sides."""
    return await manager_view.submit_reportee_review(
        user,
        employee_id,
        employee_repository=employee_repository,
        cycle_repository=cycle_repository,
    )


@router.get("/manager/meetings", response_model=MeetingList)
async def list_meetings(
    user: Annotated[AuthUser, Depends(get_manager_user)],
    employee_repository: Annotated[
        EmployeeRepository, Depends(get_employee_repository)
    ],
    meeting_repository: Annotated[
        MeetingRepository, Depends(get_meeting_repository)
    ],
    settings: Annotated[Settings, Depends(get_settings)],
) -> MeetingList:
    return await meeting_service.meetings(
        user,
        employee_repository=employee_repository,
        meeting_repository=meeting_repository,
        settings=settings,
    )


@router.post("/manager/meetings", response_model=MeetingOut, status_code=201)
async def create_meeting(
    payload: MeetingCreate,
    user: Annotated[AuthUser, Depends(get_manager_user)],
    employee_repository: Annotated[
        EmployeeRepository, Depends(get_employee_repository)
    ],
    meeting_repository: Annotated[
        MeetingRepository, Depends(get_meeting_repository)
    ],
    cycle_repository: Annotated[
        ReviewCycleRepository, Depends(get_review_cycle_repository)
    ],
    settings: Annotated[Settings, Depends(get_settings)],
) -> MeetingOut:
    return await meeting_service.create_meeting(
        user,
        payload,
        employee_repository=employee_repository,
        meeting_repository=meeting_repository,
        cycle_repository=cycle_repository,
        settings=settings,
    )


@router.post(
    "/manager/meetings/{meeting_id}/cancel",
    response_model=MeetingOut,
)
async def cancel_meeting(
    meeting_id: int,
    user: Annotated[AuthUser, Depends(get_manager_user)],
    employee_repository: Annotated[
        EmployeeRepository, Depends(get_employee_repository)
    ],
    meeting_repository: Annotated[
        MeetingRepository, Depends(get_meeting_repository)
    ],
    settings: Annotated[Settings, Depends(get_settings)],
) -> MeetingOut:
    return await meeting_service.cancel_meeting(
        user,
        meeting_id,
        employee_repository=employee_repository,
        meeting_repository=meeting_repository,
        settings=settings,
    )
