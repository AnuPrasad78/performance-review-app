"""Review-cycle settings endpoints.

The read is every signed-in user's: the published cycle calendar is not
confidential — employees, managers and the console personas all render
their own deadlines and phase dates from it (the manager board's "Due"
line, the admin's settings page) — so it answers through get_current_user.
The write is the master's alone: a plain admin's PUT answers 403
master_admin_required (the same gate the admin-management surface uses),
because the cycle dates bind every employee and every scheduled reminder
at once — they are not an ordinary admin's knob. The frontend renders the
form read-only for the same rule, so the refusal is a state the UI never
lets a plain admin reach. Routers stay thin by rule: the use cases — read
and upsert — live in the service. The save also writes the master admin's
activity ledger with the year it touched; the read writes nothing.
"""

from typing import Annotated

from fastapi import APIRouter, Depends

from app.core.auth import AuthUser, get_current_user, get_master_admin_user
from app.models.admin_activity import ACTION_CYCLE_SETTINGS_UPDATED
from app.repositories.admin_activity_repository import (
    AdminActivityRepository,
    get_admin_activity_repository,
)
from app.repositories.review_cycle_repository import (
    ReviewCycleRepository,
    get_review_cycle_repository,
)
from app.schemas.cycle_settings import CycleSettingsOut, CycleSettingsPut
from app.services.admin_activity import record
from app.services.cycle_settings import get_cycle_settings, upsert_cycle_settings

router = APIRouter(tags=["cycle-settings"])


@router.get("/cycle-settings", response_model=CycleSettingsOut)
async def read_cycle_settings(
    _user: Annotated[AuthUser, Depends(get_current_user)],
    cycle_repository: Annotated[
        ReviewCycleRepository, Depends(get_review_cycle_repository)
    ],
) -> CycleSettingsOut:
    return await get_cycle_settings(cycle_repository)


@router.put("/cycle-settings", response_model=CycleSettingsOut)
async def save_cycle_settings(
    settings: CycleSettingsPut,
    master: Annotated[AuthUser, Depends(get_master_admin_user)],
    cycle_repository: Annotated[
        ReviewCycleRepository, Depends(get_review_cycle_repository)
    ],
    activity_repository: Annotated[
        AdminActivityRepository, Depends(get_admin_activity_repository)
    ],
) -> CycleSettingsOut:
    saved = await upsert_cycle_settings(settings, cycle_repository)
    await record(
        activity_repository,
        master,
        ACTION_CYCLE_SETTINGS_UPDATED,
        detail={"reviewYear": settings.review_year},
    )
    return saved
