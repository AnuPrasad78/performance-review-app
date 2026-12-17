"""The admin access levels (pr_0022): the session carries the word, the
capability gates refuse what the ladder withholds, and the master's
management endpoints set and change it.

The refusal tests need no repository stubs at all — the gate dependency
raises before any route body runs — which is itself the point being
pinned: capability is a seam property, decided before the use case.
"""

import datetime

from fastapi.testclient import TestClient

from app.core.config import Settings, get_settings
from app.main import create_app
from app.models.admin_account import (
    STATUS_ACTIVE,
    AdminAccount,
)
from app.models.employee import Employee
from app.repositories.admin_account_repository import get_admin_account_repository
from app.repositories.admin_activity_repository import get_admin_activity_repository
from app.repositories.employee_repository import get_employee_repository
from app.schemas.employee import ROSTER_ATTRIBUTES

UTC = datetime.UTC

MASTER = "boss@emids.com"
ADMIN = "team.admin@emids.com"
ASHA = "asha.menon@emids.com"

MASTER_HEADERS = {"X-Stub-User": MASTER}
ADMIN_HEADERS = {"X-Stub-User": ADMIN}
EMPLOYEE_HEADERS = {"X-Stub-User": ASHA}


def account(
    admin_account_id: int,
    email: str,
    access_level: str = "full",
    status: str = STATUS_ACTIVE,
) -> AdminAccount:
    return AdminAccount(
        admin_account_id=admin_account_id,
        email=email,
        display_name=None,
        status=status,
        access_level=access_level,
        created_by_email=MASTER,
        created_at=datetime.datetime(2026, 12, 11, 9, 0, tzinfo=UTC),
    )


def roster_employee(employee_id: str, email: str, name: str) -> Employee:
    employee = Employee(employee_id=employee_id)
    for _schema_field, column in ROSTER_ATTRIBUTES:
        setattr(employee, column, "" if column != "email" else email)
    # joining_date is a Date-typed wire field — a blank string is not a date
    # the roster render (to_row) may hand to the response model.
    employee.joining_date = datetime.date(2020, 1, 1)
    employee.employee_name = name
    return employee


class _MutableAdminAccounts:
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


class _RosterRepository:
    """The roster by id and email, with the patch service's two writes."""

    def __init__(self, rows: list[Employee]) -> None:
        self._by_id = {one.employee_id: one for one in rows}
        self._by_email = {one.email.lower(): one for one in rows}

    async def get(self, employee_id: str) -> Employee | None:
        return self._by_id.get(employee_id)

    async def get_by_email(self, email: str) -> Employee | None:
        return self._by_email.get(email.strip().lower())

    async def update_employee(
        self,
        employee: Employee,
        values: dict,
        employee_id_to: str,
    ) -> None:
        employee.employee_id = employee_id_to
        for column, value in values.items():
            setattr(employee, column, value)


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


def make_client(
    accounts: list[AdminAccount] | None = None,
    roster: list[Employee] | None = None,
) -> tuple[TestClient, _MutableAdminAccounts, _CapturingActivityRepository]:
    settings = Settings(
        database_url="postgresql+asyncpg://ignored:ignored@localhost:5432/ignored",
        stub_admin_emails=[MASTER],
    )
    app = create_app(settings)
    app.dependency_overrides[get_settings] = lambda: settings
    app.dependency_overrides[get_employee_repository] = lambda: _RosterRepository(
        roster if roster is not None else [roster_employee("EMP-V001", ASHA, "Asha Menon")]
    )
    accounts_stub = _MutableAdminAccounts(accounts or [])
    app.dependency_overrides[get_admin_account_repository] = lambda: accounts_stub
    activity_stub = _CapturingActivityRepository()
    app.dependency_overrides[get_admin_activity_repository] = lambda: activity_stub
    return TestClient(app), accounts_stub, activity_stub


# --- the session carries the word --------------------------------------------


def test_session_carries_the_access_level_for_a_database_admin() -> None:
    client, _, _ = make_client(accounts=[account(1, ADMIN, "view_only")])

    response = client.post("/api/auth/session", json={"email": ADMIN})

    assert response.status_code == 200
    assert response.json()["accessLevel"] == "view_only"


def test_session_reads_full_for_a_master_and_omits_it_for_an_employee() -> None:
    client, _, _ = make_client()

    master = client.post("/api/auth/session", json={"email": MASTER})
    employee = client.post("/api/auth/session", json={"email": ASHA})

    assert master.json()["accessLevel"] == "full"
    # Employee sessions OMIT the key entirely (response_model_exclude_none):
    # the capability word says nothing about an employee, so it must not ride.
    assert "accessLevel" not in employee.json()


# --- the capability gates ------------------------------------------------------


def test_view_only_admin_is_refused_the_roster_write() -> None:
    client, _, _ = make_client(accounts=[account(1, ADMIN, "view_only")])

    response = client.patch(
        "/api/employees/EMP-V001",
        json={"status": "Inactive"},
        headers=ADMIN_HEADERS,
    )

    assert response.status_code == 403
    assert response.json()["code"] == "edit_users_forbidden"


def test_edit_level_admin_may_write_a_roster_row() -> None:
    client, _, _ = make_client(accounts=[account(1, ADMIN, "edit")])

    response = client.patch(
        "/api/employees/EMP-V001",
        json={"status": "Inactive"},
        headers=ADMIN_HEADERS,
    )

    assert response.status_code == 200
    assert response.json()["status"] == "Inactive"


def test_edit_level_admin_is_refused_the_upload() -> None:
    # The ladder's whole point: editing single rows is not uploading the
    # roster — analyze (even before apply) demands the top level.
    client, _, _ = make_client(accounts=[account(1, ADMIN, "edit")])

    response = client.post(
        "/api/employees/import",
        files={"file": ("roster.csv", b"Employee ID", "text/csv")},
        headers=ADMIN_HEADERS,
    )

    assert response.status_code == 403
    assert response.json()["code"] == "upload_users_forbidden"


def test_master_rides_the_gates_implicitly() -> None:
    # A master's PATCH is the base console behavior — never refused by a
    # capability gate, whatever any row says.
    client, _, _ = make_client(
        accounts=[account(1, MASTER, "view_only")]  # even a hostile row can't bind a master
    )

    response = client.patch(
        "/api/employees/EMP-V001",
        json={"status": "Inactive"},
        headers=MASTER_HEADERS,
    )

    assert response.status_code == 200


# --- the master's access management ----------------------------------------------


def test_create_carries_the_chosen_access_level() -> None:
    client, accounts, activity = make_client()

    response = client.post(
        "/api/admin-users",
        json={"email": ADMIN, "accessLevel": "view_only"},
        headers=MASTER_HEADERS,
    )

    assert response.status_code == 201
    assert response.json()["accessLevel"] == "view_only"
    assert accounts.rows[0].access_level == "view_only"
    assert activity.recorded[0]["action"] == "admin_created"
    assert activity.recorded[0]["detail"]["accessLevel"] == "view_only"


def test_access_change_updates_the_row_and_records_the_ledger() -> None:
    client, accounts, activity = make_client(accounts=[account(1, ADMIN, "view_only")])

    response = client.post(
        "/api/admin-users/1/access",
        json={"accessLevel": "full"},
        headers=MASTER_HEADERS,
    )

    assert response.status_code == 200
    assert response.json()["accessLevel"] == "full"
    assert accounts.rows[0].access_level == "full"
    assert len(activity.recorded) == 1
    assert activity.recorded[0]["action"] == "admin_access_updated"
    assert activity.recorded[0]["detail"] == {
        "email": ADMIN,
        "accessLevel": "full",
        "canDownloadReviews": True,
    }


def test_access_change_of_an_unknown_id_is_a_missing_404() -> None:
    client, _, activity = make_client()

    response = client.post(
        "/api/admin-users/9/access",
        json={"accessLevel": "full"},
        headers=MASTER_HEADERS,
    )

    assert response.status_code == 404
    assert response.json()["code"] == "admin_missing"
    assert activity.recorded == []


def test_access_level_binds_at_the_next_request() -> None:
    # The end-to-end point: the master narrows an admin mid-flight, and the
    # admin's very next roster write is refused — no re-sign-in needed.
    client, accounts, _ = make_client(accounts=[account(1, ADMIN, "full")])
    assert (
        client.patch(
            "/api/employees/EMP-V001",
            json={"status": "Inactive"},
            headers=ADMIN_HEADERS,
        ).status_code
        == 200
    )

    client.post(
        "/api/admin-users/1/access",
        json={"accessLevel": "view_only"},
        headers=MASTER_HEADERS,
    )

    refused = client.patch(
        "/api/employees/EMP-V001",
        json={"status": "Active"},
        headers=ADMIN_HEADERS,
    )
    assert refused.status_code == 403
    assert refused.json()["code"] == "edit_users_forbidden"


def test_roster_edit_records_the_target_and_the_fields() -> None:
    # The missing ledger row the live walkthrough found: a Users-tab edit
    # lands user_edited with the target's id and the patch's own members.
    client, _, activity = make_client(accounts=[account(1, ADMIN, 'full')])

    response = client.patch(
        "/api/employees/EMP-V001",
        json={"status": "Inactive"},
        headers=ADMIN_HEADERS,
    )

    assert response.status_code == 200
    assert activity.recorded[0]['action'] == 'user_edited'
    assert activity.recorded[0]['detail']['employeeId'] == 'EMP-V001'
    assert activity.recorded[0]['detail']['changes'] == {'status': 'Inactive'}
