"""reminder_receipts — one row per reminder that actually left the building.

The Notify page's Notified tab reads this ledger: who was mailed, when,
through which path (an immediate send or a scheduled batch's turn) — the
history a schedule row alone can't give, since one batch may reach several
people at different moments and immediate sends never had a schedule.

Receipts are written only after Graph accepted the send; skipped
recipients stay out (the reminders' skip reasons live on the batch
summary). An employee may hold many receipts (re-nudged later) — the tab
lists every event, newest first.
"""

import datetime

from sqlalchemy import CheckConstraint, DateTime, ForeignKey, Index, Integer, String, func
from sqlalchemy.orm import Mapped, mapped_column

from app.models.base import Base

KIND_IMMEDIATE = "IMMEDIATE"
KIND_SCHEDULED = "SCHEDULED"
RECEIPT_KINDS = (KIND_IMMEDIATE, KIND_SCHEDULED)


class ReminderReceipt(Base):
    __tablename__ = "reminder_receipts"
    __table_args__ = (
        CheckConstraint(
            "notification_kind IN ('IMMEDIATE', 'SCHEDULED')",
            name="ck_reminder_receipts_kind",
        ),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    employee_id: Mapped[str] = mapped_column(
        String(50),
        ForeignKey("employees.employee_id", ondelete="CASCADE", name="fk_reminder_receipts_employee"),
    )
    notification_kind: Mapped[str] = mapped_column(String(20))
    scheduled_reminder_id: Mapped[int | None] = mapped_column(
        Integer,
        ForeignKey(
            "scheduled_reminders.id",
            ondelete="SET NULL",
            name="fk_reminder_receipts_batch",
        ),
        nullable=True,
    )
    emailed_at: Mapped[datetime.datetime] = mapped_column(DateTime(timezone=True))
    progress_percent: Mapped[int | None] = mapped_column(Integer, nullable=True)
    created_at: Mapped[datetime.datetime | None] = mapped_column(
        DateTime(timezone=True), server_default=func.now()
    )
    updated_at: Mapped[datetime.datetime | None] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now()
    )


#: The tab's read: newest events first per employee.
Index("idx_reminder_receipts_newest", ReminderReceipt.emailed_at)
