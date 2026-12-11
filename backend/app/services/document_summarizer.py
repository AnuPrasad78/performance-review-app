"""On-demand map-reduce summarization of one evaluation's supporting
documents.

The pipeline per document: extract text (`text_extraction`), split it on
paragraph boundaries into chunks of `PR_AI_SUMMARY_CHUNK_CHARS`, summarize
each chunk (the map — skipped entirely when the text fits one chunk), then
one consolidation call produces the individual summary (the reduce). The
consolidated summary is one final reduce over the individual summaries.
Nothing is persisted: the result is returned to the caller and dropped.

The AI client is injected (anything satisfying `LlmProvider`, so tests can
substitute a fake) and only ever sees extracted text — never raw bytes,
never file metadata beyond the prompts' needs (it sees none). Every
outgoing request's user text is checked against
`PR_AI_SUMMARY_MAX_CONTEXT_CHARS`; exceeding it raises the structured
`ai_context_exceeded` envelope instead of a raw provider failure.
"""

import logging
from dataclasses import dataclass
from typing import Literal

from app.core.ai.base import LlmProvider
from app.core.ai.schemas import ChatMessage, LlmRequest
from app.core.config import Settings
from app.core.errors import AppError
from app.repositories.document_repository import DocumentRepository
from app.services.text_extraction import extract_text

logger = logging.getLogger("app.ai.summary")

#: Statuses the route layer renders per document. `document_not_summarizable`
#: covers images and unparseable files — a skip, not an error.
DocumentStatus = Literal["summarized", "document_not_summarizable", "document_empty"]


@dataclass(frozen=True)
class DocumentSummaryOutcome:
    document_id: int
    file_name: str
    status: DocumentStatus
    #: The individual summary; always None unless status is "summarized".
    summary: str | None


@dataclass(frozen=True)
class EvaluationSummary:
    documents: list[DocumentSummaryOutcome]
    #: One reduce over the individual summaries; None when nothing was
    #: summarizable — there is nothing to consolidate.
    consolidated_summary: str | None


_SECTION_PROMPT = (
    "You summarize one section of a document attached to an employee's "
    "performance self-evaluation. Write a concise, factual summary."
)
_DOCUMENT_PROMPT = (
    "You combine section summaries into one concise summary of the whole "
    "document. Preserve every distinct point."
)
_CONSOLIDATED_PROMPT = (
    "You combine the summaries of several documents into one consolidated "
    "summary for the manager reviewing this self-evaluation. Preserve every "
    "distinct point, keep it concise."
)


def chunk_text(text: str, chunk_chars: int) -> list[str]:
    """Paragraph-boundary chunks, each of at most `chunk_chars` characters.

    Paragraphs are the blocks between blank lines (the joiner both extractors
    use). One paragraph longer than a chunk is hard-split at exact offsets —
    the chunk ceiling must hold for every chunk regardless of the input's
    shape, or the context ceiling could never be trusted downstream.
    """
    pieces: list[str] = []
    for paragraph in text.split("\n\n"):
        pieces.extend(_hard_split(paragraph, chunk_chars))
    chunks: list[str] = []
    current = ""
    for piece in pieces:
        candidate = piece if current == "" else current + "\n\n" + piece
        if len(candidate) <= chunk_chars:
            current = candidate
        else:
            if current != "":
                chunks.append(current)
            current = piece
    if current != "":
        chunks.append(current)
    return chunks


def _hard_split(paragraph: str, chunk_chars: int) -> list[str]:
    if paragraph == "":
        return []
    if len(paragraph) <= chunk_chars:
        return [paragraph]
    return [
        paragraph[start : start + chunk_chars]
        for start in range(0, len(paragraph), chunk_chars)
    ]


async def summarize_evaluation_documents(
    evaluation_id: int,
    document_repository: DocumentRepository,
    ai_client: LlmProvider,
    settings: Settings,
) -> EvaluationSummary:
    """The whole pipeline for one evaluation's attachments: fetch the rows,
    load each payload explicitly (the bytes column is deferred), extract,
    map, reduce, consolidate. Returns per-document outcomes and the
    consolidated summary; persists nothing."""
    rows = await document_repository.list_for_evaluation(evaluation_id)
    outcomes: list[DocumentSummaryOutcome] = []
    individual_summaries: list[str] = []
    for row in rows:
        data = await document_repository.load_data(row)
        extraction = extract_text(row.file_name, data)
        if extraction.status == "not_summarizable":
            outcomes.append(
                DocumentSummaryOutcome(
                    document_id=row.document_id,
                    file_name=row.file_name,
                    status="document_not_summarizable",
                    summary=None,
                )
            )
            continue
        if extraction.status == "empty":
            outcomes.append(
                DocumentSummaryOutcome(
                    document_id=row.document_id,
                    file_name=row.file_name,
                    status="document_empty",
                    summary=None,
                )
            )
            continue
        summary = await _summarize_document(extraction.text, ai_client, settings)
        individual_summaries.append(summary)
        outcomes.append(
            DocumentSummaryOutcome(
                document_id=row.document_id,
                file_name=row.file_name,
                status="summarized",
                summary=summary,
            )
        )
    consolidated = (
        await _reduce(
            ai_client,
            settings,
            _CONSOLIDATED_PROMPT,
            individual_summaries,
        )
        if individual_summaries
        else None
    )
    logger.info(
        "ai summary produced %d document summaries (%d total documents)",
        len(individual_summaries),
        len(rows),
    )
    return EvaluationSummary(documents=outcomes, consolidated_summary=consolidated)


async def _summarize_document(
    text: str, ai_client: LlmProvider, settings: Settings
) -> str:
    chunk_chars = settings.ai_summary_chunk_chars
    chunks = chunk_text(text, chunk_chars)
    # One chunk means there is nothing to consolidate per document — the
    # chunk itself is the reduce input.
    partials = (
        chunks
        if len(chunks) == 1
        else [
            await _complete(
                ai_client,
                settings,
                _SECTION_PROMPT,
                f"Summarize this section of the document:\n\n{chunk}",
            )
            for chunk in chunks
        ]
    )
    return await _reduce(ai_client, settings, _DOCUMENT_PROMPT, partials)


async def _reduce(
    ai_client: LlmProvider, settings: Settings, instruction: str, parts: list[str]
) -> str:
    joined = "\n\n".join(f"[{index + 1}]\n{part}" for index, part in enumerate(parts))
    return await _complete(
        ai_client,
        settings,
        instruction,
        f"Combine these summaries into one:\n\n{joined}",
    )


async def _complete(
    ai_client: LlmProvider, settings: Settings, system: str, user: str
) -> str:
    if len(user) > settings.ai_summary_max_context_chars:
        raise AppError(
            "The documents exceed the summarizer's context limit.",
            code="ai_context_exceeded",
            status_code=413,
        )
    response = await ai_client.complete(
        LlmRequest(
            messages=[
                ChatMessage(role="system", content=system),
                ChatMessage(role="user", content=user),
            ]
        )
    )
    return response.content
