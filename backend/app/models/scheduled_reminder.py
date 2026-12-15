"""scheduled_reminders — one admin's future self-evaluation nudge.

The recipient list is hardened at schedule time (validated ids only); who
it named is stored WITH the row, so a roster change between scheduling and
the send moment never mutates the batch behind the admin's back — the send
resolves names then, and reports who left (the request-shape skip reasons
ride the same summary).

The cron's dispatch flips the row's status; nothing here schedules anything
itself — the mail layer (services/notify) owns every send, this table only
remembers the promise.
"""

import datetime

from sqlalchemy import CheckConstraint, DateTime, Index, Integer, String, func
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Mapped, mapped_column

from app.models.base import Base

#: The dispatch lifecycle: the cron marks due rows sent (with the summary's
#: counts), an admin may cancel a pending one, and a dispatch that raised
#: beyond the mail layer's own swallowing reads failed for next-run eyes.
STATUS_PENDING = "PENDING"
STATUS_SENT = "SENT"
STATUS_CANCELLED = "CANCELLED"
STATUS_FAILED = "FAILED"
SCHEDULE_STATUSES = (STATUS_PENDING, STATUS_SENT, STATUS_CANCELLED, STATUS_FAILED)


class ScheduledReminder(Base):
    __tablename__ = "scheduled_reminders"
    __table_args__ = (
        CheckConstraint(
            "status IN ('PENDING', 'SENT', 'CANCELLED', 'FAILED')",
            name="ck_scheduled_reminders_status",
        ),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    employee_ids: Mapped[list] = mapped_column(JSONB)
    admin_email: Mapped[str] = mapped_column(String(255))
    scheduled_at: Mapped[datetime.datetime] = mapped_column(DateTime(timezone=True))
    status: Mapped[str] = mapped_column(String(20), server_default=STATUS_PENDING)
    #: The send's read-back (review_year / sent / failed / skipped counts)
    #: kept for the page's strip and any later asking-around.
    sent_summary: Mapped[dict | None] = mapped_column(JSONB, nullable=True)
    #: The maker's data scope, stamped when the promise was scheduled
    #: (pr_0025): the cron applies it at send time, so a promise sends
    #: under exactly the boundary its maker saw. NULL — masters' promises
    #: and every pre-stamp row — sends unscoped, as it always did.
    admin_scope: Mapped[dict | None] = mapped_column(JSONB, nullable=True)
    created_at: Mapped[datetime.datetime | None] = mapped_column(
        DateTime(timezone=True), server_default=func.now()
    )
    updated_at: Mapped[datetime.datetime | None] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now()
    )


#: The cron's only query: due pending rows, newest first.
Index(
    "idx_scheduled_reminders_due",
    ScheduledReminder.scheduled_at,
    postgresql_where=ScheduledReminder.status == STATUS_PENDING,
)
