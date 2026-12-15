"""The password regime of the email/password sign-in form.

Pins what turning a form password on must change: the typed password
answers the ADDRESS'S ROLE (masters their own, ordinary admins theirs,
employees the shared one, with the shared password as every role's
fallback), every refusal is one generic envelope that never reveals
roster membership or inactive status, a correct pair earns the session
cookie, and the stub header stops being an identity anywhere.
"""

import pytest
from fastapi.testclient import TestClient
from pydantic import ValidationError

from app.core.config import Settings, get_settings
from app.core.sessions import SESSION_TTL_SECONDS
from app.main import create_app
from app.models.employee import Employee
from app.repositories.employee_repository import get_employee_repository
from app.repositories.evaluation_repository import get_evaluation_repository
from app.repositories.review_cycle_repository import get_review_cycle_repository
from app.schemas.employee import ROSTER_ATTRIBUTES

PROVISION_PASSWORD = "Unit-Test-Provision-Password"
MASTER_PASSWORD = "Unit-Test-Master-Password"
ADMIN_PASSWORD = "Unit-Test-Admin-Password"
SESSION_SECRET = "unit-test-session-secret"
ADMIN = "console.admin@emids.com"
TABLE_ADMIN = "table.admin@emids.com"


def _settings(**overrides: object) -> Settings:
    base: dict[str, object] = {
        "database_url": "postgresql+asyncpg://ignored:ignored@localhost:5432/ignored",
        "stub_admin_emails": [ADMIN],
        "provision_password": PROVISION_PASSWORD,
        "session_secret": SESSION_SECRET,
    }
    base.update(overrides)
    return Settings(**base)  # type: ignore[arg-type]


def _employee(employee_id: str, email: str, name: str) -> Employee:
    employee = Employee(employee_id=employee_id)
    for _schema_field, column in ROSTER_ATTRIBUTES:
        setattr(employee, column, "" if column != "email" else email)
    employee.employee_name = name
    return employee


def make_client(
    settings: Settings, *, inactive: bool = False, table_admin: bool = False
) -> TestClient:
    app = create_app(settings)
    app.dependency_overrides[get_settings] = lambda: settings
    asha = _employee("EMP-V001", "asha_menon@emids.com", "Asha Menon")
    if inactive:
        asha.employment_status = "Inactive"

    class _StubEmployeeRepository:
        async def get_by_email(self, email: str) -> Employee | None:
            return asha if email.strip().lower() == asha.email else None

    employee_stub = _StubEmployeeRepository()
    app.dependency_overrides[get_employee_repository] = lambda: employee_stub
    app.dependency_overrides[get_evaluation_repository] = lambda: None
    app.dependency_overrides[get_review_cycle_repository] = lambda: None
    if table_admin:
        from app.models.admin_account import AdminAccount
        from app.repositories.admin_account_repository import (
            get_admin_account_repository,
        )

        class _StubAdminAccounts:
            def __init__(self, email: str) -> None:
                self.email = email

            async def is_active_admin(self, email: str) -> bool:
                return email.strip().lower() == self.email

            async def get_by_email(self, email: str) -> AdminAccount | None:
                if email.strip().lower() != self.email:
                    return None
                return AdminAccount(
                    email=self.email,
                    display_name=None,
                    status="ACTIVE",
                    access_level="full",
                    created_by_email=ADMIN,
                )

        app.dependency_overrides[get_admin_account_repository] = lambda: _StubAdminAccounts(
            TABLE_ADMIN
        )
    return TestClient(app)


def test_correct_password_signs_in_and_sets_the_session_cookie() -> None:
    client = make_client(_settings())
    response = client.post(
        "/api/auth/session",
        json={"email": "asha_menon@emids.com", "password": PROVISION_PASSWORD},
    )
    assert response.status_code == 200
    assert response.json()["employeeId"] == "EMP-V001"
    assert "pr_session" in response.cookies

    adopted = client.get("/api/auth/session")
    assert adopted.status_code == 200
    assert adopted.json()["email"] == "asha_menon@emids.com"


def test_session_cookie_outlives_a_browser_restart_for_the_token_lifetime() -> None:
    # Issue #54: a cookie without Max-Age is dropped when the browser quits
    # while the SPA still remembers the user — the split signed-in state.
    client = make_client(_settings())
    response = client.post(
        "/api/auth/session",
        json={"email": "asha_menon@emids.com", "password": PROVISION_PASSWORD},
    )
    assert response.status_code == 200
    cookie = response.headers["set-cookie"]
    assert cookie.startswith("pr_session=")
    assert f"Max-Age={SESSION_TTL_SECONDS}" in cookie


def test_off_roster_admin_signs_in_with_the_password() -> None:
    client = make_client(_settings())
    response = client.post("/api/auth/session", json={"email": ADMIN, "password": PROVISION_PASSWORD})
    assert response.status_code == 200
    assert response.json()["role"] == "master_admin"


@pytest.mark.parametrize("password", ["", "wrong", PROVISION_PASSWORD.lower()])
def test_wrong_password_is_a_generic_401_without_a_cookie(password: str) -> None:
    client = make_client(_settings())
    response = client.post(
        "/api/auth/session", json={"email": "asha_menon@emids.com", "password": password}
    )
    assert response.status_code == 401
    assert response.json()["code"] == "auth_invalid_credentials"
    assert "pr_session" not in response.cookies


def test_wrong_password_does_not_reveal_whether_the_address_is_on_the_roster() -> None:
    client = make_client(_settings())
    on_roster = client.post(
        "/api/auth/session", json={"email": "asha_menon@emids.com", "password": "wrong"}
    )
    off_roster = client.post("/api/auth/session", json={"email": "nobody@emids.com", "password": "wrong"})
    assert on_roster.json() == off_roster.json()


def test_stub_header_is_not_an_identity_once_a_password_is_configured() -> None:
    client = make_client(_settings())
    response = client.get("/api/evaluations/me", headers={"X-Stub-User": "asha_menon@emids.com"})
    assert response.status_code == 401
    assert response.json()["code"] == "auth_required"


def test_dev_without_a_password_keeps_the_email_only_form() -> None:
    client = make_client(_settings(provision_password=""))
    response = client.post("/api/auth/session", json={"email": "asha_menon@emids.com"})
    assert response.status_code == 200
    assert "pr_session" not in response.cookies


def test_prod_without_a_password_closes_the_form() -> None:
    settings = _settings(
        provision_password="",
        environment="prod",
        entra_tenant_id="t",
        entra_client_id="c",
        entra_client_secret="s",
        sso_redirect_uri="https://example.test/api/auth/sso/callback",
    )
    client = make_client(settings)
    response = client.post("/api/auth/session", json={"email": "asha_menon@emids.com"})
    assert response.status_code == 401
    assert response.json()["code"] == "auth_sso_required"


def test_password_without_a_session_key_refuses_to_boot() -> None:
    with pytest.raises(ValidationError, match="PR_SESSION_SECRET"):
        _settings(session_secret="")


# --- per-role passwords (the lead's split) --------------------------------------


def test_the_master_answers_their_own_password() -> None:
    client = make_client(
        _settings(
            master_admin_password=MASTER_PASSWORD,
            admin_password=ADMIN_PASSWORD,
        )
    )

    own = client.post("/api/auth/session", json={"email": ADMIN, "password": MASTER_PASSWORD})
    shared = client.post(
        "/api/auth/session", json={"email": ADMIN, "password": PROVISION_PASSWORD}
    )

    assert own.status_code == 200
    assert own.json()["role"] == "master_admin"
    # The shared password no longer opens the master's door.
    assert shared.status_code == 401
    assert shared.json()["code"] == "auth_invalid_credentials"


def test_a_table_admin_answers_the_admin_password() -> None:
    client = make_client(
        _settings(
            master_admin_password=MASTER_PASSWORD,
            admin_password=ADMIN_PASSWORD,
        ),
        table_admin=True,
    )

    own = client.post(
        "/api/auth/session", json={"email": TABLE_ADMIN, "password": ADMIN_PASSWORD}
    )
    masters = client.post(
        "/api/auth/session", json={"email": TABLE_ADMIN, "password": MASTER_PASSWORD}
    )

    assert own.status_code == 200
    assert own.json()["role"] == "admin"
    # Another persona's password is just a wrong password.
    assert masters.status_code == 401
    assert masters.json()["code"] == "auth_invalid_credentials"


def test_an_unset_role_falls_back_to_the_shared_password() -> None:
    # Only the master password is configured: employees and table admins
    # answer the shared provision password, the fallback ops asked for.
    client = make_client(_settings(master_admin_password=MASTER_PASSWORD), table_admin=True)

    master = client.post("/api/auth/session", json={"email": ADMIN, "password": MASTER_PASSWORD})
    employee = client.post(
        "/api/auth/session",
        json={"email": "asha_menon@emids.com", "password": PROVISION_PASSWORD},
    )
    table = client.post(
        "/api/auth/session", json={"email": TABLE_ADMIN, "password": PROVISION_PASSWORD}
    )

    assert master.status_code == 200
    assert employee.status_code == 200
    assert table.status_code == 200
    assert table.json()["role"] == "admin"


def test_an_unknown_address_with_a_valid_password_still_gets_the_generic_word() -> None:
    # Knowing the master password proves nothing about an address: one
    # that is neither a console persona nor on the roster answers the
    # same envelope a wrong password does.
    client = make_client(_settings(master_admin_password=MASTER_PASSWORD))

    response = client.post(
        "/api/auth/session", json={"email": "nobody@emids.com", "password": MASTER_PASSWORD}
    )

    assert response.status_code == 401
    assert response.json()["code"] == "auth_invalid_credentials"


def test_an_inactive_employee_hears_the_inactive_word_after_their_password() -> None:
    # The wrong password is the generic 401 (inactive status never leaks
    # without credentials); the correct one earns the inactive word.
    client = make_client(_settings(), inactive=True)

    wrong = client.post(
        "/api/auth/session", json={"email": "asha_menon@emids.com", "password": "wrong"}
    )
    right = client.post(
        "/api/auth/session",
        json={"email": "asha_menon@emids.com", "password": PROVISION_PASSWORD},
    )

    assert wrong.status_code == 401
    assert wrong.json()["code"] == "auth_invalid_credentials"
    assert right.status_code == 403
    assert right.json()["code"] == "employee_inactive"


def test_any_password_alone_turns_the_form_on() -> None:
    # Only the master password is configured: the form is a password form
    # (the stub header stops being an identity), and the employees' own
    # slot is empty, so they answer the shared fallback.
    client = make_client(_settings(master_admin_password=MASTER_PASSWORD))

    stubbed = client.get("/api/evaluations/me", headers={"X-Stub-User": "asha_menon@emids.com"})
    signed_in = client.post(
        "/api/auth/session",
        json={"email": "asha_menon@emids.com", "password": PROVISION_PASSWORD},
    )

    assert stubbed.status_code == 401
    assert stubbed.json()["code"] == "auth_required"
    assert signed_in.status_code == 200
