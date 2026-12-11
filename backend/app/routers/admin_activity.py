"""Master-admin endpoints for the console's activity ledger.

The Logs surface: newest-first pages of what the admins did, filterable by
action, actor, and (the When filter) a `since` instant — plus the CSV
download for rows that carry an upload's exact bytes. Both routes stack
get_master_admin_user — the ledger is the masters' oversight of the admins;
an ordinary admin sees the console, not this.

Routers stay thin by rule: the list/get reads live in the repository, the
wire shaping in the schemas, and the write vocabulary in
services/admin_activity.
"""

import datetime
from typing import Annotated

from fastapi import APIRouter, Depends, Query, Response

from app.core.auth import AuthUser, get_master_admin_user
from app.core.errors import AppError
from app.models.admin_activity import AdminActivity
from app.repositories.admin_activity_repository import (
    AdminActivityRepository,
    get_admin_activity_repository,
)
from app.schemas.admin_activity import AdminActivityEntryOut, AdminActivityList

router = APIRouter(tags=["admin-activity"])


@router.get("/admin-activity", response_model=AdminActivityList)
async def list_admin_activity(
    _master: Annotated[AuthUser, Depends(get_master_admin_user)],
    activity_repository: Annotated[
        AdminActivityRepository, Depends(get_admin_activity_repository)
    ],
    limit: Annotated[int, Query(ge=1, le=200)] = 50,
    offset: Annotated[int, Query(ge=0)] = 0,
    action: str | None = None,
    actor: str | None = None,
    since: Annotated[datetime.datetime | None, Query()] = None,
) -> AdminActivityList:
    """Newest-first window over the ledger, with the filter's total so the
    page's pager tracks the narrowing. `since` (an ISO instant) is the When
    filter: only rows created at or after it come back."""
    entries, total = await activity_repository.list_entries(
        limit=limit, offset=offset, action=action, actor=actor, since=since
    )
    return AdminActivityList(
        entries=[_entry_out(one) for one in entries],
        total=total,
        limit=limit,
        offset=offset,
    )


@router.get("/admin-activity/{log_id}/csv")
async def download_admin_activity_csv(
    log_id: int,
    _master: Annotated[AuthUser, Depends(get_master_admin_user)],
    activity_repository: Annotated[
        AdminActivityRepository, Depends(get_admin_activity_repository)
    ],
) -> Response:
    """The exact bytes the admin uploaded, byte-for-byte — the audit
    artifact, not a re-export. Two distinct 404s: the row may not exist at
    all (entry_missing), or exist without stored content (csv_absent — an
    event that carries no file, or one the storage cap refused)."""
    entry = await activity_repository.get(log_id)
    if entry is None:
        raise AppError("No such ledger entry.", code="entry_missing", status_code=404)
    if entry.csv_content is None:
        raise AppError(
            "This entry carries no stored CSV.", code="csv_absent", status_code=404
        )
    filename = entry.csv_filename or "upload.csv"
    return Response(
        content=entry.csv_content,
        media_type="text/csv;charset=utf-8",
        headers={
            "Content-Disposition": f'attachment; filename="{_safe_filename(filename)}"'
        },
    )


def _entry_out(entry: AdminActivity) -> AdminActivityEntryOut:
    return AdminActivityEntryOut(
        log_id=entry.log_id,
        actor_email=entry.actor_email,
        actor_role=entry.actor_role,
        action=entry.action,
        detail=entry.detail,
        csv_filename=entry.csv_filename,
        csv_available=entry.csv_content is not None,
        created_at=entry.created_at,
    )


def _safe_filename(filename: str) -> str:
    # The stored name rides a Content-Disposition header; quote and control
    # characters would break the header, so strip anything unsafe.
    cleaned = "".join(
        character for character in filename if character.isalnum() or character in "._- "
    ).strip()
    return cleaned or "upload.csv"
