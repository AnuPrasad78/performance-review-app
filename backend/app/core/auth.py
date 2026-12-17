"""The acting-employee dependency — the app's identity seam.

Today, identity arrives on the stub header carried by the frontend (name
configured in Settings, default X-Stub-User) and is resolved against the
employee roster. When SSO lands, only the lookup inside get_current_user
swaps — to the server-side session cookie — while every dependent keeps
consuming AuthUser unchanged. That single seam is why the login contract
below never needed a preview redesign.

authenticate_email is also called by the login route itself, without the
header, so login and every protected endpoint produce identities through one
shared path (including one shared 401 envelope).

An Inactive roster row is refused here (403, employee_inactive), so a
deactivated employee can neither sign in (form or SSO) nor keep using an
earlier session cookie: every path re-reads the row through this seam.
Console-role identities are exempt — a master admin is configuration, and
an active admin_accounts row is owned by a master admin — so a roster flip
can never lock the review console out (the same reason as before, now
covering both console personas).

Roles are hybrid since pr_0020, and resolve_role below is the one place
that knows all three sources: the env allow-list (PR_STUB_ADMIN_EMAILS)
names the MASTER admins, the admin_accounts table holds the admins a
master admin manages at runtime, and everyone else is the employee
persona. Because one source is a database, resolution is async — the seam
change this file was shaped for — and every admin-gated route inherits it
through get_admin_user, untouched.

The admin-table lookup degrades, never escalates: if the lookup fails for
any reason — the database unreachable, the credentials rejected, the table
missing — resolve_role answers "employee" (the safe direction: this check
can only ever GRANT access, so its failure withholding access is correct)
and logs a warning for the operator. The catch is deliberately broad and
the log names the exception class, because drivers wrap connect-time
failures a hundred different ways — SQLAlchemy does not wrap a rejected
asyncpg connect at all, so a "one exception class" rule here would break
on the first environment whose Postgres actually answers. The
stop-the-world story for a migration that never ran is owned elsewhere:
the schema-readiness gate refuses every route until the ledger reaches
head, so resolve_role never needs to re-litigate it.

Capabilities (pr_0022): console_access_for turns a console persona into
what it may do on the Users surface — masters are always full, an
admin_accounts row carries its own access_level word. pr_0023 added the
persona's data scope to the same read; pr_0024 widens the scope from one
business-unit word to the EmployeeScope record — business unit, business
partner and delivery head, each None meaning "no constraint on that
dimension" and all three None meaning unscoped. The two gate dependencies
below stack on get_admin_user; note they need no degrade rule of their own
— a capability query only runs AFTER the role check has already proven the
database reachable within the same request.

Scope enforcement (pr_0023/pr_0024, three shapes, one record): composed
roster/board reads carry the scope INSIDE the query — routers write its set
dimensions into the matching TableQuery fields with dataclasses.replace, so
the joint WHERE narrows exactly as if the admin had filtered by their own
scope (employee_repository's _roster_conditions). Single-employee
reads/writes and the CSV row filters use assert_employee_in_scope /
employee_in_scope — the Python mirror of the SQL token rule, so every
shape accepts exactly the same rows. The dimensions AND together: a scope
of BU "Healthcare" and delivery head "Ramesh" answers only rows answering
both.
"""

import logging
import re
from dataclasses import dataclass
from typing import Annotated, Literal

from fastapi import Depends, Request

from app.core.config import Settings, get_settings
from app.core.errors import AppError
from app.core.scope import EmployeeScope
from app.core.sessions import read_session
from app.models.admin_account import (
    ACCESS_LEVEL_FULL,
    ACCESS_LEVEL_VIEW_ONLY,
    AdminAccount,
)
from app.models.employee import Employee
from app.repositories.admin_account_repository import (
    AdminAccountRepository,
    get_admin_account_repository,
)
from app.repositories.employee_repository import EmployeeRepository, get_employee_repository
from app.services.manager_access import is_manager

AuthRole = Literal["master_admin", "admin", "employee"]

logger = logging.getLogger("app.auth")


@dataclass(frozen=True)
class AuthUser:
    employee_id: str
    name: str
    email: str
    role: AuthRole


# EmployeeScope lives in app/core/scope.py — the scope vocabulary's leaf
# module. Import direction decides placement: the repositories import it,
# and this module imports the repositories, so the definition cannot live
# here without forming a circular import (employee_repository →
# app.core.auth → employee_repository). Re-exported above, so every
# consumer keeps importing it from app.core.auth as before.


async def resolve_role(
    address: str,
    admin_accounts: AdminAccountRepository,
    settings: Settings,
) -> AuthRole:
    """The one place the role sources meet, ranked so the harder-to-change
    source wins: the env master list outranks the table (no row can demote a
    master), the table outranks the employee default."""
    normalized = address.strip().lower()
    if normalized in settings.master_admin_emails_normalized:
        return "master_admin"
    try:
        if await admin_accounts.is_active_admin(normalized):
            return "admin"
    except Exception as error:  # noqa: BLE001 — degrade, never escalate (docstring)
        # Deliberately broad: drivers wrap connect-time failures a hundred
        # ways (a rejected asyncpg connect reaches this layer unwrapped), the
        # check can only ever grant access, and the schema-readiness gate
        # already owns the "migration didn't run" stop-the-world story. The
        # class name rides the log line so an operator still sees what bit.
        logger.warning(
            "admin_accounts lookup unavailable (%s: %s); %s resolves as an "
            "employee until the database answers.",
            type(error).__name__,
            error,
            normalized,
        )
    return "employee"


def is_inactive(employee: Employee) -> bool:
    # Roster import accepts Active/Inactive case-insensitively; a blank
    # status predates the column and has always meant active.
    return (employee.employment_status or "").strip().lower() == "inactive"


def _unauthorized(detail: str, code: str) -> AppError:
    return AppError(detail, code=code, status_code=401)


def off_roster_display_name(address: str) -> str:
    # Off-roster identities have no roster row to carry a name; the address
    # itself is then the only truthful source, so it is shaped for the avatar.
    local = address.split("@", 1)[0]
    words = [word.capitalize() for word in re.split(r"[._+\-]", local) if word]
    return " ".join(words) or address


async def _resolve_roster_email(
    address: str,
    repository: EmployeeRepository,
    admin_accounts: AdminAccountRepository,
    settings: Settings,
) -> AuthUser | None:
    """The roster row's identity for an address, or None when the address is
    not on the roster. The role resolves from the stored row's email — the
    roster owns identity at rest — and resolves ONCE per request: the row is
    fetched first, so the common employee case costs one lookup plus one
    query, not two of each. Inactive rows are refused only for the employee
    persona (403, employee_inactive), so a console role rides a roster flip
    through."""
    employee: Employee | None = await repository.get_by_email(address)
    if employee is None or not employee.email:
        return None
    role = await resolve_role(employee.email, admin_accounts, settings)
    if role == "employee" and is_inactive(employee):
        raise AppError(
            "Your account is inactive. Contact admin.",
            code="employee_inactive",
            status_code=403,
        )
    return AuthUser(
        employee_id=employee.employee_id,
        name=employee.employee_name,
        email=employee.email,
        role=role,
    )


def _off_roster_admin(address: str, role: AuthRole) -> AuthUser:
    # Console access is not roster membership: HR admins review the roster,
    # so it cannot be the gate for them. employee_id stays empty — there is
    # no roster row to act on behalf of.
    return AuthUser(
        employee_id="",
        name=off_roster_display_name(address),
        email=address,
        role=role,
    )


async def authenticate_email(
    email: str,
    repository: EmployeeRepository,
    admin_accounts: AdminAccountRepository,
    settings: Settings,
) -> AuthUser:
    """The strict resolution the form login uses: an off-roster address is a
    401 envelope, because a typed address alone proves nothing — unless it
    holds a console role (env master list or an active admin_accounts row)."""
    address = email.strip().lower()
    identity = await _resolve_roster_email(address, repository, admin_accounts, settings)
    if identity is not None:
        return identity
    role = await resolve_role(address, admin_accounts, settings)
    if role != "employee":
        return _off_roster_admin(address, role)
    raise _unauthorized(
        "This address is not on the review roster.", "auth_unknown_email"
    )


async def authenticate_verified_email(
    email: str,
    name: str,
    repository: EmployeeRepository,
    admin_accounts: AdminAccountRepository,
    settings: Settings,
) -> AuthUser:
    """The resolution an IdP-verified identity follows: an address Microsoft
    vouched for is in the app whether or not HR's roster carries it. The
    off-roster shape is the console's — employee_id empty — under the role
    the sources agree on, so the employee routes answer the service's
    welcome envelope for them while the admin console keeps its own rules.
    The greeting name is the token's name claim when one came along, the
    address-derived shaping otherwise."""
    address = email.strip().lower()
    identity = await _resolve_roster_email(address, repository, admin_accounts, settings)
    if identity is not None:
        return identity
    role = await resolve_role(address, admin_accounts, settings)
    if role != "employee":
        return _off_roster_admin(address, role)
    return AuthUser(
        employee_id="",
        name=name.strip() if name.strip() else off_roster_display_name(address),
        email=address,
        role="employee",
    )


async def get_current_user(
    request: Request,
    repository: Annotated[EmployeeRepository, Depends(get_employee_repository)],
    admin_accounts: Annotated[AdminAccountRepository, Depends(get_admin_account_repository)],
    settings: Annotated[Settings, Depends(get_settings)],
) -> AuthUser:
    # SSO phase: the server-side session cookie is the primary credential —
    # a signed token holding the email Entra verified, resolved through the
    # one shared authenticate_email path below.
    cookie_claims = read_session(
        request.cookies.get(settings.session_cookie_name, ""),
        settings.session_secret,
    )
    if cookie_claims is not None:
        return await authenticate_verified_email(
            cookie_claims.email, cookie_claims.name, repository, admin_accounts, settings
        )

    # Dev-only crutch: the stub header survives while developers build
    # without the Entra endpoints; prod identity never falls back to it, and
    # neither does an environment guarded by a provision password.
    if settings.email_only_sign_in:
        identity = request.headers.get(settings.stub_user_header, "").strip()
        if identity:
            return await authenticate_email(
                identity, repository, admin_accounts, settings
            )

    raise _unauthorized("Sign in to see your review.", "auth_required")


async def get_roster_user(
    user: Annotated[AuthUser, Depends(get_current_user)],
) -> AuthUser:
    """Employee-only endpoints refuse the one identity shape with nothing to
    act for: an off-roster console persona (master admin or DB admin). An
    off-roster employee passes — there is no roster row, but the person is
    in the app, and the service layer is where the same-not-in-cycle welcome
    gets answered for them."""
    if user.employee_id == "" and user.role in ("admin", "master_admin"):
        raise AppError(
            "Your sign-in is not linked to a review roster entry.",
            code="roster_required",
            status_code=403,
        )
    return user


async def get_admin_user(
    user: Annotated[AuthUser, Depends(get_current_user)],
) -> AuthUser:
    """The review-console gate. Both console personas pass — the env master
    admins and the admin_accounts-managed admins — because every admin route
    stacks this dependency; the master-only surface (the admin management
    and activity ledger routes) adds its own stricter dependency on top."""
    if user.role not in ("admin", "master_admin"):
        raise AppError(
            "The review console is for HR administrators.",
            code="admin_required",
            status_code=403,
        )
    return user


async def get_manager_user(
    user: Annotated[AuthUser, Depends(get_roster_user)],
    repository: Annotated[EmployeeRepository, Depends(get_employee_repository)],
) -> AuthUser:
    """The Manager View's role gate, stacked on get_roster_user the way
    get_admin_user stacks on get_current_user: the roster decides the role
    (services/manager_access owns the rule), this dependency is every
    manager-gated route's single inheritance point — enforcement lives on
    the server, the frontend only adapts to what it shows."""
    manager = await is_manager(user.name, user.employee_id, repository)
    if not manager:
        raise AppError(
            "The manager view is for reporting managers.",
            code="manager_required",
            status_code=403,
        )
    return user


async def get_master_admin_user(
    user: Annotated[AuthUser, Depends(get_admin_user)],
) -> AuthUser:
    """The master-only gate, stacked ON the console gate: managing admin
    accounts and reading the activity ledger is the one surface an ordinary
    admin must not reach — it is the masters' oversight of the admins. The
    403 answers even to a plain admin, so the console's other routes and
    this one fail with different, debuggable codes."""
    if user.role != "master_admin":
        raise AppError(
            "Only master administrators can manage admin accounts.",
            code="master_admin_required",
            status_code=403,
        )
    return user


@dataclass(frozen=True)
class ConsoleAccess:
    """What the acting console persona may do on the Users surface (the
    capability ladder: view_only < edit < full — uploading bulk-writes the
    roster, so it sits at the top and implies edit)."""

    level: str
    can_edit_users: bool
    can_upload_users: bool
    #: pr_0030: whether the persona may download employees' evaluation
    #: forms — the review status page's bulk ZIP and the profile card's
    #: per-employee PDF. Masters are true by definition (configuration
    #: outranks the table); a DB admin reads their row's column.
    can_download_reviews: bool
    #: pr_0023/pr_0024: the persona's data scope — the three words every
    #: employee-data surface narrows to, matched as comma-tokens (the roster
    #: cells are ", "-joined lists). None = no constraint on that dimension;
    #: all three None = every employee (the create-time default, every
    #: pre-existing admin, and masters by definition — configuration
    #: outranks the table). Rides the row the capability read already
    #: fetched — the scope costs no extra query — and re-binds at every
    #: request, like the level word.
    business_unit: str | None
    business_partner: str | None
    delivery_head: str | None


async def console_access_for(
    user: AuthUser,
    admin_accounts: AdminAccountRepository,
) -> ConsoleAccess:
    """The persona's capability word and data scope: masters are full and
    unscoped by definition (their row, if any exists, never constrains
    them); a DB admin reads their own columns. Only reached after the role
    check — the database is proven reachable in this request — so no
    degrade rule is needed here."""
    if user.role != "admin":
        return ConsoleAccess(
            level=ACCESS_LEVEL_FULL,
            can_edit_users=True,
            can_upload_users=True,
            can_download_reviews=True,
            business_unit=None,
            business_partner=None,
            delivery_head=None,
        )
    account: AdminAccount | None = await admin_accounts.get_by_email(user.email)
    level = account.access_level if account is not None else ACCESS_LEVEL_FULL
    return ConsoleAccess(
        level=level,
        can_edit_users=level != ACCESS_LEVEL_VIEW_ONLY,
        can_upload_users=level == ACCESS_LEVEL_FULL,
        can_download_reviews=(
            account.can_download_reviews if account is not None else True
        ),
        business_unit=account.business_unit if account is not None else None,
        business_partner=account.business_partner if account is not None else None,
        delivery_head=account.delivery_head if account is not None else None,
    )


async def get_edit_users_access(
    user: Annotated[AuthUser, Depends(get_admin_user)],
    admin_accounts: Annotated[AdminAccountRepository, Depends(get_admin_account_repository)],
) -> AuthUser:
    """The roster's write gate: single-row edits (the edit form, the status
    flip) demand more than view_only."""
    access = await console_access_for(user, admin_accounts)
    if not access.can_edit_users:
        raise AppError(
            "Your admin access does not allow editing users.",
            code="edit_users_forbidden",
            status_code=403,
        )
    return user


async def get_upload_users_access(
    user: Annotated[AuthUser, Depends(get_admin_user)],
    admin_accounts: Annotated[AdminAccountRepository, Depends(get_admin_account_repository)],
) -> AuthUser:
    """The roster's bulk gate: the CSV import's analyze and apply demand the
    ladder's top level — a bulk write is worth more than any single edit."""
    access = await console_access_for(user, admin_accounts)
    if not access.can_upload_users:
        raise AppError(
            "Your admin access does not allow uploading users.",
            code="upload_users_forbidden",
            status_code=403,
        )
    return user


async def get_download_reviews_access(
    user: Annotated[AuthUser, Depends(get_admin_user)],
    admin_accounts: Annotated[AdminAccountRepository, Depends(get_admin_account_repository)],
) -> AuthUser:
    """The review-document download gate (pr_0030): the review status
    page's bulk ZIP and the profile card's per-employee PDF answer the one
    403 word when the admin's row carries the permission off. Masters pass
    untouched — configuration outranks the table, the same rule the scope
    words follow. Stacks get_admin_user, so a route taking only this
    dependency keeps the console gate."""
    access = await console_access_for(user, admin_accounts)
    if not access.can_download_reviews:
        raise AppError(
            "Your admin access does not allow downloading reviews.",
            code="download_reviews_forbidden",
            status_code=403,
        )
    return user


async def get_employee_scope(
    user: Annotated[AuthUser, Depends(get_admin_user)],
    admin_accounts: Annotated[AdminAccountRepository, Depends(get_admin_account_repository)],
) -> EmployeeScope:
    """The acting admin's data scope as the EmployeeScope record — all three
    dimensions None means unscoped (masters and All-dimensions admins). The
    same per-request read console_access_for performs, so a scope change
    binds at the next request like the capability ladder; no degrade rule is
    needed because the role gate has already proven the database reachable
    in-request. Stacks get_admin_user, so a route taking only this
    dependency keeps the console gate."""
    access = await console_access_for(user, admin_accounts)
    return EmployeeScope(
        business_unit=access.business_unit,
        business_partner=access.business_partner,
        delivery_head=access.delivery_head,
    )


def employee_matches_scope(stored: str | None, word: str) -> bool:
    """One scope dimension's token rule — the Python mirror of the
    repository's _token_condition: the stored cell answers when the word
    equals any comma-separated token after each token is trimmed. The
    facets read offers exactly these trimmed tokens (it splits on the
    comma and trims), so a dropdown option always matches the rows that
    offered it — "A,B" and "A, B" read the same to both. Keep the pair in
    step — the CSV row filters and the per-employee guards must accept
    exactly the rows the scoped composed reads show."""
    if stored is None:
        return False
    return word in (token.strip() for token in stored.strip().split(","))


def employee_in_scope(employee: Employee, scope: EmployeeScope | None) -> bool:
    """The row-level scope rule (pr_0024): the employee answers when every
    dimension the scope sets matches their own cell's token rule — the
    dimensions AND together. None (unscoped) and the all-None record both
    pass everything. Reads the three columns off whatever row object it is
    handed (the stored model, the roster wire render, the CSV payload rows),
    so one rule serves the per-employee guards and the CSV row filters
    alike."""
    if scope is None or scope.is_unscoped:
        return True
    return all(
        employee_matches_scope(getattr(employee, dimension), word)
        for dimension, word in (
            ("business_unit", scope.business_unit),
            ("business_partner", scope.business_partner),
            ("delivery_head", scope.delivery_head),
        )
        if word is not None
    )


def assert_employee_in_scope(
    employee: Employee, scope: EmployeeScope | None
) -> None:
    """The single-employee read/write gate (pr_0023/pr_0024): a scoped
    admin's target must answer their scope's token rules, else the one 403
    word — the guard that stops an id guessed past a filtered list from
    being read or written either. Unscoped admins pass untouched; the check
    needs no degrade rule because it runs after the role gate already
    proved the database reachable in this request."""
    if not employee_in_scope(employee, scope):
        raise AppError(
            "This employee is outside your data scope.",
            code="employee_out_of_scope",
            status_code=403,
        )


def changes_scoped_dimensions(
    row: object, stored: object, scope: EmployeeScope | None
) -> bool:
    """The fence-post rule: True when `row` would move any dimension the
    scope pins. A scoped admin may not change the values that bound them —
    in either direction — so an upload can neither push a row out of the
    boundary nor pull one in through it. Compared as whole cells (stripped,
    blank-equals-blank): the stored cell may be a ", "-joined list, and
    dropping one token moves the fence just the same. Unscoped admins
    change anything. Reads the columns off whatever row objects it is
    handed (the stored model and the CSV wire rows), so one rule serves the
    import preview, the apply and the edit-form lock alike."""
    if scope is None or scope.is_unscoped:
        return False
    return any(
        (getattr(row, dimension) or "").strip()
        != (getattr(stored, dimension) or "").strip()
        for dimension, word in (
            ("business_unit", scope.business_unit),
            ("business_partner", scope.business_partner),
            ("delivery_head", scope.delivery_head),
        )
        if word is not None
    )
