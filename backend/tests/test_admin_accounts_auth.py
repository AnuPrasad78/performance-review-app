"""The admin_accounts half of role resolution (pr_0020).

Pins what the table grants and what it cannot: an active row earns the
"admin" persona (rostered or off-roster), a deactivated one falls back to
whatever the roster says, the env master list outranks any row, and the
get_admin_user gate admits both console personas while refusing employees.
The last test pins the degrade rule: with no directory stub at all, the
lookup against the fake test database fails its connection and the
identity resolves as an employee — the app never falls over on it.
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
from app.models.review_cycle import ReviewCycle
from app.repositories.admin_account_repository import get_admin_account_repository
from app.repositories.admin_activity_repository import (
    get_admin_activity_repository,
)
from app.repositories.employee_repository import get_employee_repository
from app.repositories.review_cycle_repository import get_review_cycle_repository
from app.schemas.employee import ROSTER_ATTRIBUTES
from tests.evaluation_fixtures import NO_ACTIVITY_LEDGER

MASTER = "boss@emids.com"
DB_ADMIN = "team.admin@emids.com"
ASHA = "asha_menon@emids.com"


def _settings(master_emails: list[str] | None = None) -> Settings:
    return Settings(
        database_url="postgresql+asyncpg://ignored:ignored@localhost:5432/ignored",
        stub_admin_emails=master_emails or [],
    )


def _account(
    email: str,
    status: str = STATUS_ACTIVE,
    access_level: str = ACCESS_LEVEL_FULL,
) -> AdminAccount:
    return AdminAccount(
        email=email,
        status=status,
        access_level=access_level,
        created_by_email=MASTER,
    )


class _StubAdminAccounts:
    def __init__(self, rows: list[AdminAccount]) -> None:
        self._lower = {row.email.lower(): row for row in rows}

    async def is_active_admin(self, email: str) -> bool:
        row = self._lower.get(email.strip().lower())
        return row is not None and row.status == STATUS_ACTIVE

    async def get_by_email(self, email: str) -> AdminAccount | None:
        # console_access_for reads the row on the session route (module D).
        return self._lower.get(email.strip().lower())


def roster_employee(employee_id: str, email: str, name: str) -> Employee:
    employee = Employee(employee_id=employee_id)
    for _schema_field, column in ROSTER_ATTRIBUTES:
        setattr(employee, column, "" if column != "email" else email)
    employee.employee_name = name
    return employee


def _settings_payload() -> dict[str, str]:
    """A complete, date-order-valid cycle save — the PUT is the admin-gate
    probe, so the payload only has to parse."""
    return {
        "reviewYear": 2026,
        "submissionDeadline": "2027-01-15T10:00:00+00:00",
        "goalSubmissionDeadline": "2027-01-25",
        "managerReviewStart": "2027-01-16",
        "managerReviewEnd": "2027-02-14",
        "hrApprovalReleaseBy": "2027-03-01",
        "employeeEligibilityDate": "2026-09-30",
    }


def _cycle() -> ReviewCycle:
    # One live cycle so the gate probe (the cycle-settings PUT) resolves its
    # dependencies — the point is the 403/200 boundary, not the payload.
    deadline = datetime.datetime(2027, 1, 15, 10, 0, tzinfo=datetime.UTC)
    return ReviewCycle(
        review_year=2026,
        submission_deadline=deadline,
        goal_submission_deadline=deadline.date() + datetime.timedelta(days=10),
        manager_review_start=deadline.date() + datetime.timedelta(days=1),
        manager_review_end=deadline.date() + datetime.timedelta(days=30),
        hr_approval_release_by=deadline.date() + datetime.timedelta(days=45),
        employee_eligibility_date=deadline.date() - datetime.timedelta(days=107),
    )


class _SingleCycleRepository:
    async def current(self) -> ReviewCycle:
        return _cycle()

    async def find_by_year(self, review_year: int) -> ReviewCycle | None:
        return _cycle() if review_year == 2026 else None

    async def add(self, cycle: ReviewCycle) -> None:
        pass


def make_client(
    stored: list[Employee],
    master_emails: list[str] | None = None,
    accounts: list[AdminAccount] | None = None,
    stub_admin_directory: bool = True,
) -> TestClient:
    """stub_admin_directory=False leaves the admin directory un-stubbed so
    the degrade rule runs its real path against the fake database URL."""
    settings = _settings(master_emails)
    app = create_app(settings)
    app.dependency_overrides[get_settings] = lambda: settings

    class _StubEmployeeRepository:
        def __init__(self, rows: list[Employee]) -> None:
            self._lower = {one.email.lower(): one for one in rows}

        async def get_by_email(self, email: str) -> Employee | None:
            return self._lower.get(email.strip().lower())

    app.dependency_overrides[get_employee_repository] = lambda: _StubEmployeeRepository(stored)
    if stub_admin_directory:
        app.dependency_overrides[get_admin_account_repository] = lambda: _StubAdminAccounts(
            accounts or []
        )
    app.dependency_overrides[get_review_cycle_repository] = lambda: _SingleCycleRepository()
    app.dependency_overrides[get_admin_activity_repository] = lambda: NO_ACTIVITY_LEDGER
    return TestClient(app)


def test_active_db_admin_on_the_roster_signs_in_as_admin() -> None:
    asha = roster_employee("EMP-V001", ASHA, "Asha Menon")
    client = make_client(
        [asha], accounts=[_account(ASHA)]
    )
    response = client.post("/api/auth/session", json={"email": ASHA})
    assert response.status_code == 200
    assert response.json()["role"] == "admin"


def test_active_db_admin_off_roster_still_signs_in_as_admin() -> None:
    # The admins a master creates may not be on the roster yet; console
    # access is not roster membership (the same rule masters themselves run).
    client = make_client([], accounts=[_account(DB_ADMIN)])
    response = client.post("/api/auth/session", json={"email": DB_ADMIN})
    assert response.status_code == 200
    assert response.json() == {
        "employeeId": "",
        "name": "Team Admin",
        "email": DB_ADMIN,
        "role": "admin",
        "accessLevel": "full",
    }


def test_deactivated_db_admin_falls_back_to_their_roster_role() -> None:
    asha = roster_employee("EMP-V001", ASHA, "Asha Menon")
    client = make_client([asha], accounts=[_account(ASHA, STATUS_INACTIVE)])
    response = client.post("/api/auth/session", json={"email": ASHA})
    assert response.status_code == 200
    assert response.json()["role"] == "employee"


def test_deactivated_off_roster_address_is_a_401() -> None:
    # The strict login proves nothing for an off-roster address without a
    # live console role: deactivated means the door closes all the way.
    client = make_client([], accounts=[_account(DB_ADMIN, STATUS_INACTIVE)])
    response = client.post("/api/auth/session", json={"email": DB_ADMIN})
    assert response.status_code == 401
    assert response.json()["code"] == "auth_unknown_email"


def test_master_list_outranks_the_table() -> None:
    # No row can demote a master: even an INACTIVE row under a master-listed
    # address resolves to master_admin (the list is checked first).
    asha = roster_employee("EMP-V001", MASTER, "Boss Person")
    client = make_client(
        [asha],
        master_emails=[MASTER],
        accounts=[_account(MASTER, STATUS_INACTIVE)],
    )
    response = client.post("/api/auth/session", json={"email": MASTER})
    assert response.status_code == 200
    assert response.json()["role"] == "master_admin"


def test_master_admin_passes_the_admin_gate() -> None:
    client = make_client([], master_emails=[MASTER])
    response = client.put(
        "/api/cycle-settings", json=_settings_payload(), headers={"X-Stub-User": MASTER}
    )
    assert response.status_code == 200


def test_db_admin_is_refused_the_master_save() -> None:
    # The cycle save is the master's alone (the same gate the admin-management
    # surface applies): a full-access db admin's PUT answers 403 with the
    # master word. The read stays open to every signed-in identity.
    client = make_client([], accounts=[_account(DB_ADMIN)])
    response = client.put(
        "/api/cycle-settings", json=_settings_payload(), headers={"X-Stub-User": DB_ADMIN}
    )
    assert response.status_code == 403
    assert response.json()["code"] == "master_admin_required"


def test_employee_is_still_refused_the_admin_gate() -> None:
    # The cycle-settings read is open to every signed-in identity (the
    # published calendar is not confidential), so the gate probe is the
    # admin-only save.
    asha = roster_employee("EMP-V001", ASHA, "Asha Menon")
    client = make_client([asha])
    response = client.put(
        "/api/cycle-settings", json=_settings_payload(), headers={"X-Stub-User": ASHA}
    )
    assert response.status_code == 403
    assert response.json()["code"] == "admin_required"


def test_failing_admin_directory_degrades_to_employee() -> None:
    # No directory stub: the lookup hits the fake database URL — which talks
    # to whatever answers on localhost:5432, so the failure may be a refused
    # OR a rejected connect — and resolve_role answers "employee" with a
    # logged warning either way. Degrade, never escalate (core/auth.py
    # docstring); the catch is deliberately broad.
    asha = roster_employee("EMP-V001", ASHA, "Asha Menon")
    client = make_client([asha], stub_admin_directory=False)
    response = client.post("/api/auth/session", json={"email": ASHA})
    assert response.status_code == 200
    assert response.json()["role"] == "employee"
