"""The email-and-password form's sign-in decision.

Three regimes, chosen by settings alone:
- a form password is configured (any of the three): the typed password
  must answer the ADDRESS'S ROLE — masters answer
  PR_MASTER_ADMIN_PASSWORD, ordinary admins PR_ADMIN_PASSWORD, roster
  employees the shared PR_PROVISION_PASSWORD — with the shared password
  as every role's fallback, then the identity resolves and the session
  issues exactly as SSO would;
- dev without any password: the address alone is trusted (developer
  machines);
- prod without any password: the form is closed and Entra SSO is the
  only way in.

The role resolves before the password can be checked — a per-role
password needs to know whose password it is checking — but every refusal
is the same generic envelope: wrong password, an address that is neither
console persona nor on the roster, or a role with no credential
configured all answer identically, so the form never reveals which
addresses exist, which are inactive, or which password a role carries.
An inactive employee hears the inactive word only after answering their
own password, exactly as before.
"""

import hmac

from app.core.auth import (
    AuthUser,
    _off_roster_admin,
    authenticate_email,
    is_inactive,
    resolve_role,
)
from app.core.config import Settings
from app.core.errors import AppError
from app.repositories.admin_account_repository import AdminAccountRepository
from app.repositories.employee_repository import EmployeeRepository


async def sign_in_with_form(
    email: str,
    password: str,
    repository: EmployeeRepository,
    admin_accounts: AdminAccountRepository,
    settings: Settings,
) -> AuthUser:
    if not settings.password_sign_in_enabled:
        if settings.email_only_sign_in:
            return await authenticate_email(email, repository, admin_accounts, settings)
        raise AppError(
            "Sign in with Emids SSO.",
            code="auth_sso_required",
            status_code=401,
        )

    address = email.strip().lower()
    employee = await repository.get_by_email(address)
    role = await resolve_role(address, admin_accounts, settings)
    expected = settings.password_for_role(role)
    if expected is None or not _matches(password, expected):
        # One generic word for every refusal — wrong password, an address
        # that is neither console persona nor on the roster, or a role
        # with no credential configured. The form never distinguishes
        # them, so it cannot be used to learn which addresses exist.
        raise AppError(
            "The email or password is incorrect.",
            code="auth_invalid_credentials",
            status_code=401,
        )
    if employee is not None:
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
    return _off_roster_admin(address, role)


def _matches(candidate: str, expected: str) -> bool:
    # Constant-time: response timing must not reveal how much of the
    # password a guess got right.
    return hmac.compare_digest(candidate.encode(), expected.strip().encode())
