"""Reads and writes for the manager_delegations table — the coverage DAL.

The reads own one temporal rule: `active_for_delegate` filters status and
the window in SQL (NULL window edges mean unbounded), so a resolver never
applies a stale grant. Writes are flush-not-commit, mirroring every other
repository (core/db.py owns the commit at request end); the supersede rule
lives in one statement — every ACTIVE row of the delegating manager goes
ENDED with the new grant added in the same transaction, so a half-ended
configuration can never commit.
"""

import datetime
from collections.abc import AsyncIterator, Sequence
from typing import Annotated

from fastapi import Depends
from sqlalchemy import select, update
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.db import get_session
from app.models.manager_delegation import (
    DELEGATION_ACTIVE,
    DELEGATION_ENDED,
    ManagerDelegation,
)


class ManagerDelegationRepository:
    def __init__(self, session: AsyncSession) -> None:
        self._session = session

    async def active_for_delegating_managers(
        self, manager_ids: Sequence[str], today: datetime.date
    ) -> Sequence[ManagerDelegation]:
        """The grants a set of managers holds in force today: ACTIVE and
        inside the window — the same temporal rule active_for_delegating
        applies, widened to many delegating managers in one statement so a
        roll-up read never round-trips per manager. Empty ids answer empty."""
        if not manager_ids:
            return []
        statement = (
            select(ManagerDelegation)
            .where(
                ManagerDelegation.delegating_manager_id.in_(manager_ids),
                ManagerDelegation.status == DELEGATION_ACTIVE,
                ManagerDelegation.starts_on.is_(None)
                | (ManagerDelegation.starts_on <= today),
                ManagerDelegation.ends_on.is_(None)
                | (ManagerDelegation.ends_on >= today),
            )
            .order_by(ManagerDelegation.delegation_id)
        )
        return (await self._session.scalars(statement)).all()

    async def active_by_manager(
        self, manager_id: str
    ) -> Sequence[ManagerDelegation]:
        """The delegating side's configuration — the banner and the update
        modal read this; the newest rows first so a UI can render the last
        decision at the top."""
        statement = (
            select(ManagerDelegation)
            .where(
                ManagerDelegation.delegating_manager_id == manager_id,
                ManagerDelegation.status == DELEGATION_ACTIVE,
            )
            .order_by(ManagerDelegation.delegation_id.desc())
        )
        return (await self._session.scalars(statement)).all()

    async def active_for_delegate(
        self, delegate_id: str, today: datetime.date
    ) -> Sequence[ManagerDelegation]:
        """The delegate side's grants: ACTIVE and inside the window — each
        NULL edge means unbounded."""
        statement = (
            select(ManagerDelegation)
            .where(
                ManagerDelegation.delegate_id == delegate_id,
                ManagerDelegation.status == DELEGATION_ACTIVE,
                ManagerDelegation.starts_on.is_(None)
                | (ManagerDelegation.starts_on <= today),
                ManagerDelegation.ends_on.is_(None)
                | (ManagerDelegation.ends_on >= today),
            )
            .order_by(ManagerDelegation.delegation_id)
        )
        return (await self._session.scalars(statement)).all()

    async def active_for_delegating(
        self, manager_id: str, today: datetime.date
    ) -> Sequence[ManagerDelegation]:
        """The delegating side's grants in force today: ACTIVE and inside
        the window — the same temporal rule active_for_delegate applies,
        keyed by the delegating manager. The team-status export's "who
        actually reviews" column reads this: a grant here (team-wide or a
        named list) means the delegate, not the manager, is reviewing."""
        statement = (
            select(ManagerDelegation)
            .where(
                ManagerDelegation.delegating_manager_id == manager_id,
                ManagerDelegation.status == DELEGATION_ACTIVE,
                ManagerDelegation.starts_on.is_(None)
                | (ManagerDelegation.starts_on <= today),
                ManagerDelegation.ends_on.is_(None)
                | (ManagerDelegation.ends_on >= today),
            )
            .order_by(ManagerDelegation.delegation_id)
        )
        return (await self._session.scalars(statement)).all()

    async def get(self, delegation_id: int) -> ManagerDelegation | None:
        statement = select(ManagerDelegation).where(
            ManagerDelegation.delegation_id == delegation_id
        )
        return await self._session.scalar(statement)

    async def add(self, delegation: ManagerDelegation) -> None:
        # Flush so FK surfaces inside the request, not at commit time.
        self._session.add(delegation)
        await self._session.flush()

    async def end_active_for_manager(self, manager_id: str) -> None:
        """The supersede step: called before add() by the assign use case so
        the old configuration ends by rule, not by argument."""
        statement = (
            update(ManagerDelegation)
            .where(
                ManagerDelegation.delegating_manager_id == manager_id,
                ManagerDelegation.status == DELEGATION_ACTIVE,
            )
            .values(status=DELEGATION_ENDED)
        )
        await self._session.execute(statement)
        await self._session.flush()

    async def end(self, delegation: ManagerDelegation) -> None:
        delegation.status = DELEGATION_ENDED
        await self._session.flush()

    async def save(self, delegation: ManagerDelegation) -> None:
        """Persist mutations made on a loaded row (the partial-supersede
        trim writes the remainder scope back onto the same grant)."""
        await self._session.flush()


def get_manager_delegation_repository(
    session: Annotated[AsyncSession, Depends(get_session)],
) -> AsyncIterator[ManagerDelegationRepository]:
    yield ManagerDelegationRepository(session)
