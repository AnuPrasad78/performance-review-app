"""The master admin's management of ordinary admin accounts.

The merged view is the page's whole truth: the env master list arrives as
read-only "config" rows (configuration is untouchable from the app — that
is the hybrid's anti-lockout property, and their access level is full by
definition), and the admin_accounts table's rows arrive as manageable
"database" rows.

Creation rules, each with its own envelope code:
- the address must look like an address (admin_email_invalid);
- a master-listed address is refused — they are already the more powerful
  persona, and a master creating their own address is the same case, since
  the actor is always master-listed (admin_already_master);
- an address that already holds a row is refused, even an INACTIVE one —
  the master chooses reactivate deliberately instead of create
  (admin_exists).

The access level rides the create (defaulting to full) and changes through
set_admin_access — the Users-surface ladder view_only < edit < full.

Deactivation/reactivation flip the status and stamp who did it; the
deactivated admin loses console access at their next request, because
resolve_role re-reads the table every time. Display names ride along when
the person is on the roster — the roster is the only name source the app
trusts, never a made-up one.
"""

import datetime
import re

from sqlalchemy.exc import IntegrityError

from app.core.auth import AuthUser
from app.core.config import Settings
from app.core.errors import AppError
from app.models.admin_account import (
    STATUS_ACTIVE,
    STATUS_INACTIVE,
    AdminAccount,
)
from app.repositories.admin_account_repository import AdminAccountRepository
from app.repositories.employee_repository import EmployeeRepository
from app.schemas.admin_users import AccessLevel, AdminUserList, AdminUserOut

#: Deliberately loose: one @, no whitespace, a dot in the domain. The real
#: gate is the address being reachable at sign-in, not this shape.
_EMAIL_SHAPE = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")


def admin_row(account: AdminAccount) -> AdminUserOut:
    return AdminUserOut(
        email=account.email,
        display_name=account.display_name,
        source="database",
        status=account.status,
        access_level=account.access_level,
        created_by=account.created_by_email,
        created_at=account.created_at,
        deactivated_at=account.deactivated_at,
        deactivated_by=account.deactivated_by,
        admin_account_id=account.admin_account_id,
    )


async def list_admins(
    admin_accounts: AdminAccountRepository,
    settings: Settings,
) -> AdminUserList:
    """Config rows first (the masters, read-only, full by definition), then
    the table rows in email order — one merged list the page renders with
    different verbs."""
    entries = [
        AdminUserOut(email=email, source="config", status=STATUS_ACTIVE, access_level="full")
        for email in sorted(settings.master_admin_emails_normalized)
    ]
    entries.extend(admin_row(account) for account in await admin_accounts.list_all())
    return AdminUserList(admins=entries)


async def create_admin(
    payload_email: str,
    access_level: AccessLevel,
    actor: AuthUser,
    admin_accounts: AdminAccountRepository,
    employees: EmployeeRepository,
    settings: Settings,
) -> AdminAccount:
    email = payload_email.strip().lower()
    if _EMAIL_SHAPE.match(email) is None:
        raise AppError(
            "Enter a valid email address.",
            code="admin_email_invalid",
            status_code=400,
        )
    if email in settings.master_admin_emails_normalized:
        raise AppError(
            "This address is already a master administrator "
            "(carried in configuration, not this table).",
            code="admin_already_master",
            status_code=409,
        )
    if await admin_accounts.get_by_email(email) is not None:
        raise AppError(
            "This address already holds an admin account — reactivate it instead.",
            code="admin_exists",
            status_code=409,
        )

    employee = await employees.get_by_email(email)
    account = AdminAccount(
        email=email,
        display_name=employee.employee_name if employee is not None else None,
        status=STATUS_ACTIVE,
        access_level=access_level,
        created_by_email=actor.email,
    )
    try:
        await admin_accounts.add(account)
    except IntegrityError as error:
        # The unique lower(email) index is the dedupe backstop; a race
        # between two masters creating the same address lands here.
        raise AppError(
            "This address already holds an admin account — reactivate it instead.",
            code="admin_exists",
            status_code=409,
        ) from error
    return account


async def set_admin_access(
    admin_account_id: int,
    access_level: AccessLevel,
    actor: AuthUser,
    admin_accounts: AdminAccountRepository,
) -> AdminAccount:
    """Move an admin along the Users-surface ladder. Setting the word the
    row already carries is not an error — the ledger row records the master's
    decision either way. The change applies at the admin's next request:
    every capability gate re-reads the column."""
    account = await _get_or_404(admin_account_id, admin_accounts)
    account.access_level = access_level
    await admin_accounts.save(account)
    return account


async def deactivate_admin(
    admin_account_id: int,
    actor: AuthUser,
    admin_accounts: AdminAccountRepository,
) -> AdminAccount:
    account = await _get_or_404(admin_account_id, admin_accounts)
    if account.status == STATUS_INACTIVE:
        raise AppError(
            "This admin account is already inactive.",
            code="admin_already_inactive",
            status_code=409,
        )
    account.status = STATUS_INACTIVE
    account.deactivated_at = datetime.datetime.now(datetime.UTC)
    account.deactivated_by = actor.email
    await admin_accounts.save(account)
    return account


async def reactivate_admin(
    admin_account_id: int,
    actor: AuthUser,
    admin_accounts: AdminAccountRepository,
) -> AdminAccount:
    account = await _get_or_404(admin_account_id, admin_accounts)
    if account.status == STATUS_ACTIVE:
        raise AppError(
            "This admin account is already active.",
            code="admin_already_active",
            status_code=409,
        )
    account.status = STATUS_ACTIVE
    account.deactivated_at = None
    account.deactivated_by = None
    await admin_accounts.save(account)
    return account


async def _get_or_404(
    admin_account_id: int,
    admin_accounts: AdminAccountRepository,
) -> AdminAccount:
    account = await admin_accounts.get(admin_account_id)
    if account is None:
        raise AppError(
            "No such admin account.",
            code="admin_missing",
            status_code=404,
        )
    return account
