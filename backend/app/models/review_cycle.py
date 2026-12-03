"""review_cycles — one configuration row per review year (created by A1)."""

import datetime

from sqlalchemy import (
    BigInteger,
    CheckConstraint,
    DateTime,
    Identity,
    UniqueConstraint,
    func,
)
from sqlalchemy.orm import Mapped, mapped_column

from app.models.base import Base


class ReviewCycle(Base):
    __tablename__ = "review_cycles"
    __table_args__ = (
        UniqueConstraint("review_year", name="review_cycles_review_year_key"),
        CheckConstraint(
            "(promotion_period_start IS NULL AND promotion_period_end IS NULL) "
            "OR promotion_period_start <= promotion_period_end",
            name="review_cycles_promotion_period_check",
        ),
        CheckConstraint(
            "(submission_deadline AT TIME ZONE 'UTC')::date <= manager_review_start",
            name="review_cycles_deadline_order_check",
        ),
        CheckConstraint(
            "(submission_deadline AT TIME ZONE 'UTC')::date <= goal_submission_deadline",
            name="review_cycles_goal_deadline_order_check",
        ),
        CheckConstraint(
            "goal_submission_deadline <= manager_review_end",
            name="review_cycles_goal_setting_close_check",
        ),
        CheckConstraint(
            "manager_review_start <= manager_review_end",
            name="review_cycles_manager_window_check",
        ),
        CheckConstraint(
            "manager_review_end <= hr_approval_release_by",
            name="review_cycles_release_order_check",
        ),
    )

    cycle_id: Mapped[int] = mapped_column(
        BigInteger, Identity(always=True), primary_key=True
    )
    review_year: Mapped[int]
    promotion_period_start: Mapped[datetime.date | None]
    promotion_period_end: Mapped[datetime.date | None]
    #: The exact close moment (UTC) of the employee form; users span
    #: timezones, so the anchor is an aware UTC timestamp, never a
    #: server-local wall time.
    submission_deadline: Mapped[datetime.datetime] = mapped_column(
        DateTime(timezone=True)
    )
    manager_review_start: Mapped[datetime.date]
    #: The day the forward-commitments section locks for every employee —
    #: including those already submitted (goal setting rides past the
    #: employee's own submission by design). Sits anywhere on or after the
    #: submission deadline's day and on or before the manager review end.
    goal_submission_deadline: Mapped[datetime.date]
    manager_review_end: Mapped[datetime.date]
    hr_approval_release_by: Mapped[datetime.date]
    #: Optional joining-date cutoff: roster members whose Date of Joining
    #: comes after it cannot access this cycle's review form. NULL = no
    #: restriction.
    employee_eligibility_date: Mapped[datetime.date | None]
    created_at: Mapped[datetime.datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now()
    )
    updated_at: Mapped[datetime.datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now()
    )