"""admin_activity_log — one row per console action, written by the service
layer inside the same transaction as the action it describes (the A6
audit-log principle, extended from evaluations to the admin surface).

The master admin's Logs page reads it; ordinary admins neither read nor
write it. `action` carries no CHECK on purpose — the vocabulary grows with
every future admin feature and must not cost a migration each time; these
constants are the vocabulary's single home, and every weave point must use
one of them instead of a bare string.
"""

import datetime

from sqlalchemy import BigInteger, DateTime, Index, String, func
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Mapped, mapped_column

from app.models.base import Base

ACTION_ROSTER_CSV_ANALYZED = "roster_csv_analyzed"
ACTION_ROSTER_IMPORT_APPLIED = "roster_import_applied"
ACTION_ADMIN_CREATED = "admin_created"
ACTION_ADMIN_DEACTIVATED = "admin_deactivated"
ACTION_ADMIN_REACTIVATED = "admin_reactivated"
ACTION_ADMIN_ACCESS_UPDATED = "admin_access_updated"
ACTION_ADMIN_SCOPE_UPDATED = "admin_scope_updated"
ACTION_CYCLE_SETTINGS_UPDATED = "cycle_settings_updated"
ACTION_NUDGE_SENT = "nudge_sent"
ACTION_REMINDER_SCHEDULED = "reminder_scheduled"
ACTION_REMINDER_CANCELLED = "reminder_cancelled"
ACTION_USER_EDITED = "user_edited"


class AdminActivity(Base):
    __tablename__ = "admin_activity_log"

    log_id: Mapped[int] = mapped_column(BigInteger, primary_key=True, autoincrement=True)
    actor_email: Mapped[str] = mapped_column(String(255))
    #: The actor's console persona at action time — "master_admin" or
    #: "admin" — so a demoted admin's old rows still read truthfully.
    actor_role: Mapped[str] = mapped_column(String(20))
    action: Mapped[str] = mapped_column(String(50))
    #: Event-specific facts (counts, filenames, target addresses). JSONB so
    #: each event shapes its own detail without schema churn.
    detail: Mapped[dict | None] = mapped_column(JSONB, nullable=True)
    csv_filename: Mapped[str | None] = mapped_column(String(255), nullable=True)
    #: The exact uploaded bytes for CSV events that fit the storage cap —
    #: the download the master admin gets is byte-for-byte what was sent.
    csv_content: Mapped[bytes | None] = mapped_column(nullable=True)
    created_at: Mapped[datetime.datetime | None] = mapped_column(
        DateTime(timezone=True), server_default=func.now()
    )


#: The page's only query: newest first, windowed.
Index("idx_admin_activity_newest", AdminActivity.created_at)
