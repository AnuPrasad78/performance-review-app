"""Manager View endpoints — the reporting manager's surface.

Every route stacks get_manager_user on top; the object-level gates (only
direct reports, only submitted reviews, only the owner cancels) live in the
services this router delegates to.
"""

from typing import Annotated

from fastapi import APIRouter, Depends, Response

from app.core.auth import AuthUser, get_manager_user, get_roster_user
from app.core.config import Settings, get_settings
from app.repositories.document_repository import (
    DocumentRepository,
    get_document_repository,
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
from app.schemas.delegations import (
    DelegatedReviewList,
    DelegationAssignDraft,
    DelegationListOut,
    DelegationOut,
)
from app.schemas.documents import SupportingDocumentList
from app.schemas.manager import (
    ManagerCommentsPatch,
    ManagerReporteeList,
    ManagerStatusOut,
    MeetingCreate,
    MeetingList,
    MeetingOut,
    ReporteeReminderOut,
)
from app.schemas.self_evaluation import SelfEvaluationOut
from app.services import delegation_service, manager_view, meeting_service
from app.services.manager_access import is_manager

router = APIRouter(tags=["manager"])


@router.get("/manager/status", response_model=ManagerStatusOut)
async def read_manager_status(
    user: Annotated[AuthUser, Depends(get_roster_user)],
    employee_repository: Annotated[
        EmployeeRepository, Depends(get_employee_repository)
    ],
) -> ManagerStatusOut:
    """The gate probe the SPA's route shell calls before rendering the
    manager view, so a non-manager is redirected instead of shown tabs."""
    return ManagerStatusOut(
        is_manager=await is_manager(user.name, user.employee_id, employee_repository)
    )


@router.get("/manager/reportees", response_model=ManagerReporteeList)
async def list_reportees(
    user: Annotated[AuthUser, Depends(get_manager_user)],
    employee_repository: Annotated[
        EmployeeRepository, Depends(get_employee_repository)
    ],
    cycle_repository: Annotated[
        ReviewCycleRepository, Depends(get_review_cycle_repository)
    ],
) -> ManagerReporteeList:
    return await manager_view.reportees(
        user,
        employee_repository=employee_repository,
        cycle_repository=cycle_repository,
    )


@router.post(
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


@router.get("/manager/delegations", response_model=DelegationListOut)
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
) -> DelegationOut:
    return await delegation_service.assign(
        user,
        draft,
        employee_repository=employee_repository,
        cycle_repository=cycle_repository,
        delegation_repository=delegation_repository,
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


@router.get("/manager/delegated-reviews", response_model=DelegatedReviewList)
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
) -> DelegatedReviewList:
    return await delegation_service.delegated_reviews(
        user,
        employee_repository=employee_repository,
        cycle_repository=cycle_repository,
        delegation_repository=delegation_repository,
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
