"""Wire contracts for the AI document summaries the manager view renders.

The route's single response model carries the per-document outcomes (the
skips are values of `status`, never errors) beside the consolidated summary.
Summaries are generated on demand and never persisted — these models exist
only for the response body.
"""

from typing import Literal

from app.schemas.base import ApiModel


class DocumentSummaryOut(ApiModel):
    document_id: int
    file_name: str
    status: Literal["summarized", "document_not_summarizable", "document_empty"]
    #: The individual summary; always None unless status is "summarized".
    summary: str | None


class EvaluationDocumentSummaryOut(ApiModel):
    documents: list[DocumentSummaryOut]
    #: None when nothing was summarizable — there is nothing to consolidate.
    consolidated_summary: str | None
