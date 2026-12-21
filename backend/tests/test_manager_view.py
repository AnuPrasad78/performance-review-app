"""Manager View contracts: the roster-decided manager gate, the reportee
board, submitted-only document reads and manager-comment saves, the
reportee's forward commitments and attached documents, the reminder that
leaves under the manager's own mailbox, and the meeting schedule's conflict
rule. Repositories are stubbed, so no database is involved."""

import csv
import datetime
import io
import urllib.parse
from pathlib import Path

from fastapi.testclient import TestClient

import app.services.mail as mail
from app.core.config import Settings, get_settings
from app.main import create_app
from app.models.document import SupportingDocument
from app.models.employee import Employee
from app.models.manager_delegation import ManagerDelegation
from app.models.meeting import Meeting
from app.repositories.document_repository import get_document_repository
from app.repositories.employee_repository import get_employee_repository
from app.repositories.evaluation_repository import get_evaluation_repository
from app.repositories.manager_delegation_repository import (
    get_manager_delegation_repository,
)
from app.repositories.meeting_repository import get_meeting_repository
from app.repositories.review_cycle_repository import get_review_cycle_repository
from app.services import meeting_service
from app.services.manager_view import open_for_review
from tests.evaluation_fixtures import (
    CYCLE,
    MANAGER_OPEN_CYCLE,
    PASSED_CYCLE,
    evaluation,
    roster_employee,
)

MANAGER = roster_employee("EMP-M001", "Priya Raghavan")
MANAGER_EMAIL = "priya_raghavan@emids.com"
# The roster fixture already names Priya Raghavan as ASHA's reporting manager.
ASHA = roster_employee("EMP-M002", "Asha Menon")
OLEVIA = roster_employee("EMP-M003", "Olevia Fernandes")
OLEVIA.reporting_manager = "Priya Raghavan"
VIKRAM = roster_employee("EMP-M004", "Vikram Shetty")  # reports to someone else
VIKRAM.reporting_manager = "Devika Menon"

UTC = datetime.UTC


class CycleRepository:
    def __init__(self, cycle: object = MANAGER_OPEN_CYCLE) -> None:
        self._cycle = cycle

    async def current(self) -> object:
        return self._cycle


class StubRosterRepository:
    def __init__(self, employees: list[Employee], rows: dict[str, object]) -> None:
        self._employees = {one.employee_id: one for one in employees}
        self._rows = rows

    async def get(self, employee_id: str) -> Employee | None:
        return self._employees.get(employee_id)

    async def get_by_email(self, email: str) -> Employee | None:
        return next((one for one in self._employees.values() if one.email == email), None)

    async def get_many(self, employee_ids: list[str]) -> dict[str, Employee]:
        return {
            one_id: self._employees[one_id]
            for one_id in employee_ids
            if one_id in self._employees
        }

    async def has_direct_reportees(
        self, manager_name: str, *, exclude_employee_id: str
    ) -> bool:
        return any(
            one.reporting_manager == manager_name
            and one.employee_id != exclude_employee_id
            for one in self._employees.values()
        )

    async def distinct_covering_managers(self) -> list[Employee]:
        return []

    async def direct_reportees(
        self, manager_name: str, exclude_employee_id: str, review_year: int
    ) -> list[tuple[Employee, object | None]]:
        pairs = [
            (one, self._rows.get(one.employee_id))
            for one in self._employees.values()
            if one.reporting_manager == manager_name
            and one.employee_id != exclude_employee_id
        ]
        return sorted(pairs, key=lambda pair: (pair[0].employee_name, pair[0].employee_id))


    async def has_manager_reportees(
        self, manager_name: str, *, exclude_employee_id: str
    ) -> bool:
        """The Manager Progress flag's stub mirror: a direct report counts
        when some other roster row names them — the pair the flag probes."""
        reportees = [
            one
            for one in self._employees.values()
            if one.reporting_manager == manager_name
            and one.employee_id != exclude_employee_id
        ]
        return any(
            other.reporting_manager == reportee.employee_name
            and other.employee_id != reportee.employee_id
            for reportee in reportees
            for other in self._employees.values()
        )


class StubDocumentRepository:
    def __init__(self, rows: list[SupportingDocument]) -> None:
        self.rows = rows

    async def list_for_evaluation(self, evaluation_id: int) -> list[SupportingDocument]:
        return [row for row in self.rows if row.evaluation_id == evaluation_id]

    async def get_for_evaluation(
        self, evaluation_id: int, document_id: int
    ) -> SupportingDocument | None:
        return next(
            (
                row
                for row in self.rows
                if row.evaluation_id == evaluation_id and row.document_id == document_id
            ),
            None,
        )

    async def load_data(self, document: SupportingDocument) -> bytes:
        return document.file_data


class StubMeetingRepository:
    def __init__(self, rows: list[Meeting] | None = None) -> None:
        self.rows = list(rows or [])

    async def for_manager(self, manager_id, starts_at, ends_at):
        return [
            row
            for row in self.rows
            if row.manager_id == manager_id
            and row.status == "SCHEDULED"
            and row.starts_at < ends_at
            and row.ends_at > starts_at
        ]

    async def scheduled_for_manager(self, manager_id: str) -> list[Meeting]:
        scheduled = [
            row
            for row in self.rows
            if row.manager_id == manager_id and row.status == "SCHEDULED"
        ]
        return sorted(scheduled, key=lambda row: row.starts_at)

    async def get(self, meeting_id: int) -> Meeting | None:
        return next((row for row in self.rows if row.meeting_id == meeting_id), None)

    async def add(self, meeting: Meeting) -> Meeting:
        meeting.meeting_id = len(self.rows) + 1
        self.rows.append(meeting)
        return meeting


def meeting(**overrides: object) -> Meeting:
    row = Meeting(
        meeting_id=1,
        manager_id="EMP-M001",
        employee_id=ASHA.employee_id,
        manager_name="Priya Raghavan",
        employee_name="Asha Menon",
        starts_at=datetime.datetime(2027, 2, 3, 10, 0, tzinfo=UTC),
        ends_at=datetime.datetime(2027, 2, 3, 11, 0, tzinfo=UTC),
        mode="ONLINE",
        title="Review discussion",
        note="",
        status="SCHEDULED",
    )
    for key, value in overrides.items():
        setattr(row, key, value)
    return row


def document(
    evaluation_id: int, document_id: int, file_name: str, content_type: str
) -> SupportingDocument:
    return SupportingDocument(
        document_id=document_id,
        evaluation_id=evaluation_id,
        file_name=file_name,
        content_type=content_type,
        size_bytes=4,
        file_data=b"%PDF" if content_type == "application/pdf" else b"\x89PNG",
    )


class StubEvaluationRepository:
    def __init__(self, rows: dict[str, object]) -> None:
        self._rows = rows

    async def get_many_for_year(
        self, employee_ids: list[str], review_year: int
    ) -> dict[str, object]:
        return {one_id: self._rows[one_id] for one_id in employee_ids if one_id in self._rows}


def make_manager_client(
    employees: list[Employee],
    rows: dict[str, object] | None = None,
    meetings: list[Meeting] | None = None,
    documents: list[SupportingDocument] | None = None,
    evaluations: dict[str, object] | None = None,
    mail_sender_address: str = "",
    delegations: list[ManagerDelegation] | None = None,
    cycle: object = MANAGER_OPEN_CYCLE,
) -> tuple[TestClient, StubMeetingRepository]:
    settings = Settings(
        database_url="postgresql+asyncpg://ignored:ignored@localhost:5432/ignored",
        mail_sender_address=mail_sender_address,
    )
    app = create_app(settings)
    app.dependency_overrides[get_settings] = lambda: settings
    app.dependency_overrides[get_employee_repository] = lambda: StubRosterRepository(
        employees, rows or {}
    )
    app.dependency_overrides[get_review_cycle_repository] = lambda: CycleRepository(cycle)
    app.dependency_overrides[get_manager_delegation_repository] = lambda: (
        StubDelegationRepository(delegations or [])
    )
    app.dependency_overrides[get_evaluation_repository] = lambda: StubEvaluationRepository(
        evaluations or {}
    )
    meetings_repo = StubMeetingRepository(meetings if meetings is not None else [meeting()])
    app.dependency_overrides[get_meeting_repository] = lambda: meetings_repo
    app.dependency_overrides[get_document_repository] = lambda: StubDocumentRepository(
        documents or []
    )
    return TestClient(app), meetings_repo




def headers(email: str) -> dict[str, str]:
    return {"X-Stub-User": email}


ROSTER = [MANAGER, ASHA, OLEVIA, VIKRAM]
MANAGER_HEADERS = headers(MANAGER_EMAIL)
VIKRAM_HEADERS = headers("vikram_shetty@emids.com")


def test_non_manager_is_refused_by_the_server() -> None:
    client, _ = make_manager_client(ROSTER)

    response = client.get("/api/manager/reportees", headers=VIKRAM_HEADERS)

    assert response.status_code == 403
    assert response.json()["code"] == "manager_required"


def test_status_flags_a_reporting_manager() -> None:
    client, _ = make_manager_client(ROSTER)

    response = client.get("/api/manager/status", headers=MANAGER_HEADERS)

    assert response.status_code == 200
    assert response.json()["isManager"] is True


def test_status_marks_an_employee_without_reportees() -> None:
    client, _ = make_manager_client(ROSTER)

    response = client.get("/api/manager/status", headers=VIKRAM_HEADERS)

    assert response.status_code == 200
    assert response.json()["isManager"] is False


def test_manager_sees_reportees_with_status_words() -> None:
    rows = {
        ASHA.employee_id: evaluation("SELF_EVALUATION_COMPLETED", employee_id=ASHA.employee_id),
        OLEVIA.employee_id: evaluation("NOT_STARTED", employee_id=OLEVIA.employee_id),
    }
    client, _ = make_manager_client(ROSTER, rows=rows)

    response = client.get("/api/manager/reportees", headers=MANAGER_HEADERS)

    assert response.status_code == 200
    payload = response.json()
    assert [one["employee"]["employeeId"] for one in payload["reportees"]] == [
        ASHA.employee_id,
        OLEVIA.employee_id,
    ]
    assert payload["reportees"][0]["status"] == "self_evaluation_completed"
    assert payload["reportees"][1]["status"] == "not_started"


def test_reportee_board_filters_by_status_words_server_side() -> None:
    rows = {
        ASHA.employee_id: evaluation("SELF_EVALUATION_COMPLETED", employee_id=ASHA.employee_id),
        OLEVIA.employee_id: evaluation("NOT_STARTED", employee_id=OLEVIA.employee_id),
    }
    client, _ = make_manager_client(ROSTER, rows=rows)

    single = client.get(
        "/api/manager/reportees",
        params={"status": "self_evaluation_completed"},
        headers=MANAGER_HEADERS,
    )
    assert single.status_code == 200
    assert [one["employee"]["employeeId"] for one in single.json()["reportees"]] == [
        ASHA.employee_id
    ]

    union = client.get(
        "/api/manager/reportees",
        params=[("status", "not_started"), ("status", "self_evaluation_completed")],
        headers=MANAGER_HEADERS,
    )
    assert union.status_code == 200
    assert [one["employee"]["employeeId"] for one in union.json()["reportees"]] == [
        ASHA.employee_id,
        OLEVIA.employee_id,
    ]

    unknown = client.get(
        "/api/manager/reportees",
        params={"status": "somewhere_else"},
        headers=MANAGER_HEADERS,
    )
    assert unknown.status_code == 422


RAJ = roster_employee("EMP-M005", "Raj Nair")
RAJ.reporting_manager = "Priya Raghavan"
RAJ.current_account = "Horizon"
RAJ.project = "Alpha"
RAJ.business_unit = "Provider Suite"
PAGED_ROSTER = [MANAGER, ASHA, OLEVIA, VIKRAM, RAJ]


def test_reportee_board_pages_server_side() -> None:
    rows = {
        ASHA.employee_id: evaluation("SELF_EVALUATION_COMPLETED", employee_id=ASHA.employee_id),
        OLEVIA.employee_id: evaluation("NOT_STARTED", employee_id=OLEVIA.employee_id),
        RAJ.employee_id: evaluation("NOT_STARTED", employee_id=RAJ.employee_id),
    }
    client, _ = make_manager_client(PAGED_ROSTER, rows=rows)

    first = client.get(
        "/api/manager/reportees",
        params={"page": 1, "pageSize": 2},
        headers=MANAGER_HEADERS,
    )
    assert first.status_code == 200
    payload = first.json()
    assert [one["employee"]["employeeId"] for one in payload["reportees"]] == [
        ASHA.employee_id,
        OLEVIA.employee_id,
    ]
    assert payload["total"] == 3

    second = client.get(
        "/api/manager/reportees",
        params={"page": 2, "pageSize": 2},
        headers=MANAGER_HEADERS,
    )
    assert second.status_code == 200
    second_payload = second.json()
    assert [one["employee"]["employeeId"] for one in second_payload["reportees"]] == [
        RAJ.employee_id
    ]
    assert second_payload["total"] == 3


def test_reportee_board_search_and_facets_narrow_server_side() -> None:
    rows = {
        ASHA.employee_id: evaluation("SELF_EVALUATION_COMPLETED", employee_id=ASHA.employee_id),
        OLEVIA.employee_id: evaluation("NOT_STARTED", employee_id=OLEVIA.employee_id),
        RAJ.employee_id: evaluation("NOT_STARTED", employee_id=RAJ.employee_id),
    }
    client, _ = make_manager_client(PAGED_ROSTER, rows=rows)

    # The search matches name or designation — the header's search words.
    by_name = client.get(
        "/api/manager/reportees", params={"search": "raj"}, headers=MANAGER_HEADERS
    )
    assert by_name.status_code == 200
    assert [one["employee"]["employeeId"] for one in by_name.json()["reportees"]] == [
        RAJ.employee_id
    ]
    assert by_name.json()["total"] == 1

    by_designation = client.get(
        "/api/manager/reportees",
        params={"search": "software engineer", "page": 1, "pageSize": 2},
        headers=MANAGER_HEADERS,
    )
    assert by_designation.json()["total"] == 3
    assert len(by_designation.json()["reportees"]) == 2

    # The facet picks ride their camelCase wire words and match exactly.
    by_account = client.get(
        "/api/manager/reportees",
        params={"account": "Horizon", "businessUnit": "Provider Suite"},
        headers=MANAGER_HEADERS,
    )
    assert by_account.json()["total"] == 1
    assert by_account.json()["reportees"][0]["employee"]["employeeId"] == RAJ.employee_id

    no_match = client.get(
        "/api/manager/reportees", params={"project": "Gamma"}, headers=MANAGER_HEADERS
    )
    assert no_match.json()["total"] == 0
    assert no_match.json()["reportees"] == []


def test_reportee_board_without_page_params_serves_the_whole_filtered_list() -> None:
    rows = {
        ASHA.employee_id: evaluation("SELF_EVALUATION_COMPLETED", employee_id=ASHA.employee_id),
        OLEVIA.employee_id: evaluation("NOT_STARTED", employee_id=OLEVIA.employee_id),
        RAJ.employee_id: evaluation("NOT_STARTED", employee_id=RAJ.employee_id),
    }
    client, _ = make_manager_client(PAGED_ROSTER, rows=rows)

    response = client.get("/api/manager/reportees", headers=MANAGER_HEADERS)

    assert response.status_code == 200
    payload = response.json()
    assert len(payload["reportees"]) == 3
    assert payload["total"] == 3


def test_reportee_document_read_serves_submitted_only() -> None:
    rows = {ASHA.employee_id: evaluation("SELF_EVALUATION_IN_PROGRESS", employee_id=ASHA.employee_id)}
    client, _ = make_manager_client(ROSTER, rows=rows)
    response = client.get(
        f"/api/manager/reportees/{ASHA.employee_id}/evaluation", headers=MANAGER_HEADERS
    )

    assert response.status_code == 409
    assert response.json()["code"] == "review_not_completed"


def test_reportee_document_read_rejects_non_reportees() -> None:
    client, _ = make_manager_client(ROSTER)

    response = client.get(
        f"/api/manager/reportees/{VIKRAM.employee_id}/evaluation", headers=MANAGER_HEADERS
    )

    assert response.status_code == 403
    assert response.json()["code"] == "not_a_direct_reportee"


def test_reportee_document_read_carries_forward_commitments() -> None:
    rows = {ASHA.employee_id: evaluation("SELF_EVALUATION_COMPLETED", employee_id=ASHA.employee_id)}
    client, _ = make_manager_client(ROSTER, rows=rows)

    response = client.get(
        f"/api/manager/reportees/{ASHA.employee_id}/evaluation", headers=MANAGER_HEADERS
    )

    assert response.status_code == 200
    commitments = response.json()["forwardCommitments"]
    assert commitments == [
        {
            "commitment": "Own the intake rewrite",
            "support": "Lead mentoring",
            "managerComment": None,
        }
    ]


def test_opening_the_saved_review_flips_the_lifecycle_word() -> None:
    row = evaluation("SELF_EVALUATION_COMPLETED", employee_id=ASHA.employee_id)
    client, _ = make_manager_client(ROSTER, rows={ASHA.employee_id: row})

    response = client.get(
        f"/api/manager/reportees/{ASHA.employee_id}/evaluation", headers=MANAGER_HEADERS
    )

    assert response.status_code == 200
    assert response.json()["status"] == "manager_evaluation_in_progress"
    assert row.status == "MANAGER_EVALUATION_IN_PROGRESS"
    assert row.manager_started_at is not None


def test_opening_the_saved_review_before_the_window_stays_completed() -> None:
    # The route refuses before the window outright (403); this pins the
    # helper itself against a cycle whose manager end has passed.
    row = evaluation("SELF_EVALUATION_COMPLETED", employee_id=ASHA.employee_id)

    open_for_review(row, PASSED_CYCLE)

    assert row.status == "SELF_EVALUATION_COMPLETED"
    assert row.manager_started_at is None


def test_reopening_a_submitted_review_for_viewing_stays_completed() -> None:
    opened_at = datetime.datetime(2026, 2, 1, 9, 0, tzinfo=UTC)
    row = evaluation(
        "MANAGER_EVALUATION_COMPLETED",
        employee_id=ASHA.employee_id,
        manager_started_at=opened_at,
    )
    client, _ = make_manager_client(ROSTER, rows={ASHA.employee_id: row})

    response = client.get(
        f"/api/manager/reportees/{ASHA.employee_id}/evaluation", headers=MANAGER_HEADERS
    )

    assert response.status_code == 200
    assert response.json()["status"] == "manager_evaluation_completed"
    assert row.status == "MANAGER_EVALUATION_COMPLETED"
    assert row.manager_started_at == opened_at


def test_reportee_documents_list_serves_submitted_pair_only() -> None:
    rows = {
        ASHA.employee_id: evaluation(
            "SELF_EVALUATION_COMPLETED", employee_id=ASHA.employee_id, evaluation_id=7
        )
    }
    documents = [
        document(7, 3, "Asha_Menon_CY2025_Review.pdf", "application/pdf"),
        document(9, 4, "someone_else.png", "image/png"),
    ]
    client, _ = make_manager_client(ROSTER, rows=rows, documents=documents)

    response = client.get(
        f"/api/manager/reportees/{ASHA.employee_id}/documents", headers=MANAGER_HEADERS
    )

    assert response.status_code == 200
    payload = response.json()
    assert [one["documentId"] for one in payload["documents"]] == [3]
    assert payload["documents"][0]["fileName"] == "Asha_Menon_CY2025_Review.pdf"
    assert payload["documents"][0]["contentType"] == "application/pdf"
    assert payload["documents"][0]["sizeBytes"] == 4
    # The wire is metadata only — bytes ride the content route.
    assert "fileData" not in payload["documents"][0]
    assert "file_data" not in payload["documents"][0]


def test_reportee_documents_list_needs_the_review_submitted() -> None:
    rows = {
        ASHA.employee_id: evaluation(
            "SELF_EVALUATION_IN_PROGRESS", employee_id=ASHA.employee_id, evaluation_id=7
        )
    }
    client, _ = make_manager_client(
        ROSTER, rows=rows, documents=[document(7, 3, "draft.pdf", "application/pdf")]
    )

    response = client.get(
        f"/api/manager/reportees/{ASHA.employee_id}/documents", headers=MANAGER_HEADERS
    )

    assert response.status_code == 409
    assert response.json()["code"] == "review_not_completed"


def test_reportee_documents_list_rejects_non_reportees() -> None:
    client, _ = make_manager_client(ROSTER)

    response = client.get(
        f"/api/manager/reportees/{VIKRAM.employee_id}/documents", headers=MANAGER_HEADERS
    )

    assert response.status_code == 403
    assert response.json()["code"] == "not_a_direct_reportee"


def test_reportee_document_download_serves_stored_bytes() -> None:
    rows = {
        ASHA.employee_id: evaluation(
            "SELF_EVALUATION_COMPLETED", employee_id=ASHA.employee_id, evaluation_id=7
        )
    }
    client, _ = make_manager_client(
        ROSTER, rows=rows, documents=[document(7, 3, "Asha_2025.pdf", "application/pdf")]
    )

    response = client.get(
        f"/api/manager/reportees/{ASHA.employee_id}/documents/3/content",
        headers=MANAGER_HEADERS,
    )

    assert response.status_code == 200
    assert response.content == b"%PDF"
    assert response.headers["Content-Disposition"] == 'attachment; filename="Asha_2025.pdf"'


def test_reportee_document_download_answers_missing_for_other_rows_ids() -> None:
    rows = {
        ASHA.employee_id: evaluation(
            "SELF_EVALUATION_COMPLETED", employee_id=ASHA.employee_id, evaluation_id=7
        )
    }
    # id 4 hangs off another employee's evaluation — same envelope as absent.
    client, _ = make_manager_client(
        ROSTER, rows=rows, documents=[document(9, 4, "other.png", "image/png")]
    )

    response = client.get(
        f"/api/manager/reportees/{ASHA.employee_id}/documents/4/content",
        headers=MANAGER_HEADERS,
    )

    assert response.status_code == 404
    assert response.json()["code"] == "document_missing"


def email_document(
    evaluation_id: int, document_id: int, file_name: str, content_type: str
) -> SupportingDocument:
    return SupportingDocument(
        document_id=document_id,
        evaluation_id=evaluation_id,
        file_name=file_name,
        content_type=content_type,
        size_bytes=len(b"From: client@example.com\r\nSubject: Great work\r\n\r\nThank you for the excellent support this year."),
        file_data=b"From: client@example.com\r\nSubject: Great work\r\n\r\nThank you for the excellent support this year.",
    )


def test_reportee_email_document_preview_serves_parsed_fields() -> None:
    rows = {
        ASHA.employee_id: evaluation(
            "SELF_EVALUATION_COMPLETED", employee_id=ASHA.employee_id, evaluation_id=7
        )
    }
    client, _ = make_manager_client(
        ROSTER,
        rows=rows,
        documents=[
            email_document(7, 3, "client-note.eml", "message/rfc822"),
        ],
    )

    response = client.get(
        f"/api/manager/reportees/{ASHA.employee_id}/documents/3/preview",
        headers=MANAGER_HEADERS,
    )

    assert response.status_code == 200
    payload = response.json()
    assert payload["subject"] == "Great work"
    assert payload["sender"] == "client@example.com"
    assert payload["body"] == "Thank you for the excellent support this year."


def test_reportee_msg_document_preview_serves_parsed_fields() -> None:
    rows = {
        ASHA.employee_id: evaluation(
            "SELF_EVALUATION_COMPLETED", employee_id=ASHA.employee_id, evaluation_id=7
        )
    }
    sample = (Path(__file__).parent / "data" / "sample-outlook.msg").read_bytes()
    document = SupportingDocument(
        document_id=3,
        evaluation_id=7,
        file_name="award.msg",
        content_type="application/vnd.ms-outlook",
        size_bytes=len(sample),
        file_data=sample,
    )
    client, _ = make_manager_client(ROSTER, rows=rows, documents=[document])

    response = client.get(
        f"/api/manager/reportees/{ASHA.employee_id}/documents/3/preview",
        headers=MANAGER_HEADERS,
    )

    assert response.status_code == 200
    payload = response.json()
    assert payload["subject"] == "Test: multiple To recipients"
    assert payload["body"] == "Test email body."


def test_reportee_document_preview_refuses_non_email_types() -> None:
    rows = {
        ASHA.employee_id: evaluation(
            "SELF_EVALUATION_COMPLETED", employee_id=ASHA.employee_id, evaluation_id=7
        )
    }
    client, _ = make_manager_client(
        ROSTER, rows=rows, documents=[document(7, 3, "Asha_2025.pdf", "application/pdf")]
    )

    response = client.get(
        f"/api/manager/reportees/{ASHA.employee_id}/documents/3/preview",
        headers=MANAGER_HEADERS,
    )

    assert response.status_code == 406
    assert response.json()["code"] == "document_preview_unavailable"


def test_reportee_email_preview_serves_sanitized_html_and_no_500_without_plain_body(
    monkeypatch,
) -> None:
    """A styled HTML-only mail (the app's own notifications saved from
    Outlook) carries no plain body — the preview answers with the empty
    text and the message's markup, scripts stripped, never a 500."""
    from datetime import datetime, timezone

    from app.services import manager_view as manager_view_module
    from app.services.email_parsing import ParsedEmail

    def fake_parse(file_name: str, data: bytes) -> ParsedEmail:
        return ParsedEmail(
            subject="You are covering a review",
            sender="noreply@emids.com",
            recipients="reviewer@emids.com",
            sent_at=datetime(2026, 12, 21, 8, 16, 16, tzinfo=timezone.utc),
            body="",
            html="<html><body><p>Hello <b>styled</b> mail</p>"
            "<script>alert(1)</script></body></html>",
        )

    monkeypatch.setattr(manager_view_module, "parse_email", fake_parse)
    rows = {
        ASHA.employee_id: evaluation(
            "SELF_EVALUATION_COMPLETED", employee_id=ASHA.employee_id, evaluation_id=7
        )
    }
    document = SupportingDocument(
        document_id=3,
        evaluation_id=7,
        file_name="cover.msg",
        content_type="application/octet-stream",
        size_bytes=128,
        file_data=b"msg-bytes",
    )
    client, _ = make_manager_client(ROSTER, rows=rows, documents=[document])

    response = client.get(
        f"/api/manager/reportees/{ASHA.employee_id}/documents/3/preview",
        headers=MANAGER_HEADERS,
    )

    assert response.status_code == 200
    payload = response.json()
    assert payload["body"] == ""
    assert "<script" not in payload["html"].lower()
    assert "styled" in payload["html"]


def test_manager_comments_save_writes_question_columns() -> None:
    rows = {ASHA.employee_id: evaluation("SELF_EVALUATION_COMPLETED", employee_id=ASHA.employee_id)}
    client, _ = make_manager_client(ROSTER, rows=rows)

    response = client.patch(
        f"/api/manager/reportees/{ASHA.employee_id}/manager-comments",
        json={
            "managerComments": {
                "contribution": "Led the intake rewrite.",
                "strengths": "",
                "development": "",
                "support": "",
            },
            "managerRating": 4,
        },
        headers=MANAGER_HEADERS,
    )

    assert response.status_code == 200
    payload = response.json()
    assert payload["managerComments"]["contribution"] == "Led the intake rewrite."
    assert rows[ASHA.employee_id].q1_manager_comments == "Led the intake rewrite."
    assert rows[ASHA.employee_id].manager_rating == 4
    assert rows[ASHA.employee_id].manager_started_at is not None


def test_manager_comments_save_rejects_out_of_range_rating() -> None:
    rows = {ASHA.employee_id: evaluation("SELF_EVALUATION_COMPLETED", employee_id=ASHA.employee_id)}
    client, _ = make_manager_client(ROSTER, rows=rows)

    response = client.patch(
        f"/api/manager/reportees/{ASHA.employee_id}/manager-comments",
        json={"managerRating": 6},
        headers=MANAGER_HEADERS,
    )

    assert response.status_code == 400
    assert response.json()["code"] == "manager_rating_range"


def test_manager_comments_save_requires_a_submitted_review() -> None:
    rows = {ASHA.employee_id: evaluation("SELF_EVALUATION_IN_PROGRESS", employee_id=ASHA.employee_id)}
    client, _ = make_manager_client(ROSTER, rows=rows)

    response = client.patch(
        f"/api/manager/reportees/{ASHA.employee_id}/manager-comments",
        json={
            "managerComments": {
                "contribution": "x",
                "strengths": "",
                "development": "",
                "support": "",
            }
        },
        headers=MANAGER_HEADERS,
    )

    assert response.status_code == 409
    assert response.json()["code"] == "review_not_completed"


def test_meeting_calendar_lists_scheduled_owned_meetings() -> None:
    client, _ = make_manager_client(ROSTER)
    response = client.get("/api/manager/meetings", headers=MANAGER_HEADERS)

    assert response.status_code == 200
    payload = response.json()
    assert [one["employee"]["employeeId"] for one in payload["meetings"]] == [ASHA.employee_id]
    assert payload["meetings"][0]["startsAt"].startswith("2027-02-03")


def test_overlapping_same_pair_meeting_is_refused_with_conflict_detail() -> None:
    client, _ = make_manager_client(ROSTER)

    response = client.post(
        "/api/manager/meetings",
        json={
            "employeeId": ASHA.employee_id,
            "startsAt": "2027-02-03T15:30:00+05:30",
            "endsAt": "2027-02-03T16:30:00+05:30",
            "mode": "IN_PERSON",
            "title": "Rebooking",
        },
        headers=MANAGER_HEADERS,
    )

    assert response.status_code == 409
    body = response.json()
    assert body["code"] == "meeting_conflict"
    assert "Asha Menon" in body["detail"]
    # The warning modal's material: the busy meeting rides the payload.
    assert body["busyEmployeeName"] == "Asha Menon"
    assert body["sameReportee"] is True


def test_overlapping_meetings_with_other_reportees_are_refused() -> None:
    # One manager, one calendar: a slot booked with Olevia blocks Priya from
    # scheduling anyone else into the same window.
    client, _ = make_manager_client(
        ROSTER,
        meetings=[meeting(employee_id=OLEVIA.employee_id, employee_name=OLEVIA.employee_name)],
    )

    response = client.post(
        "/api/manager/meetings",
        json={
            "employeeId": ASHA.employee_id,
            "startsAt": "2027-02-03T15:45:00+05:30",
            "endsAt": "2027-02-03T16:15:00+05:30",
            "mode": "ONLINE",
        },
        headers=MANAGER_HEADERS,
    )

    assert response.status_code == 409
    body = response.json()
    assert body["code"] == "meeting_conflict"
    assert "Olevia Fernandes" in body["detail"]


def test_cancelled_meetings_do_not_block_other_reportees() -> None:
    client, _ = make_manager_client(
        ROSTER,
        meetings=[
            meeting(employee_id=OLEVIA.employee_id, employee_name=OLEVIA.employee_name, status="CANCELLED")
        ],
    )

    response = client.post(
        "/api/manager/meetings",
        json={
            "employeeId": ASHA.employee_id,
            "startsAt": "2027-02-03T15:45:00+05:30",
            "endsAt": "2027-02-03T16:15:00+05:30",
            "mode": "ONLINE",
        },
        headers=MANAGER_HEADERS,
    )

    assert response.status_code == 201
    assert response.json()["employee"]["employeeId"] == ASHA.employee_id


def test_back_to_back_slots_never_conflict() -> None:
    client, _ = make_manager_client(ROSTER)

    response = client.post(
        "/api/manager/meetings",
        json={
            "employeeId": ASHA.employee_id,
            "startsAt": "2027-02-03T11:00:00+05:30",
            "endsAt": "2027-02-03T12:00:00+05:30",
            "mode": "ONLINE",
        },
        headers=MANAGER_HEADERS,
    )

    assert response.status_code == 201


def test_cancel_frees_the_pair_slot() -> None:
    client, meetings_repo = make_manager_client(ROSTER)

    response = client.post("/api/manager/meetings/1/cancel", headers=MANAGER_HEADERS)

    assert response.status_code == 200
    assert response.json()["status"] == "CANCELLED"
    assert all(row.status == "CANCELLED" for row in meetings_repo.rows)

    retry = client.post(
        "/api/manager/meetings",
        json={
            "employeeId": ASHA.employee_id,
            "startsAt": "2027-02-03T10:30:00+05:30",
            "endsAt": "2027-02-03T11:30:00+05:30",
            "mode": "ONLINE",
        },
        headers=MANAGER_HEADERS,
    )
    assert retry.status_code == 201


def test_cancel_refuses_another_manager_s_meeting() -> None:
    client, _ = make_manager_client(
        ROSTER,
        meetings=[meeting(manager_id="EMP-OTHER", manager_name="Someone Else")],
    )

    response = client.post("/api/manager/meetings/1/cancel", headers=MANAGER_HEADERS)

    assert response.status_code == 403
    assert response.json()["code"] == "not_meeting_owner"


def _record_mail_sends(monkeypatch: object, fail: bool = False) -> dict[str, list[str]]:
    """Stub the mail module's network seams (token, sendMail, createEvent);
    the URLs each seam was asked to hit answer the sender-mailbox question."""
    urls: dict[str, list[str]] = {"sendmail": [], "events": []}

    async def token(settings: object) -> str:
        return "test-token"

    def send(url: str, headers: dict, payload: dict) -> None:
        if fail:
            raise mail.MailDeliveryError("graph down")
        urls["sendmail"].append(url)

    def create_event(url: str, headers: dict, payload: dict) -> dict:
        if fail:
            raise mail.MailDeliveryError("graph down")
        urls["events"].append(url)
        return {
            "id": "evt-123",
            "onlineMeeting": {"joinUrl": "https://teams.microsoft.com/l/meetup-join/abc"},
        }

    monkeypatch.setattr(mail, "_acquire_token", token)
    monkeypatch.setattr(mail, "_send_sync", send)
    monkeypatch.setattr(mail, "_create_event_sync", create_event)
    return urls


def test_reminder_leaves_under_the_manager_s_own_mailbox(monkeypatch) -> None:
    urls = _record_mail_sends(monkeypatch)
    client, _ = make_manager_client(
        ROSTER,
        evaluations={
            ASHA.employee_id: evaluation(
                "SELF_EVALUATION_IN_PROGRESS", employee_id=ASHA.employee_id
            )
        },
        mail_sender_address="noreply.myperformancehub@emids.com",
    )

    response = client.post(
        f"/api/manager/reportees/{ASHA.employee_id}/reminder",
        headers=MANAGER_HEADERS,
    )

    assert response.status_code == 200
    body = response.json()
    assert body["sent"] is True
    assert body["skipped"] is None
    assert len(urls["sendmail"]) == 1
    assert urllib.parse.unquote(urls["sendmail"][0]).endswith(
        f"/users/{MANAGER_EMAIL}/sendMail"
    )


def test_reminder_skips_an_already_submitted_reportee(monkeypatch) -> None:
    _record_mail_sends(monkeypatch)
    client, _ = make_manager_client(
        ROSTER,
        evaluations={
            ASHA.employee_id: evaluation(
                "SELF_EVALUATION_COMPLETED", employee_id=ASHA.employee_id
            )
        },
        mail_sender_address="noreply.myperformancehub@emids.com",
    )

    response = client.post(
        f"/api/manager/reportees/{ASHA.employee_id}/reminder",
        headers=MANAGER_HEADERS,
    )

    assert response.status_code == 200
    body = response.json()
    assert body["sent"] is False
    assert body["skipped"] == "already_submitted"


def test_reminder_refuses_a_non_reportee(monkeypatch) -> None:
    _record_mail_sends(monkeypatch)
    client, _ = make_manager_client(ROSTER, mail_sender_address="noreply@emids.com")

    response = client.post(
        f"/api/manager/reportees/{VIKRAM.employee_id}/reminder",
        headers=MANAGER_HEADERS,
    )

    assert response.status_code == 403
    assert response.json()["code"] == "not_a_direct_reportee"


def test_reminder_transport_failure_reads_sent_false(monkeypatch) -> None:
    _record_mail_sends(monkeypatch, fail=True)
    client, _ = make_manager_client(
        ROSTER,
        evaluations={
            ASHA.employee_id: evaluation(
                "SELF_EVALUATION_IN_PROGRESS", employee_id=ASHA.employee_id
            )
        },
        mail_sender_address="noreply@emids.com",
    )

    response = client.post(
        f"/api/manager/reportees/{ASHA.employee_id}/reminder",
        headers=MANAGER_HEADERS,
    )

    assert response.status_code == 200
    body = response.json()
    assert body["sent"] is False
    assert body["skipped"] is None


def test_meeting_create_sends_the_invite_from_the_manager_s_mailbox(monkeypatch) -> None:
    urls = _record_mail_sends(monkeypatch)
    client, meetings_repo = make_manager_client(
        ROSTER, mail_sender_address="noreply@emids.com"
    )

    response = client.post(
        "/api/manager/meetings",
        json={
            "employeeId": ASHA.employee_id,
            "startsAt": "2027-02-05T10:00:00+05:30",
            "endsAt": "2027-02-05T10:45:00+05:30",
            "mode": "ONLINE",
            "title": "Annual Performance Review Discussion",
        },
        headers=MANAGER_HEADERS,
    )

    assert response.status_code == 201
    # the calendar event posts to the manager's calendar (the hold) — no
    # attendee, so Outlook sends no second invitation
    assert len(urls["events"]) == 1
    assert urllib.parse.unquote(urls["events"][0]).endswith(
        f"/users/{MANAGER_EMAIL}/events"
    )
    # and the branded announcement mail rides the manager's sendMail
    assert len(urls["sendmail"]) == 1
    assert urllib.parse.unquote(urls["sendmail"][0]).endswith(
        f"/users/{MANAGER_EMAIL}/sendMail"
    )
    # the stored event id is the bridge the cancel/reconcile flows walk
    created = meetings_repo.rows[-1]
    assert created.calendar_event_id == "evt-123"


def test_meeting_cancel_deletes_the_outlook_event(monkeypatch) -> None:
    deleted: list[tuple[str, str]] = []

    async def record_delete(manager_email: str, event_id: str, settings: object) -> None:
        deleted.append((manager_email, event_id))

    monkeypatch.setattr(meeting_service, "delete_meeting_event", record_delete)
    client, _ = make_manager_client(
        ROSTER,
        meetings=[meeting(calendar_event_id="evt-123")],
    )

    response = client.post("/api/manager/meetings/1/cancel", headers=MANAGER_HEADERS)

    assert response.status_code == 200
    assert deleted == [(MANAGER_EMAIL, "evt-123")]


def test_meetings_read_reconciles_with_the_outlook_calendar(monkeypatch) -> None:
    calls: list[str] = []

    async def exists(manager_email: str, event_id: str, settings: object) -> bool:
        calls.append(event_id)
        return False

    monkeypatch.setattr(meeting_service, "calendar_event_exists", exists)
    client, meetings_repo = make_manager_client(
        ROSTER,
        meetings=[meeting(calendar_event_id="evt-123")],
    )

    response = client.get("/api/manager/meetings", headers=MANAGER_HEADERS)

    assert response.status_code == 200
    assert calls == ["evt-123"]
    # the Outlook deletion became the schedule's own status move
    assert all(row.status == "CANCELLED" for row in meetings_repo.rows)
    assert response.json()["meetings"] == []


def test_meeting_create_rejects_a_slot_in_the_past() -> None:
    client, _ = make_manager_client(ROSTER)

    response = client.post(
        "/api/manager/meetings",
        json={
            "employeeId": ASHA.employee_id,
            "startsAt": "2020-01-05T10:00:00+05:30",
            "endsAt": "2020-01-05T10:45:00+05:30",
            "mode": "ONLINE",
        },
        headers=MANAGER_HEADERS,
    )

    assert response.status_code == 422
    body = response.json()
    assert body["code"] == "meeting_in_past"


def test_meeting_create_rejects_a_window_that_runs_backwards() -> None:
    client, _ = make_manager_client(ROSTER)

    response = client.post(
        "/api/manager/meetings",
        json={
            "employeeId": ASHA.employee_id,
            "startsAt": "2027-02-03T15:00:00+05:30",
            "endsAt": "2027-02-03T14:00:00+05:30",
            "mode": "ONLINE",
        },
        headers=MANAGER_HEADERS,
    )

    assert response.status_code == 422
    assert response.json()["code"] == "meeting_window_invalid"


# Manager window gate ----------------------------------------------------------


def test_board_read_answers_before_the_window() -> None:
    # The view is visible from the cycle's start: the team board and the
    # coverage reads answer even before the manager window, so a manager can
    # watch the team's submission progress while the actions stay locked.
    client, _ = make_manager_client(ROSTER, cycle=CYCLE)

    assert client.get("/api/manager/reportees", headers=MANAGER_HEADERS).status_code == 200
    assert client.get("/api/manager/delegations", headers=MANAGER_HEADERS).status_code == 200
    assert (
        client.get("/api/manager/delegated-reviews", headers=MANAGER_HEADERS).status_code
        == 200
    )


def test_reminder_answers_before_the_window(monkeypatch) -> None:
    # The nudge is deliberately exempt from the window: a manager pushes an
    # unfinished employee form toward submission before their own review
    # phase begins. The same skip rule keeps submitted forms quiet.
    urls = _record_mail_sends(monkeypatch)
    client, _ = make_manager_client(
        ROSTER,
        cycle=CYCLE,
        evaluations={
            ASHA.employee_id: evaluation(
                "SELF_EVALUATION_IN_PROGRESS", employee_id=ASHA.employee_id
            )
        },
        mail_sender_address="noreply.myperformancehub@emids.com",
    )

    response = client.post(
        f"/api/manager/reportees/{ASHA.employee_id}/reminder",
        headers=MANAGER_HEADERS,
    )

    assert response.status_code == 200
    body = response.json()
    assert body["sent"] is True
    assert body["skipped"] is None
    assert len(urls["sendmail"]) == 1


def test_every_action_route_refused_before_the_window() -> None:
    client, _ = make_manager_client(ROSTER, cycle=CYCLE)

    assert client.get("/api/manager/meetings", headers=MANAGER_HEADERS).status_code == 403
    assert (
        client.get("/api/manager/reportees/export/forms", headers=MANAGER_HEADERS).status_code
        == 403
    )
    assert (
        client.get("/api/manager/reportees/export/status", headers=MANAGER_HEADERS).status_code
        == 403
    )
    assert (
        client.get(
            f"/api/manager/reportees/{ASHA.employee_id}/evaluation",
            headers=MANAGER_HEADERS,
        ).status_code
        == 403
    )
    assert (
        client.patch(
            f"/api/manager/reportees/{ASHA.employee_id}/manager-comments",
            json={"managerComments": {"contribution": "x", "strengths": "", "development": "", "support": ""}},
            headers=MANAGER_HEADERS,
        ).status_code
        == 403
    )
    assert (
        client.post(
            f"/api/manager/reportees/{ASHA.employee_id}/submit-review",
            headers=MANAGER_HEADERS,
        ).status_code
        == 403
    )


def test_status_still_answers_before_the_window() -> None:
    # The probe is not team data: the SPA asks it before the window to decide
    # where a manager may go, so it keeps its roster-only verdict.
    client, _ = make_manager_client(ROSTER, cycle=CYCLE)

    response = client.get("/api/manager/status", headers=MANAGER_HEADERS)

    assert response.status_code == 200
    assert response.json()["isManager"] is True


def test_gate_serves_once_the_window_has_begun() -> None:
    client, _ = make_manager_client(ROSTER, cycle=MANAGER_OPEN_CYCLE)

    response = client.get("/api/manager/reportees", headers=MANAGER_HEADERS)

    assert response.status_code == 200


def test_gate_refused_without_a_configured_cycle() -> None:
    client, _ = make_manager_client(ROSTER, cycle=None)

    response = client.get("/api/manager/reportees", headers=MANAGER_HEADERS)

    assert response.status_code == 404
    assert response.json()["code"] == "cycle_missing"


# Exports ----------------------------------------------------------------------

#: One submitted review (with its signature stamp) beside one still in the
#: employee's hands — the whole submitted-vs-pending split the two exports
#: speak in.
EXPORT_ROWS = {
    ASHA.employee_id: evaluation(
        "SELF_EVALUATION_COMPLETED",
        employee_id=ASHA.employee_id,
        employee_signed_at=datetime.datetime(2026, 12, 7, 9, 30, tzinfo=UTC),
    ),
    OLEVIA.employee_id: evaluation("NOT_STARTED", employee_id=OLEVIA.employee_id),
}


def test_reportee_forms_export_serves_submitted_only() -> None:
    client, _ = make_manager_client(ROSTER, rows=EXPORT_ROWS)

    response = client.get("/api/manager/reportees/export/forms", headers=MANAGER_HEADERS)

    assert response.status_code == 200
    payload = response.json()
    assert payload["total"] == 1
    assert [one["employee"]["employeeId"] for one in payload["evaluations"]] == [
        ASHA.employee_id
    ]


def test_reportee_forms_export_narrows_by_the_board_words() -> None:
    client, _ = make_manager_client(ROSTER, rows=EXPORT_ROWS)

    picked = client.get(
        "/api/manager/reportees/export/forms",
        params={"employeeId": ASHA.employee_id},
        headers=MANAGER_HEADERS,
    )
    assert picked.status_code == 200
    assert picked.json()["total"] == 1

    pending_pick = client.get(
        "/api/manager/reportees/export/forms",
        params={"employeeId": OLEVIA.employee_id},
        headers=MANAGER_HEADERS,
    )
    assert pending_pick.status_code == 200
    assert pending_pick.json()["total"] == 0

    by_search = client.get(
        "/api/manager/reportees/export/forms",
        params={"search": "Asha"},
        headers=MANAGER_HEADERS,
    )
    assert by_search.json()["total"] == 1

    no_match = client.get(
        "/api/manager/reportees/export/forms",
        params={"search": "Vikram"},
        headers=MANAGER_HEADERS,
    )
    assert no_match.json()["total"] == 0

    by_status = client.get(
        "/api/manager/reportees/export/forms",
        params={"status": "not_started"},
        headers=MANAGER_HEADERS,
    )
    assert by_status.json()["total"] == 0


def test_reportee_status_export_speaks_the_board_words() -> None:
    client, _ = make_manager_client(ROSTER, rows=EXPORT_ROWS)

    response = client.get("/api/manager/reportees/export/status", headers=MANAGER_HEADERS)

    assert response.status_code == 200
    assert (response.headers.get("content-type") or "").startswith("application/csv")
    assert response.headers["content-disposition"].endswith('team-review-status.csv"')
    assert "Form Status,Submitted Date,Edited By,Last Edited At" in response.text
    assert "Ready for your review" in response.text
    assert "2026-12-07" in response.text
    assert "Self-evaluation not started" in response.text
    # Only the manager's direct reports ride the export.
    assert VIKRAM.employee_id not in response.text


def test_reportee_status_export_carries_the_edit_trail() -> None:
    # One review edited by two people (the delegate's touch newest), one
    # never touched — the column pair answers "who edited this person" and
    # stays blank where no save has happened.
    rows = {
        ASHA.employee_id: evaluation(
            "SELF_EVALUATION_COMPLETED",
            employee_id=ASHA.employee_id,
            edit_history=[
                {
                    "by": OLEVIA.employee_id,
                    "name": OLEVIA.employee_name,
                    "at": "2026-12-10T10:00:00+00:00",
                    "viaDelegation": True,
                },
                {
                    "by": MANAGER.employee_id,
                    "name": MANAGER.employee_name,
                    "at": "2026-12-09T09:00:00+00:00",
                    "viaDelegation": False,
                },
            ],
        ),
        OLEVIA.employee_id: evaluation("NOT_STARTED", employee_id=OLEVIA.employee_id),
    }
    client, _ = make_manager_client(ROSTER, rows=rows)

    response = client.get("/api/manager/reportees/export/status", headers=MANAGER_HEADERS)

    assert response.status_code == 200
    parsed = list(csv.DictReader(io.StringIO(response.text.lstrip("\ufeff"))))
    by_id = {row["Employee ID"]: row for row in parsed}
    # Newest first, one cell per editor, "; "-joined so commas in names
    # never split the cell.
    assert by_id[ASHA.employee_id]["Edited By"] == (
        "Olevia Fernandes; Priya Raghavan"
    )
    assert by_id[ASHA.employee_id]["Last Edited At"] == "2026-12-10T10:00:00+00:00"
    # The untouched review answers blank, not a placeholder word.
    assert by_id[OLEVIA.employee_id]["Edited By"] == ""
    assert by_id[OLEVIA.employee_id]["Last Edited At"] == ""


def test_reportee_status_export_narrows_by_the_board_words() -> None:
    client, _ = make_manager_client(ROSTER, rows=EXPORT_ROWS)

    picked = client.get(
        "/api/manager/reportees/export/status",
        params={"employeeId": ASHA.employee_id},
        headers=MANAGER_HEADERS,
    )
    assert picked.status_code == 200
    assert ASHA.employee_id in picked.text
    assert OLEVIA.employee_id not in picked.text


def test_reportee_exports_refuse_non_managers() -> None:
    client, _ = make_manager_client(ROSTER, rows=EXPORT_ROWS)

    assert (
        client.get("/api/manager/reportees/export/forms", headers=VIKRAM_HEADERS).status_code
        == 403
    )
    assert (
        client.get("/api/manager/reportees/export/status", headers=VIKRAM_HEADERS).status_code
        == 403
    )


# The Reviewing Manager export column -----------------------------------------


class StubDelegationRepository:
    """The delegating side's read mirrored: ACTIVE grants of the manager,
    inside their window — the temporal rule the real repository applies."""

    def __init__(self, rows: list[ManagerDelegation] | None = None) -> None:
        self.rows = rows or []

    async def active_by_manager(self, manager_id: str) -> list[ManagerDelegation]:
        return [
            row
            for row in self.rows
            if row.delegating_manager_id == manager_id
            and row.status == "ACTIVE"
        ]

    async def active_for_delegate(
        self, delegate_id: str, today: datetime.date
    ) -> list[ManagerDelegation]:
        return [
            row
            for row in self.rows
            if row.delegate_id == delegate_id
            and row.status == "ACTIVE"
            and (row.starts_on is None or row.starts_on <= today)
            and (row.ends_on is None or row.ends_on >= today)
        ]

    async def active_for_delegating(
        self, manager_id: str, today: datetime.date
    ) -> list[ManagerDelegation]:
        return [
            row
            for row in self.rows
            if row.delegating_manager_id == manager_id
            and row.status == "ACTIVE"
            and (row.starts_on is None or row.starts_on <= today)
            and (row.ends_on is None or row.ends_on >= today)
        ]


def delegation(**overrides: object) -> ManagerDelegation:
    row = ManagerDelegation(
        delegation_id=1,
        delegating_manager_id=MANAGER.employee_id,
        delegate_id=OLEVIA.employee_id,
        employee_ids=None,
        cycle_id=1,
        assigned_by="MANAGER",
        status="ACTIVE",
        starts_on=None,
        ends_on=None,
    )
    for key, value in overrides.items():
        setattr(row, key, value)
    return row


def test_status_export_names_the_delegate_when_covered() -> None:
    rows = {
        ASHA.employee_id: evaluation(
            "SELF_EVALUATION_COMPLETED", employee_id=ASHA.employee_id
        )
    }
    client, _ = make_manager_client(ROSTER, rows=rows, delegations=[delegation()])

    response = client.get(
        "/api/manager/reportees/export/status", headers=MANAGER_HEADERS
    )

    assert response.status_code == 200
    parsed = list(csv.DictReader(io.StringIO(response.text.lstrip("\ufeff"))))
    assert "Reviewing Manager" in parsed[0]
    # The team-wide grant: every reportee's review reads the delegate's name.
    assert all(row["Reviewing Manager"] == "Olevia Fernandes" for row in parsed)


def test_status_export_names_the_manager_when_not_covered() -> None:
    rows = {
        ASHA.employee_id: evaluation(
            "SELF_EVALUATION_COMPLETED", employee_id=ASHA.employee_id
        )
    }
    # A grant whose window has not begun covers nobody yet — the manager's
    # own name answers for every reportee.
    client, _ = make_manager_client(
        ROSTER,
        rows=rows,
        delegations=[delegation(starts_on=datetime.date(2027, 6, 1))],
    )

    response = client.get(
        "/api/manager/reportees/export/status", headers=MANAGER_HEADERS
    )

    assert response.status_code == 200
    parsed = list(csv.DictReader(io.StringIO(response.text.lstrip("\ufeff"))))
    assert all(row["Reviewing Manager"] == "Priya Raghavan" for row in parsed)


def test_status_export_covers_only_the_listed_employees() -> None:
    rows = {
        ASHA.employee_id: evaluation(
            "SELF_EVALUATION_COMPLETED", employee_id=ASHA.employee_id
        )
    }
    client, _ = make_manager_client(
        ROSTER,
        rows=rows,
        delegations=[delegation(employee_ids=[ASHA.employee_id])],
    )

    response = client.get(
        "/api/manager/reportees/export/status", headers=MANAGER_HEADERS
    )

    assert response.status_code == 200
    parsed = list(csv.DictReader(io.StringIO(response.text.lstrip("\ufeff"))))
    by_id = {row["Employee ID"]: row["Reviewing Manager"] for row in parsed}
    assert by_id[ASHA.employee_id] == "Olevia Fernandes"
    assert by_id[OLEVIA.employee_id] == "Priya Raghavan"


# The manager_reviewed_by stamp -------------------------------------------------


def test_manager_comments_save_stamps_the_owner() -> None:
    rows = {
        ASHA.employee_id: evaluation(
            "SELF_EVALUATION_COMPLETED", employee_id=ASHA.employee_id
        )
    }
    client, _ = make_manager_client(ROSTER, rows=rows)

    response = client.patch(
        f"/api/manager/reportees/{ASHA.employee_id}/manager-comments",
        json={
            "managerComments": {
                "contribution": "x",
                "strengths": "",
                "development": "",
                "support": "",
            }
        },
        headers=MANAGER_HEADERS,
    )

    assert response.status_code == 200
    assert rows[ASHA.employee_id].manager_reviewed_by == MANAGER.employee_id


# The edit history trail --------------------------------------------------------


def test_manager_comments_save_records_the_owner_in_the_edit_history() -> None:
    rows = {
        ASHA.employee_id: evaluation(
            "SELF_EVALUATION_COMPLETED", employee_id=ASHA.employee_id
        )
    }
    client, _ = make_manager_client(ROSTER, rows=rows)

    response = client.patch(
        f"/api/manager/reportees/{ASHA.employee_id}/manager-comments",
        json={
            "managerComments": {
                "contribution": "x",
                "strengths": "",
                "development": "",
                "support": "",
            }
        },
        headers=MANAGER_HEADERS,
    )

    assert response.status_code == 200
    row = rows[ASHA.employee_id]
    history = row.edit_history
    assert history is not None and len(history) == 1
    assert history[0]["by"] == MANAGER.employee_id
    assert history[0]["name"] == MANAGER.employee_name
    assert history[0]["viaDelegation"] is False
    assert row.manager_edited_at is not None
    # The wire carries the trail too — the newest entry first.
    payload = response.json()
    assert payload["editHistory"][0]["name"] == MANAGER.employee_name
    assert payload["editHistory"][0]["viaDelegation"] is False
    assert payload["managerEditedAt"] is not None


def test_edit_history_keeps_one_entry_per_editor_newest_first() -> None:
    rows = {
        ASHA.employee_id: evaluation(
            "SELF_EVALUATION_COMPLETED", employee_id=ASHA.employee_id
        )
    }
    client, _ = make_manager_client(ROSTER, rows=rows)
    patch = {
        "managerComments": {
            "contribution": "x",
            "strengths": "",
            "development": "",
            "support": "",
        }
    }

    first = client.patch(
        f"/api/manager/reportees/{ASHA.employee_id}/manager-comments",
        json=patch,
        headers=MANAGER_HEADERS,
    )
    second = client.patch(
        f"/api/manager/reportees/{ASHA.employee_id}/manager-comments",
        json=patch,
        headers=MANAGER_HEADERS,
    )

    assert first.status_code == 200 and second.status_code == 200
    history = rows[ASHA.employee_id].edit_history
    # One entry per editor: the manager's second save updates their
    # timestamp in place instead of stacking a duplicate row.
    assert history is not None and len(history) == 1
    assert history[0]["by"] == MANAGER.employee_id
    # The second save's timestamp wins.
    assert history[0]["at"] >= first.headers.get("date", "")


def test_submit_records_the_editor_in_the_edit_history() -> None:
    rows = {
        ASHA.employee_id: evaluation(
            "MANAGER_EVALUATION_IN_PROGRESS",
            employee_id=ASHA.employee_id,
            manager_rating=4,
            manager_overall_comments="A strong year.",
            promotion_recommendation="NO",
            q1_manager_comments="Drove the intake rewrite.",
            q2_manager_comments="Dependable.",
            q3_manager_comments="Grows into design reviews.",
            q4_manager_comments="Mentors well.",
        )
    }
    client, _ = make_manager_client(ROSTER, rows=rows)

    response = client.post(
        f"/api/manager/reportees/{ASHA.employee_id}/submit-review",
        headers=MANAGER_HEADERS,
    )

    assert response.status_code == 200
    row = rows[ASHA.employee_id]
    history = row.edit_history
    assert history is not None and len(history) == 1
    assert history[0]["by"] == MANAGER.employee_id
    assert history[0]["name"] == MANAGER.employee_name
    assert row.manager_edited_at is not None

def test_conflict_refusal_carries_the_cross_reportee_modal_material() -> None:
    client, _ = make_manager_client(
        ROSTER,
        meetings=[meeting(employee_id=OLEVIA.employee_id, employee_name=OLEVIA.employee_name)],
    )

    response = client.post(
        "/api/manager/meetings",
        json={
            "employeeId": ASHA.employee_id,
            "startsAt": "2027-02-03T15:45:00+05:30",
            "endsAt": "2027-02-03T16:15:00+05:30",
            "mode": "ONLINE",
        },
        headers=MANAGER_HEADERS,
    )

    assert response.status_code == 409
    body = response.json()
    assert body["busyEmployeeName"] == OLEVIA.employee_name
    assert body["sameReportee"] is False
    assert body["busyStartsAt"].startswith("2027-02-03T10:00")


def test_override_conflict_schedules_through_the_clash() -> None:
    # The warning modal's Yes: the same overlapping draft retried with
    # overrideConflict schedules even though the probe found the clash.
    client, _ = make_manager_client(
        ROSTER,
        meetings=[meeting(employee_id=OLEVIA.employee_id, employee_name=OLEVIA.employee_name)],
    )

    response = client.post(
        "/api/manager/meetings",
        json={
            "employeeId": ASHA.employee_id,
            "startsAt": "2027-02-03T15:45:00+05:30",
            "endsAt": "2027-02-03T16:15:00+05:30",
            "mode": "ONLINE",
            "overrideConflict": True,
        },
        headers=MANAGER_HEADERS,
    )

    assert response.status_code == 201
    assert response.json()["employee"]["employeeId"] == ASHA.employee_id


def test_same_reportee_override_schedules_the_double_booking() -> None:
    client, _ = make_manager_client(ROSTER)

    response = client.post(
        "/api/manager/meetings",
        json={
            "employeeId": ASHA.employee_id,
            "startsAt": "2027-02-03T15:30:00+05:30",
            "endsAt": "2027-02-03T16:30:00+05:30",
            "mode": "IN_PERSON",
            "overrideConflict": True,
        },
        headers=MANAGER_HEADERS,
    )

    assert response.status_code == 201


def test_default_create_still_refuses_the_overlap() -> None:
    # The hard 409 remains the first create's verdict — the modal only
    # exists because the server found the clash.
    client, _ = make_manager_client(
        ROSTER,
        meetings=[meeting(employee_id=OLEVIA.employee_id, employee_name=OLEVIA.employee_name)],
    )

    response = client.post(
        "/api/manager/meetings",
        json={
            "employeeId": ASHA.employee_id,
            "startsAt": "2027-02-03T15:45:00+05:30",
            "endsAt": "2027-02-03T16:15:00+05:30",
            "mode": "ONLINE",
            "overrideConflict": False,
        },
        headers=MANAGER_HEADERS,
    )

    assert response.status_code == 409
    assert response.json()["code"] == "meeting_conflict"
