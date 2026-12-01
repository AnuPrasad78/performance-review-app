"""Manager View endpoints — the reporting manager's surface.

Every route stacks get_manager_user on top; the object-level gates (only
direct reports, only submitted reviews, only the owner cancels) live in the
services this router delegates to.
"""

from typing import Annotated

from fastapi import APIRouter, Depends

from app.core.auth import AuthUser, get_manager_user, get_roster_user
from app.repositories.employee_repository import (
    EmployeeRepository,
    get_employee_repository,
)
from app.repositories.meeting_repository import (
    MeetingRepository,
    get_meeting_repository,
)
from app.repositories.review_cycle_repository import (
    ReviewCycleRepository,
    get_review_cycle_repository,
)
from app.schemas.manager import (
    ManagerCommentsPatch,
    ManagerReporteeList,
    ManagerStatusOut,
    MeetingCreate,
    MeetingList,
    MeetingOut,
)
from app.schemas.self_evaluation import SelfEvaluationOut
from app.services import meeting_service, manager_view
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
) -> MeetingList:
    return await meeting_service.meetings(
        user,
        employee_repository=employee_repository,
        meeting_repository=meeting_repository,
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
) -> MeetingOut:
    return await meeting_service.create_meeting(
        user,
        payload,
        employee_repository=employee_repository,
        meeting_repository=meeting_repository,
        cycle_repository=cycle_repository,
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
) -> MeetingOut:
    return await meeting_service.cancel_meeting(
        user,
        meeting_id,
        employee_repository=employee_repository,
        meeting_repository=meeting_repository,
    )
