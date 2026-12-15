"""Reads and writes for the stored AI document summaries.

One row per evaluation — the summaries' cache with a fingerprint. The AI
pipeline (services/document_summarizer.py) persists nothing; this
repository is the only place summaries land, and a generation overwrites
its evaluation's row rather than accumulating history. Flush-not-commit,
like every repository: core/db.py owns the commit at request end.
"""

import datetime
from collections.abc import AsyncIterator
from typing import Annotated

from fastapi import Depends
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.db import get_session
from app.models.document_summary import DocumentSummaryRecord


class DocumentSummaryRepository:
    def __init__(self, session: AsyncSession) -> None:
        self._session = session

    async def get_for_evaluation(
        self, evaluation_id: int
    ) -> DocumentSummaryRecord | None:
        statement = select(DocumentSummaryRecord).where(
            DocumentSummaryRecord.evaluation_id == evaluation_id
        )
        return await self._session.scalar(statement)

    async def save(self, record: DocumentSummaryRecord) -> DocumentSummaryRecord:
        """Insert or overwrite the evaluation's row — the cache holds one
        generation, never a history. Flush keeps the row visible to the same
        request's reads."""
        stored = await self.get_for_evaluation(record.evaluation_id)
        if stored is None:
            self._session.add(record)
            await self._session.flush()
            return record
        stored.document_ids = record.document_ids
        stored.documents = record.documents
        stored.consolidated_summary = record.consolidated_summary
        stored.updated_at = datetime.datetime.now(datetime.UTC)
        await self._session.flush()
        return stored


def get_document_summary_repository(
    session: Annotated[AsyncSession, Depends(get_session)],
) -> AsyncIterator[DocumentSummaryRepository]:
    yield DocumentSummaryRepository(session)
