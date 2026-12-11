"""The ledger's service layer — the one vocabulary every weave point uses.

Two jobs, both small on purpose:

`record` is the single write the console's routers call right after their
use case succeeded. It is deliberately STRICT, not tolerant: the write runs
inside the request's transaction — the same unit of work as the action it
describes — so the pairing is absolute. The ledger row commits exactly when
its action commits: an action never persists without its row, and a row
never names an action that did not persist. A failed write raises BY DESIGN
and takes the whole request back with it.

An earlier tolerant design (swallow-and-log) was reverted, and the reason
is worth remembering: a failed flush poisons SQLAlchemy's shared session —
the request's closing commit then raises PendingRollbackError no matter
what the swallow caught — and the only heal is session.rollback(), which
would discard the action's own writes. Strict pairing is also the honest
semantics for an audit ledger: every weave-point action already needs the
database (the apply writes roster rows, the save writes the cycle, the
nudge writes receipts), so by the time record() runs the database is
proven reachable; the ledger write can only fail for the same reason the
action would have.

`csv_attachment` is the storage gate for uploaded files: the exact bytes
ride the row while they fit the cap (PR_ACTIVITY_MAX_CSV_BYTES); above it
it answers None and the weave point keeps the filename in `detail` beside
a `csvContentOmittedOverCap` fact, so the page never offers a download
button that would 404.
"""

from app.core.auth import AuthUser
from app.core.config import Settings
from app.repositories.admin_activity_repository import AdminActivityRepository


def csv_attachment(
    filename: str | None,
    data: bytes,
    *,
    settings: Settings,
) -> tuple[str, bytes] | None:
    """(name, bytes) when the upload fits the cap, else None. A blank or
    missing filename still stores the content under a neutral name — the
    bytes are the audit artifact; the name is convenience."""
    if len(data) > settings.activity_max_csv_bytes:
        return None
    return (filename.strip() or "upload.csv", data)


async def record(
    activity_repository: AdminActivityRepository,
    actor: AuthUser,
    action: str,
    *,
    detail: dict | None = None,
    csv: tuple[str, bytes] | None = None,
) -> None:
    """One ledger row for a completed console action, written into the
    request's transaction. Raises on failure by design — see the module
    docstring for why the tolerant variant was reverted."""
    csv_filename: str | None = None
    csv_content: bytes | None = None
    if csv is not None:
        csv_filename, csv_content = csv
    await activity_repository.record(
        actor_email=actor.email,
        actor_role=actor.role,
        action=action,
        detail=detail,
        csv_filename=csv_filename,
        csv_content=csv_content,
    )
