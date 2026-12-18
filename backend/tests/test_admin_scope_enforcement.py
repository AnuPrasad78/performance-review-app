"""The BU scope's enforcement (pr_0023, Module E2): every surface the
scoped admin touches narrows to their business unit, or refuses with the
one 403 word.

Three enforcement shapes, all pinned here:
- composed reads (list, export, board, its exports, facets): the scope
  rides INSIDE the composed query (the router writes it into
  query.business_unit), so the stubs capture the query and prove both the
  narrowing and the untouched unscoped shape;
- per-employee reads/writes and the CSV row filters: the token-rule guard
  and the set-aside counts;
- the reminders: out-of-scope recipients are skips, an out-of-scope
  schedule is a 403, and the Notified tab hides what the scope excludes.
"""

import datetime
from pathlib import Path
from typing import Any

from fastapi.testclient import TestClient
from sqlalchemy.exc import IntegrityError

import app.services.mail as mail
from app.core.auth import EmployeeScope, employee_in_scope, employee_matches_scope
from app.core.config import Settings, get_settings
from app.main import create_app
from app.models.admin_account import STATUS_ACTIVE, AdminAccount
from app.models.document import SupportingDocument
from app.models.evaluation import Evaluation
from app.models.reminder_receipt import ReminderReceipt
from app.models.scheduled_reminder import ScheduledReminder
from app.repositories.admin_account_repository import get_admin_account_repository
from app.repositories.admin_activity_repository import get_admin_activity_repository
from app.repositories.document_repository import get_document_repository
from app.repositories.employee_repository import (
    RosterFacetColumns,
    RosterYearPage,
    get_employee_repository,
)
from app.repositories.evaluation_repository import get_evaluation_repository
from app.repositories.reminder_receipt_repository import get_reminder_receipt_repository
from app.repositories.review_cycle_repository import get_review_cycle_repository
from app.repositories.scheduled_reminder_repository import get_scheduled_reminder_repository
from app.schemas.employee import RosterApplyPayload
from app.services.notify import dispatch_due_reminders
from app.services.roster_import import parse_roster_csv
from tests.evaluation_fixtures import CYCLE, FUTURE_MOMENT, roster_employee

UTC = datetime.UTC

_UNSET = object()

MASTER = "boss@emids.com"
ADMIN = "team.admin@emids.com"
SCOPE = EmployeeScope(business_unit="Claims")

MASTER_HEADERS = {"X-Stub-User": MASTER}
ADMIN_HEADERS = {"X-Stub-User": ADMIN}

FIXTURES = Path(__file__).resolve().parent / "fixtures"


def world() -> list[Any]:
    """Asha answers as a ", "-joined token (the exact case the whole-cell
    equality would miss), Kiran carries the word as her whole cell, Raj is
    out of scope entirely. The fixture's emails use the underscore
    convention (asha_menon@emids.com), so the export tests assert that
    spelling."""
    asha = roster_employee("EMP-V001", "Asha Menon")
    asha.business_unit = "Healthcare, Claims"
    kiran = roster_employee("EMP-V002", "Kiran Shetty")
    kiran.business_unit = "Claims"
    raj = roster_employee("EMP-V003", "Raj Patel")
    raj.business_unit = "Payer Digital"
    return [asha, kiran, raj]


def account(
    admin_account_id: int,
    email: str,
    scope: EmployeeScope | None = None,
) -> AdminAccount:
    return AdminAccount(
        admin_account_id=admin_account_id,
        email=email,
        display_name=None,
        status=STATUS_ACTIVE,
        access_level="full",
        can_download_reviews=True,
        business_unit=scope.business_unit if scope else None,
        business_partner=scope.business_partner if scope else None,
        delivery_head=scope.delivery_head if scope else None,
        created_by_email=MASTER,
        created_at=datetime.datetime(2026, 12, 14, 9, 0, tzinfo=UTC),
    )


class _Accounts:
    def __init__(self, rows: list[AdminAccount]) -> None:
        self.rows = list(rows)

    async def is_active_admin(self, email: str) -> bool:
        return any(
            one.email == email.strip().lower() and one.status == STATUS_ACTIVE
            for one in self.rows
        )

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


class _Cycles:
    async def current(self) -> Any:
        return CYCLE


class _Rosters:
    """The roster reads with the scope narrowing mirrored, plus the writes
    the patch and apply services own. `last_query` captures the composed
    query each read received — the scope-inside-the-query proof."""

    def __init__(self, rows: list[Any]) -> None:
        self.rows = list(rows)
        self.last_query: Any = None
        self.last_facet_scope: object = _UNSET
        self.inserted: list[Any] = []
        self.updated_pairs: list[tuple[str, Any]] = []

    def _narrow(self, query: Any) -> list[Any]:
        # The stub narrows by the composed query's own filter fields — the
        # exact shape the router hands over, scope written in or not.
        scope = EmployeeScope(
            business_unit=query.business_unit or None,
            business_partner=query.business_partner or None,
            delivery_head=query.delivery_head or None,
        )
        if scope.is_unscoped:
            return list(self.rows)
        return [one for one in self.rows if employee_in_scope(one, scope)]

    async def get(self, employee_id: str) -> Any:
        return next(
            (one for one in self.rows if one.employee_id == employee_id), None
        )

    async def get_by_email(self, email: str) -> Any:
        low = email.strip().lower()
        return next((one for one in self.rows if one.email.lower() == low), None)

    async def get_many(self, employee_ids: list[str]) -> dict[str, Any]:
        return {
            one.employee_id: one
            for one in self.rows
            if one.employee_id in employee_ids
        }

    async def get_many_by_email(self, emails: list[str]) -> dict[str, Any]:
        wanted = {email.strip().lower() for email in emails}
        return {
            one.email.lower(): one
            for one in self.rows
            if one.email.lower() in wanted
        }

    async def paged(
        self,
        query: Any,
        page: int,
        page_size: int,
        *,
        review_year: int | None = None,
        statuses: Any = None,
    ) -> tuple[list[Any], int]:
        self.last_query = query
        rows = self._narrow(query)
        start = (page - 1) * page_size
        return rows[start : start + page_size], len(rows)

    async def matching(
        self, query: Any, *, review_year: int | None = None, statuses: Any = None
    ) -> list[Any]:
        self.last_query = query
        return self._narrow(query)

    async def count_matching(
        self, query: Any, *, review_year: int | None = None, statuses: Any = None
    ) -> int:
        self.last_query = query
        return len(self._narrow(query))

    async def roster_year_matching(
        self, review_year: int, query: Any, statuses: Any = None
    ) -> list[tuple[Any, Any]]:
        self.last_query = query
        return [(one, None) for one in self._narrow(query)]

    async def roster_year_page(
        self, review_year: int, query: Any, statuses: Any, page: int, page_size: int
    ) -> RosterYearPage:
        self.last_query = query
        rows = self._narrow(query)
        return RosterYearPage(
            rows=[(one, None) for one in rows],
            total=len(rows),
            status_counts={"not_started": len(rows)},
        )

    async def facet_values(self, scope: EmployeeScope | None = None) -> RosterFacetColumns:
        self.last_facet_scope = scope
        return RosterFacetColumns(*([] for _ in range(11)))

    async def update_employee(
        self, employee: Any, values: dict, employee_id_to: str | None = None
    ) -> Any:
        for column, value in values.items():
            setattr(employee, column, value)
        if employee_id_to:
            employee.employee_id = employee_id_to
        # The single-row edit's write record — the patch test reads it.
        self.updated_pairs.append((employee.employee_id, employee))
        return employee

    async def insert_many(self, employees: list[Any]) -> None:
        self.inserted.extend(employees)

    async def update_many(self, updates: list[tuple[str, Any]]) -> set[str]:
        self.updated_pairs.extend(updates)
        return {employee_id for employee_id, _one in updates}


class _Evaluations:
    def __init__(self, by_employee: dict[str, Evaluation] | None = None) -> None:
        self.by_employee = by_employee or {}
        self.by_id: dict[int, Evaluation] = {}
        self.synced: list[list[str]] = []

    async def get(self, evaluation_id: int) -> Evaluation | None:
        return self.by_id.get(evaluation_id)

    async def get_for_employee(self, employee_id: str, review_year: int) -> Any:
        return self.by_employee.get(employee_id)

    async def get_many_for_year(
        self, employee_ids: list[str], review_year: int
    ) -> dict[str, Evaluation]:
        return {
            one: self.by_employee[one]
            for one in employee_ids
            if one in self.by_employee
        }

    async def add(self, evaluation: Evaluation) -> None:
        return None

    async def sync_emails(self, employee_ids: list[str]) -> None:
        self.synced.append(list(employee_ids))


class _Documents:
    def __init__(self, documents: list[SupportingDocument]) -> None:
        self.documents = {one.document_id: one for one in documents}

    async def get_by_id(self, document_id: int) -> Any:
        return self.documents.get(document_id)

    async def get_for_evaluation(self, evaluation_id: int, document_id: int) -> Any:
        return None

    async def list_for_evaluation(self, evaluation_id: int) -> list[Any]:
        return []

    async def load_data(self, document: Any) -> bytes:
        return document.file_data

    async def add(self, document: Any) -> None:
        return None

    async def delete(self, document: Any) -> None:
        return None


class _Receipts:
    def __init__(self) -> None:
        self.rows: list[ReminderReceipt] = []

    async def latest(self, limit: int) -> list[ReminderReceipt]:
        return self.rows[:limit]

    async def add_many(self, rows: list[ReminderReceipt]) -> None:
        self.rows.extend(rows)


class _Scheduled:
    def __init__(self) -> None:
        self.rows: list[ScheduledReminder] = []
        self.due_rows: list[ScheduledReminder] = []

    async def add(self, reminder: ScheduledReminder) -> ScheduledReminder:
        reminder.id = len(self.rows) + 1
        self.rows.append(reminder)
        return reminder

    async def list_pending(self) -> list[ScheduledReminder]:
        return [one for one in self.rows if one.status == "PENDING"]

    async def cancel(self, reminder_id: int) -> Any:
        for one in self.rows:
            if one.id == reminder_id and one.status == "PENDING":
                one.status = "CANCELLED"
                return one
        return None

    async def due(self, now: Any, limit: int) -> list[ScheduledReminder]:
        return self.due_rows

    async def mark_status(
        self, reminder_id: int, status: str, sent_summary: Any = None
    ) -> None:
        return None


class _Activity:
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
        self.recorded.append(
            {"actor_email": actor_email, "action": action, "detail": detail}
        )


class World:
    """Everything one test may want to read back after a request."""

    def __init__(
        self,
        client: TestClient,
        rosters: _Rosters,
        evaluations: _Evaluations,
        activity: _Activity,
        receipts: _Receipts,
        scheduled: _Scheduled,
    ) -> None:
        self.client = client
        self.rosters = rosters
        self.evaluations = evaluations
        self.activity = activity
        self.receipts = receipts
        self.scheduled = scheduled


def make_client(
    scope: EmployeeScope | None = SCOPE,
    roster: list[Any] | None = None,
    evaluations: _Evaluations | None = None,
    documents: list[SupportingDocument] | None = None,
) -> World:
    settings = Settings(
        database_url="postgresql+asyncpg://ignored:ignored@localhost:5432/ignored",
        stub_admin_emails=[MASTER],
        # The mail layer skips sends without a configured sender — the nudge
        # test asserts a real send, so give it the shared fixture's sender.
        mail_sender_address="no-reply@emids.com",
    )
    app = create_app(settings)
    app.dependency_overrides[get_settings] = lambda: settings
    rosters = _Rosters(world() if roster is None else roster)
    app.dependency_overrides[get_employee_repository] = lambda: rosters
    app.dependency_overrides[get_review_cycle_repository] = lambda: _Cycles()
    evals = evaluations if evaluations is not None else _Evaluations()
    app.dependency_overrides[get_evaluation_repository] = lambda: evals
    app.dependency_overrides[get_document_repository] = lambda: _Documents(
        documents or []
    )
    scheduled = _Scheduled()
    app.dependency_overrides[get_scheduled_reminder_repository] = lambda: scheduled
    receipts = _Receipts()
    app.dependency_overrides[get_reminder_receipt_repository] = lambda: receipts
    app.dependency_overrides[get_admin_account_repository] = lambda: _Accounts(
        [account(1, ADMIN, scope)]
    )
    activity = _Activity()
    app.dependency_overrides[get_admin_activity_repository] = lambda: activity
    return World(TestClient(app), rosters, evals, activity, receipts, scheduled)


class SendRecorder:
    """Stubs the mail module's two network seams and records every payload
    _send_sync was asked to deliver (the shared test pattern)."""

    def __init__(self) -> None:
        self.payloads: list[dict] = []
        self._originals = ()

    def __enter__(self) -> "SendRecorder":
        self._originals = (mail._acquire_token, mail._send_sync)

        async def token(settings: object) -> str:
            return "test-token"

        mail._acquire_token = token
        mail._send_sync = lambda url, headers, payload: self.payloads.append(payload)
        return self

    def __exit__(self, *exc: object) -> None:
        mail._acquire_token, mail._send_sync = self._originals


# --- the token rule itself ------------------------------------------------------


def test_employee_matches_scope_mirrors_the_sql_token_rule() -> None:
    assert employee_matches_scope("Claims", "Claims")  # whole cell
    assert employee_matches_scope("Healthcare, Claims", "Claims")  # one token
    assert not employee_matches_scope("Healthcare", "Claims")
    assert not employee_matches_scope("Claims Alliance", "Claims")  # not a prefix
    assert not employee_matches_scope(None, "Claims")


# --- the composed reads carry the scope inside the query -------------------------


def test_roster_list_narrows_to_the_scope() -> None:
    w = make_client()

    response = w.client.get("/api/employees", headers=ADMIN_HEADERS)

    assert response.status_code == 200
    body = response.json()
    assert w.rosters.last_query.business_unit == SCOPE.business_unit
    assert [one["employeeId"] for one in body["employees"]] == ["EMP-V001", "EMP-V002"]
    assert body["total"] == 2


def test_an_unscoped_admins_query_is_letter_identical() -> None:
    w = make_client(scope=None)

    response = w.client.get("/api/employees", headers=ADMIN_HEADERS)

    assert response.status_code == 200
    assert w.rosters.last_query.business_unit == ""  # untouched by the replace
    assert response.json()["total"] == 3


def test_roster_export_narrows_to_the_scope() -> None:
    w = make_client()

    response = w.client.get("/api/employees/export", headers=ADMIN_HEADERS)

    assert response.status_code == 200
    text = response.text
    assert "asha_menon@emids.com" in text
    assert "kiran_shetty@emids.com" in text
    assert "raj_patel@emids.com" not in text


def test_facets_resolve_the_scope_word() -> None:
    w = make_client()

    response = w.client.get("/api/employees/facets", headers=ADMIN_HEADERS)

    assert response.status_code == 200
    assert w.rosters.last_facet_scope == SCOPE


def test_board_list_narrows_to_the_scope() -> None:
    w = make_client()

    response = w.client.get("/api/evaluations", headers=ADMIN_HEADERS)

    assert response.status_code == 200
    assert w.rosters.last_query.business_unit == SCOPE.business_unit
    assert response.json()["total"] == 2


def test_board_csv_export_narrows_to_the_scope() -> None:
    w = make_client()

    response = w.client.get("/api/evaluations/export/status", headers=ADMIN_HEADERS)

    assert response.status_code == 200
    text = response.text
    assert "asha_menon@emids.com" in text
    assert "raj_patel@emids.com" not in text


def test_reminder_recipients_narrow_to_the_scope() -> None:
    w = make_client()

    response = w.client.get(
        "/api/evaluations/reminder-recipients", headers=ADMIN_HEADERS
    )

    assert response.status_code == 200
    assert w.rosters.last_query.business_unit == SCOPE.business_unit
    assert response.json() == {"employeeIds": ["EMP-V001", "EMP-V002"]}


def test_completed_count_narrows_to_the_scope() -> None:
    w = make_client()

    response = w.client.get("/api/evaluations/export/count", headers=ADMIN_HEADERS)

    assert response.status_code == 200
    assert w.rosters.last_query.business_unit == SCOPE.business_unit
    assert response.json()["completedCount"] == 2


# --- the per-employee guard -------------------------------------------------------


def test_patch_refuses_an_out_of_scope_employee() -> None:
    w = make_client()

    response = w.client.patch(
        "/api/employees/EMP-V003",
        json={"status": "Inactive"},
        headers=ADMIN_HEADERS,
    )

    assert response.status_code == 403
    assert response.json()["code"] == "employee_out_of_scope"
    assert w.rosters.updated_pairs == []
    assert w.activity.recorded == []


def test_patch_writes_an_in_scope_employee() -> None:
    w = make_client()

    response = w.client.patch(
        "/api/employees/EMP-V001",
        json={"status": "Inactive"},
        headers=ADMIN_HEADERS,
    )

    assert response.status_code == 200
    assert len(w.rosters.updated_pairs) == 1


def test_form_status_probe_refuses_an_out_of_scope_employee() -> None:
    w = make_client()

    response = w.client.get("/api/evaluations/EMP-V003/status", headers=ADMIN_HEADERS)

    assert response.status_code == 403
    assert response.json()["code"] == "employee_out_of_scope"


def test_review_document_read_refuses_an_out_of_scope_employee() -> None:
    w = make_client()

    response = w.client.get("/api/evaluations/EMP-V003", headers=ADMIN_HEADERS)

    assert response.status_code == 403
    assert response.json()["code"] == "employee_out_of_scope"


def test_document_download_refuses_an_out_of_scope_employee() -> None:
    evaluations = _Evaluations()
    evaluations.by_id[11] = Evaluation(
        employee_id="EMP-V003",
        review_year=2026,
        email="raj_patel@emids.com",
        status="SELF_EVALUATION_IN_PROGRESS",
        cycle_id=1,
    )
    document = SupportingDocument(
        evaluation_id=11,
        file_name="note.pdf",
        content_type="application/pdf",
        size_bytes=8,
        file_data=b"12345678",
    )
    document.document_id = 5
    w = make_client(evaluations=evaluations, documents=[document])

    response = w.client.get(
        "/api/evaluations/EMP-V003/documents/5/content", headers=ADMIN_HEADERS
    )

    assert response.status_code == 403
    assert response.json()["code"] == "employee_out_of_scope"


# --- the CSV filters ----------------------------------------------------------------


def valid_roster_text() -> str:
    return (FIXTURES / "roster_valid.csv").read_text(encoding="utf-8")


def test_analyze_sets_out_of_scope_rows_aside() -> None:
    # The fixture carries four Payer Digital rows among eight; a scoped
    # analyze reports only those four as importable and names the set-aside.
    w = make_client(scope=EmployeeScope(business_unit="Payer Digital"))

    response = w.client.post(
        "/api/employees/import",
        files={"file": ("roster.csv", valid_roster_text().encode("utf-8"), "text/csv")},
        headers=ADMIN_HEADERS,
    )

    assert response.status_code == 200
    body = response.json()
    assert body["importedCount"] == 4
    assert body["outOfScopeCount"] == 4
    assert {one["businessUnit"] for one in body["employees"]} == {"Payer Digital"}
    assert w.activity.recorded[0]["detail"]["outOfScope"] == 4


def test_apply_writes_only_the_scope_rows() -> None:
    parsed = parse_roster_csv(valid_roster_text().encode("utf-8-sig")).rows
    payload = RosterApplyPayload(inserts=[parsed[0], parsed[2]], updates=[])
    w = make_client(scope=EmployeeScope(business_unit="Payer Digital"))

    response = w.client.post(
        "/api/employees/import/apply",
        json=payload.model_dump(mode="json", by_alias=True),
        headers=ADMIN_HEADERS,
    )

    assert response.status_code == 200
    body = response.json()
    assert body["importedCount"] == 1  # V001 rides; V003 is set aside
    assert body["outOfScopeCount"] == 1
    assert [one.business_unit for one in w.rosters.inserted] == ["Payer Digital"]
    assert w.activity.recorded[0]["detail"]["outOfScope"] == 1


# --- the reminders --------------------------------------------------------------------


def test_nudge_skips_out_of_scope_recipients() -> None:
    w = make_client()

    with SendRecorder() as recorder:
        response = w.client.post(
            "/api/notifications/self-eval-reminders",
            json={"employeeIds": ["EMP-V001", "EMP-V003"]},
            headers=ADMIN_HEADERS,
        )

    assert response.status_code == 200
    body = response.json()
    assert body["sentCount"] == 1
    assert [(skip["employeeId"], skip["reason"]) for skip in body["skipped"]] == [
        ("EMP-V003", "out_of_scope")
    ]
    assert len(recorder.payloads) == 1


def test_schedule_refuses_an_out_of_scope_selection() -> None:
    w = make_client()

    response = w.client.post(
        "/api/notifications/self-eval-reminders/schedule",
        json={"employeeIds": ["EMP-V003"], "scheduledAt": FUTURE_MOMENT},
        headers=ADMIN_HEADERS,
    )

    assert response.status_code == 403
    assert response.json()["code"] == "employee_out_of_scope"
    assert w.activity.recorded == []


def test_notified_tab_hides_out_of_scope_entries() -> None:
    w = make_client()
    w.receipts.rows = [
        ReminderReceipt(
            employee_id="EMP-V003",
            notification_kind="IMMEDIATE",
            scheduled_reminder_id=None,
            emailed_at=datetime.datetime(2026, 12, 14, 8, 0, tzinfo=UTC),
            progress_percent=40,
        ),
        ReminderReceipt(
            employee_id="EMP-V001",
            notification_kind="IMMEDIATE",
            scheduled_reminder_id=None,
            emailed_at=datetime.datetime(2026, 12, 14, 9, 0, tzinfo=UTC),
            progress_percent=50,
        ),
    ]

    response = w.client.get(
        "/api/notifications/reminders/notified", headers=ADMIN_HEADERS
    )

    assert response.status_code == 200
    entries = response.json()["entries"]
    assert [one["employee"]["employeeId"] for one in entries] == ["EMP-V001"]


# --- three dimensions compose (pr_0024) --------------------------------------------


def three_world() -> list[Any]:
    """Asha and Kiran share BU "Claims" and delivery head Ramesh Gupta; only
    Asha also carries business partner Priya Nair — so BP is the
    discriminator that proves the dimensions AND, not duplicate."""
    asha = roster_employee("EMP-V001", "Asha Menon")
    asha.business_unit = "Healthcare, Claims"
    asha.business_partner = "Priya Nair"
    asha.delivery_head = "Ramesh Gupta"
    kiran = roster_employee("EMP-V002", "Kiran Shetty")
    kiran.business_unit = "Claims"
    kiran.business_partner = "Vikram Rao"
    kiran.delivery_head = "Ramesh Gupta"
    raj = roster_employee("EMP-V003", "Raj Patel")
    raj.business_unit = "Payer Digital"
    return [asha, kiran, raj]


def test_dimensions_and_together() -> None:
    # BU "Claims" alone answers both Asha and Kiran; adding the BP dimension
    # narrows to the intersection — the row must answer every set dimension.
    w = make_client(
        scope=EmployeeScope(business_unit="Claims", business_partner="Priya Nair"),
        roster=three_world(),
    )

    response = w.client.get("/api/employees", headers=ADMIN_HEADERS)

    assert response.status_code == 200
    body = response.json()
    assert w.rosters.last_query.business_unit == "Claims"
    assert w.rosters.last_query.business_partner == "Priya Nair"
    assert [one["employeeId"] for one in body["employees"]] == ["EMP-V001"]
    assert body["total"] == 1


def test_an_empty_record_is_unscoped_like_none() -> None:
    # EmployeeScope() with every dimension None is the unscoped admin — the
    # read is letter-identical, all filter fields untouched.
    w = make_client(scope=EmployeeScope(), roster=three_world())

    response = w.client.get("/api/employees", headers=ADMIN_HEADERS)

    assert response.status_code == 200
    assert w.rosters.last_query.business_unit == ""
    assert w.rosters.last_query.business_partner == ""
    assert w.rosters.last_query.delivery_head == ""
    assert response.json()["total"] == 3


def test_a_bp_only_scope_narrows_by_business_partner() -> None:
    w = make_client(scope=EmployeeScope(business_partner="Priya Nair"), roster=three_world())

    response = w.client.get("/api/employees", headers=ADMIN_HEADERS)

    assert response.status_code == 200
    assert response.json()["total"] == 1
    assert response.json()["employees"][0]["employeeId"] == "EMP-V001"


def test_patch_refuses_on_a_bp_dimension() -> None:
    # The per-employee guard reads the same rule per dimension: an employee
    # whose BP cell never answers is out of scope even with BU open.
    w = make_client(scope=EmployeeScope(business_partner="Priya Nair"), roster=three_world())

    response = w.client.patch(
        "/api/employees/EMP-V002",
        json={"status": "Inactive"},
        headers=ADMIN_HEADERS,
    )

    assert response.status_code == 403
    assert response.json()["code"] == "employee_out_of_scope"
    assert w.rosters.updated_pairs == []


def test_patch_allows_on_a_bp_dimension() -> None:
    w = make_client(scope=EmployeeScope(business_partner="Priya Nair"), roster=three_world())

    response = w.client.patch(
        "/api/employees/EMP-V001",
        json={"status": "Inactive"},
        headers=ADMIN_HEADERS,
    )

    assert response.status_code == 200
    assert len(w.rosters.updated_pairs) == 1


def test_apply_writes_only_rows_matching_every_dimension() -> None:
    parsed = parse_roster_csv(valid_roster_text().encode("utf-8-sig")).rows
    parsed[0].business_partner = "Priya Nair"
    payload = RosterApplyPayload(inserts=[parsed[0], parsed[2]], updates=[])
    w = make_client(scope=EmployeeScope(business_partner="Priya Nair"))

    response = w.client.post(
        "/api/employees/import/apply",
        json=payload.model_dump(mode="json", by_alias=True),
        headers=ADMIN_HEADERS,
    )

    assert response.status_code == 200
    body = response.json()
    assert body["importedCount"] == 1  # the BP-tagged row rides
    assert body["outOfScopeCount"] == 1  # the untagged one is set aside
    assert w.activity.recorded[0]["detail"]["outOfScope"] == 1


def test_nudge_skips_on_a_bp_dimension() -> None:
    w = make_client(scope=EmployeeScope(business_partner="Priya Nair"), roster=three_world())

    with SendRecorder() as recorder:
        response = w.client.post(
            "/api/notifications/self-eval-reminders",
            json={"employeeIds": ["EMP-V001", "EMP-V003"]},
            headers=ADMIN_HEADERS,
        )

    assert response.status_code == 200
    body = response.json()
    assert body["sentCount"] == 1
    assert [(skip["employeeId"], skip["reason"]) for skip in body["skipped"]] == [
        ("EMP-V003", "out_of_scope")
    ]
    assert len(recorder.payloads) == 1


def test_schedule_refuses_on_a_bp_dimension() -> None:
    w = make_client(scope=EmployeeScope(business_partner="Priya Nair"), roster=three_world())

    response = w.client.post(
        "/api/notifications/self-eval-reminders/schedule",
        json={"employeeIds": ["EMP-V003"], "scheduledAt": FUTURE_MOMENT},
        headers=ADMIN_HEADERS,
    )

    assert response.status_code == 403
    assert response.json()["code"] == "employee_out_of_scope"


def test_facets_carry_the_whole_scope_record() -> None:
    scope = EmployeeScope(business_unit="Claims", delivery_head="Ramesh Gupta")
    w = make_client(scope=scope, roster=three_world())

    response = w.client.get("/api/employees/facets", headers=ADMIN_HEADERS)

    assert response.status_code == 200
    assert w.rosters.last_facet_scope == scope


# --- the fence-post lock ------------------------------------------------------------


def stored_twin(email: str, business_unit: str) -> Any:
    """A stored row sharing a fixture CSV row's email — the update candidate
    the fence-post tests need."""
    twin = roster_employee("EMP-X1", "Stored Person")
    twin.email = email
    twin.business_unit = business_unit
    return twin


def test_analyze_sets_aside_an_update_that_moves_a_pinned_dimension() -> None:
    # The uploaded row answers the scope (Payer Digital), but the stored row
    # carries a different unit: applying it would move the fence — the
    # preview sets it aside and counts it, never naming a refused row.
    parsed = parse_roster_csv(valid_roster_text().encode("utf-8-sig")).rows
    row = parsed[0]
    w = make_client(
        scope=EmployeeScope(business_unit="Payer Digital"),
        roster=[stored_twin(row.email, "Claims")],
    )

    response = w.client.post(
        "/api/employees/import",
        files={"file": ("roster.csv", valid_roster_text().encode("utf-8"), "text/csv")},
        headers=ADMIN_HEADERS,
    )

    assert response.status_code == 200
    body = response.json()
    assert body["boundaryChangedCount"] == 1
    assert all(one["email"] != row.email for one in body["employees"])


def test_apply_refuses_a_payload_that_pulls_a_row_into_scope() -> None:
    # The pull-in hole, closed: a stored out-of-scope row re-written to the
    # scope's own word is a pinned dimension changing — the apply sets it
    # aside instead of capturing it.
    parsed = parse_roster_csv(valid_roster_text().encode("utf-8-sig")).rows
    row = parsed[0]
    payload = RosterApplyPayload(inserts=[], updates=[row])
    w = make_client(
        scope=EmployeeScope(business_unit="Payer Digital"),
        roster=[stored_twin(row.email, "Claims")],
    )

    response = w.client.post(
        "/api/employees/import/apply",
        json=payload.model_dump(mode="json", by_alias=True),
        headers=ADMIN_HEADERS,
    )

    assert response.status_code == 200
    body = response.json()
    assert body["updatedCount"] == 0
    assert body["boundaryChangedCount"] == 1
    assert w.rosters.updated_pairs == []
    assert w.activity.recorded[0]["detail"]["boundaryChanged"] == 1


def test_patch_refuses_a_pinned_dimension_change() -> None:
    # The edit-form edge: a BU-scoped admin cannot move an in-scope
    # employee out through the Business unit field.
    w = make_client(scope=SCOPE, roster=three_world())

    response = w.client.patch(
        "/api/employees/EMP-V001",
        json={"businessUnit": "Payer Digital"},
        headers=ADMIN_HEADERS,
    )

    assert response.status_code == 403
    assert response.json()["code"] == "scope_dimension_locked"
    assert w.rosters.updated_pairs == []
    assert w.activity.recorded == []


def test_patch_allows_the_pinned_value_unchanged() -> None:
    # Echoing the stored word back is not a move: the rest of the patch
    # applies as usual.
    w = make_client(scope=SCOPE, roster=three_world())

    response = w.client.patch(
        "/api/employees/EMP-V002",
        json={"businessUnit": "Claims", "status": "Inactive"},
        headers=ADMIN_HEADERS,
    )

    assert response.status_code == 200
    assert len(w.rosters.updated_pairs) == 1


def test_a_bp_scoped_admin_may_still_change_the_business_unit() -> None:
    # The lock pins exactly the dimensions the scope sets: a BP-scoped
    # admin's boundary is the partner axis, so the BU field stays theirs.
    w = make_client(
        scope=EmployeeScope(business_partner="Priya Nair"), roster=three_world()
    )

    response = w.client.patch(
        "/api/employees/EMP-V001",
        json={"businessUnit": "Payer Digital"},
        headers=ADMIN_HEADERS,
    )

    assert response.status_code == 200
    assert len(w.rosters.updated_pairs) == 1


def test_apply_translates_a_pk_collision_into_the_envelope() -> None:
    # The email backstop cannot see an ID collision: the row's email is new
    # but its employee_id is already the primary key of another row. The
    # flush's IntegrityError becomes the roster envelope, never a 500.
    parsed = parse_roster_csv(valid_roster_text().encode("utf-8-sig")).rows
    payload = RosterApplyPayload(inserts=[parsed[0]], updates=[])
    w = make_client(scope=None)

    async def colliding_insert_many(employees: list[Any]) -> None:
        raise IntegrityError(
            "duplicate key value violates unique constraint",
            None,
            Exception("employees_pkey"),
        )

    w.rosters.insert_many = colliding_insert_many

    response = w.client.post(
        "/api/employees/import/apply",
        json=payload.model_dump(mode="json", by_alias=True),
        headers=ADMIN_HEADERS,
    )

    assert response.status_code == 409
    assert response.json()["code"] == "roster_insert_id_conflict"


def test_apply_translates_an_update_pk_collision_into_the_envelope() -> None:
    # The update path can die at the flush too: a payload that moves an
    # employee_id onto a taken primary key passes the identity checks —
    # rows match by the ID they currently carry. Same envelope family.
    parsed = parse_roster_csv(valid_roster_text().encode("utf-8-sig")).rows
    row = parsed[0]
    payload = RosterApplyPayload(inserts=[], updates=[row])
    w = make_client(scope=None, roster=[stored_twin(row.email, "India")])

    async def colliding_update_many(updates: list[tuple[str, Any]]) -> set[str]:
        raise IntegrityError(
            "duplicate key value violates unique constraint",
            None,
            Exception("employees_pkey"),
        )

    w.rosters.update_many = colliding_update_many

    response = w.client.post(
        "/api/employees/import/apply",
        json=payload.model_dump(mode="json", by_alias=True),
        headers=ADMIN_HEADERS,
    )

    assert response.status_code == 409
    assert response.json()["code"] == "roster_update_id_conflict"


# --- the reminder boundaries (pr_0025) ----------------------------------------------


def test_the_token_rule_reads_messy_cells_like_the_facets_do() -> None:
    # The audit's separator asymmetry, closed: the facets read splits on
    # the comma and trims; the matching rule now does the same, so an
    # offered option always matches the rows that offered it.
    assert employee_matches_scope("A,B", "A")
    assert employee_matches_scope("A, B", "A")
    assert employee_matches_scope(" B ", "B")
    assert not employee_matches_scope("Claims Alliance", "Claims")


def _promise(
    employee_ids: list[str], admin_email: str, reminder_id: int
) -> ScheduledReminder:
    return ScheduledReminder(
        id=reminder_id,
        employee_ids=employee_ids,
        admin_email=admin_email,
        scheduled_at=datetime.datetime(2027, 1, 10, 9, 0, tzinfo=UTC),
        status="PENDING",
    )


def test_scheduling_stamps_the_maker_scope_on_the_promise() -> None:
    w = make_client(scope=SCOPE)

    response = w.client.post(
        "/api/notifications/self-eval-reminders/schedule",
        json={"employeeIds": ["EMP-V001"], "scheduledAt": FUTURE_MOMENT},
        headers=ADMIN_HEADERS,
    )

    assert response.status_code == 200
    assert w.scheduled.rows[0].admin_scope == {
        "businessUnit": "Claims",
        "businessPartner": None,
        "deliveryHead": None,
    }


def test_a_master_s_schedule_stamps_nothing() -> None:
    w = make_client(scope=None)

    response = w.client.post(
        "/api/notifications/self-eval-reminders/schedule",
        json={"employeeIds": ["EMP-V001"], "scheduledAt": FUTURE_MOMENT},
        headers=MASTER_HEADERS,
    )

    assert response.status_code == 200
    assert w.scheduled.rows[0].admin_scope is None


async def test_the_cron_honors_the_stamped_scope() -> None:
    # A promise made under a scope stamps it (pr_0025): the cron has no
    # admin to ask, so the send runs under exactly the boundary its maker
    # saw — EMP-V003, outside the Claims scope, skips like any other
    # out-of-scope selection instead of mailing.
    w = make_client(scope=SCOPE)
    promise = _promise(["EMP-V001", "EMP-V003"], ADMIN, 1)
    promise.admin_scope = {
        "businessUnit": "Claims",
        "businessPartner": None,
        "deliveryHead": None,
    }
    w.scheduled.rows.append(promise)
    w.scheduled.due_rows.append(promise)

    with SendRecorder() as recorder:
        sent = await dispatch_due_reminders(
            scheduled_reminder_repository=w.scheduled,
            employee_repository=w.rosters,
            evaluation_repository=w.evaluations,
            cycle_repository=_Cycles(),
            reminder_receipt_repository=w.receipts,
            settings=Settings(
                database_url="postgresql+asyncpg://ignored:ignored@localhost:5432/ignored",
                stub_admin_emails=[MASTER],
                mail_sender_address="no-reply@emids.com",
            ),
        )

    assert sent == 1
    assert len(recorder.payloads) == 1  # Asha rides; Raj is out of scope
    assert len(w.receipts.rows) == 1


def test_the_pending_strip_shows_a_plain_admin_their_own_promises() -> None:
    # A promise is its maker's own choice, not shared state: a plain admin
    # sees the promises they made, a master every admin's.
    w = make_client(scope=None)
    w.scheduled.rows.append(_promise(["EMP-V001"], "other.admin@emids.com", 1))
    w.scheduled.rows.append(_promise(["EMP-V001"], ADMIN, 2))

    mine = w.client.get(
        "/api/notifications/self-eval-reminders/scheduled", headers=ADMIN_HEADERS
    )
    everyone = w.client.get(
        "/api/notifications/self-eval-reminders/scheduled", headers=MASTER_HEADERS
    )

    assert [one["adminEmail"] for one in mine.json()["reminders"]] == [ADMIN]
    assert len(everyone.json()["reminders"]) == 2


def test_cancel_refuses_someone_elses_promise() -> None:
    # The refusal for another maker's promise is the same 404 an unknown id
    # answers — nobody learns that the id exists. The master cancels it.
    w = make_client(scope=None)
    w.scheduled.rows.append(_promise(["EMP-V001"], "other.admin@emids.com", 1))

    refusal = w.client.delete(
        "/api/notifications/self-eval-reminders/scheduled/1", headers=ADMIN_HEADERS
    )
    masters = w.client.delete(
        "/api/notifications/self-eval-reminders/scheduled/1", headers=MASTER_HEADERS
    )

    assert refusal.status_code == 404
    assert refusal.json()["code"] == "schedule_not_found"
    assert masters.status_code == 200
    assert w.scheduled.rows[0].status == "CANCELLED"
