"""Reads and writes for the admin_activity_log table.

Owed by the DAL contract: every query the app runs against the ledger
lives here. The write is one add + flush inside the caller's transaction —
the commit happens once at request end (core/db.py), so a rolled-back
action leaves no log row, which is the point: the ledger never names an
action that did not happen.

The read serves the Logs page: newest first with a window, optional
equality filters on action and actor, an optional `since` instant (the
page's When filter — only rows at or after it), and a total for the pager
that shares the filters so the pager tracks the narrowing.
"""

import datetime
from collections.abc import AsyncIterator, Sequence
from typing import Annotated

from fastapi import Depends
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.db import get_session
from app.models.admin_activity import AdminActivity


class AdminActivityRepository:
    def __init__(self, session: AsyncSession) -> None:
        self._session = session

    async def record(
        self,
        actor_email: str,
        actor_role: str,
        action: str,
        detail: dict | None = None,
        csv_filename: str | None = None,
        csv_content: bytes | None = None,
    ) -> None:
        """One ledger row. Flush — not commit — keeps constraint feedback
        inside the request while the action's own writes stay in the same
        unit of work."""
        self._session.add(
            AdminActivity(
                actor_email=actor_email,
                actor_role=actor_role,
                action=action,
                detail=detail,
                csv_filename=csv_filename,
                csv_content=csv_content,
            )
        )
        await self._session.flush()

    async def list_entries(
        self,
        *,
        limit: int,
        offset: int,
        action: str | None = None,
        actor: str | None = None,
        since: datetime.datetime | None = None,
    ) -> tuple[Sequence[AdminActivity], int]:
        """The page slice newest-first, beside the filter's total count (the
        count query shares the filters so the pager tracks narrowing)."""
        conditions = []
        if action is not None and action.strip() != "":
            conditions.append(AdminActivity.action == action.strip())
        if actor is not None and actor.strip() != "":
            conditions.append(AdminActivity.actor_email == actor.strip().lower())
        if since is not None:
            conditions.append(AdminActivity.created_at >= since)  # type: ignore[arg-type]

        statement = select(AdminActivity).order_by(
            AdminActivity.created_at.desc(), AdminActivity.log_id.desc()
        )
        if conditions:
            statement = statement.where(*conditions)
        statement = statement.limit(limit).offset(offset)

        result = await self._session.execute(statement)
        entries = result.scalars().all()

        count_statement = select(func.count()).select_from(AdminActivity)
        if conditions:
            count_statement = count_statement.where(*conditions)
        total = (await self._session.execute(count_statement)).scalar_one()

        return entries, total

    async def get(self, log_id: int) -> AdminActivity | None:
        result = await self._session.execute(
            select(AdminActivity).where(AdminActivity.log_id == log_id)
        )
        return result.scalar_one_or_none()


def get_admin_activity_repository(
    session: Annotated[AsyncSession, Depends(get_session)],
) -> AsyncIterator[AdminActivityRepository]:
    yield AdminActivityRepository(session)
