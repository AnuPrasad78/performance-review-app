"""Wire contracts for the master admin's activity ledger.

`detail` rides through as the raw event facts (JSONB at rest) — the page
renders counts and filenames from it without a per-event schema. CSV rows
report `csvFilename` + `csvAvailable` so the UI shows a download button
exactly where one will answer.
"""

import datetime
from typing import Any

from app.schemas.base import ApiModel


class AdminActivityEntryOut(ApiModel):
    log_id: int
    actor_email: str
    actor_role: str
    action: str
    detail: dict[str, Any] | None = None
    csv_filename: str | None = None
    csv_available: bool
    #: The DB stamps it (server default); a stub-built row may carry None,
    #: and the page renders the wire order rather than re-sorting by time.
    created_at: datetime.datetime | None = None


class AdminActivityList(ApiModel):
    entries: list[AdminActivityEntryOut]
    total: int
    limit: int
    offset: int
