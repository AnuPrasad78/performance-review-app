"""POST/GET/DELETE /api/evaluations/me/documents and the admin content route
contracts: the upload validation seam, immutability after submission, the
deadline guard, and object-level ownership (never another employee's bytes).
Repositories are stubbed, so no database is involved."""

import datetime

from fastapi.testclient import TestClient
from sqlalchemy.exc import IntegrityError

from app.core.config import Settings, get_settings
from app.main import create_app
from app.models.document import SupportingDocument
from app.models.review_cycle import ReviewCycle
from app.repositories.document_repository import get_document_repository
from app.repositories.employee_repository import get_employee_repository
from app.repositories.evaluation_repository import get_evaluation_repository
from app.repositories.review_cycle_repository import get_review_cycle_repository
from tests.evaluation_fixtures import (
    CYCLE,
    IDENTITY,
    PASSED_CYCLE,
    _StubCycleRepository,
    evaluation,
    make_client,
    roster_employee,
)


class _FakeDuplicate:
    pgcode = "23505"


class MutableDocumentRepository:
    """In-memory document ledger: collects whatever the upload accepted and
    enforces the constraint the real table carries (unique evaluation file
    name) the same way the database does — an IntegrityError at add time."""

    def __init__(self, rows: list[SupportingDocument] | None = None) -> None:
        self.rows = list(rows or [])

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

    async def get_by_id(self, document_id: int) -> SupportingDocument | None:
        return next((row for row in self.rows if row.document_id == document_id), None)

    async def add(self, document: SupportingDocument) -> None:
        if any(
            row.evaluation_id == document.evaluation_id
            and row.file_name == document.file_name
            for row in self.rows
        ):
            raise IntegrityError("dup", {}, _FakeDuplicate())
        document.document_id = len(self.rows) + 1
        self.rows.append(document)

    async def load_data(self, document: SupportingDocument) -> bytes:
        return document.file_data

    async def delete(self, document: SupportingDocument) -> None:
        self.rows.remove(document)


def document(
    document_id: int = 1,
    evaluation_id: int = 42,
    file_name: str = "cert.pdf",
    content_type: str = "application/pdf",
    data: bytes = b"pdf-bytes",
) -> SupportingDocument:
    return SupportingDocument(
        document_id=document_id,
        evaluation_id=evaluation_id,
        file_name=file_name,
        content_type=content_type,
        size_bytes=len(data),
        file_data=data,
    )


def self_eval_row():
    return evaluation("SELF_EVALUATION_IN_PROGRESS", evaluation_id=42)


def make_document_client(
    evaluation_row=None,
    cycle=CYCLE,
    document_rows: list[SupportingDocument] | None = None,
    employee=None,
    settings: Settings | None = None,
) -> tuple[TestClient, MutableDocumentRepository]:
    employee = employee if employee is not None else roster_employee()
    client, _evaluations = make_client(
        employee=employee,
        cycle=cycle,
        evaluation_row=(
            evaluation_row if evaluation_row is not None else self_eval_row()
        ),
        settings=settings,
    )
    documents = MutableDocumentRepository(document_rows)
    client.app.dependency_overrides[get_document_repository] = lambda: documents
    return client, documents


def upload(
    client: TestClient,
    name: str = "acm.pdf",
    content: bytes = b"pdf",
    content_type: str = "application/pdf",
) -> object:
    return client.post(
        "/api/evaluations/me/documents",
        files={"file": (name, content, content_type)},
        headers=IDENTITY,
    )


def test_upload_returns_metadata_without_bytes() -> None:
    client, documents = make_document_client()

    response = upload(client)

    assert response.status_code == 201
    body = response.json()
    assert body["fileName"] == "acm.pdf"
    assert body["contentType"] == "application/pdf"
    assert body["sizeBytes"] == 3
    assert "fileData" not in body
    assert documents.rows[0].file_data == b"pdf"


def test_upload_is_rejected_over_the_ceiling() -> None:
    settings = Settings(
        database_url="postgresql+asyncpg://ignored:ignored@localhost:5432/ignored",
        documents_max_upload_bytes=1024,
    )
    client, documents = make_document_client(settings=settings)

    response = upload(client, content=b"x" * 2048)

    assert response.status_code == 413
    assert response.json()["code"] == "document_too_large"
    assert documents.rows == []


def test_upload_counts_the_whole_attachment_set_against_the_ceiling() -> None:
    """Individually-legal files are no license to stack: each new upload
    carries the bytes already attached, so the set itself stays under."""
    settings = Settings(
        database_url="postgresql+asyncpg://ignored:ignored@localhost:5432/ignored",
        documents_max_upload_bytes=1024,
    )
    client, documents = make_document_client(settings=settings)

    within = upload(client, name="first.pdf", content=b"x" * 600)
    over = upload(client, name="second.pdf", content=b"x" * 600)

    assert within.status_code == 201
    assert over.status_code == 413
    assert over.json()["code"] == "document_too_large"
    assert len(documents.rows) == 1


def test_upload_fits_again_once_a_peer_is_deleted() -> None:
    settings = Settings(
        database_url="postgresql+asyncpg://ignored:ignored@localhost:5432/ignored",
        documents_max_upload_bytes=1024,
    )
    client, documents = make_document_client(
        settings=settings,
        document_rows=[document(document_id=1, evaluation_id=42, data=b"x" * 900)],
    )

    blocked = upload(client, name="new.pdf", content=b"x" * 600)
    client.delete("/api/evaluations/me/documents/1", headers=IDENTITY)
    freed = upload(client, name="new.pdf", content=b"x" * 600)

    assert blocked.status_code == 413
    assert freed.status_code == 201
    assert [row.file_name for row in documents.rows] == ["new.pdf"]


def test_upload_with_a_disallowed_extension_is_rejected() -> None:
    client, _documents = make_document_client()

    response = upload(
        client, name="tool.exe", content=b"MZ", content_type="application/octet-stream"
    )

    assert response.status_code == 400
    assert response.json()["code"] == "document_extension_not_allowed"


def test_upload_with_a_lying_content_type_is_rejected() -> None:
    client, _documents = make_document_client()

    response = upload(
        client, name="photo.pdf", content=b"%PDF", content_type="image/jpeg"
    )

    assert response.status_code == 400
    assert response.json()["code"] == "document_content_type_not_allowed"


def test_upload_accepts_email_attachments() -> None:
    """The .eml/.msg pairs pass the same three-way seam: extension, content
    type, and the two agreeing."""
    client, documents = make_document_client()

    eml = upload(
        client,
        name="client-note.eml",
        content=b"From: x\r\nSubject: thanks\r\n",
        content_type="message/rfc822",
    )
    msg = upload(
        client,
        name="award.msg",
        content=b"\xd0\xcf\x11\xe0",
        content_type="application/vnd.ms-outlook",
    )

    assert eml.status_code == 201
    assert msg.status_code == 201
    assert documents.rows[0].file_name == "client-note.eml"
    assert documents.rows[0].content_type == "message/rfc822"
    assert documents.rows[1].file_name == "award.msg"
    assert documents.rows[1].content_type == "application/vnd.ms-outlook"


def test_upload_of_email_files_with_mismatched_types_is_rejected() -> None:
    client, _documents = make_document_client()

    response = upload(
        client, name="note.eml", content=b"From: x", content_type="image/png"
    )

    assert response.status_code == 400
    assert response.json()["code"] == "document_content_type_not_allowed"


def test_upload_accepts_octet_stream_for_email_files() -> None:
    """Files saved out of Outlook arrive as the generic octet stream; the
    email family alone may carry it."""
    client, documents = make_document_client()

    eml = upload(
        client, name="client-note.eml", content=b"From: x", content_type="application/octet-stream"
    )
    msg = upload(
        client, name="award.msg", content=b"\xd0\xcf\x11\xe0", content_type="application/octet-stream"
    )

    assert eml.status_code == 201
    assert msg.status_code == 201
    assert documents.rows[0].content_type == "application/octet-stream"
    assert documents.rows[1].content_type == "application/octet-stream"


def test_upload_refuses_octet_stream_outside_the_email_family() -> None:
    client, _documents = make_document_client()

    response = upload(
        client, name="cert.pdf", content=b"%PDF", content_type="application/octet-stream"
    )

    assert response.status_code == 400
    assert response.json()["code"] == "document_content_type_not_allowed"


def test_upload_of_an_empty_file_is_rejected() -> None:
    client, _documents = make_document_client()

    response = upload(client, content=b"")

    assert response.status_code == 400
    assert response.json()["code"] == "document_empty"


def test_upload_with_a_path_in_the_name_is_rejected() -> None:
    client, _documents = make_document_client()

    response = upload(client, name="../escape.pdf")

    assert response.status_code == 400
    assert response.json()["code"] == "document_name_invalid"


def test_upload_with_a_duplicate_name_conflicts() -> None:
    client, documents = make_document_client()

    first = upload(client)
    second = upload(client)

    assert first.status_code == 201
    assert second.status_code == 409
    assert second.json()["code"] == "document_name_conflict"
    assert len(documents.rows) == 1


def test_list_returns_the_metadata_only() -> None:
    client, _documents = make_document_client(
        document_rows=[document(document_id=1, evaluation_id=42)]
    )

    listing = client.get("/api/evaluations/me/documents", headers=IDENTITY)

    assert listing.status_code == 200
    rows = listing.json()["documents"]
    assert [row["fileName"] for row in rows] == ["cert.pdf"]
    assert [row["documentId"] for row in rows] == [1]
    assert all("fileData" not in row for row in rows)


def test_download_serves_the_bytes_and_disposition() -> None:
    client, _documents = make_document_client(
        document_rows=[document(document_id=1, evaluation_id=42)]
    )

    response = client.get("/api/evaluations/me/documents/1/content", headers=IDENTITY)

    assert response.status_code == 200
    assert response.content == b"pdf-bytes"
    assert response.headers["content-type"] == "application/pdf"
    assert 'filename="cert.pdf"' in response.headers["content-disposition"]


def test_download_of_another_employee_document_is_a_missing_404() -> None:
    client, _documents = make_document_client(
        document_rows=[document(document_id=9, evaluation_id=999)]
    )

    response = client.get("/api/evaluations/me/documents/9/content", headers=IDENTITY)

    assert response.status_code == 404
    assert response.json()["code"] == "document_missing"


def test_delete_removes_the_row() -> None:
    client, documents = make_document_client(
        document_rows=[document(document_id=1, evaluation_id=42)]
    )

    response = client.delete("/api/evaluations/me/documents/1", headers=IDENTITY)

    assert response.status_code == 204
    assert documents.rows == []


def test_delete_of_an_unknown_id_is_a_missing_404() -> None:
    client, _documents = make_document_client()

    response = client.delete("/api/evaluations/me/documents/7", headers=IDENTITY)

    assert response.status_code == 404
    assert response.json()["code"] == "document_missing"


def test_upload_is_frozen_after_submission() -> None:
    client, documents = make_document_client(
        evaluation_row=evaluation("SELF_EVALUATION_COMPLETED", evaluation_id=42)
    )

    response = upload(client)

    assert response.status_code == 409
    assert response.json()["code"] == "review_frozen"
    assert documents.rows == []


def test_delete_is_frozen_after_submission() -> None:
    client, documents = make_document_client(
        evaluation_row=evaluation("SELF_EVALUATION_COMPLETED", evaluation_id=42),
        document_rows=[document(document_id=1, evaluation_id=42)],
    )

    response = client.delete("/api/evaluations/me/documents/1", headers=IDENTITY)

    assert response.status_code == 409
    assert response.json()["code"] == "review_frozen"
    assert len(documents.rows) == 1


def test_upload_after_the_deadline_is_rejected() -> None:
    client, documents = make_document_client(cycle=PASSED_CYCLE)

    response = upload(client)

    assert response.status_code == 403
    assert response.json()["code"] == "submission_deadline_passed"
    assert documents.rows == []


def test_recent_joiner_cannot_upload() -> None:
    employee = roster_employee()
    employee.joining_date = datetime.date(2026, 6, 1)
    cycle = ReviewCycle(
        review_year=2026,
        submission_deadline=datetime.datetime(2027, 1, 15, 23, 59, tzinfo=datetime.UTC),
        goal_submission_deadline=datetime.date(2027, 2, 15),
        manager_review_start=datetime.date(2027, 1, 16),
        manager_review_end=datetime.date(2027, 2, 15),
        hr_approval_release_by=datetime.date(2027, 3, 1),
        employee_eligibility_date=datetime.date(2026, 1, 1),
    )
    client, documents = make_document_client(cycle=cycle, employee=employee)

    response = upload(client)

    assert response.status_code == 403
    assert response.json()["code"] == "not_eligible"
    assert documents.rows == []


class _NoEvaluations:
    async def get_for_employee(self, employee_id: str, review_year: int):
        return None


class _ExactEmailRoster:
    """get_by_email matches only the address it holds: the admin console
    email must fall through to the off-roster admin branch, never remap to
    the roster employee the generic fixture stub would hand back."""

    def __init__(self) -> None:
        self._employee = roster_employee()

    async def get(self, employee_id: str):
        return (
            self._employee
            if employee_id == self._employee.employee_id
            else None
        )

    async def get_by_email(self, email: str):
        if email.strip().lower() == self._employee.email:
            return self._employee
        return None


def make_admin_document_client(
    admin_email: str,
) -> TestClient:
    """The admin content route's client — the stub identity chain with the
    admin word and the same document ledger the me-routes use."""
    settings = Settings(
        database_url="postgresql+asyncpg://ignored:ignored@localhost:5432/ignored",
        stub_admin_emails=[admin_email],
    )
    app = create_app(settings)
    app.dependency_overrides[get_settings] = lambda: settings
    app.dependency_overrides[get_employee_repository] = lambda: _ExactEmailRoster()
    app.dependency_overrides[get_evaluation_repository] = lambda: _NoEvaluations()
    app.dependency_overrides[get_review_cycle_repository] = lambda: _StubCycleRepository(
        CYCLE
    )
    documents = MutableDocumentRepository([document(document_id=1, evaluation_id=42)])
    app.dependency_overrides[get_document_repository] = lambda: documents
    return TestClient(app)


ADMIN_EMAIL = "qa.admin1@emids.com"


def test_admin_downloads_an_employee_attachment() -> None:
    client = make_admin_document_client(ADMIN_EMAIL)

    response = client.get(
        "/api/evaluations/EMP-V001/documents/1/content",
        headers={"X-Stub-User": ADMIN_EMAIL},
    )

    assert response.status_code == 200
    assert response.content == b"pdf-bytes"


def test_non_admin_on_the_admin_route_is_forbidden() -> None:
    client = make_admin_document_client(ADMIN_EMAIL)

    response = client.get(
        "/api/evaluations/EMP-V001/documents/1/content", headers=IDENTITY
    )

    assert response.status_code == 403
    assert response.json()["code"] == "admin_required"
