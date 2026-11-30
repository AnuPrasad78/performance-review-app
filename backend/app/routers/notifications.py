"""Admin reminder endpoints — the Notify surface.

Every route stacks get_admin_user, as the board routes do; the use case —
recipient selection, skip rules, batch send — lives in services/notify.
"""

from typing import Annotated

from fastapi import APIRouter, Depends

from app.core.auth import AuthUser, get_admin_user
from app.core.config import Settings, get_settings
from app.repositories.evaluation_repository import (
    EvaluationRepository,
    get_evaluation_repository,
)
from app.repositories.employee_repository import EmployeeRepository, get_employee_repository
from app.repositories.review_cycle_repository import (
    ReviewCycleRepository,
    get_review_cycle_repository,
)
from app.schemas.notifications import SelfEvalReminderRequest, SelfEvalReminderSummary
from app.services.notify import send_self_eval_reminders

router = APIRouter(tags=["notifications"])


@router.post(
    "/notifications/self-eval-reminders",
    response_model=SelfEvalReminderSummary,
)
async def post_self_eval_reminders(
    request: SelfEvalReminderRequest,
    _admin: Annotated[AuthUser, Depends(get_admin_user)],
    employee_repository: Annotated[EmployeeRepository, Depends(get_employee_repository)],
    evaluation_repository: Annotated[EvaluationRepository, Depends(get_evaluation_repository)],
    cycle_repository: Annotated[ReviewCycleRepository, Depends(get_review_cycle_repository)],
    settings: Annotated[Settings, Depends(get_settings)],
) -> SelfEvalReminderSummary:
    """Nudge the selected employees whose self-evaluation still belongs to
    them; the summary counts sends, per-recipient failures, and who was
    skipped and why."""
    return await send_self_eval_reminders(
        request.employee_ids,
        employee_repository=employee_repository,
        evaluation_repository=evaluation_repository,
        cycle_repository=cycle_repository,
        settings=settings,
    )
