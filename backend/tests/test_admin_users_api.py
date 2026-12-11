"""The master admin's management of admin accounts: merged view, create,
deactivate, reactivate — and the ledger rows those actions write.

Repositories stubbed throughout (a mutable admin-accounts stub plus the
shared capturing ledger stub's pattern); the auth identities ride the stub
header like every other API test file.
"""

import datetime

from fastapi.testclient import TestClient

from app.core.config import Settings, get_settings
from app.main import create_app
from app.models.admin_account import (
    ACCESS_LEVEL_FULL,
    STATUS_ACTIVE,
    STATUS_INACTIVE,
    AdminAccount,
)
from app.models.employee import Employee
from app.repositories.admin_account_repository import get_admin_account_repository
from app.repositories.admin_activity_repository import get_admin_activity_repository
from app.repositories.employee_repository import get_employee_repository
from app.schemas.employee import ROSTER_ATTRIBUTES

UTC = datetime.UTC

MASTER = "boss@emids.com"
OTHER_MASTER = "second.boss@emids.com"
EMPLOYEE = "asha_menon@emids.com"

MASTER_HEADERS = {"X-Stub-User": MASTER}


def account(
    admin_account_id: int,
    email: str,
    status: str = STATUS_ACTIVE,
    display_name: str | None = None,
    access_level: str = ACCESS_LEVEL_FULL,
) -> AdminAccount:
    return AdminAccount(
        admin_account_id=admin_account_id,
        email=email,
        display_name=display_name,
        status=status,
        access_level=access_level,
        created_by_email=MASTER,
        created_at=datetime.datetime(2026, 12, 11, 9, 0, tzinfo=UTC),
    )


class _MutableAdminAccounts:
    """add assigns the next id (the identity column's shape); the rows list
    IS the table."""

    def __init__(self, rows: list[AdminAccount]) -> None:
        self.rows = list(rows)

    async def is_active_admin(self, email: str) -> bool:
        row = next(
            (
                one
                for one in self.rows
                if one.email == email.strip().lower() and one.status == STATUS_ACTIVE
            ),
            None,
        )
        return row is not None

    async def get_by_email(self, email: str) -> AdminAccount | None:
        return next(
            (one for one in self.rows if one.email == email.strip().lower()), None
        )

    async def list_all(self) -> list[AdminAccount]:
        return sorted(self.rows, key=lambda one: one.email)

    async def get(self, admin_account_id: int) -> AdminAccount | None:
        return next(
            (one for one in self.rows if one.admin_account_id == admin_account_id),
            None,
        )

    async def add(self, row: AdminAccount) -> None:
        row.admin_account_id = len(self.rows) + 1
        self.rows.append(row)

    async def save(self, row: AdminAccount) -> None:
        return None


class _CapturingActivityRepository:
    def __init__(self) -> None:
        self.recorded: list[dict] = []

    async def record(
        self,
        actor_email: str,
        actor_role: str,
        action: str,
        detail: dict | None = None,
        csv_filename: str | None = None,
        csv_content: bytes | None = None,
    ) -> None:
        self.recorded.append({"actor_email": actor_email, "action": action, "detail": detail})


class _RosterRepository:
    def __init__(self, rows: list[Employee]) -> None:
        self._lower = {one.email.lower(): one for one in rows}

    async def get_by_email(self, email: str) -> Employee | None:
        return self._lower.get(email.strip().lower())


def roster_employee(employee_id: str, email: str, name: str) -> Employee:
    employee = Employee(employee_id=employee_id)
    for _schema_field, column in ROSTER_ATTRIBUTES:
        setattr(employee, column, "" if column != "email" else email)
    employee.employee_name = name
    return employee


def make_client(
    accounts: list[AdminAccount] | None = None,
    roster: list[Employee] | None = None,
    masters: list[str] | None = None,
) -> tuple[TestClient, _MutableAdminAccounts, _CapturingActivityRepository]:
    settings = Settings(
        database_url="postgresql+asyncpg://ignored:ignored@localhost:5432/ignored",
        stub_admin_emails=masters if masters is not None else [MASTER],
    )
    app = create_app(settings)
    app.dependency_overrides[get_settings] = lambda: settings
    app.dependency_overrides[get_employee_repository] = lambda: _RosterRepository(
        roster
        if roster is not None
        # The default roster carries one employee so the employee persona's
        # 403 is reachable — an OFF-roster employee is a 401 (the strict
        # login proves nothing for an address with no console role).
        else [roster_employee("EMP-V001", EMPLOYEE, "Asha Menon")]
    )
    accounts_stub = _MutableAdminAccounts(accounts or [])
    app.dependency_overrides[get_admin_account_repository] = lambda: accounts_stub
    activity_stub = _CapturingActivityRepository()
    app.dependency_overrides[get_admin_activity_repository] = lambda: activity_stub
    return TestClient(app), accounts_stub, activity_stub


# --- the gate ------------------------------------------------------------------


def test_plain_admin_is_refused_the_management_surface() -> None:
    client, _, _ = make_client(accounts=[account(1, "team.admin@emids.com")])

    response = client.get("/api/admin-users", headers={"X-Stub-User": "team.admin@emids.com"})

    assert response.status_code == 403
    assert response.json()["code"] == "master_admin_required"


def test_employee_is_refused_the_management_surface() -> None:
    client, _, _ = make_client()

    response = client.get("/api/admin-users", headers={"X-Stub-User": EMPLOYEE})

    assert response.status_code == 403
    assert response.json()["code"] == "admin_required"


# --- the merged view -------------------------------------------------------------


def test_the_view_merges_config_and_database_rows() -> None:
    client, _, _ = make_client(
        accounts=[account(1, "team.admin@emids.com", display_name="Team Admin")],
        masters=[MASTER, OTHER_MASTER],
    )

    response = client.get("/api/admin-users", headers=MASTER_HEADERS)

    assert response.status_code == 200
    admins = response.json()["admins"]
    assert [one["source"] for one in admins] == ["config", "config", "database"]
    assert admins[0]["email"] == MASTER
    assert admins[0]["status"] == "ACTIVE"
    assert admins[0]["adminAccountId"] is None
    assert admins[2]["email"] == "team.admin@emids.com"
    assert admins[2]["displayName"] == "Team Admin"
    assert admins[2]["createdBy"] == MASTER


# --- create ----------------------------------------------------------------------


def test_create_adds_a_database_admin_and_records_the_ledger_row() -> None:
    # The created address IS on the roster (messily cased), so the test pins
    # both the normalization and the roster-name pickup in one go.
    roster = [roster_employee("EMP-V001", EMPLOYEE, "Asha Menon")]
    client, accounts, activity = make_client(roster=roster)

    response = client.post(
        "/api/admin-users", json={"email": " ASHA_MENON@Emids.com "}, headers=MASTER_HEADERS
    )

    assert response.status_code == 201
    body = response.json()
    assert body["email"] == "asha_menon@emids.com"
    assert body["source"] == "database"
    assert body["status"] == "ACTIVE"
    assert body["displayName"] == "Asha Menon"
    assert body["createdBy"] == MASTER
    assert body["adminAccountId"] == 1
    assert len(activity.recorded) == 1
    assert activity.recorded[0]["action"] == "admin_created"
    assert activity.recorded[0]["detail"]["email"] == "asha_menon@emids.com"


def test_create_refuses_a_malformed_address() -> None:
    client, accounts, activity = make_client()

    response = client.post("/api/admin-users", json={"email": "not-an-address"}, headers=MASTER_HEADERS)

    assert response.status_code == 400
    assert response.json()["code"] == "admin_email_invalid"
    assert accounts.rows == [] and activity.recorded == []


def test_create_refuses_a_master_listed_address() -> None:
    client, accounts, activity = make_client(masters=[MASTER])

    response = client.post("/api/admin-users", json={"email": MASTER}, headers=MASTER_HEADERS)

    assert response.status_code == 409
    assert response.json()["code"] == "admin_already_master"
    assert accounts.rows == [] and activity.recorded == []


def test_create_refuses_an_existing_row_even_an_inactive_one() -> None:
    client, accounts, activity = make_client(
        accounts=[account(1, EMPLOYEE, STATUS_INACTIVE)]
    )

    response = client.post("/api/admin-users", json={"email": EMPLOYEE}, headers=MASTER_HEADERS)

    assert response.status_code == 409
    assert response.json()["code"] == "admin_exists"
    assert len(accounts.rows) == 1 and activity.recorded == []


# --- deactivate / reactivate -------------------------------------------------------


def test_deactivate_flips_the_status_and_stamps_the_actor() -> None:
    client, accounts, activity = make_client(accounts=[account(1, EMPLOYEE)])

    response = client.post("/api/admin-users/1/deactivate", headers=MASTER_HEADERS)

    assert response.status_code == 200
    body = response.json()
    assert body["status"] == "INACTIVE"
    assert body["deactivatedBy"] == MASTER
    assert body["deactivatedAt"] is not None
    assert accounts.rows[0].status == STATUS_INACTIVE
    assert activity.recorded[0]["action"] == "admin_deactivated"


def test_deactivate_of_an_unknown_id_is_a_missing_404() -> None:
    client, _, activity = make_client()

    response = client.post("/api/admin-users/9/deactivate", headers=MASTER_HEADERS)

    assert response.status_code == 404
    assert response.json()["code"] == "admin_missing"
    assert activity.recorded == []


def test_deactivate_refuses_an_already_inactive_row() -> None:
    client, _, activity = make_client(accounts=[account(1, EMPLOYEE, STATUS_INACTIVE)])

    response = client.post("/api/admin-users/1/deactivate", headers=MASTER_HEADERS)

    assert response.status_code == 409
    assert response.json()["code"] == "admin_already_inactive"
    assert activity.recorded == []


def test_reactivate_resumes_the_row_and_clears_the_stamps() -> None:
    client, accounts, activity = make_client(
        accounts=[account(1, EMPLOYEE, STATUS_INACTIVE)]
    )

    response = client.post("/api/admin-users/1/reactivate", headers=MASTER_HEADERS)

    assert response.status_code == 200
    body = response.json()
    assert body["status"] == "ACTIVE"
    assert body["deactivatedAt"] is None
    assert body["deactivatedBy"] is None
    assert accounts.rows[0].status == STATUS_ACTIVE
    assert activity.recorded[0]["action"] == "admin_reactivated"


def test_reactivate_refuses_an_already_active_row() -> None:
    client, _, activity = make_client(accounts=[account(1, EMPLOYEE)])

    response = client.post("/api/admin-users/1/reactivate", headers=MASTER_HEADERS)

    assert response.status_code == 409
    assert response.json()["code"] == "admin_already_active"
    assert activity.recorded == []
