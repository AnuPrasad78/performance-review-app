"""meetings — scheduled review discussions between a reporting manager and
their direct report.

One row per scheduled meeting, both parties bound to employee rows (FKs),
because the roster's manager links are name strings that two people could
share — a meeting must never be reported against the wrong person. The
manager_name/employee_name columns are display snapshots of the same rows,
so the schedule view renders the names the pair listed at scheduling time
even if the roster is renamed in between.

The conflict rule lives in services/meeting_service (overlapping SCHEDULED
meetings of the same pair); this table only guarantees that every stored
meeting is a well-formed interval with a closed vocabulary of modes.
"""

import datetime

from sqlalchemy import (
    BigInteger,
    CheckConstraint,
    DateTime,
    ForeignKey,
    Identity,
    Index,
    String,
    Text,
    func,
)
from sqlalchemy.orm import Mapped, mapped_column

from app.models.base import Base

#: The evaluations table's vocabulary, reused verbatim — no second spelling
#: for the same word (models/evaluation.py owns the check as well).
MEETING_MODES = ("ONLINE", "IN_PERSON")
MEETING_STATUSES = ("SCHEDULED", "CANCELLED")


class Meeting(Base):
    __tablename__ = "meetings"
    __table_args__ = (
        CheckConstraint(
            "starts_at < ends_at", name="meetings_window_order_check"
        ),
        CheckConstraint(
            f"mode IN ({', '.join(repr(word) for word in MEETING_MODES)})",
            name="meetings_mode_check",
        ),
        CheckConstraint(
            f"status IN ({', '.join(repr(word) for word in MEETING_STATUSES)})",
            name="meetings_status_check",
        ),
        Index("idx_meetings_manager_starts", "manager_id", "starts_at"),
        Index("idx_meetings_employee_starts", "employee_id", "starts_at"),
    )

    meeting_id: Mapped[int] = mapped_column(
        BigInteger, Identity(always=True), primary_key=True
    )
    manager_id: Mapped[str] = mapped_column(
        ForeignKey(
            "employees.employee_id",
            name="meetings_manager_id_fkey",
            ondelete="RESTRICT",
            onupdate="CASCADE",
        ),
        nullable=False,
    )
    employee_id: Mapped[str] = mapped_column(
        ForeignKey(
            "employees.employee_id",
            name="meetings_employee_id_fkey",
            ondelete="RESTRICT",
            onupdate="CASCADE",
        ),
        nullable=False,
    )
    manager_name: Mapped[str] = mapped_column(String(150), nullable=False)
    employee_name: Mapped[str] = mapped_column(String(150), nullable=False)
    starts_at: Mapped[datetime.datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    ends_at: Mapped[datetime.datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    mode: Mapped[str] = mapped_column(String(20))
    title: Mapped[str | None] = mapped_column(String(150))
    note: Mapped[str | None] = mapped_column(Text())
    status: Mapped[str] = mapped_column(String(40), server_default="SCHEDULED")
    # The Outlook event the scheduling placed on the manager's calendar —
    # the bridge both sync directions walk (see services/meeting_service).
    calendar_event_id: Mapped[str | None] = mapped_column(String(200))
    created_at: Mapped[datetime.datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now()
    )
    updated_at: Mapped[datetime.datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now()
    )
