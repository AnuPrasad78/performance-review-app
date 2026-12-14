"""GET /api/manager/reportees/{employee_id}/documents/summary contracts: the
reportee/submission gates shared with the sibling document reads, the wire
shape of the on-demand summaries, and every failure envelope the manager
view's Summarize action maps to a UI state. Repositories and the AI client
are stubbed — no database, no network, nothing persisted."""

import io

from docx import Document as write_docx
from fastapi.testclient import TestClient

from app.core.ai import get_ai_client
from app.core.ai.client import AiClient
from app.core.ai.schemas import LlmRequest, LlmResponse
from app.core.config import Settings, get_settings
from app.core.errors import AppError
from app.main import create_app
from app.models.document import SupportingDocument
from app.models.employee import Employee
from app.repositories.document_repository import get_document_repository
from app.repositories.employee_repository import get_employee_repository
from app.repositories.review_cycle_repository import get_review_cycle_repository
from tests.evaluation_fixtures import MANAGER_OPEN_CYCLE, evaluation
from tests.test_manager_view import ASHA, MANAGER_HEADERS, ROSTER, VIKRAM
from tests.test_text_extraction import blank_pdf_bytes, pdf_bytes_with_text

MANAGER = ROSTER[0]


class FakeAiClient:
    """The injectable seam, substituted: counts its calls so the per-document
    summary is distinguishable from the consolidated one on the wire."""

    name = "fake"

    def __init__(self) -> None:
        self.calls = 0

    async def complete(self, request: LlmRequest) -> LlmResponse:
        self.calls += 1
        return LlmResponse(content=f"fake summary {self.calls}")


class StubDocumentRepository:
    def __init__(self, rows: list[SupportingDocument]) -> None:
        self.rows = rows

    async def list_for_evaluation(
        self, evaluation_id: int
    ) -> list[SupportingDocument]:
        return [row for row in self.rows if row.evaluation_id == evaluation_id]

    async def load_data(self, document: SupportingDocument) -> bytes:
        return document.file_data


def docx_bytes(*paragraphs: str) -> bytes:
    document = write_docx()
    for paragraph in paragraphs:
        document.add_paragraph(paragraph)
    buffer = io.BytesIO()
    document.save(buffer)
    return buffer.getvalue()


def row(document_id: int, file_name: str, data: bytes) -> SupportingDocument:
    return SupportingDocument(
        document_id=document_id,
        evaluation_id=ASHA_EVALUATION_ID,
        file_name=file_name,
        content_type="application/octet-stream",
        size_bytes=len(data),
        file_data=data,
    )


ASHA_EVALUATION_ID = 7


def make_summary_client(
    rows: dict[str, object],
    documents: list[SupportingDocument],
    ai_client: object,
) -> TestClient:
    settings = Settings(
        database_url="postgresql+asyncpg://ignored:ignored@localhost:5432/ignored"
    )
    app = create_app(settings)
    app.dependency_overrides[get_settings] = lambda: settings
    app.dependency_overrides[get_employee_repository] = lambda: _SummaryRoster(ROSTER, rows)
    app.dependency_overrides[get_review_cycle_repository] = lambda: _FixedCycle()
    app.dependency_overrides[get_document_repository] = lambda: StubDocumentRepository(documents)
    app.dependency_overrides[get_ai_client] = lambda: ai_client
    return TestClient(app)


class _SummaryRoster:
    """The manager-view roster stub's shape, minus the members no summary
    test touches (meetings, get_many)."""

    def __init__(self, employees: list[Employee], rows: dict[str, object]) -> None:
        self._employees = {one.employee_id: one for one in employees}
        self._rows = rows

    async def get(self, employee_id: str) -> Employee | None:
        return self._employees.get(employee_id)

    async def get_by_email(self, email: str) -> Employee | None:
        return next(
            (one for one in self._employees.values() if one.email == email), None
        )

    async def has_direct_reportees(
        self, manager_name: str, *, exclude_employee_id: str
    ) -> bool:
        return any(
            one.reporting_manager == manager_name
            and one.employee_id != exclude_employee_id
            for one in self._employees.values()
        )

    async def direct_reportees(
        self, manager_name: str, exclude_employee_id: str, review_year: int
    ) -> list[tuple[Employee, object | None]]:
        return [
            (one, self._rows.get(one.employee_id))
            for one in self._employees.values()
            if one.reporting_manager == manager_name
            and one.employee_id != exclude_employee_id
        ]


class _FixedCycle:
    async def current(self) -> object:
        return MANAGER_OPEN_CYCLE


SUMMARY_URL = f"/api/manager/reportees/{ASHA.employee_id}/documents/summary"


def submitted_row(employee_id: str = ASHA.employee_id) -> dict[str, object]:
    return {
        employee_id: evaluation(
            "SELF_EVALUATION_COMPLETED",
            employee_id=employee_id,
            evaluation_id=ASHA_EVALUATION_ID,
        )
    }


def test_summary_serves_per_document_summaries_only() -> None:
    documents = [
        row(1, "goals.docx", docx_bytes("Delivered the intake rewrite on time")),
        row(2, "prior-review.pdf", pdf_bytes_with_text("Exceeded quality targets")),
        row(3, "scan.png", b"pretend image bytes"),
        row(4, "blank.pdf", blank_pdf_bytes()),
    ]
    client = make_summary_client(submitted_row(), documents, FakeAiClient())

    response = client.get(SUMMARY_URL, headers=MANAGER_HEADERS)

    assert response.status_code == 200
    payload = response.json()
    statuses = {one["documentId"]: one["status"] for one in payload["documents"]}
    assert statuses == {
        1: "summarized",
        2: "summarized",
        3: "document_not_summarizable",
        4: "document_empty",
    }
    summaries = {one["documentId"]: one["summary"] for one in payload["documents"]}
    assert summaries[1] == "fake summary 1"  # single-chunk doc: reduce then done
    assert summaries[2] == "fake summary 2"
    assert summaries[3] is None and summaries[4] is None
    # Consolidation is a separate opt-in route, not part of this call.
    assert "consolidatedSummary" not in payload


def test_non_reportee_is_object_level_refused() -> None:
    client = make_summary_client(
        {
            ASHA.employee_id: evaluation("SELF_EVALUATION_COMPLETED", employee_id=ASHA.employee_id),
            VIKRAM.employee_id: evaluation("SELF_EVALUATION_COMPLETED", employee_id=VIKRAM.employee_id),
        },
        [],
        FakeAiClient(),
    )

    response = client.get(
        f"/api/manager/reportees/{VIKRAM.employee_id}/documents/summary",
        headers=MANAGER_HEADERS,
    )

    assert response.status_code == 403
    assert response.json()["code"] == "not_a_direct_reportee"


def test_unsubmitted_report_is_refused() -> None:
    rows = {
        ASHA.employee_id: evaluation(
            "SELF_EVALUATION_IN_PROGRESS", employee_id=ASHA.employee_id
        )
    }
    client = make_summary_client(rows, [], FakeAiClient())

    response = client.get(SUMMARY_URL, headers=MANAGER_HEADERS)

    assert response.status_code == 409
    assert response.json()["code"] == "review_not_completed"


def test_no_documents_answers_an_empty_summary() -> None:
    client = make_summary_client(submitted_row(), [], FakeAiClient())

    response = client.get(SUMMARY_URL, headers=MANAGER_HEADERS)

    assert response.status_code == 200
    payload = response.json()
    assert payload["documents"] == []


def test_all_providers_failing_answers_the_ai_envelope() -> None:
    class FailingAiClient:
        name = "fake"

        async def complete(self, request: LlmRequest) -> LlmResponse:
            raise AppError(
                "The AI summary service is unavailable right now. Try again shortly.",
                code="ai_provider_unavailable",
                status_code=503,
            )

    documents = [row(1, "goals.docx", docx_bytes("Delivered the intake rewrite"))]
    client = make_summary_client(submitted_row(), documents, FailingAiClient())

    response = client.get(SUMMARY_URL, headers=MANAGER_HEADERS)

    assert response.status_code == 503
    assert response.json()["code"] == "ai_provider_unavailable"


def test_unconfigured_ai_answers_the_not_configured_envelope() -> None:
    # The real dependency's shape when no provider is configured: an empty
    # chain, whose complete() raises the structured envelope.
    documents = [row(1, "goals.docx", docx_bytes("Delivered the intake rewrite"))]
    client = make_summary_client(
        submitted_row(), documents, AiClient([], max_retries=0, budget_seconds=1.0)
    )

    response = client.get(SUMMARY_URL, headers=MANAGER_HEADERS)

    assert response.status_code == 503
    assert response.json()["code"] == "ai_not_configured"


def test_the_route_requires_authentication() -> None:
    client = make_summary_client(submitted_row(), [], FakeAiClient())

    response = client.get(SUMMARY_URL)

    assert response.status_code == 401
    assert response.json()["code"] == "auth_required"


CONSOLIDATED_URL = (
    f"/api/manager/reportees/{ASHA.employee_id}/documents/consolidated-summary"
)


def test_consolidated_summary_reduces_the_sent_summaries() -> None:
    ai_client = FakeAiClient()
    client = make_summary_client(submitted_row(), [], ai_client)

    response = client.post(
        CONSOLIDATED_URL,
        headers=MANAGER_HEADERS,
        json={"summaries": ["first summary", "second summary"]},
    )

    assert response.status_code == 200
    assert response.json() == {"consolidatedSummary": "fake summary 1"}
    # One reduce call, exactly the summaries the client sent.
    assert ai_client.calls == 1


def test_consolidated_summary_refuses_a_single_summary() -> None:
    client = make_summary_client(submitted_row(), [], FakeAiClient())

    response = client.post(
        CONSOLIDATED_URL,
        headers=MANAGER_HEADERS,
        json={"summaries": ["only one"]},
    )

    assert response.status_code == 422


def test_consolidated_summary_keeps_the_reportee_gate() -> None:
    rows = {
        ASHA.employee_id: evaluation("SELF_EVALUATION_COMPLETED", employee_id=ASHA.employee_id),
        VIKRAM.employee_id: evaluation("SELF_EVALUATION_COMPLETED", employee_id=VIKRAM.employee_id),
    }
    client = make_summary_client(rows, [], FakeAiClient())

    response = client.post(
        f"/api/manager/reportees/{VIKRAM.employee_id}/documents/consolidated-summary",
        headers=MANAGER_HEADERS,
        json={"summaries": ["first", "second"]},
    )

    assert response.status_code == 403
    assert response.json()["code"] == "not_a_direct_reportee"


def test_consolidated_summary_keeps_the_submission_gate() -> None:
    rows = {
        ASHA.employee_id: evaluation(
            "SELF_EVALUATION_IN_PROGRESS", employee_id=ASHA.employee_id
        )
    }
    client = make_summary_client(rows, [], FakeAiClient())

    response = client.post(
        CONSOLIDATED_URL,
        headers=MANAGER_HEADERS,
        json={"summaries": ["first", "second"]},
    )

    assert response.status_code == 409
    assert response.json()["code"] == "review_not_completed"


def test_consolidated_summary_requires_authentication() -> None:
    client = make_summary_client(submitted_row(), [], FakeAiClient())

    response = client.post(
        CONSOLIDATED_URL,
        json={"summaries": ["first", "second"]},
    )

    assert response.status_code == 401
    assert response.json()["code"] == "auth_required"
