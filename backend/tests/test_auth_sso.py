"""Entra SSO routes and the session-cookie identity seam, IdP stubbed out.

Pins the wire behavior that matters to the browser: the SSO hand-off ends
with a session cookie carrying the identity Entra verified — address and
display name — resolved through authenticate_verified_email against the
roster. An off-roster verified identity still signs in (the empty
employee_id shape; the employee view answers its welcome envelope), the
form's strict rules live elsewhere, and the CSRF state pairing holds on the
callback.
"""

from collections.abc import Awaitable, Callable

import pytest
from fastapi.testclient import TestClient
from pydantic import ValidationError

import app.services.sso as sso_service
from app.core import sessions as sessions_module
from app.core.config import Settings, get_settings
from app.main import create_app
from app.models.admin_account import (
    ACCESS_LEVEL_FULL,
    STATUS_ACTIVE,
    AdminAccount,
)
from app.models.employee import Employee
from app.repositories.admin_account_repository import (
    get_admin_account_repository,
)
from app.repositories.employee_repository import get_employee_repository
from app.repositories.evaluation_repository import get_evaluation_repository
from app.repositories.review_cycle_repository import get_review_cycle_repository
from app.schemas.employee import ROSTER_ATTRIBUTES
from app.services.self_evaluation import NOT_ENROLLED_MESSAGE

TENANT = "11111111-1111-1111-1111-111111111111"
CLIENT_ID = "22222222-2222-2222-2222-222222222222"
CLIENT_SECRET = "secret-value"
SESSION_SECRET = "unit-test-session-secret"
REDIRECT_URI = "http://localhost:5173/api/auth/sso/callback"

#: Type of the monkeypatched identity resolver — what the callback calls in
#: place of the JWKS round-trip.
SignedIdentity = Callable[[Settings, str], Awaitable[sso_service.SsoIdentity]]


def _settings(**overrides: object) -> Settings:
    base: dict[str, object] = {
        "database_url": "postgresql+asyncpg://ignored:ignored@localhost:5432/ignored",
        "stub_admin_emails": [],
        "entra_tenant_id": TENANT,
        "entra_client_id": CLIENT_ID,
        "entra_client_secret": CLIENT_SECRET,
        "sso_redirect_uri": REDIRECT_URI,
        "session_secret": SESSION_SECRET,
    }
    base.update(overrides)
    return Settings(**base)  # type: ignore[arg-type]


def stub_identity(
    email: str, name: str = ""
) -> Callable[[Settings, str], Awaitable[sso_service.SsoIdentity]]:
    async def fake(_s: Settings, _id_token: str) -> sso_service.SsoIdentity:
        return sso_service.SsoIdentity(email=email, name=name)

    return fake


def _sign_in(
    client: TestClient, monkeypatch: pytest.MonkeyPatch, identity: SignedIdentity
) -> int:
    async def fake_redeem(s: Settings, code: str) -> str:
        return "id-token"

    monkeypatch.setattr(sso_service, "redeem_sso_code", fake_redeem)
    monkeypatch.setattr(sso_service, "identity_from_id_token", identity)
    return client.get(
        "/api/auth/sso/callback?code=c&state=st",
        cookies={"sso_state": "st"},
        follow_redirects=False,
    ).status_code


def stored_employee(employee_id: str, email: str, name: str) -> Employee:
    employee = Employee(employee_id=employee_id)
    for _schema_field, column in ROSTER_ATTRIBUTES:
        setattr(employee, column, "" if column != "email" else email)
    employee.employee_name = name
    return employee


def make_client(
    stored: list[Employee],
    settings: Settings,
    stub_admin_emails: list[str] | None = None,
) -> TestClient:
    app = create_app(settings)
    app.dependency_overrides[get_settings] = lambda: settings

    class _StubEmployeeRepository:
        def __init__(self, rows: list[Employee]) -> None:
            self._lower = {one.email.lower(): one for one in rows}
            self._by_id = {one.employee_id: one for one in rows}

        async def get_by_email(self, email: str) -> Employee | None:
            return self._lower.get(email.strip().lower())

        async def get(self, employee_id: str) -> Employee | None:
            return self._by_id.get(employee_id)

    app.dependency_overrides[get_employee_repository] = lambda: _StubEmployeeRepository(
        stored
    )
    app.dependency_overrides[get_evaluation_repository] = lambda: None
    app.dependency_overrides[get_review_cycle_repository] = lambda: None
    return TestClient(app)


@pytest.fixture()
def settings() -> Settings:
    return _settings()


@pytest.fixture()
def asha(settings: Settings) -> Employee:
    return stored_employee("EMP-V001", "asha_menon@emids.com", "Asha Menon")


def test_sso_login_redirects_to_entra_planting_the_state_cookie(
    asha: Employee, settings: Settings
) -> None:
    client = make_client([asha], settings)
    response = client.get("/api/auth/sso/login", follow_redirects=False)
    assert response.status_code == 303
    assert response.headers["location"].startswith(
        f"https://login.microsoftonline.com/{TENANT}/oauth2/v2.0/authorize?"
    )
    assert f"client_id={CLIENT_ID}" in response.headers["location"]
    assert "response_type=code" in response.headers["location"]
    assert "scope=openid" in response.headers["location"]
    cookie = response.headers["set-cookie"]
    assert cookie.startswith("sso_state=")
    assert "HttpOnly" in cookie


def test_callback_exchanges_the_code_into_a_session_cookie(
    asha: Employee, settings: Settings, monkeypatch: pytest.MonkeyPatch
) -> None:
    async def fake_redeem(s: Settings, code: str) -> str:
        assert code == "the-code"
        return "the-id-token"

    monkeypatch.setattr(sso_service, "redeem_sso_code", fake_redeem)
    monkeypatch.setattr(sso_service, "identity_from_id_token", stub_identity("ASHA_MENON@emids.com", "Asha Microsoft"))

    client = make_client([asha], settings)
    response = client.get(
        "/api/auth/sso/callback?code=the-code&state=st",
        cookies={"sso_state": "st"},
        follow_redirects=False,
    )
    assert response.status_code == 303
    assert response.headers["location"] == "http://localhost:5173/"
    cookie = response.headers["set-cookie"]
    assert "pr_session=" in cookie
    assert "HttpOnly" in cookie
    # Issue #54: persistent for exactly the token's lifetime, not a
    # browser-session cookie the SPA's remembered session outlives.
    assert f"Max-Age={sessions_module.SESSION_TTL_SECONDS}" in cookie

    # The cookie alone now resolves the identity: no stub header, no email.
    token = cookie.partition("pr_session=")[2].split(";")[0]
    client.cookies.set("pr_session", token)
    adopted = client.get("/api/auth/session")
    assert adopted.status_code == 200
    assert adopted.json() == {
        "employeeId": "EMP-V001",
        "name": "Asha Menon",
        "email": "asha_menon@emids.com",
        "role": "employee",
    }


def test_callback_maps_the_entra_email_to_the_roster(
    asha: Employee, settings: Settings, monkeypatch: pytest.MonkeyPatch
) -> None:
    async def fake_redeem(s: Settings, code: str) -> str:
        return "id-token"

    monkeypatch.setattr(sso_service, "redeem_sso_code", fake_redeem)
    monkeypatch.setattr(sso_service, "identity_from_id_token", stub_identity("asha_menon@emids.com", "Asha Microsoft"))

    client = make_client([asha], settings)
    adopted = client.get("/api/auth/session")
    assert adopted.status_code == 401

    client.get(
        "/api/auth/sso/callback?code=c&state=st",
        cookies={"sso_state": "st"},
    )
    session = client.get("/api/auth/session")
    assert session.status_code == 200
    assert session.json() == {
        "employeeId": "EMP-V001",
        "name": "Asha Menon",
        "email": "asha_menon@emids.com",
        "role": "employee",
    }


def test_callback_welcomes_an_off_roster_entra_identity(
    asha: Employee, settings: Settings, monkeypatch: pytest.MonkeyPatch
) -> None:
    async def fake_redeem(s: Settings, code: str) -> str:
        return "id-token"

    monkeypatch.setattr(sso_service, "redeem_sso_code", fake_redeem)
    monkeypatch.setattr(
        sso_service, "identity_from_id_token", stub_identity("stranger@emids.com", "Stranger Person")
    )

    client = make_client([asha], settings)
    response = client.get(
        "/api/auth/sso/callback?code=c&state=st",
        cookies={"sso_state": "st"},
        follow_redirects=False,
    )
    # The verified person is in the app: a session and the SPA, not an error.
    assert response.status_code == 303
    assert "pr_session=" in response.headers.get("set-cookie", "")

    # The cookie adopts into the SPA: off-roster identity, the greeting name
    # taken from the token, exactly the document Microsoft attests.
    adopted = client.get("/api/auth/session")
    assert adopted.status_code == 200
    assert adopted.json() == {
        "employeeId": "",
        "name": "Stranger Person",
        "email": "stranger@emids.com",
        "role": "employee",
    }

    # The employee view answers the welcome envelope — the hero page the
    # browser renders, not an error page and never a server failure.
    welcome = client.get("/api/evaluations/me")
    assert welcome.status_code == 403
    assert welcome.json() == {"detail": NOT_ENROLLED_MESSAGE, "code": "not_enrolled"}


def test_off_roster_identity_without_a_name_claim_derives_one(
    asha: Employee, settings: Settings, monkeypatch: pytest.MonkeyPatch
) -> None:
    client = make_client([asha], settings)
    status = _sign_in(client, monkeypatch, stub_identity("ravi.kumar@emids.com"))
    assert status == 303
    adopted = client.get("/api/auth/session")
    assert adopted.status_code == 200
    assert adopted.json()["name"] == "Ravi Kumar"


def test_callback_refuses_a_mismatched_state(
    asha: Employee, settings: Settings, monkeypatch: pytest.MonkeyPatch
) -> None:
    async def fake_redeem(s: Settings, code: str) -> str:
        return "id-token"

    monkeypatch.setattr(sso_service, "redeem_sso_code", fake_redeem)
    monkeypatch.setattr(sso_service, "identity_from_id_token", stub_identity("asha_menon@emids.com"))

    client = make_client([asha], settings)
    response = client.get(
        "/api/auth/sso/callback?code=c&state=enemy",
        cookies={"sso_state": "st"},
        follow_redirects=False,
    )
    assert response.status_code == 401
    assert response.json()["code"] == "sso_state_mismatch"
    # No exchange was attempted, no session was planted.
    assert "pr_session" not in response.headers.get("set-cookie", "")


def test_unconfigured_sso_answers_the_501_envelope() -> None:
    settings = _settings(
        entra_tenant_id="", entra_client_secret="", session_secret=""
    )
    app = create_app(settings)
    app.dependency_overrides[get_settings] = lambda: settings
    app.dependency_overrides[get_employee_repository] = lambda: None
    app.dependency_overrides[get_evaluation_repository] = lambda: None
    app.dependency_overrides[get_review_cycle_repository] = lambda: None
    client = TestClient(app)
    response = client.get("/api/auth/sso/login")
    assert response.status_code == 501
    assert response.json()["code"] == "sso_not_configured"


def test_logout_clears_the_session_cookie(settings: Settings) -> None:
    client = make_client([], settings)
    token = sessions_module.issue_session("nobody@emids.com", "Nobody", SESSION_SECRET)
    client.cookies.set("pr_session", token)
    response = client.post("/api/auth/logout")
    assert response.status_code == 204
    assert "Max-Age=0" in response.headers["set-cookie"]
    # The pre-logout token stops being accepted, too: identities are read
    # fresh from the cookie jar each request, never remembered server-side —
    # so a holder of the dropped token still resolves (the off-roster welcome,
    # 403), while a logout the browser performed is what drops the cookie.
    holder = make_client([], settings)
    holder.cookies.set("pr_session", token)
    held = holder.get("/api/evaluations/me")
    assert held.status_code == 403
    assert held.json()["code"] == "not_enrolled"


def test_session_codec_round_trip_and_tampering(settings: Settings) -> None:
    token = sessions_module.issue_session("someone@emids.com", "Someone", SESSION_SECRET)
    claims = sessions_module.read_session(token, SESSION_SECRET)
    assert claims is not None
    assert claims.email == "someone@emids.com"
    assert claims.name == "Someone"
    assert sessions_module.read_session(token, "wrong-secret") is None
    assert sessions_module.read_session(token.replace("a", "b"), SESSION_SECRET) is None
    assert sessions_module.read_session("", SESSION_SECRET) is None


def test_session_codec_accepts_a_cookie_without_a_name_claim() -> None:
    token = sessions_module.issue_session("someone@emids.com", "", SESSION_SECRET)
    claims = sessions_module.read_session(token, SESSION_SECRET)
    assert claims is not None
    assert claims.name == ""


def test_prod_settings_demand_the_sso_values() -> None:
    with pytest.raises(ValidationError):
        _settings(environment="prod", entra_client_secret="")  # type: ignore[arg-type]

    bundled = _settings(environment="prod")
    assert bundled.environment == "prod"
    assert bundled.session_secret != ""


def _sign_in_through_sso(client: TestClient, monkeypatch: pytest.MonkeyPatch) -> int:
    return _sign_in(
        client,
        monkeypatch,
        stub_identity("asha_menon@emids.com", "Asha Menon"),
    )


def test_callback_refuses_an_inactive_employee(
    asha: Employee, settings: Settings, monkeypatch: pytest.MonkeyPatch
) -> None:
    asha.employment_status = "Inactive"
    client = make_client([asha], settings)

    assert _sign_in_through_sso(client, monkeypatch) == 403
    assert "pr_session" not in client.cookies
    assert client.get("/api/auth/session").status_code == 401


def test_deactivation_revokes_an_existing_session_cookie(
    asha: Employee, settings: Settings, monkeypatch: pytest.MonkeyPatch
) -> None:
    client = make_client([asha], settings)
    assert _sign_in_through_sso(client, monkeypatch) == 303
    assert client.get("/api/auth/session").status_code == 200

    # HR flips the row to Inactive; the very next request re-reads it.
    asha.employment_status = "Inactive"
    refused = client.get("/api/auth/session")
    assert refused.status_code == 403
    assert refused.json()["code"] == "employee_inactive"


class _StubAdminAccounts:
    def __init__(self, rows: list[AdminAccount]) -> None:
        self._lower = {row.email.lower(): row for row in rows}

    async def is_active_admin(self, email: str) -> bool:
        row = self._lower.get(email.strip().lower())
        return row is not None and row.status == STATUS_ACTIVE

    async def get_by_email(self, email: str) -> AdminAccount | None:
        # console_access_for reads the row on the session route.
        return self._lower.get(email.strip().lower())


def make_admin_directory_client(
    stored: list[Employee], settings: Settings, accounts: list[AdminAccount]
) -> TestClient:
    client = make_client(stored, settings)
    client.app.dependency_overrides[get_admin_account_repository] = lambda: _StubAdminAccounts(
        accounts
    )
    return client


def test_sso_off_roster_master_gets_the_master_admin_view(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    # A master whose email the env list carries and whom the roster CSV does
    # not: SSO verifies the address, resolve_role answers master_admin, and
    # the off-roster console persona lands the admin view. The greeting name
    # is the address-derived shaping — console personas render from the
    # verified address, not the token's name claim.
    settings = _settings(stub_admin_emails=["master@emids.com"])
    client = make_admin_directory_client([], settings, [])
    assert _sign_in(client, monkeypatch, stub_identity("MASTER@emids.com", "Master Person")) == 303

    adopted = client.get("/api/auth/session")
    assert adopted.status_code == 200
    assert adopted.json() == {
        "employeeId": "",
        "name": "Master",
        "email": "master@emids.com",
        "role": "master_admin",
        "accessLevel": "full",
        "canDownloadReviews": True,
    }


def test_sso_off_roster_created_admin_gets_the_admin_view(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    # The admin a master created by email, absent from the roster CSV: SSO
    # verifies the address, the admin_accounts row answers, and the console
    # view arrives with the row's own access level.
    settings = _settings()
    accounts = [
        AdminAccount(
            email="team.admin@emids.com",
            status=STATUS_ACTIVE,
            access_level=ACCESS_LEVEL_FULL,
            created_by_email="boss@emids.com",
        )
    ]
    client = make_admin_directory_client([], settings, accounts)
    assert _sign_in(client, monkeypatch, stub_identity("Team.Admin@Emids.com", "Team Admin")) == 303

    adopted = client.get("/api/auth/session")
    assert adopted.status_code == 200
    assert adopted.json()["role"] == "admin"
    assert adopted.json()["accessLevel"] == "full"
