"""Reads and writes for the reminder_receipts ledger.

Written exactly once per accepted send at the moment Graph took it, which
makes the table append-only-by-construction. The Notified tab reads
newest-first; the pending rows' employees ride from the scheduled
repository, never from here.
"""

from collections.abc import AsyncIterator, Sequence
from typing import Annotated

from fastapi import Depends
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.db import get_session
from app.models.reminder_receipt import ReminderReceipt


class ReminderReceiptRepository:
    def __init__(self, session: AsyncSession) -> None:
        self._session = session

    async def add_many(self, receipts: Sequence[ReminderReceipt]) -> None:
        for receipt in receipts:
            self._session.add(receipt)
        await self._session.flush()

    async def latest(self, limit: int) -> list[ReminderReceipt]:
        """The events the tab lists — newest moment first; `limit` matches
        the send's own 500 cap, so one pass's worth always fits."""
        statement = (
            select(ReminderReceipt)
            .order_by(ReminderReceipt.emailed_at.desc(), ReminderReceipt.id.desc())
            .limit(limit)
        )
        return list((await self._session.scalars(statement)).all())


def get_reminder_receipt_repository(
    session: Annotated[AsyncSession, Depends(get_session)],
) -> AsyncIterator[ReminderReceiptRepository]:
    yield ReminderReceiptRepository(session)
