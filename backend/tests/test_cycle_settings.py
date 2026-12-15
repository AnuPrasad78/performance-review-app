"""GET/PUT /api/cycle-settings contract: the open read and the admin-only
save, friendly date order errors, and the upsert-by-review-year behavior
(new year becomes the cycle employees answer into). Repositories are
stubbed, so no database is involved."""

import datetime

from fastapi.testclient import TestClient

from app.core.config import Settings, get_settings
from app.main import create_app
from app.models.admin_account import STATUS_ACTIVE, AdminAccount
from app.models.review_cycle import ReviewCycle
from app.repositories.admin_account_repository import (
    get_admin_account_repository,
)
from app.repositories.admin_activity_repository import (
    get_admin_activity_repository,
)
from app.repositories.employee_repository import get_employee_repository
from app.repositories.review_cycle_repository import get_review_cycle_repository
from tests.evaluation_fixtures import (
    NO_ACTIVITY_LEDGER,
    _RosterRepository,
    roster_employee,
)

UTC = datetime.UTC

ADMIN = {"X-Stub-User": "console.admin@emids.com"}
EMPLOYEE = {"X-Stub-User": "asha_menon@emids.com"}

VALID_SETTINGS = {
    "reviewYear": 2026,
    "submissionDeadline": "2027-01-15T10:00:00+00:00",
    "goalSubmissionDeadline": "2027-01-25",
    "managerReviewStart": "2027-01-16",
    "managerReviewEnd": "2027-02-15",
    "hrApprovalReleaseBy": "2027-03-01",
    "employeeEligibilityDate": "2026-09-30",
}


def stored_cycle(
    review_year: int,
    deadline: datetime.datetime,
    eligibility: datetime.date | None = None,
) -> ReviewCycle:
    return ReviewCycle(
        review_year=review_year,
        submission_deadline=deadline,
        goal_submission_deadline=deadline.date() + datetime.timedelta(days=10),
        manager_review_start=deadline.date() + datetime.timedelta(days=1),
        manager_review_end=deadline.date() + datetime.timedelta(days=30),
        hr_approval_release_by=deadline.date() + datetime.timedelta(days=45),
        employee_eligibility_date=eligibility,
    )


class MutableCycleRepository:
    """find-then-update-or-add is the service's upsert contract: existing rows
    are mutated in place (nothing new enters the collection on update)."""

    def __init__(self, cycles: list[ReviewCycle]) -> None:
        self.cycles = list(cycles)

    async def current(self) -> ReviewCycle | None:
        return max(self.cycles, key=lambda cycle: cycle.review_year, default=None)

    async def find_by_year(self, review_year: int) -> ReviewCycle | None:
        return next(
            (cycle for cycle in self.cycles if cycle.review_year == review_year),
            None,
        )

    async def add(self, cycle: ReviewCycle) -> None:
        self.cycles.append(cycle)


def make_client(cycles: list[ReviewCycle]) -> tuple[TestClient, MutableCycleRepository]:
    """The auth dependency resolves every identity against the roster, so the
    employee stub comes along too — one rostered employee sits next to the
    allow-listed admin identity so both 403/200 paths are reachable."""
    settings = Settings(
        database_url="postgresql+asyncpg://ignored:ignored@localhost:5432/ignored",
        stub_admin_emails=["console.admin@emids.com"],
    )
    app = create_app(settings)
    app.dependency_overrides[get_settings] = lambda: settings
    # _RosterRepository matches the address instead of returning its row for
    # every lookup, so the off-roster admin identity stays off-roster here.
    app.dependency_overrides[get_employee_repository] = lambda: _RosterRepository(
        [roster_employee()]
    )
    cycles_stub = MutableCycleRepository(cycles)
    app.dependency_overrides[get_review_cycle_repository] = lambda: cycles_stub
    app.dependency_overrides[get_admin_activity_repository] = lambda: NO_ACTIVITY_LEDGER
    return TestClient(app), cycles_stub


def test_get_returns_the_current_cycle_admin_facing() -> None:
    client, _ = make_client([stored_cycle(2026, datetime.datetime(2027, 1, 15, 10, 0, tzinfo=UTC))])

    response = client.get("/api/cycle-settings", headers=ADMIN)

    assert response.status_code == 200
    payload = response.json()
    assert payload["reviewYear"] == 2026
    assert payload["submissionDeadline"].startswith("2027-01-15T10:00:00")
    assert payload["managerReviewStart"] == "2027-01-16"
    assert payload["hrApprovalReleaseBy"] == "2027-03-01"


def test_get_is_a_404_envelope_when_no_cycle_exists() -> None:
    client, _ = make_client([])

    response = client.get("/api/cycle-settings", headers=ADMIN)

    assert response.status_code == 404
    assert response.json()["code"] == "cycle_missing"


def test_get_serves_the_eligibility_date_verbatim_and_null_when_unset() -> None:
    eligible_cycle = stored_cycle(
        2026,
        datetime.datetime(2027, 1, 15, 10, 0, tzinfo=UTC),
        eligibility=datetime.date(2026, 9, 30),
    )
    client, _ = make_client([eligible_cycle])

    response = client.get("/api/cycle-settings", headers=ADMIN)

    assert response.status_code == 200
    assert response.json()["employeeEligibilityDate"] == "2026-09-30"

    unset_client, _ = make_client(
        [stored_cycle(2026, datetime.datetime(2027, 1, 15, 10, 0, tzinfo=UTC))]
    )
    assert unset_client.get("/api/cycle-settings", headers=ADMIN).json()[
        "employeeEligibilityDate"
    ] is None


def test_put_writes_the_eligibility_date_and_refuses_the_blank() -> None:
    client, cycles = make_client(
        [stored_cycle(2026, datetime.datetime(2027, 1, 1, 10, 0, tzinfo=UTC))]
    )

    response = client.put(
        "/api/cycle-settings",
        json=dict(VALID_SETTINGS, employeeEligibilityDate="2026-06-30"),
        headers=ADMIN,
    )
    assert response.status_code == 200
    assert response.json()["employeeEligibilityDate"] == "2026-06-30"
    assert cycles.cycles[0].employee_eligibility_date == datetime.date(2026, 6, 30)

    # Required: a blank member is an unmade decision, not a restriction lift.
    blank_response = client.put(
        "/api/cycle-settings", json=dict(VALID_SETTINGS, employeeEligibilityDate=""),
        headers=ADMIN,
    )
    assert blank_response.status_code == 422
    assert cycles.cycles[0].employee_eligibility_date == datetime.date(2026, 6, 30)


def test_put_updates_the_existing_year_in_place() -> None:
    client, cycles = make_client([stored_cycle(2026, datetime.datetime(2027, 1, 1, 10, 0, tzinfo=UTC))])

    response = client.put("/api/cycle-settings", json=VALID_SETTINGS, headers=ADMIN)

    assert response.status_code == 200
    assert len(cycles.cycles) == 1
    assert cycles.cycles[0].submission_deadline == datetime.datetime(2027, 1, 15, 10, 0, tzinfo=UTC)


def test_put_creates_a_cycle_for_a_year_that_does_not_exist() -> None:
    client, cycles = make_client([])

    response = client.put("/api/cycle-settings", json=VALID_SETTINGS, headers=ADMIN)

    assert response.status_code == 200
    assert len(cycles.cycles) == 1
    assert cycles.cycles[0].review_year == 2026
    # The published year is what every employee-facing read reports back.
    assert response.json()["reviewYear"] == 2026


def test_put_rejects_the_deadline_after_the_manager_window_opens() -> None:
    late_deadline = dict(
        VALID_SETTINGS, submissionDeadline="2027-01-20T10:00:00+00:00"
    )
    client, cycles = make_client([stored_cycle(2026, datetime.datetime(2027, 1, 1, 10, 0, tzinfo=UTC))])

    response = client.put("/api/cycle-settings", json=late_deadline, headers=ADMIN)

    assert response.status_code == 400
    assert response.json()["code"] == "date_order_error"
    assert "manager review start" in response.json()["detail"]
    # Nothing half-written: the stored row keeps its original deadline.
    assert cycles.cycles[0].submission_deadline == datetime.datetime(2027, 1, 1, 10, 0, tzinfo=UTC)


def test_get_serves_the_goal_submission_deadline() -> None:
    client, _ = make_client([stored_cycle(2026, datetime.datetime(2027, 1, 15, 10, 0, tzinfo=UTC))])

    response = client.get("/api/cycle-settings", headers=ADMIN)

    assert response.json()["goalSubmissionDeadline"] == "2027-01-25"


def test_put_rejects_the_goal_deadline_after_the_manager_window_ends() -> None:
    late_goal = dict(VALID_SETTINGS, goalSubmissionDeadline="2027-02-16")
    client, cycles = make_client([stored_cycle(2026, datetime.datetime(2027, 1, 1, 10, 0, tzinfo=UTC))])

    response = client.put("/api/cycle-settings", json=late_goal, headers=ADMIN)

    assert response.status_code == 400
    assert response.json()["code"] == "date_order_error"
    assert "goal submission deadline" in response.json()["detail"]
    assert cycles.cycles[0].goal_submission_deadline == datetime.date(2027, 1, 1) + datetime.timedelta(days=10)


def test_put_rejects_the_goal_deadline_before_the_submission_deadline() -> None:
    early_goal = dict(VALID_SETTINGS, goalSubmissionDeadline="2027-01-14")
    client, cycles = make_client([stored_cycle(2026, datetime.datetime(2027, 1, 1, 10, 0, tzinfo=UTC))])

    response = client.put("/api/cycle-settings", json=early_goal, headers=ADMIN)

    assert response.status_code == 400
    assert response.json()["code"] == "date_order_error"
    assert "on or after the submission deadline" in response.json()["detail"]


def test_put_requires_a_deadline_with_an_offset() -> None:
    naive = dict(VALID_SETTINGS, submissionDeadline="2027-01-15T10:00:00")
    client, _ = make_client([])

    response = client.put("/api/cycle-settings", json=naive, headers=ADMIN)

    assert response.status_code == 422


def test_read_is_open_but_the_save_stays_admin_only() -> None:
    client, _ = make_client([stored_cycle(2026, datetime.datetime(2027, 1, 15, 10, 0, tzinfo=UTC))])

    get_response = client.get("/api/cycle-settings", headers=EMPLOYEE)
    put_response = client.put(
        "/api/cycle-settings", json=VALID_SETTINGS, headers=EMPLOYEE
    )

    assert get_response.status_code == 200
    assert get_response.json()["managerReviewEnd"] == "2027-02-14"
    assert put_response.status_code == 403
    assert put_response.json()["code"] == "admin_required"


def test_put_refuses_a_plain_admin_while_the_get_stays_open() -> None:
    """The follow-up rule: the settings are everyone's to read, the master's
    to change. A plain DB admin (an admin_accounts row, not the env master
    list) reads the cycle and is refused the PUT with the master gate's own
    word — while every pre-existing PUT test above still rides the
    master-listed ADMIN identity through unchanged."""
    client, _ = make_client(
        [stored_cycle(2026, datetime.datetime(2027, 1, 15, 10, 0, tzinfo=UTC))]
    )
    plain = "plain.admin@emids.com"

    class _OneAdminAccount:
        async def is_active_admin(self, email: str) -> bool:
            return email == plain

        async def get_by_email(self, email: str) -> AdminAccount | None:
            if email != plain:
                return None
            return AdminAccount(
                email=email,
                display_name=None,
                status=STATUS_ACTIVE,
                access_level="full",
                business_unit=None,
                created_by_email="boss@emids.com",
            )

    client.app.dependency_overrides[get_admin_account_repository] = (
        lambda: _OneAdminAccount()
    )

    headers = {"X-Stub-User": plain}
    get_response = client.get("/api/cycle-settings", headers=headers)
    put_response = client.put(
        "/api/cycle-settings", json=VALID_SETTINGS, headers=headers
    )

    assert get_response.status_code == 200
    assert put_response.status_code == 403
    assert put_response.json()["code"] == "master_admin_required"
