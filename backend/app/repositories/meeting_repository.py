"""Reads and writes for the meetings table.

The schedule's DAL everything meeting-ish queries through: the manager's
schedule, the conflict probe (the half-open interval predicate lives once
here, parameterized), and the create/cancel writes. Sessions never commit —
core/db.py owns the commit at request end — so a flush keeps the new row
visible to the same request's reads. Cancel is a status move, not a delete:
performance data keeps its audit trail.
"""

import datetime
from collections.abc import AsyncIterator, Sequence
from typing import Annotated

from fastapi import Depends
from sqlalchemy import asc, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.db import get_session
from app.models.meeting import Meeting


class MeetingRepository:
    def __init__(self, session: AsyncSession) -> None:
        self._session = session

    def _overlap(self, starts_at: datetime.datetime, ends_at: datetime.datetime):
        # Half-open intervals [starts_at, ends_at): exact adjacency (back to
        # back) never counts as a conflict — the touch comparison.
        return (
            Meeting.starts_at < ends_at,
            Meeting.ends_at > starts_at,
        )

    async def for_manager(
        self,
        manager_id: str,
        starts_at: datetime.datetime,
        ends_at: datetime.datetime,
    ) -> Sequence[Meeting]:
        """SCHEDULED meetings of this manager — with any reportee — that
        overlap the proposed window: the create-use-case's conflict check
        read. The manager's calendar is one calendar, so a pair-specific
        probe is its subset, never a separate rule."""
        statement = (
            select(Meeting)
            .where(
                Meeting.manager_id == manager_id,
                Meeting.status == "SCHEDULED",
                *self._overlap(starts_at, ends_at),
            )
            .order_by(asc(Meeting.starts_at))
        )
        return list((await self._session.scalars(statement)).all())

    async def scheduled_for_manager(self, manager_id: str) -> list[Meeting]:
        statement = (
            select(Meeting)
            .where(Meeting.manager_id == manager_id, Meeting.status == "SCHEDULED")
            .order_by(asc(Meeting.starts_at))
        )
        return list((await self._session.scalars(statement)).all())

    async def get(self, meeting_id: int) -> Meeting | None:
        return await self._session.get(Meeting, meeting_id)

    async def add(self, meeting: Meeting) -> Meeting:
        self._session.add(meeting)
        await self._session.flush()
        return meeting


def get_meeting_repository(
    session: Annotated[AsyncSession, Depends(get_session)],
) -> AsyncIterator[MeetingRepository]:
    yield MeetingRepository(session)
