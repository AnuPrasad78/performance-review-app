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
Allow-listed admins are exempt — console access is configuration, and
locking HR out through a roster flip would strand the console.

get_admin_user stacks on top of it: the role lives in settings until
migration A5 (user_accounts.auth_role), and this dependency is the single
place every admin-gated route inherits that gate from. Changing where roles
come from later means editing this file, not every route. An allow-list
admin without a roster row still signs in (with an empty employee_id); the
employee-only endpoints pick up get_roster_user, which refuses that shape
for admins.

SSO-verified identity has one softer edge: an Entra-verified address with
no roster row still signs in — as an off-roster employee with an empty
employee_id (authenticate_verified_email below; the form login keeps the
strict authenticate_email). Employee routes pass through and the service
answers the shared welcome envelope (services/self_evaluation.py), so the
browser lands on the "not in the current cycle" hero page instead of an
error page.
"""

import re
from dataclasses import dataclass
from typing import Annotated, Literal

from fastapi import Depends, Request

from app.core.config import Settings, get_settings
from app.core.errors import AppError
from app.core.sessions import read_session
from app.models.employee import Employee
from app.repositories.employee_repository import EmployeeRepository, get_employee_repository
from app.services.manager_access import is_manager

AuthRole = Literal["admin", "employee"]


@dataclass(frozen=True)
class AuthUser:
    employee_id: str
    name: str
    email: str
    role: AuthRole


def role_for_email(email: str, settings: Settings) -> AuthRole:
    # RBAC lives in settings until migration A5 adds user_accounts.auth_role:
    # the admin allow-list stays configuration, never a column nobody owns.
    normalized = email.strip().lower()
    if normalized in settings.stub_admin_emails_normalized:
        return "admin"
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
    settings: Settings,
) -> AuthUser | None:
    """The roster row's identity for an address, or None when the address is
    not on the roster. Inactive rows are refused here, so every caller —
    strict or verified — inherits the same 403 envelope."""
    admin = role_for_email(address, settings) == "admin"
    employee: Employee | None = await repository.get_by_email(address)
    if employee is None or not employee.email:
        return None
    if not admin and is_inactive(employee):
        raise AppError(
            "Your account is inactive. Contact admin.",
            code="employee_inactive",
            status_code=403,
        )
    return AuthUser(
        employee_id=employee.employee_id,
        name=employee.employee_name,
        email=employee.email,
        role=role_for_email(employee.email, settings),
    )


def _off_roster_admin(address: str) -> AuthUser:
    # Console access is configuration, not roster membership: HR admins
    # review the roster, so it cannot be the gate for them. employee_id
    # stays empty — there is no roster row to act on behalf of.
    return AuthUser(
        employee_id="",
        name=off_roster_display_name(address),
        email=address,
        role="admin",
    )


async def authenticate_email(
    email: str,
    repository: EmployeeRepository,
    settings: Settings,
) -> AuthUser:
    """The strict resolution the form login uses: an off-roster address is a
    401 envelope, because a typed address alone proves nothing."""
    address = email.strip().lower()
    identity = await _resolve_roster_email(address, repository, settings)
    if identity is not None:
        return identity
    if role_for_email(address, settings) == "admin":
        return _off_roster_admin(address)
    raise _unauthorized(
        "This address is not on the review roster.", "auth_unknown_email"
    )


async def authenticate_verified_email(
    email: str,
    name: str,
    repository: EmployeeRepository,
    settings: Settings,
) -> AuthUser:
    """The resolution an IdP-verified identity follows: an address Microsoft
    vouched for is in the app whether or not HR's roster carries it. The
    off-roster shape is the admins' — employee_id empty — under role
    "employee", so the employee routes answer the service's welcome envelope
    for them while the admin console keeps its own rules. The greeting name
    is the token's name claim when one came along, the address-derived
    shaping otherwise."""
    address = email.strip().lower()
    identity = await _resolve_roster_email(address, repository, settings)
    if identity is not None:
        return identity
    if role_for_email(address, settings) == "admin":
        return _off_roster_admin(address)
    return AuthUser(
        employee_id="",
        name=name.strip() if name.strip() else off_roster_display_name(address),
        email=address,
        role="employee",
    )


async def get_current_user(
    request: Request,
    repository: Annotated[EmployeeRepository, Depends(get_employee_repository)],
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
            cookie_claims.email, cookie_claims.name, repository, settings
        )

    # Dev-only crutch: the stub header survives while developers build
    # without the Entra endpoints; prod identity never falls back to it, and
    # neither does an environment guarded by a provision password.
    if settings.email_only_sign_in:
        identity = request.headers.get(settings.stub_user_header, "").strip()
        if identity:
            return await authenticate_email(identity, repository, settings)

    raise _unauthorized("Sign in to see your review.", "auth_required")


async def get_roster_user(
    user: Annotated[AuthUser, Depends(get_current_user)],
) -> AuthUser:
    """Employee-only endpoints refuse the one identity shape with nothing to
    act for: an off-roster admin. An off-roster employee passes — there is
    no roster row, but the person is in the app, and the service layer is
    where the same-not-in-cycle welcome gets answered for them."""
    if user.employee_id == "" and user.role == "admin":
        raise AppError(
            "Your sign-in is not linked to a review roster entry.",
            code="roster_required",
            status_code=403,
        )
    return user


async def get_admin_user(
    user: Annotated[AuthUser, Depends(get_current_user)],
) -> AuthUser:
    if user.role != "admin":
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
