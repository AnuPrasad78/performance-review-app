"""Session endpoints: the email/password form and the Entra ID SSO hand-off.

One route = one use case. The form login checks the shared provision
password where one is configured (dev's email-only regime otherwise; the
rules live in services/sign_in.py); the SSO routes carry real
verification through Entra and end with the server-side session cookie —
the cookie is what get_current_user reads from then on. Every route maps
identity through the one shared authenticate_email seam, with its single
401-envelope behavior; successful SSO bounces the browser back to the SPA
so the static host (or the Vite proxy) answers the next request.

The session answers carry access_level (pr_0022) and the three scope
words (pr_0023/pr_0024: business_unit, business_partner, delivery_head)
for the console personas — the Users-surface capability word and the data
scope the browser can hide what the backend would refuse and label what
it narrows; employees carry them all as null. The review-document
download permission (pr_0030: can_download_reviews) rides the same way —
whether the persona may download employees' evaluation forms.
"""

from typing import Annotated

from fastapi import APIRouter, Depends, Request, Response
from fastapi.responses import RedirectResponse

from app.core.auth import (
    AuthUser,
    authenticate_verified_email,
    console_access_for,
    get_current_user,
)
from app.core.config import Settings, get_settings
from app.core.errors import SsoError
from app.core.sessions import SESSION_TTL_SECONDS, SessionClaims, issue_session
from app.repositories.admin_account_repository import (
    AdminAccountRepository,
    get_admin_account_repository,
)
from app.repositories.employee_repository import EmployeeRepository, get_employee_repository
from app.schemas.auth import SessionOut, SessionRequest
from app.services import sso as sso_service
from app.services.sign_in import sign_in_with_form

router = APIRouter(tags=["auth"])

_SSO_STATE_COOKIE = "sso_state"


@router.post("/auth/session", response_model=SessionOut, response_model_exclude_none=True)
async def open_session(
    payload: SessionRequest,
    response: Response,
    repository: Annotated[EmployeeRepository, Depends(get_employee_repository)],
    admin_accounts: Annotated[
        AdminAccountRepository, Depends(get_admin_account_repository)
    ],
    settings: Annotated[Settings, Depends(get_settings)],
) -> SessionOut:
    user = await sign_in_with_form(
        payload.email, payload.password, repository, admin_accounts, settings
    )
    if settings.password_sign_in_enabled:
        # A verified password earns the same credential as SSO: the cookie,
        # since the stub header is no longer honored in this regime.
        _set_session_cookie(response, SessionClaims(user.email, user.name), settings)
    return await _session_out(user, admin_accounts)


@router.get(
    "/auth/session", response_model=SessionOut, response_model_exclude_none=True
)
async def read_cookie_session(
    user: Annotated[AuthUser, Depends(get_current_user)],
    admin_accounts: Annotated[
        AdminAccountRepository, Depends(get_admin_account_repository)
    ],
) -> SessionOut:
    """Session adoption: identify the holder of the app's session cookie.

    The SPA calls this when it boots with no remembered session, so a
    completed SSO login lights up the interface without a second prompt."""
    return await _session_out(user, admin_accounts)


async def _session_out(
    user: AuthUser,
    admin_accounts: AdminAccountRepository,
) -> SessionOut:
    """The session's wire shape; the capability and scope words ride only
    for the console personas — they say nothing about an employee."""
    access_level = None
    business_unit = None
    business_partner = None
    delivery_head = None
    can_download_reviews = None
    if user.role != "employee":
        access = await console_access_for(user, admin_accounts)
        access_level = access.level
        business_unit = access.business_unit
        business_partner = access.business_partner
        delivery_head = access.delivery_head
        can_download_reviews = access.can_download_reviews
    return SessionOut(
        employee_id=user.employee_id,
        name=user.name,
        email=user.email,
        role=user.role,
        access_level=access_level,
        business_unit=business_unit,
        business_partner=business_partner,
        delivery_head=delivery_head,
        can_download_reviews=can_download_reviews,
    )


@router.get("/auth/sso/login")
async def begin_sso(settings: Annotated[Settings, Depends(get_settings)]) -> Response:
    _require_sso(settings)
    state = sso_service.new_sso_state()
    redirect = RedirectResponse(
        sso_service.sso_authorize_url(settings, state), status_code=303
    )
    redirect.set_cookie(
        key=_SSO_STATE_COOKIE,
        value=state,
        max_age=sso_service.STATE_TTL_SECONDS,
        secure=settings.environment == "prod",
        samesite="lax",
        httponly=True,
    )
    return redirect


@router.get("/auth/sso/callback")
async def complete_sso(
    request: Request,
    repository: Annotated[EmployeeRepository, Depends(get_employee_repository)],
    admin_accounts: Annotated[
        AdminAccountRepository, Depends(get_admin_account_repository)
    ],
    settings: Annotated[Settings, Depends(get_settings)],
    code: str | None = None,
    state: str | None = None,
) -> Response:
    _require_sso(settings)
    # CSRF first: the state must pair with the HttpOnly cookie the login
    # route planted, so a forged/enemy code never navigates an innocent
    # browser into this app's session.
    sso_service.affirm_sso_state(request.cookies.get(_SSO_STATE_COOKIE, ""), state)

    id_token = await sso_service.redeem_sso_code(settings, code or "")
    identity = await sso_service.identity_from_id_token(settings, id_token)
    user = await authenticate_verified_email(
        identity.email, identity.name, repository, admin_accounts, settings
    )

    redirect = RedirectResponse(_app_root(settings), status_code=303)
    redirect.delete_cookie(_SSO_STATE_COOKIE)
    _set_session_cookie(redirect, user, settings)
    return redirect


@router.post("/auth/logout", status_code=204)
async def close_session(
    settings: Annotated[Settings, Depends(get_settings)],
) -> Response:
    response = Response(status_code=204)
    response.delete_cookie(settings.session_cookie_name)
    return response


def _set_session_cookie(response: Response, claims: SessionClaims, settings: Settings) -> None:
    response.set_cookie(
        key=settings.session_cookie_name,
        value=issue_session(claims.email, claims.name, settings.session_secret),
        # The cookie lives exactly as long as the token inside it: without
        # max_age it is a browser-session cookie, dropped on restart while the
        # SPA still remembers the user — the split session of issue #54.
        max_age=SESSION_TTL_SECONDS,
        secure=settings.environment == "prod",
        samesite="lax",
        httponly=True,
    )


def _require_sso(settings: Settings) -> None:
    if not settings.sso_enabled:
        raise SsoError(
            "SSO is not configured for this environment.",
            code="sso_not_configured",
            status_code=501,
        )


def _app_root(settings: Settings) -> str:
    base = settings.app_url.strip().rstrip("/")
    return f"{base}/" if base != "" else "/"
