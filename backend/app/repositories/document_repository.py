"""Reads and writes for the documents table.

The supporting attachments' DAL: every read/writes keys on
(evaluation_id, document_id) — object-level authorization asks for the
pair, never for id alone — plus add() for the upload and delete() for the
delete use case. Flush-not-commit, mirroring the evaluation repository
(core/db.py owns the commit at request end). list_for_evaluation never
touches file_data: the payload column is deferred at the model, and the
download path re-selects it through load_data.
"""

from collections.abc import AsyncIterator, Sequence
from typing import Annotated

from fastapi import Depends
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.db import get_session
from app.models.document import SupportingDocument


class DocumentRepository:
    def __init__(self, session: AsyncSession) -> None:
        self._session = session

    async def list_for_evaluation(
        self, evaluation_id: int
    ) -> Sequence[SupportingDocument]:
        statement = (
            select(SupportingDocument)
            .where(SupportingDocument.evaluation_id == evaluation_id)
            .order_by(SupportingDocument.document_id)
        )
        return (await self._session.scalars(statement)).all()

    async def get_for_evaluation(
        self, evaluation_id: int, document_id: int
    ) -> SupportingDocument | None:
        statement = select(SupportingDocument).where(
            SupportingDocument.evaluation_id == evaluation_id,
            SupportingDocument.document_id == document_id,
        )
        return await self._session.scalar(statement)

    async def get_by_id(self, document_id: int) -> SupportingDocument | None:
        """The admin download path's raw fetch — the caller owns the
        ownership decision; this only loads the row."""
        statement = select(SupportingDocument).where(
            SupportingDocument.document_id == document_id
        )
        return await self._session.scalar(statement)

    async def add(self, document: SupportingDocument) -> None:
        # Flush so the unique (evaluation, file_name) constraint surfaces
        # inside the request — at commit time the error envelope is bypassed.
        self._session.add(document)
        await self._session.flush()

    async def load_data(self, document: SupportingDocument) -> bytes:
        """One document's bytes — the deferred column, read only when the
        use case actually serves the payload."""
        return bytes(
            await self._session.scalar(
                select(SupportingDocument.file_data).where(
                    SupportingDocument.document_id == document.document_id
                )
            )
        )

    async def delete(self, document: SupportingDocument) -> None:
        await self._session.delete(document)
        await self._session.flush()


def get_document_repository(
    session: Annotated[AsyncSession, Depends(get_session)],
) -> AsyncIterator[DocumentRepository]:
    yield DocumentRepository(session)
