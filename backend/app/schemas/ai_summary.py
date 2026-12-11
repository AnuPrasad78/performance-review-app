"""Wire contracts for the AI document summaries the manager view renders.

The summary route's response model carries the per-document outcomes (the
skips are values of `status`, never errors); the consolidated summary is a
separate opt-in route whose body is the individual summaries to synthesize.
Summaries are generated on demand and never persisted — these models exist
only for request and response bodies.
"""

from typing import Literal

from pydantic import Field

from app.schemas.base import ApiModel


class DocumentSummaryOut(ApiModel):
    document_id: int
    file_name: str
    status: Literal["summarized", "document_not_summarizable", "document_empty"]
    #: The individual summary; always None unless status is "summarized".
    summary: str | None


class EvaluationDocumentSummaryOut(ApiModel):
    documents: list[DocumentSummaryOut]


class ConsolidatedSummaryIn(ApiModel):
    #: The individual summaries to reduce over. Two at minimum: with one
    #: there is nothing to synthesize across.
    summaries: list[str] = Field(min_length=2)


class ConsolidatedSummaryOut(ApiModel):
    consolidated_summary: str
