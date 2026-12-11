"""Reads and writes for the admin_accounts table.

Owed by the DAL contract: every query the app runs against admin_accounts
lives here; services describe *what* should happen, not how rows are
fetched. The reads the role resolution needs (is_active_admin,
get_by_email) came with pr_0020; the master admin's management surface
(list, create, deactivate, reactivate) writes through this same class, in
the request's transaction like every DAL write — flush, never commit, the
commit belongs to core/db.py at request end.

Deactivation is a status flip, never a delete: a demoted admin keeps their
row so the activity ledger's history still names real people, and a
re-activation resumes the same row (fresh deactivation stamps cleared).
"""

from collections.abc import AsyncIterator, Sequence
from typing import Annotated

from fastapi import Depends
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.db import get_session
from app.models.admin_account import STATUS_ACTIVE, AdminAccount


class AdminAccountRepository:
    def __init__(self, session: AsyncSession) -> None:
        self._session = session

    async def is_active_admin(self, email: str) -> bool:
        """The role-resolution read: one indexed lookup per request, asking
        only what resolve_role needs — does an ACTIVE row hold this address?"""
        normalized = email.strip().lower()
        if normalized == "":
            return False
        statement = (
            select(AdminAccount.admin_account_id)
            .where(AdminAccount.email == normalized)
            .where(AdminAccount.status == STATUS_ACTIVE)
            .limit(1)
        )
        result = await self._session.execute(statement)
        return result.scalar_one_or_none() is not None

    async def get_by_email(self, email: str) -> AdminAccount | None:
        normalized = email.strip().lower()
        result = await self._session.execute(
            select(AdminAccount).where(AdminAccount.email == normalized)
        )
        return result.scalar_one_or_none()

    async def list_all(self) -> Sequence[AdminAccount]:
        """The management page's read: every row, email order — a stable
        display order that never depends on insertion timing."""
        result = await self._session.execute(
            select(AdminAccount).order_by(AdminAccount.email)
        )
        return result.scalars().all()

    async def get(self, admin_account_id: int) -> AdminAccount | None:
        result = await self._session.execute(
            select(AdminAccount).where(
                AdminAccount.admin_account_id == admin_account_id
            )
        )
        return result.scalar_one_or_none()

    async def add(self, account: AdminAccount) -> None:
        """One new admin row. Flush, not commit — and no refresh afterwards:
        created_at comes back through INSERT...RETURNING (the server default
        the ORM fetches on insert), so the wire response can read it without
        a second query."""
        self._session.add(account)
        await self._session.flush()

    async def save(self, account: AdminAccount) -> None:
        """A status flip's flush. Deliberately no refresh: the wire response
        reads only fields the service set itself (status, the deactivation
        stamps) — reading the onupdate timestamp after a flush would raise
        MissingGreenlet in async sessions (the expired-attribute trap)."""
        await self._session.flush()


def get_admin_account_repository(
    session: Annotated[AsyncSession, Depends(get_session)],
) -> AsyncIterator[AdminAccountRepository]:
    yield AdminAccountRepository(session)
