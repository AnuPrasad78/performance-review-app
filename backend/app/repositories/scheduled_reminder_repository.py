"""Reads and writes for the scheduled_reminders table.

The row is the promise; the service decides what it turns into. `due`
picks pending rows whose moment has come (the cron's only read), flush
nots commit per repositories convention — core/db.py commits at request
end. """

import datetime
from collections.abc import AsyncIterator
from typing import Annotated

from fastapi import Depends
from sqlalchemy import select, update
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.db import get_session
from app.models.scheduled_reminder import (
    STATUS_CANCELLED,
    STATUS_PENDING,
    STATUS_SENT,
    ScheduledReminder,
)


class ScheduledReminderRepository:
    def __init__(self, session: AsyncSession) -> None:
        self._session = session

    async def add(self, reminder: ScheduledReminder) -> ScheduledReminder:
        self._session.add(reminder)
        await self._session.flush()
        return reminder

    async def list_pending(self) -> list[ScheduledReminder]:
        statement = (
            select(ScheduledReminder)
            .where(ScheduledReminder.status == STATUS_PENDING)
            .order_by(ScheduledReminder.scheduled_at)
        )
        return list((await self._session.scalars(statement)).all())

    async def get(self, reminder_id: int) -> ScheduledReminder | None:
        statement = select(ScheduledReminder).where(ScheduledReminder.id == reminder_id)
        return await self._session.scalar(statement)

    async def due(
        self, *, now: datetime.datetime, limit: int
    ) -> list[ScheduledReminder]:
        """Pending rows whose moment has come — the cron's one query. The
        status predicate rides the partial due index; a limit keeps one
        dispatch wave bounded no matter how many rows the weekend piled up."""
        statement = (
            select(ScheduledReminder)
            .where(
                ScheduledReminder.status == STATUS_PENDING,
                ScheduledReminder.scheduled_at <= now,
            )
            .order_by(ScheduledReminder.scheduled_at)
            .limit(limit)
        )
        return list((await self._session.scalars(statement)).all())

    async def mark_status(
        self, reminder_id: int, status: str, *, sent_summary: dict | None = None
    ) -> None:
        statement = (
            update(ScheduledReminder)
            .where(ScheduledReminder.id == reminder_id)
            .values(status=status, sent_summary=sent_summary)
            .execution_options(synchronize_session=False)
        )
        await self._session.execute(statement)
        await self._session.flush()

    async def cancel(self, reminder_id: int) -> ScheduledReminder | None:
        """Flip a pending promise to cancelled — a sent or cancelled row has
        no promise left to take back, so None means "nothing pending"."""
        reminder = await self.get(reminder_id)
        if reminder is None or reminder.status != STATUS_PENDING:
            return None
        reminder.status = STATUS_CANCELLED
        await self._session.flush()
        return reminder


def get_scheduled_reminder_repository(
    session: Annotated[AsyncSession, Depends(get_session)],
) -> AsyncIterator[ScheduledReminderRepository]:
    yield ScheduledReminderRepository(session)
