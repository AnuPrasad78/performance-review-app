"""manager_delegations — coverage a reporting manager hands to a peer while
they are away.

One row is one coverage grant: delegating manager, delegate, and either the
whole direct-report team (employee_ids NULL — dynamic, so a reportee added
mid-leave is covered without a new grant) or an explicit list of employee
ids (validated at assign time against the delegating manager's direct
reports). A re-assignment supersedes: every ACTIVE row by the same
delegating manager is ENDED before the new one is added, so "the coverage
configuration" is always the newest set of rows and nothing overlaps.

Statuses are workflow words, not calendar booleans — ENDED is a fact
(superseded or ended early by the owner); the window (starts_on/ends_on) is
the temporal gate the resolver reads. FKs mirror the meetings table's
convention: RESTRICT on delete (the roster cannot drop a referenced
person), CASCADE on update (an id move follows).

Whether the delegate must have submitted their own self-evaluation before
the covered view unlocks is the access rule's business (get_manager_user
and the route stack it stacks), not this table's — model seam first.
"""

import datetime

from sqlalchemy import (
    ARRAY,
    BigInteger,
    CheckConstraint,
    Date,
    DateTime,
    ForeignKey,
    Identity,
    Index,
    String,
    func,
)
from sqlalchemy.orm import Mapped, mapped_column

from app.models.base import Base

#: The storing workflow words — the resolver gates on ACTIVE only; ENDED
#: retention is the audit trail (who covered whom, handed by whom).
DELEGATION_STATUSES = ("ACTIVE", "ENDED")
DELEGATION_ACTIVE = "ACTIVE"
DELEGATION_ENDED = "ENDED"

#: Who handed the coverage. The manager self-assign route writes MANAGER;
#: HR and ADMIN exist so the console's assignment endpoint can arrive
#: without a migration on this table.
ASSIGNED_BY_VOCABULARY = ("MANAGER", "HR", "ADMIN")
ASSIGNED_BY_MANAGER = "MANAGER"


class ManagerDelegation(Base):
    __tablename__ = "manager_delegations"
    __table_args__ = (
        CheckConstraint(
            "delegate_id <> delegating_manager_id",
            name="delegations_distinct_pair_check",
        ),
        CheckConstraint(
            f"assigned_by IN ({', '.join(repr(word) for word in ASSIGNED_BY_VOCABULARY)})",
            name="delegations_assigned_by_check",
        ),
        CheckConstraint(
            f"status IN ({', '.join(repr(word) for word in DELEGATION_STATUSES)})",
            name="delegations_status_check",
        ),
        Index("idx_delegations_delegate", "delegate_id"),
        Index("idx_delegations_delegating", "delegating_manager_id"),
    )

    delegation_id: Mapped[int] = mapped_column(
        BigInteger, Identity(always=True), primary_key=True
    )
    delegating_manager_id: Mapped[str] = mapped_column(
        ForeignKey(
            "employees.employee_id",
            name="delegations_delegating_manager_id_fkey",
            ondelete="RESTRICT",
            onupdate="CASCADE",
        ),
        nullable=False,
    )
    delegate_id: Mapped[str] = mapped_column(
        ForeignKey(
            "employees.employee_id",
            name="delegations_delegate_id_fkey",
            ondelete="RESTRICT",
            onupdate="CASCADE",
        ),
        nullable=False,
    )
    #: NULL = the delegating manager's whole direct-report team, resolved at
    #: read time; a list = the named employees only (assign-time snapshots
    #: validated against the roster).
    employee_ids: Mapped[list[str] | None] = mapped_column(ARRAY(String(50)))
    #: The coverage rides one review cycle — rows never outlive the year
    #: they were handed in, and a resolver always joins to that cycle.
    cycle_id: Mapped[int] = mapped_column(
        ForeignKey(
            "review_cycles.cycle_id",
            name="delegations_cycle_id_fkey",
            ondelete="RESTRICT",
        ),
        nullable=False,
    )
    starts_on: Mapped[datetime.date | None] = mapped_column(Date())
    ends_on: Mapped[datetime.date | None] = mapped_column(Date())
    assigned_by: Mapped[str] = mapped_column(String(10), nullable=False)
    status: Mapped[str] = mapped_column(String(10), nullable=False)
    created_at: Mapped[datetime.datetime | None] = mapped_column(
        DateTime(timezone=True), server_default=func.now()
    )
    updated_at: Mapped[datetime.datetime | None] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now()
    )

