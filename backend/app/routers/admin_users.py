"""Master-admin endpoints for managing ordinary admin accounts.

Every route stacks get_master_admin_user — this is the masters' surface
over the admins; a plain DB admin sees the console but never this. The
write routes also record the master's activity ledger rows
(admin_created / admin_deactivated / admin_reactivated /
admin_access_updated / admin_scope_updated) in the same request
transaction, so the Logs page and the action commit or fail together
(services/admin_activity's strict pairing).
"""

from typing import Annotated

from fastapi import APIRouter, Depends

from app.core.auth import AuthUser, get_master_admin_user
from app.core.config import Settings, get_settings
from app.models.admin_activity import (
    ACTION_ADMIN_ACCESS_UPDATED,
    ACTION_ADMIN_CREATED,
    ACTION_ADMIN_DEACTIVATED,
    ACTION_ADMIN_REACTIVATED,
    ACTION_ADMIN_SCOPE_UPDATED,
)
from app.repositories.admin_account_repository import (
    AdminAccountRepository,
    get_admin_account_repository,
)
from app.repositories.admin_activity_repository import (
    AdminActivityRepository,
    get_admin_activity_repository,
)
from app.repositories.employee_repository import (
    EmployeeRepository,
    get_employee_repository,
)
from app.schemas.admin_users import (
    AdminUserAccessRequest,
    AdminUserCreateRequest,
    AdminUserList,
    AdminUserOut,
    AdminUserScopeRequest,
)
from app.services.admin_activity import record
from app.services.admin_users import (
    admin_row,
    create_admin,
    deactivate_admin,
    list_admins,
    reactivate_admin,
    set_admin_access,
    set_admin_scope,
)

router = APIRouter(tags=["admin-users"])


@router.get("/admin-users", response_model=AdminUserList)
async def list_admin_users(
    _master: Annotated[AuthUser, Depends(get_master_admin_user)],
    admin_accounts: Annotated[
        AdminAccountRepository, Depends(get_admin_account_repository)
    ],
    settings: Annotated[Settings, Depends(get_settings)],
) -> AdminUserList:
    """The merged view: env master admins as read-only config rows (full by
    definition, unscoped), then the managed admin_accounts rows."""
    return await list_admins(admin_accounts, settings)


@router.post("/admin-users", response_model=AdminUserOut, status_code=201)
async def create_admin_user(
    payload: AdminUserCreateRequest,
    master: Annotated[AuthUser, Depends(get_master_admin_user)],
    admin_accounts: Annotated[
        AdminAccountRepository, Depends(get_admin_account_repository)
    ],
    employees: Annotated[EmployeeRepository, Depends(get_employee_repository)],
    activity_repository: Annotated[
        AdminActivityRepository, Depends(get_admin_activity_repository)
    ],
    settings: Annotated[Settings, Depends(get_settings)],
) -> AdminUserOut:
    account = await create_admin(
        payload.email,
        payload.access_level,
        payload.business_unit,
        payload.business_partner,
        payload.delivery_head,
        payload.can_download_reviews,
        master,
        admin_accounts,
        employees,
        settings,
    )
    await record(
        activity_repository,
        master,
        ACTION_ADMIN_CREATED,
        detail={
            "email": account.email,
            "displayName": account.display_name,
            "accessLevel": account.access_level,
            "businessUnit": account.business_unit,
            "businessPartner": account.business_partner,
            "deliveryHead": account.delivery_head,
            "canDownloadReviews": account.can_download_reviews,
        },
    )
    return admin_row(account)


@router.post("/admin-users/{admin_account_id}/access", response_model=AdminUserOut)
async def set_admin_user_access(
    admin_account_id: int,
    payload: AdminUserAccessRequest,
    master: Annotated[AuthUser, Depends(get_master_admin_user)],
    admin_accounts: Annotated[
        AdminAccountRepository, Depends(get_admin_account_repository)
    ],
    activity_repository: Annotated[
        AdminActivityRepository, Depends(get_admin_activity_repository)
    ],
) -> AdminUserOut:
    """Move an admin along the Users-surface ladder (view_only / edit /
    full) and set the review-document download permission (pr_0030) — the
    dialog submits both words. The change applies at the admin's next
    request — every capability gate re-reads the column."""
    account = await set_admin_access(
        admin_account_id,
        payload.access_level,
        payload.can_download_reviews,
        master,
        admin_accounts,
    )
    await record(
        activity_repository,
        master,
        ACTION_ADMIN_ACCESS_UPDATED,
        detail={
            "email": account.email,
            "accessLevel": account.access_level,
            "canDownloadReviews": account.can_download_reviews,
        },
    )
    return admin_row(account)


@router.post(
    "/admin-users/{admin_account_id}/scope",
    response_model=AdminUserOut,
)
async def set_admin_user_scope(
    admin_account_id: int,
    payload: AdminUserScopeRequest,
    master: Annotated[AuthUser, Depends(get_master_admin_user)],
    admin_accounts: Annotated[
        AdminAccountRepository, Depends(get_admin_account_repository)
    ],
    activity_repository: Annotated[
        AdminActivityRepository, Depends(get_admin_activity_repository)
    ],
) -> AdminUserOut:
    """Set (or clear — null means no constraint on that dimension) the
    admin's scope on any of the three dimensions (pr_0024). The change
    applies at the admin's next request — every scope read re-queries the
    row, exactly like the access ladder above."""
    account = await set_admin_scope(
        admin_account_id,
        payload.business_unit,
        payload.business_partner,
        payload.delivery_head,
        master,
        admin_accounts,
    )
    await record(
        activity_repository,
        master,
        ACTION_ADMIN_SCOPE_UPDATED,
        detail={
            "email": account.email,
            "businessUnit": account.business_unit,
            "businessPartner": account.business_partner,
            "deliveryHead": account.delivery_head,
        },
    )
    return admin_row(account)


@router.post("/admin-users/{admin_account_id}/deactivate", response_model=AdminUserOut)
async def deactivate_admin_user(
    admin_account_id: int,
    master: Annotated[AuthUser, Depends(get_master_admin_user)],
    admin_accounts: Annotated[
        AdminAccountRepository, Depends(get_admin_account_repository)
    ],
    activity_repository: Annotated[
        AdminActivityRepository, Depends(get_admin_activity_repository)
    ],
) -> AdminUserOut:
    account = await deactivate_admin(admin_account_id, master, admin_accounts)
    await record(
        activity_repository,
        master,
        ACTION_ADMIN_DEACTIVATED,
        detail={"email": account.email},
    )
    return admin_row(account)


@router.post("/admin-users/{admin_account_id}/reactivate", response_model=AdminUserOut)
async def reactivate_admin_user(
    admin_account_id: int,
    master: Annotated[AuthUser, Depends(get_master_admin_user)],
    admin_accounts: Annotated[
        AdminAccountRepository, Depends(get_admin_account_repository)
    ],
    activity_repository: Annotated[
        AdminActivityRepository, Depends(get_admin_activity_repository)
    ],
) -> AdminUserOut:
    account = await reactivate_admin(admin_account_id, master, admin_accounts)
    await record(
        activity_repository,
        master,
        ACTION_ADMIN_REACTIVATED,
        detail={"email": account.email},
    )
    return admin_row(account)
