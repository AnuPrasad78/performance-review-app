"""Builders shared by the self-evaluation API tests: one roster employee,
the cycle variants, and stub repositories wired through dependency
overrides (provider-callable pattern, per test_roster_import.py)."""

import datetime
from collections.abc import Callable

from fastapi.testclient import TestClient

from app.core.config import Settings, get_settings
from app.main import create_app
from app.models.employee import Employee
from app.models.evaluation import Evaluation
from app.models.review_cycle import ReviewCycle
from app.repositories.admin_activity_repository import (
    get_admin_activity_repository,
)
from app.repositories.document_repository import get_document_repository
from app.repositories.employee_repository import RosterYearPage, get_employee_repository
from app.repositories.evaluation_repository import get_evaluation_repository
from app.repositories.reminder_receipt_repository import (
    get_reminder_receipt_repository,
)
from app.repositories.review_cycle_repository import get_review_cycle_repository
from app.repositories.scheduled_reminder_repository import (
    get_scheduled_reminder_repository,
)
from app.schemas.employee import ROSTER_ATTRIBUTES
from app.schemas.table_query import TableQuery

#: The board's wire words in workflow order — the same six-state vocabulary
#: the status column stores (pr_0006), so the real repository's status-rank
#: CASE and this stub mirror stay in step.
STATUS_RANK = {
    "not_started": 0,
    "self_evaluation_in_progress": 1,
    "self_evaluation_completed": 2,
    "in_manager_review": 3,
    "manager_evaluation_in_progress": 4,
    "manager_evaluation_completed": 5,
}

#: The open window: everything (submit deadline, goal deadline, manager
#: window) in the future. The deadline is an aware UTC instant — late on its
#: day, so real now() decides openness; tests never freeze the clock.
#: The goal deadline sits on the manager end (the pre-A9 behavior), so the
#: rule tests below pin the goal date itself when they need finer windows.
CYCLE = ReviewCycle(
    review_year=2026,
    submission_deadline=datetime.datetime(2027, 1, 15, 23, 59, tzinfo=datetime.UTC),
    goal_submission_deadline=datetime.date(2027, 2, 15),
    manager_review_start=datetime.date(2027, 1, 16),
    manager_review_end=datetime.date(2027, 2, 15),
    hr_approval_release_by=datetime.date(2027, 3, 1),
)

#: Deadline gone; manager window closed — only useful for rejection paths.
PASSED_CYCLE = ReviewCycle(
    review_year=2026,
    submission_deadline=datetime.datetime(2026, 1, 31, 23, 59, tzinfo=datetime.UTC),
    goal_submission_deadline=datetime.date(2026, 2, 28),
    manager_review_start=datetime.date(2026, 2, 1),
    manager_review_end=datetime.date(2026, 2, 28),
    hr_approval_release_by=datetime.date(2026, 3, 1),
)

#: The goal deadline passed on its own: manager window still open, commitments
#: locked anyway — proves the goal date governs, not the manager window.
GOAL_PASSED_CYCLE = ReviewCycle(
    review_year=2026,
    submission_deadline=datetime.datetime(2026, 1, 31, 23, 59, tzinfo=datetime.UTC),
    goal_submission_deadline=datetime.date(2026, 3, 1),
    manager_review_start=datetime.date(2026, 2, 1),
    manager_review_end=datetime.date(2027, 12, 31),
    hr_approval_release_by=datetime.date(2028, 1, 1),
)

#: The manager window open around real now(): the submission deadline already
#: gone (the window cannot open before its day) and the manager end still far
#: ahead. The cycle the /manager endpoint tests run against — the CYCLE above
#: keeps its deadline ahead of now for the self-evaluation writes, which
#: cannot share a cycle with an open manager window.
MANAGER_OPEN_CYCLE = ReviewCycle(
    review_year=2026,
    submission_deadline=datetime.datetime(2026, 1, 15, 23, 59, tzinfo=datetime.UTC),
    goal_submission_deadline=datetime.date(2026, 2, 1),
    manager_review_start=datetime.date(2026, 1, 16),
    manager_review_end=datetime.date(2027, 12, 31),
    hr_approval_release_by=datetime.date(2028, 1, 1),
)

#: The manager window open with the goal deadline still ahead — the goal
#: date rides the manager end (the pr_0011 coupling), so a test needing
#: "the sheet is expected to move under the manager's words" uses this one;
#: CYCLE cannot serve (its window has not begun) and MANAGER_OPEN_CYCLE
#: cannot (its goal date already passed).
WINDOW_OPEN_GOAL_AHEAD_CYCLE = ReviewCycle(
    review_year=2026,
    submission_deadline=datetime.datetime(2026, 1, 15, 23, 59, tzinfo=datetime.UTC),
    goal_submission_deadline=datetime.date(2027, 12, 31),
    manager_review_start=datetime.date(2026, 1, 16),
    manager_review_end=datetime.date(2027, 12, 31),
    hr_approval_release_by=datetime.date(2028, 1, 1),
)

def roster_employee(employee_id: str = "EMP-V001", name: str = "Asha Menon") -> Employee:
    employee = Employee(employee_id=employee_id)
    for _schema_field, column in ROSTER_ATTRIBUTES:
        if column == "joining_date":
            # The one date member: leave it None here; tests name the date
            # they want explicitly.
            continue
        setattr(employee, column, "")
    employee.employee_name = name
    # Roster emails follow the first_lastname convention the real CSV uses.
    employee.email = f"{name.lower().replace(' ', '_')}@emids.com"
    employee.designation = "Software Engineer"
    employee.org = "Delivery"
    employee.business_unit = "Payer Digital"
    employee.reporting_manager = "Priya Raghavan"
    employee.employment_status = "Active"
    return employee


def evaluation(status: str, employee_id: str = "EMP-V001", **overrides: object) -> Evaluation:
    row = Evaluation(
        employee_id=employee_id,
        review_year=2026,
        email="asha_menon@emids.com",
        status=status,
        cycle_id=1,
        forward_commitments=[
            {"commitment": "Own the intake rewrite", "support": "Lead mentoring"},
        ],
    )
    for key, value in overrides.items():
        setattr(row, key, value)
    return row


class _StubEmployeeRepository:
    def __init__(self, employee: Employee) -> None:
        self._employee = employee

    async def get(self, employee_id: str) -> Employee | None:
        return self._employee if employee_id == self._employee.employee_id else None

    async def get_by_email(self, email: str) -> Employee | None:
        return self._employee


_FILTER_FIELDS = (
    "designation",
    "location",
    "org",
    "business_unit",
    "business_partner",
    "reporting_manager",
    "employment_status",
)


def matches_query(employee: Employee, query: TableQuery) -> bool:
    """The real repository's roster WHERE for one row, mirrored: search hits
    the employee name or designation, dropdown fields match exactly."""
    if query.search:
        needle = query.search.lower()
        if (
            needle not in (employee.employee_name or "").lower()
            and needle not in (employee.designation or "").lower()
        ):
            return False
    return all(
        not getattr(query, field) or getattr(employee, field) == getattr(query, field)
        for field in _FILTER_FIELDS
    )


#: The wire sort words against the Employee attributes they order.
SORT_FIELDS: dict[str, str] = {
    "employeeName": "employee_name",
    "employeeId": "employee_id",
    "email": "email",
    "designation": "designation",
    "location": "location",
    "org": "org",
    "businessUnit": "business_unit",
    "reportingManager": "reporting_manager",
    "employmentStatus": "employment_status",
    "currentAccount": "current_account",
    "project": "project",
    "deliveryHead": "delivery_head",
    "deliveryManager": "delivery_manager",
    "businessPartner": "business_partner",
    "joiningDate": "joining_date",
}


def order_by_query(
    employees: list[Employee],
    query: TableQuery,
    status_word: Callable[[Employee], str] | None = None,
    signed_at: Callable[[Employee], datetime.datetime | None] | None = None,
) -> None:
    """In-place stub of the real repository's ordering. Two stable passes so
    a descending lead keeps the ascending name/id tiebreakers — the same
    order the real repository's SQL yields. submittedAt mirrors the SQL's
    NULLS LAST: unsigned rows trail in either direction."""
    employees.sort(key=lambda one: (one.employee_name, one.employee_id))

    if query.sort_by in ("submittedAt", "joiningDate"):
        if query.sort_by == "submittedAt":
            assert signed_at is not None
            value_of: Callable[[Employee], object] = signed_at
        else:
            def value_of(one: Employee) -> object:
                return one.joining_date
        present = [one for one in employees if value_of(one) is not None]
        missing = [one for one in employees if value_of(one) is None]
        present.sort(key=value_of, reverse=query.sort_order == "desc")  # type: ignore[arg-type]
        employees[:] = present + missing
        return

    def lead_value(employee: Employee) -> object:
        if query.sort_by == "status":
            assert status_word is not None
            return STATUS_RANK[status_word(employee)]
        return getattr(employee, SORT_FIELDS[query.sort_by])

    employees.sort(key=lead_value, reverse=query.sort_order == "desc")


class _RosterRepository:
    """Board-side stub: employees beside that year's evaluations, paged the
    way the real repository slices (filter → order → offset/limit)."""

    def __init__(
        self,
        employees: list[Employee],
        rows: dict[str, Evaluation] | None = None,
    ) -> None:
        self._stored = list(employees)
        self._rows = rows or {}

    async def get(self, employee_id: str) -> Employee | None:
        return next(
            (one for one in self._stored if one.employee_id == employee_id), None
        )

    async def get_by_email(self, email: str) -> Employee | None:
        return next(
            (one for one in self._stored if one.email == email.strip().lower()), None
        )

    async def get_many(self, employee_ids: list[str]) -> dict[str, Employee]:
        wanted = set(employee_ids)
        return {one.employee_id: one for one in self._stored if one.employee_id in wanted}

    async def update_employee(
        self,
        employee: Employee,
        values: dict[str, str],
        *,
        employee_id_to: str | None = None,
    ) -> Employee:
        stored = next(
            (one for one in self._stored if one.employee_id == employee.employee_id), None
        )
        if stored is not employee:
            raise AssertionError("the service patches a row this roster never served")
        for column, value in values.items():
            setattr(stored, column, value)
        if employee_id_to is not None:
            stored.employee_id = employee_id_to
        return stored

    async def count_matching(
        self,
        query: TableQuery,
        *,
        review_year: int | None = None,
        statuses: list[str] | None = None,
    ) -> int:
        from app.services.self_evaluation import _board_status

        pairs = [
            (one, self._rows.get(one.employee_id)) for one in self._stored
        ]
        if statuses is not None:
            # The real read joins the year's evaluations and keeps the matched
            # status words only — roster rows without an evaluation row drop out.
            pairs = [
                pair
                for pair in pairs
                if pair[1] is not None
                and pair[1].review_year == review_year
                and _board_status(pair[1]) in set(statuses)
            ]
        pairs = [pair for pair in pairs if matches_query(pair[0], query)]
        return len(pairs)

    async def roster_year_matching(
        self,
        review_year: int,
        query: TableQuery,
        statuses: list[str] | None = None,
    ) -> list[tuple[Employee, Evaluation | None]]:
        from app.services.self_evaluation import _board_status

        pairs = [
            (one, self._rows.get(one.employee_id)) for one in self._stored
        ]
        pairs = [pair for pair in pairs if pair[1] is None or pair[1].review_year == review_year]
        if statuses is not None:
            # A roster row without an evaluation reads "not_started", as the
            # real read's CASE says (repositories/employee_repository).
            pairs = [pair for pair in pairs if _board_status(pair[1]) in set(statuses)]
        pairs = [pair for pair in pairs if matches_query(pair[0], query)]
        rows = [pair[0] for pair in pairs]
        order_by_query(rows, query, signed_at=self._signed_at)
        by_id = {pair[0].employee_id: pair for pair in pairs}
        return [by_id[one.employee_id] for one in rows]

    def _signed_at(self, employee: Employee) -> datetime.datetime | None:
        row = self._rows.get(employee.employee_id)
        return None if row is None else row.employee_signed_at

    async def roster_year_page(
        self,
        review_year: int,
        query: TableQuery,
        statuses: list[str],
        page: int,
        page_size: int,
    ) -> RosterYearPage:
        from app.services.self_evaluation import _board_status

        pairs = [(one, self._rows.get(one.employee_id)) for one in self._stored]
        # Counts follow the composed search/dropdown verbs — never the status
        # word (the word narrows the slice below). Mirror of the real read's
        # grouped query, whose WHERE carries exactly _roster_conditions.
        pairs = [pair for pair in pairs if matches_query(pair[0], query)]
        counts: dict[str, int] = {}
        for _, row in pairs:
            word = _board_status(row)
            counts[word] = counts.get(word, 0) + 1
        if statuses is not None:
            pairs = [pair for pair in pairs if _board_status(pair[1]) in set(statuses)]

        # order_by_query works on Employee lists; the status word derives
        # from that employee's evaluation (None for roster-only rows).
        def status_for(employee: Employee) -> str:
            return _board_status(
                self._rows.get(employee.employee_id)
            )

        rows = [pair[0] for pair in pairs]
        order_by_query(rows, query, status_word=status_for, signed_at=self._signed_at)
        by_id = {pair[0].employee_id: pair for pair in pairs}
        pairs = [by_id[one.employee_id] for one in rows]
        offset = (page - 1) * page_size
        return RosterYearPage(
            rows=pairs[offset : offset + page_size],
            total=len(pairs),
            status_counts=counts,
        )


class MutableEvaluationRepository:
    """Keeps the row the service created or loaded, so write tests can then
    assert on the stored state as a real transaction-end read would."""

    def __init__(self, evaluation: Evaluation | None) -> None:
        self.row = evaluation

    async def get_for_employee(self, employee_id: str, review_year: int) -> Evaluation | None:
        if self.row is None or self.row.employee_id != employee_id:
            return None
        return self.row

    async def add(self, evaluation: Evaluation) -> None:
        self.row = evaluation


class BoardEvaluationRepository:
    """Board-side stub: many rows in one dict; get_or_create not needed here."""

    def __init__(self, rows: list[Evaluation]) -> None:
        self._rows = {
            row.employee_id: row
            for row in rows
            if row.review_year == 2026
        }

    async def get_for_employee(self, employee_id: str, review_year: int) -> Evaluation | None:
        return self._rows.get(employee_id)

    async def get_many_for_year(
        self, employee_ids: list[str], review_year: int
    ) -> dict[str, Evaluation]:
        wanted = set(employee_ids)
        return {key: row for key, row in self._rows.items() if key in wanted}


class _StubCycleRepository:
    def __init__(self, cycle: ReviewCycle | None) -> None:
        self._cycle = cycle

    async def current(self) -> ReviewCycle | None:
        return self._cycle


class DocumentLedgerStub:
    """In-memory document ledger the submit check reads. Linkage stays a
    stub detail — the rows count, so a client with `documents=[]` reads as
    "nothing attached" for the prior manager document rule."""

    def __init__(self, rows: list | None = None) -> None:
        self.rows = list(rows or [])
        self.next_id = len(self.rows) + 1

    async def list_for_evaluation(self, evaluation_id: int) -> list:
        return list(self.rows)

    async def get_for_evaluation(self, evaluation_id: int, document_id: int):
        return next((row for row in self.rows if row.document_id == document_id), None)

    async def get_by_id(self, document_id: int):
        return self.get_for_evaluation(0, document_id)

    async def add(self, document):
        document.document_id = self.next_id
        self.next_id += 1
        self.rows.append(document)
        return document

    async def load_data(self, document) -> bytes:
        return bytes(document.file_data or b"")

    async def delete(self, document) -> None:
        self.rows.remove(document)


def default_documents() -> list:
    """One attachment, the state every submit-completing path assumes: the
    prior manager review the employee declared was indeed attached."""
    from app.models.document import SupportingDocument

    return [
        SupportingDocument(
            document_id=1,
            evaluation_id=1,
            file_name="prior-review.pdf",
            content_type="application/pdf",
            size_bytes=9,
            file_data=b"pdf-bytes",
        )
    ]


class ReminderReceiptRepositoryStub:
    """In-memory receipt ledger: collects whatever the send accepted."""

    def __init__(self) -> None:
        self.rows: list = []

    async def add_many(self, receipts: list) -> None:
        self.rows.extend(receipts)

    async def latest(self, limit: int) -> list:
        return list(reversed(self.rows[-limit:]))


class ScheduledReminderRepositoryStub:
    """In-memory scheduled reminders: every surface the schedule routes and
    the cron's dispatch call can, collecting the rows like a real table
    would so tests read the batch back."""

    def __init__(self) -> None:
        self.rows: list = []

    async def add(self, reminder):
        reminder.id = len(self.rows) + 1
        self.rows.append(reminder)
        return reminder

    async def list_pending(self) -> list:
        return [row for row in self.rows if row.status == "PENDING"]

    async def get(self, reminder_id: int):
        return next((row for row in self.rows if row.id == reminder_id), None)

    async def due(self, *, now, limit: int) -> list:
        eligible = [
            row
            for row in self.rows
            if row.status == "PENDING" and row.scheduled_at <= now
        ]
        eligible.sort(key=lambda row: row.scheduled_at)
        return eligible[:limit]

    async def mark_status(self, reminder_id: int, status: str, *, sent_summary=None) -> None:
        row = await self.get(reminder_id)
        if row is not None:
            row.status = status
            row.sent_summary = sent_summary

    async def cancel(self, reminder_id: int):
        row = await self.get(reminder_id)
        if row is None or row.status != "PENDING":
            return None
        row.status = "CANCELLED"
        return row


def make_client(
    employee: Employee | None = None,
    cycle: ReviewCycle | None = CYCLE,
    evaluation_row: Evaluation | None = None,
    settings: Settings | None = None,
    documents: list | None = None,
) -> tuple[TestClient, MutableEvaluationRepository]:
    """Builds the TestClient and hands back the mutable evaluation stub — the
    same object the service mutated through the request. The document ledger
    defaults to one attachment (the submit rule's happy path); `documents=[]`
    reads as nothing attached."""
    employee = employee if employee is not None else roster_employee()
    if settings is None:
        settings = Settings(
            database_url="postgresql+asyncpg://ignored:ignored@localhost:5432/ignored"
        )
    app = create_app(settings)
    # get_settings is the lru_cache accessor the DI layer uses; without this
    # override the test's settings lose to a process-cached .env read.
    app.dependency_overrides[get_settings] = lambda: settings
    app.dependency_overrides[get_employee_repository] = lambda: _StubEmployeeRepository(employee)
    evaluations = MutableEvaluationRepository(evaluation_row)
    app.dependency_overrides[get_evaluation_repository] = lambda: evaluations
    app.dependency_overrides[get_review_cycle_repository] = lambda: _StubCycleRepository(cycle)
    app.dependency_overrides[get_document_repository] = lambda: DocumentLedgerStub(
        default_documents() if documents is None else documents
    )
    return TestClient(app), evaluations


def make_board_client(
    employees: list[Employee],
    rows: list[Evaluation],
    cycle: ReviewCycle | None = CYCLE,
    admin_emails: list[str] | None = None,
) -> TestClient:
    settings = Settings(
        database_url="postgresql+asyncpg://ignored:ignored@localhost:5432/ignored",
        stub_admin_emails=admin_emails or [],
    )
    app = create_app(settings)
    app.dependency_overrides[get_settings] = lambda: settings
    app.dependency_overrides[get_employee_repository] = lambda: _RosterRepository(
        employees, {row.employee_id: row for row in rows if row.review_year == 2026}
    )
    app.dependency_overrides[get_evaluation_repository] = lambda: BoardEvaluationRepository(rows)
    app.dependency_overrides[get_review_cycle_repository] = lambda: _StubCycleRepository(cycle)
    # The board client serves the roster PATCH route, whose user_edited
    # weave (strict pairing) must never reach a real database in tests.
    app.dependency_overrides[get_admin_activity_repository] = lambda: NO_ACTIVITY_LEDGER
    return TestClient(app)


def make_notify_client(
    employees: list[Employee],
    rows: list[Evaluation],
    cycle: ReviewCycle | None = CYCLE,
    admin_emails: list[str] | None = None,
    sender_address: str = "no-reply@emids.com",
    dispatch_token: str = "",
) -> TestClient:
    """The reminder route's client — the board stubs plus get_many on the
    roster read, since the reminder resolves its selection in one query.
    Mail transport is stubbed per test (mail._send_sync), never here; the
    sender stays on unless a test asks for the disabled shape explicitly,
    and the scheduled-reminder repository is a stub the caller may read."""
    settings = Settings(
        database_url="postgresql+asyncpg://ignored:ignored@localhost:5432/ignored",
        stub_admin_emails=admin_emails or [],
        mail_sender_address=sender_address,
        dispatch_token=dispatch_token,
    )
    app = create_app(settings)
    app.dependency_overrides[get_settings] = lambda: settings
    app.dependency_overrides[get_employee_repository] = lambda: _RosterRepository(
        employees, {row.employee_id: row for row in rows if row.review_year == 2026}
    )
    app.dependency_overrides[get_evaluation_repository] = lambda: BoardEvaluationRepository(rows)
    app.dependency_overrides[get_review_cycle_repository] = lambda: _StubCycleRepository(cycle)
    app.dependency_overrides[get_scheduled_reminder_repository] = lambda: SCHEDULE_REMINDER_STUB
    app.dependency_overrides[get_reminder_receipt_repository] = lambda: RECEIPT_STUB
    app.dependency_overrides[get_admin_activity_repository] = lambda: NO_ACTIVITY_LEDGER
    return TestClient(app)


def notify_reminders(client: TestClient, employee_ids: list[str], admin_email: str) -> object:
    return client.post(
        "/api/notifications/self-eval-reminders",
        json={"employeeIds": employee_ids},
        headers={"X-Stub-User": admin_email},
    )


def schedule_reminder(client: TestClient, employee_ids: list[str], scheduled_at: str, admin_email: str) -> object:
    return client.post(
        "/api/notifications/self-eval-reminders/schedule",
        json={"employeeIds": employee_ids, "scheduledAt": scheduled_at},
        headers={"X-Stub-User": admin_email},
    )


def scheduled_list(client: TestClient, admin_email: str) -> object:
    return client.get(
        "/api/notifications/self-eval-reminders/scheduled",
        headers={"X-Stub-User": admin_email},
    )


def cancel_scheduled(client: TestClient, reminder_id: int, admin_email: str) -> object:
    return client.delete(
        f"/api/notifications/self-eval-reminders/scheduled/{reminder_id}",
        headers={"X-Stub-User": admin_email},
    )


def dispatch_reminders(client: TestClient, token: str | None) -> object:
    headers = {} if token is None else {"Authorization": f"Bearer {token}"}
    return client.post("/api/notifications/self-eval-reminders/dispatch", headers=headers)


#: The one scheduled-reminder stub the client binds; a test that wants a
#: clean table makes a fresh client after SCHEDULE_REMINDER_STUB.rows.clear().
SCHEDULE_REMINDER_STUB = ScheduledReminderRepositoryStub()
RECEIPT_STUB = ReminderReceiptRepositoryStub()


#: A moment comfortably ahead of both cycle facts — schedule tests never
#: compute their own "future" from the clock.
FUTURE_MOMENT = "2027-01-10T09:00:00+00:00"
PAST_MOMENT = "2026-01-10T09:00:00+00:00"


IDENTITY = {"X-Stub-User": "asha_menon@emids.com"}


def read(client: TestClient) -> object:
    return client.get("/api/evaluations/me", headers=IDENTITY)


def save(client: TestClient, body: object) -> object:
    return client.patch("/api/evaluations/me", json=body, headers=IDENTITY)


def submit(client: TestClient, body: object | None = None) -> object:
    return client.post("/api/evaluations/me/submit", json=body, headers=IDENTITY)


class _NoActivityLedger:
    """The weave routes' ledger stub: record() is a no-op, so the strict
    pairing never reaches a real database in stubbed tests."""

    async def record(self, *args: object, **kwargs: object) -> None:
        return None


#: Shared instance — the weave override binds it in every builder client.
NO_ACTIVITY_LEDGER = _NoActivityLedger()
