"""The review-document download permission (pr_0030): the master sets it in
the create-admin dialog's dropdown, the session carries it, and the export
routes refuse the admin whose row carries it off.

The refusal tests need no evaluation stubs at all — the gate dependency
raises before any route body runs, the same seam property the access-level
tests pin (tests/test_admin_access_api.py).
"""

import datetime

from fastapi.testclient import TestClient

from app.core.config import Settings, get_settings
from app.main import create_app
from app.models.admin_account import STATUS_ACTIVE, AdminAccount
from app.models.employee import Employee
from app.repositories.admin_account_repository import get_admin_account_repository
from app.repositories.admin_activity_repository import get_admin_activity_repository
from app.repositories.employee_repository import get_employee_repository
from app.repositories.review_cycle_repository import get_review_cycle_repository
from app.schemas.employee import ROSTER_ATTRIBUTES
from tests.evaluation_fixtures import CYCLE

UTC = datetime.UTC

MASTER = "boss@emids.com"
ADMIN = "team.admin@emids.com"
ASHA = "asha.menon@emids.com"

MASTER_HEADERS = {"X-Stub-User": MASTER}
ADMIN_HEADERS = {"X-Stub-User": ADMIN}


def account(
    admin_account_id: int,
    email: str,
    can_download_reviews: bool = True,
    status: str = STATUS_ACTIVE,
) -> AdminAccount:
    return AdminAccount(
        admin_account_id=admin_account_id,
        email=email,
        display_name=None,
        status=status,
        access_level="full",
        can_download_reviews=can_download_reviews,
        created_by_email=MASTER,
        created_at=datetime.datetime(2026, 12, 11, 9, 0, tzinfo=UTC),
    )


def roster_employee(employee_id: str, email: str, name: str) -> Employee:
    employee = Employee(employee_id=employee_id)
    for _schema_field, column in ROSTER_ATTRIBUTES:
        setattr(employee, column, "" if column != "email" else email)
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
        self._by_email = {one.email.lower(): one for one in rows}

    async def get_by_email(self, email: str) -> Employee | None:
        return self._by_email.get(email.strip().lower())

    async def count_matching(self, query, review_year: int, statuses) -> int:
        return 0

    async def roster_year_matching(self, review_year: int, query, statuses):
        return []

    async def roster_year_page(self, review_year: int, query, statuses, page, page_size):
        from app.repositories.employee_repository import RosterYearPage

        return RosterYearPage(rows=[], total=0, status_counts={})


class _StubCycleRepository:
    def __init__(self, cycle) -> None:
        self._cycle = cycle

    async def current(self):
        return self._cycle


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
    app.dependency_overrides[get_review_cycle_repository] = lambda: _StubCycleRepository(CYCLE)
    accounts_stub = _MutableAdminAccounts(accounts or [])
    app.dependency_overrides[get_admin_account_repository] = lambda: accounts_stub
    activity_stub = _CapturingActivityRepository()
    app.dependency_overrides[get_admin_activity_repository] = lambda: activity_stub
    return TestClient(app), accounts_stub, activity_stub


# --- the master sets the permission ---------------------------------------------


def test_create_defaults_the_permission_on() -> None:
    client, accounts, activity = make_client()

    response = client.post(
        "/api/admin-users", json={"email": ADMIN}, headers=MASTER_HEADERS
    )

    assert response.status_code == 201
    assert response.json()["canDownloadReviews"] is True
    assert accounts.rows[0].can_download_reviews is True
    assert activity.recorded[0]["detail"]["canDownloadReviews"] is True


def test_create_carries_the_permission_off() -> None:
    client, accounts, activity = make_client()

    response = client.post(
        "/api/admin-users",
        json={"email": ADMIN, "canDownloadReviews": False},
        headers=MASTER_HEADERS,
    )

    assert response.status_code == 201
    assert response.json()["canDownloadReviews"] is False
    assert accounts.rows[0].can_download_reviews is False
    assert activity.recorded[0]["detail"]["canDownloadReviews"] is False


def test_access_change_flips_the_permission_and_records_the_ledger() -> None:
    client, accounts, activity = make_client(accounts=[account(1, ADMIN)])

    response = client.post(
        "/api/admin-users/1/access",
        json={"accessLevel": "full", "canDownloadReviews": False},
        headers=MASTER_HEADERS,
    )

    assert response.status_code == 200
    assert response.json()["canDownloadReviews"] is False
    assert accounts.rows[0].can_download_reviews is False
    assert activity.recorded[0]["action"] == "admin_access_updated"
    assert activity.recorded[0]["detail"] == {
        "email": ADMIN,
        "accessLevel": "full",
        "canDownloadReviews": False,
    }


def test_the_merged_view_carries_the_permission() -> None:
    client, _, _ = make_client(accounts=[account(1, ADMIN, can_download_reviews=False)])

    response = client.get("/api/admin-users", headers=MASTER_HEADERS)

    assert response.status_code == 200
    admins = response.json()["admins"]
    config_rows = [one for one in admins if one["source"] == "config"]
    database_rows = [one for one in admins if one["source"] == "database"]
    assert all(one["canDownloadReviews"] is True for one in config_rows)
    assert database_rows[0]["canDownloadReviews"] is False


# --- the session carries the permission ------------------------------------------


def test_session_carries_the_permission_for_a_database_admin() -> None:
    client, _, _ = make_client(accounts=[account(1, ADMIN, can_download_reviews=False)])

    response = client.post("/api/auth/session", json={"email": ADMIN})

    assert response.status_code == 200
    assert response.json()["canDownloadReviews"] is False


def test_session_reads_true_for_a_master_and_omits_it_for_an_employee() -> None:
    client, _, _ = make_client()

    master = client.post("/api/auth/session", json={"email": MASTER})
    employee = client.post("/api/auth/session", json={"email": ASHA})

    assert master.json()["canDownloadReviews"] is True
    # Employee sessions OMIT the key entirely (response_model_exclude_none):
    # the permission says nothing about an employee, so it must not ride.
    assert "canDownloadReviews" not in employee.json()


# --- the export gates -------------------------------------------------------------


def test_admin_without_the_permission_is_refused_the_bulk_exports() -> None:
    client, _, _ = make_client(accounts=[account(1, ADMIN, can_download_reviews=False)])

    count = client.get("/api/evaluations/export/count", headers=ADMIN_HEADERS)
    export = client.get("/api/evaluations/export", headers=ADMIN_HEADERS)
    document = client.get("/api/evaluations/EMP-V001", headers=ADMIN_HEADERS)

    for response in (count, export, document):
        assert response.status_code == 403, response.json()
        assert response.json()["code"] == "download_reviews_forbidden"


def test_admin_with_the_permission_reaches_the_bulk_exports() -> None:
    # The gate raises before any route body runs, so the 404s here are the
    # missing-cycle stub's answer — the point is the gate did NOT refuse.
    client, _, _ = make_client(accounts=[account(1, ADMIN, can_download_reviews=True)])

    count = client.get("/api/evaluations/export/count", headers=ADMIN_HEADERS)
    export = client.get("/api/evaluations/export", headers=ADMIN_HEADERS)

    assert count.status_code != 403
    assert export.status_code != 403


def test_master_rides_the_download_gate_implicitly() -> None:
    # A master is never constrained by the permission, whatever any row says.
    client, _, _ = make_client(
        accounts=[account(1, MASTER, can_download_reviews=False)]
    )

    count = client.get("/api/evaluations/export/count", headers=MASTER_HEADERS)

    assert count.status_code != 403


def test_the_permission_binds_at_the_next_request() -> None:
    # The end-to-end point: the master flips the permission mid-flight, and
    # the admin's very next export is refused — no re-sign-in needed.
    client, accounts, _ = make_client(accounts=[account(1, ADMIN, can_download_reviews=True)])
    assert (
        client.get("/api/evaluations/export/count", headers=ADMIN_HEADERS).status_code
        != 403
    )

    client.post(
        "/api/admin-users/1/access",
        json={"accessLevel": "full", "canDownloadReviews": False},
        headers=MASTER_HEADERS,
    )

    refused = client.get("/api/evaluations/export/count", headers=ADMIN_HEADERS)
    assert refused.status_code == 403
    assert refused.json()["code"] == "download_reviews_forbidden"


def test_the_board_reads_stay_ungated() -> None:
    # The permission covers the evaluation forms, not the board's own views:
    # an admin without it still reads the board and the status CSV export.
    client, _, _ = make_client(accounts=[account(1, ADMIN, can_download_reviews=False)])

    board = client.get("/api/evaluations", headers=ADMIN_HEADERS)
    status_csv = client.get("/api/evaluations/export/status", headers=ADMIN_HEADERS)

    assert board.status_code != 403
    assert status_csv.status_code != 403
