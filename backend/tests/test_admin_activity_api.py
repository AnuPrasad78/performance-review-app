"""The activity ledger: master-only reads, the CSV download, and the weave
points that write it.

Repository stubbed throughout — these tests pin the wire contract (master
gate, camelCase entries, newest-first window, filter totals, the two 404
shapes of the download, exact-byte disposition) and prove the weave points
record real facts from their use cases. The strict-pairing rule (a failed
ledger write fails the request, action and row together) is pinned by the
un-stubbed PUT at the bottom.
"""

import datetime

from fastapi.testclient import TestClient

from app.core.config import Settings, get_settings
from app.main import create_app
from app.models.admin_account import STATUS_ACTIVE, AdminAccount
from app.models.admin_activity import AdminActivity
from app.models.employee import Employee
from app.repositories.admin_account_repository import get_admin_account_repository
from app.repositories.admin_activity_repository import get_admin_activity_repository
from app.repositories.employee_repository import get_employee_repository
from app.repositories.review_cycle_repository import get_review_cycle_repository
from app.schemas.employee import ROSTER_ATTRIBUTES
from tests.test_cycle_settings import VALID_SETTINGS, MutableCycleRepository, stored_cycle
from tests.test_roster_import import make_client as make_roster_client
from tests.test_roster_import import upload, valid_roster_text

UTC = datetime.UTC

MASTER = "boss@emids.com"
ADMIN = "team.admin@emids.com"
EMPLOYEE = "asha_menon@emids.com"

MASTER_HEADERS = {"X-Stub-User": MASTER}
ADMIN_HEADERS = {"X-Stub-User": ADMIN}
EMPLOYEE_HEADERS = {"X-Stub-User": EMPLOYEE}


def entry(
    log_id: int,
    action: str = "nudge_sent",
    actor_email: str = ADMIN,
    created_at: datetime.datetime | None = None,
    csv: bytes | None = None,
    csv_filename: str | None = None,
) -> AdminActivity:
    return AdminActivity(
        log_id=log_id,
        actor_email=actor_email,
        actor_role="admin",
        action=action,
        detail={"sent": log_id},
        csv_filename=csv_filename,
        csv_content=csv,
        created_at=created_at or datetime.datetime(2026, 12, 11, 10, 0, tzinfo=UTC),
    )


class _CapturingActivityRepository:
    """Serves the rows it was given; remembers every record() and list read."""

    def __init__(self, rows: list[AdminActivity] | None = None) -> None:
        self.rows = list(rows or [])
        self.recorded: list[dict] = []
        self.list_calls: list[dict] = []

    async def list_entries(
        self,
        *,
        limit: int,
        offset: int,
        action: str | None = None,
        actor: str | None = None,
        since: object | None = None,
    ) -> tuple[list[AdminActivity], int]:
        self.list_calls.append(
            {"action": action, "actor": actor, "since": since, "limit": limit, "offset": offset}
        )
        # The same normalization the real repository applies, mirrored here:
        # the actor filter is case-insensitive (roster emails are not).
        normalized_actor = None if actor is None else actor.strip().lower()
        matching = [
            row
            for row in self.rows
            if (action is None or row.action == action)
            and (normalized_actor is None or row.actor_email == normalized_actor)
        ]
        matching.sort(
            key=lambda row: (
                row.created_at or datetime.datetime.min.replace(tzinfo=UTC),
                row.log_id,
            ),
            reverse=True,
        )
        return matching[offset : offset + limit], len(matching)

    async def get(self, log_id: int) -> AdminActivity | None:
        return next((row for row in self.rows if row.log_id == log_id), None)

    async def record(
        self,
        actor_email: str,
        actor_role: str,
        action: str,
        detail: dict | None = None,
        csv_filename: str | None = None,
        csv_content: bytes | None = None,
    ) -> None:
        self.recorded.append(
            {
                "actor_email": actor_email,
                "actor_role": actor_role,
                "action": action,
                "detail": detail,
                "csv_filename": csv_filename,
                "csv_content": csv_content,
            }
        )


class _StubAdminAccounts:
    def __init__(self, rows: list[AdminAccount]) -> None:
        self._lower = {row.email.lower(): row for row in rows}

    async def is_active_admin(self, email: str) -> bool:
        row = self._lower.get(email.strip().lower())
        return row is not None and row.status == STATUS_ACTIVE


def roster_employee(employee_id: str, email: str, name: str) -> Employee:
    employee = Employee(employee_id=employee_id)
    for _schema_field, column in ROSTER_ATTRIBUTES:
        setattr(employee, column, "" if column != "email" else email)
    employee.employee_name = name
    return employee


def make_client(
    activity: _CapturingActivityRepository | None = None,
    accounts: list[AdminAccount] | None = None,
    roster: list[Employee] | None = None,
    raise_server: bool = True,
) -> TestClient:
    settings = Settings(
        database_url="postgresql+asyncpg://ignored:ignored@localhost:5432/ignored",
        stub_admin_emails=[MASTER],
    )
    app = create_app(settings)
    app.dependency_overrides[get_settings] = lambda: settings

    class _StubRosterRepository:
        def __init__(self, rows: list[Employee]) -> None:
            self._lower = {one.email.lower(): one for one in rows}

        async def get_by_email(self, email: str) -> Employee | None:
            return self._lower.get(email.strip().lower())

    app.dependency_overrides[get_employee_repository] = lambda: _StubRosterRepository(
        roster if roster is not None else [roster_employee("EMP-V001", EMPLOYEE, "Asha Menon")]
    )
    # The mutable stub carries current/find_by_year/add, so both the GET and
    # the PUT of cycle-settings run against it.
    app.dependency_overrides[get_review_cycle_repository] = lambda: MutableCycleRepository(
        [stored_cycle(2026, datetime.datetime(2027, 1, 15, 10, 0, tzinfo=UTC))]
    )
    app.dependency_overrides[get_admin_account_repository] = lambda: _StubAdminAccounts(
        accounts or []
    )
    if activity is not None:
        app.dependency_overrides[get_admin_activity_repository] = lambda: activity
    # raise_server=False: the default client re-raises unhandled server
    # exceptions instead of returning them, so the strict-pairing test's 500
    # envelope is only observable through a client that lets the app's
    # exception middleware answer.
    return TestClient(app, raise_server_exceptions=raise_server)


# --- the master-only gate ----------------------------------------------------


def test_master_reads_the_ledger() -> None:
    activity = _CapturingActivityRepository([entry(1), entry(2)])
    client = make_client(activity=activity)

    response = client.get("/api/admin-activity", headers=MASTER_HEADERS)

    assert response.status_code == 200
    payload = response.json()
    assert payload["total"] == 2
    assert [one["logId"] for one in payload["entries"]] == [2, 1]
    first = payload["entries"][0]
    assert first["actorEmail"] == ADMIN
    assert first["actorRole"] == "admin"
    assert first["action"] == "nudge_sent"
    assert first["csvAvailable"] is False


def test_plain_admin_is_refused_the_ledger() -> None:
    # The DB admin persona passes every console gate but not this one: the
    # ledger is the masters' oversight of the admins.
    activity = _CapturingActivityRepository()
    accounts = [AdminAccount(email=ADMIN, status="ACTIVE", created_by_email=MASTER)]
    client = make_client(activity=activity, accounts=accounts)

    response = client.get("/api/admin-activity", headers=ADMIN_HEADERS)

    assert response.status_code == 403
    assert response.json()["code"] == "master_admin_required"


def test_employee_is_refused_the_ledger() -> None:
    # A rostered employee resolves through the roster, then falls at the
    # console gate (a step before the master gate).
    client = make_client(activity=_CapturingActivityRepository())

    response = client.get("/api/admin-activity", headers=EMPLOYEE_HEADERS)

    assert response.status_code == 403
    assert response.json()["code"] == "admin_required"


# --- the list window and its filters -----------------------------------------


def test_action_filter_narrows_and_reports_its_own_total() -> None:
    activity = _CapturingActivityRepository(
        [
            entry(1, action="nudge_sent"),
            entry(2, action="roster_csv_analyzed", actor_email=MASTER),
        ]
    )
    client = make_client(activity=activity)

    response = client.get(
        "/api/admin-activity?action=roster_csv_analyzed", headers=MASTER_HEADERS
    )

    assert response.status_code == 200
    payload = response.json()
    assert payload["total"] == 1
    assert [one["action"] for one in payload["entries"]] == ["roster_csv_analyzed"]


def test_actor_filter_ignores_case() -> None:
    activity = _CapturingActivityRepository([entry(1), entry(2, actor_email=MASTER)])
    client = make_client(activity=activity)

    response = client.get(
        "/api/admin-activity?actor=BOSS@emids.com", headers=MASTER_HEADERS
    )

    assert response.status_code == 200
    assert response.json()["total"] == 1


def test_when_filter_rides_the_wire_as_an_instant() -> None:
    activity = _CapturingActivityRepository([entry(1)])
    client = make_client(activity=activity)

    response = client.get(
        # The 'Z' instant form: a raw '+' in a query string decodes as a
        # space (the browser's URLSearchParams encodes it as %2B for us).
        "/api/admin-activity?since=2026-12-10T00:00:00Z", headers=MASTER_HEADERS
    )

    assert response.status_code == 200
    # The When filter reaches the repository as a parsed UTC instant.
    assert activity.list_calls[-1]["since"] == datetime.datetime(
        2026, 12, 10, 0, 0, tzinfo=UTC
    )


# --- the CSV download ---------------------------------------------------------


def test_csv_download_serves_the_exact_bytes_and_name() -> None:
    stored = b"Employee Name,Email\nAsha Menon,asha_menon@emids.com\n"
    activity = _CapturingActivityRepository(
        [entry(7, action="roster_csv_analyzed", csv=stored, csv_filename="roster.csv")]
    )
    client = make_client(activity=activity)

    response = client.get("/api/admin-activity/7/csv", headers=MASTER_HEADERS)

    assert response.status_code == 200
    assert response.content == stored
    assert "text/csv" in response.headers["content-type"]
    assert 'filename="roster.csv"' in response.headers["content-disposition"]


def test_csv_filename_is_header_safe() -> None:
    activity = _CapturingActivityRepository(
        [entry(8, action="roster_csv_analyzed", csv=b"a,b", csv_filename='ro ster".csv')]
    )
    client = make_client(activity=activity)

    response = client.get("/api/admin-activity/8/csv", headers=MASTER_HEADERS)

    assert response.status_code == 200
    disposition = response.headers["content-disposition"]
    # The only quotes are the delimiters the route itself adds; the stored
    # name's own quote character was stripped, not escaped around.
    assert disposition.partition("filename=")[2] == '"ro ster.csv"'


def test_download_of_an_entry_without_content_is_csv_absent() -> None:
    activity = _CapturingActivityRepository([entry(1, action="nudge_sent")])
    client = make_client(activity=activity)

    response = client.get("/api/admin-activity/1/csv", headers=MASTER_HEADERS)

    assert response.status_code == 404
    assert response.json()["code"] == "csv_absent"


def test_download_of_an_unknown_entry_is_entry_missing() -> None:
    client = make_client(activity=_CapturingActivityRepository())

    response = client.get("/api/admin-activity/99/csv", headers=MASTER_HEADERS)

    assert response.status_code == 404
    assert response.json()["code"] == "entry_missing"


# --- the weave points ----------------------------------------------------------


def test_cycle_settings_save_records_the_year() -> None:
    activity = _CapturingActivityRepository()
    client = make_client(activity=activity)

    response = client.put("/api/cycle-settings", json=VALID_SETTINGS, headers=MASTER_HEADERS)

    assert response.status_code == 200
    assert len(activity.recorded) == 1
    row = activity.recorded[0]
    assert row["actor_email"] == MASTER
    assert row["actor_role"] == "master_admin"
    assert row["action"] == "cycle_settings_updated"
    assert row["detail"] == {"reviewYear": 2026}
    assert row["csv_filename"] is None and row["csv_content"] is None


def test_roster_upload_records_the_exact_file() -> None:
    activity = _CapturingActivityRepository()
    client = make_roster_client()  # hr.admin@emids.com sits in the master list
    client.app.dependency_overrides[get_admin_activity_repository] = lambda: activity

    response = upload(client, valid_roster_text())

    assert response.status_code == 200
    assert len(activity.recorded) == 1
    row = activity.recorded[0]
    assert row["action"] == "roster_csv_analyzed"
    assert row["csv_filename"] == "roster.csv"
    assert row["csv_content"] == valid_roster_text().encode("utf-8")
    assert row["detail"]["imported"] == 8
    assert row["detail"]["duplicatesSkipped"] == 0
    assert row["detail"]["conflicts"] == 0


def test_an_unstubbed_ledger_fails_the_request_loudly() -> None:
    # Strict pairing (services/admin_activity docstring): the ledger write
    # runs in the request's transaction, so a failed write fails the request
    # — action and row roll back together. The un-stubbed repository hits
    # the fake database URL; the PUT answers the generic 500 envelope.
    client = make_client(raise_server=False)

    response = client.put("/api/cycle-settings", json=VALID_SETTINGS, headers=MASTER_HEADERS)

    assert response.status_code == 500
    assert response.json()["code"] == "internal_error"
