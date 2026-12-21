"""The summarizer's map-reduce pipeline against a fake AI client and a stub
document repository: chunk counts, per-document summaries, the single-chunk
shortcut, graceful skips, the vision reads for image-bearing documents, and
the context ceiling; plus the opt-in consolidated reduce over individual
summaries.
`chunk_text` gets its own unit tests — no AI calls involved."""

import io

import pytest
from docx import Document as write_docx
from PIL import Image, ImageDraw
from pypdf import PdfWriter

from app.core.ai.base import ProviderRequestRejected
from app.core.ai.schemas import LlmRequest, LlmResponse
from app.core.config import Settings
from app.core.errors import AppError
from app.models.document import SupportingDocument
from app.services.document_summarizer import (
    _CONSOLIDATED_PROMPT,
    _IMAGE_EVIDENCE_PROMPT,
    chunk_text,
    consolidate_document_summaries,
    summarize_evaluation_documents,
)

EVALUATION_ID = 42


class FakeAiClient:
    name = "fake"

    def __init__(self) -> None:
        self.requests: list[LlmRequest] = []

    async def complete(self, request: LlmRequest) -> LlmResponse:
        self.requests.append(request)
        return LlmResponse(content=f"summary-{len(self.requests)}")


class VisionlessAiClient(FakeAiClient):
    """A configured model that answers text but refuses the image reads
    (4xx) — the shape of a vision-less gateway model."""

    async def complete(self, request: LlmRequest) -> LlmResponse:
        self.requests.append(request)
        if request.messages[-1].images:
            raise ProviderRequestRejected("image input not supported", 400)
        return LlmResponse(content=f"summary-{len(self.requests)}")


class StubDocumentRepository:
    def __init__(self, rows: list[SupportingDocument]) -> None:
        self.rows = rows

    async def list_for_evaluation(
        self, evaluation_id: int
    ) -> list[SupportingDocument]:
        return [row for row in self.rows if row.evaluation_id == evaluation_id]

    async def load_data(self, document: SupportingDocument) -> bytes:
        return document.file_data


def settings(**overrides: object) -> Settings:
    values: dict[str, object] = {
        "database_url": "postgresql+asyncpg://user:password@localhost:5432/review",
        "ai_gateway_api_key": "gateway-key",
        "ai_gateway_base_url": "https://gateway.internal/v1",
        "ai_gateway_model": "m",
    }
    values.update(overrides)
    return Settings(**values)  # type: ignore[arg-type]


def document(document_id: int, file_name: str, data: bytes) -> SupportingDocument:
    return SupportingDocument(
        document_id=document_id,
        evaluation_id=EVALUATION_ID,
        file_name=file_name,
        content_type="application/octet-stream",
        size_bytes=len(data),
        file_data=data,
    )


def docx_bytes(*paragraphs: str) -> bytes:
    document = write_docx()
    for paragraph in paragraphs:
        document.add_paragraph(paragraph)
    buffer = io.BytesIO()
    document.save(buffer)
    return buffer.getvalue()


def paragraph(index: int, width: int) -> str:
    prefix = f"paragraph {index} "
    return prefix + "x" * (width - len(prefix))


def blank_pdf_bytes() -> bytes:
    writer = PdfWriter()
    writer.add_blank_page(width=200, height=200)
    buffer = io.BytesIO()
    writer.write(buffer)
    return buffer.getvalue()


def png_bytes() -> bytes:
    """A real image whose pixels draw readable words."""
    image = Image.new("RGB", (400, 120), color=(255, 255, 255))
    draw = ImageDraw.Draw(image)
    draw.text((10, 10), "Certified Scrum Master - 2026", fill=(0, 0, 0))
    buffer = io.BytesIO()
    image.save(buffer, format="PNG")
    return buffer.getvalue()


def scanned_pdf_bytes(pages: int = 1) -> bytes:
    """A scanned-look PDF: image-only pages, no text layer."""
    page_images = []
    for index in range(pages):
        image = Image.new("RGB", (300, 200), color=(255, 255, 255))
        draw = ImageDraw.Draw(image)
        draw.text((10, 20), f"Supporting document, page {index + 1}", fill=(0, 0, 0))
        page_images.append(image)
    buffer = io.BytesIO()
    page_images[0].save(
        buffer, format="PDF", save_all=True, append_images=page_images[1:]
    )
    return buffer.getvalue()


async def summarize(
    rows: list[SupportingDocument],
    client: FakeAiClient,
    **overrides: object,
) -> object:
    return await summarize_evaluation_documents(
        EVALUATION_ID,
        StubDocumentRepository(rows),
        client,
        settings(**overrides),
    )


async def test_map_reduce_runs_per_chunk_and_stops_at_one_document() -> None:
    # Three 60-character paragraphs; a 150-char chunk ceiling packs the first
    # two into one chunk and leaves the third alone — two map calls, one
    # document reduce. No consolidated call rides along.
    client = FakeAiClient()
    rows = [
        document(1, "notes.docx", docx_bytes(paragraph(1, 60), paragraph(2, 60), paragraph(3, 60)))
    ]

    result = await summarize(rows, client, ai_summary_chunk_chars=150)

    assert len(client.requests) == 3  # 2 chunk maps + document reduce
    first_map_user = client.requests[0].messages[-1].content
    assert "paragraph 1" in first_map_user and "paragraph 2" in first_map_user
    second_map_user = client.requests[1].messages[-1].content
    assert "paragraph 3" in second_map_user
    # The document reduce consumes the two section summaries, not raw text.
    document_reduce_user = client.requests[2].messages[-1].content
    assert "summary-1" in document_reduce_user and "summary-2" in document_reduce_user
    outcome = result.documents[0]
    assert outcome.status == "summarized"
    assert outcome.document_id == 1
    assert outcome.summary == "summary-3"


async def test_single_chunk_document_skips_the_map() -> None:
    client = FakeAiClient()
    rows = [document(1, "notes.docx", docx_bytes(paragraph(1, 50)))]

    result = await summarize(rows, client)

    # One reduce straight over the (single-chunk) text — no per-chunk call.
    assert len(client.requests) == 1
    document_reduce_user = client.requests[0].messages[-1].content
    assert "paragraph 1" in document_reduce_user
    assert result.documents[0].summary == "summary-1"


async def test_multiple_documents_stay_unconsolidated_in_the_pipeline() -> None:
    client = FakeAiClient()
    rows = [
        document(1, "goals.docx", docx_bytes(paragraph(1, 50))),
        document(2, "cert.docx", docx_bytes(paragraph(2, 50))),
    ]

    result = await summarize(rows, client)

    # Two single-chunk document summaries and nothing else: consolidation is
    # a separate opt-in step, never a side effect of the pipeline.
    assert len(client.requests) == 2
    assert result.documents[0].summary == "summary-1"
    assert result.documents[1].summary == "summary-2"


async def test_consolidated_reduce_uses_the_synthesis_prompt() -> None:
    client = FakeAiClient()

    consolidated = await consolidate_document_summaries(
        ["first", "second"], client, settings()
    )

    assert consolidated == "summary-1"
    request = client.requests[0]
    assert request.messages[0].content == _CONSOLIDATED_PROMPT
    assert "[1]\nfirst" in request.messages[-1].content
    assert "[2]\nsecond" in request.messages[-1].content


async def test_image_document_is_a_graceful_skip() -> None:
    # Unreadable bytes behind an image name: the extraction seam refuses
    # before any AI call.
    client = FakeAiClient()
    rows = [document(1, "scan.png", b"pretend image bytes")]

    result = await summarize(rows, client)

    assert client.requests == []
    assert result.documents[0].status == "document_not_summarizable"
    assert result.documents[0].summary is None


async def test_image_document_rides_one_vision_call() -> None:
    client = FakeAiClient()
    rows = [document(1, "proposal.png", png_bytes())]

    result = await summarize(rows, client)

    outcome = result.documents[0]
    assert outcome.status == "summarized"
    assert outcome.summary == "summary-1"
    # No map-reduce for images: exactly one call, carrying the image.
    assert len(client.requests) == 1
    request = client.requests[0]
    assert request.messages[0].content == _IMAGE_EVIDENCE_PROMPT
    user_message = request.messages[1]
    assert "Summarize this supporting document" in user_message.content
    assert len(user_message.images) == 1
    assert user_message.images[0].startswith("data:image/png;base64,")


async def test_scanned_pdf_rides_vision_with_capped_page_images() -> None:
    client = FakeAiClient()
    rows = [document(1, "scanned.pdf", scanned_pdf_bytes(pages=5))]

    result = await summarize(rows, client, ai_vision_max_images_per_document=2)

    assert result.documents[0].status == "summarized"
    assert len(client.requests) == 1
    assert len(client.requests[0].messages[1].images) == 2


async def test_vision_refusal_skips_the_document_gracefully() -> None:
    # A vision-less model rejects the image request — that document skips,
    # the route never fails and the text documents still summarize.
    client = VisionlessAiClient()
    rows = [
        document(1, "proposal.png", png_bytes()),
        document(2, "notes.docx", docx_bytes(paragraph(1, 50))),
    ]

    result = await summarize(rows, client)

    statuses = [outcome.status for outcome in result.documents]
    assert statuses == ["document_not_summarizable", "summarized"]
    assert result.documents[1].summary == "summary-2"


async def test_empty_document_is_a_graceful_skip() -> None:
    client = FakeAiClient()
    rows = [document(1, "scanned.pdf", blank_pdf_bytes())]

    result = await summarize(rows, client)

    assert client.requests == []
    assert result.documents[0].status == "document_empty"


async def test_mixed_documents_skip_only_the_unreadable() -> None:
    client = FakeAiClient()
    rows = [
        document(1, "scan.png", b"pretend image bytes"),
        document(2, "notes.docx", docx_bytes(paragraph(1, 50))),
    ]

    result = await summarize(rows, client)

    statuses = [outcome.status for outcome in result.documents]
    assert statuses == ["document_not_summarizable", "summarized"]
    assert len(client.requests) == 1


async def test_no_documents_yields_nothing_and_no_calls() -> None:
    client = FakeAiClient()

    result = await summarize([], client)

    assert result.documents == []
    assert client.requests == []


async def test_context_ceiling_answers_the_structured_envelope() -> None:
    client = FakeAiClient()
    # A single-chunk document whose consolidation input outgrows the ceiling.
    rows = [document(1, "notes.docx", docx_bytes(paragraph(1, 200)))]

    with pytest.raises(AppError) as raised:
        await summarize(
            rows,
            client,
            ai_summary_chunk_chars=300,
            ai_summary_max_context_chars=100,
        )

    assert raised.value.code == "ai_context_exceeded"
    assert raised.value.status_code == 413
    assert client.requests == []


def test_chunk_text_packs_on_paragraph_boundaries() -> None:
    # Exactly ten characters each: "p1 " + seven marks.
    paragraphs = [f"p{index} ".ljust(10, "x") for index in range(1, 6)]
    text = "\n\n".join(paragraphs)

    # 10+2+10 = 22 fits 25; a third paragraph (34) does not — chunks of
    # two, two, one paragraphs.
    chunks = chunk_text(text, 25)

    assert len(chunks) == 3
    assert all(len(chunk) <= 25 for chunk in chunks)
    assert chunks[0] == f"{paragraphs[0]}\n\n{paragraphs[1]}"
    assert chunks[2] == paragraphs[4]


def test_chunk_text_hard_splits_an_oversized_paragraph() -> None:
    text = paragraph(1, 100)

    chunks = chunk_text(text, 30)

    assert "".join(chunks) == text
    assert all(len(chunk) <= 30 for chunk in chunks)


def test_chunk_text_shortcut_for_fitting_text() -> None:
    text = paragraph(1, 50)

    chunks = chunk_text(text, 500)

    assert chunks == [text]


def test_chunk_text_exact_fit_is_one_chunk() -> None:
    text = "ab\n\ncd"

    # 6 characters exactly at the ceiling still forms a single chunk.
    assert chunk_text(text, 6) == [text]
