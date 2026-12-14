"""The EmployeeScope record — the scope vocabulary's leaf module.

This module exists for one reason: import direction. core/auth.py imports
the repositories (it resolves identities against them), so anything the
repositories need from the scope vocabulary must live somewhere that
imports NOTHING from the app — a leaf — or the two modules form a circle
Python cannot resolve (the exact failure the first placement of this class
produced: employee_repository → app.core.auth → employee_repository).

core/auth.py re-exports EmployeeScope, so the seam's consumers (routers,
services, tests) keep importing it from app.core.auth as they always have;
only the repository — and anything else below the repositories — imports
from here directly.
"""

from dataclasses import dataclass


@dataclass(frozen=True)
class EmployeeScope:
    """The acting console persona's data scope (pr_0024) — up to three
    independent narrowings the master admin assigned to their admin_accounts
    row: the business unit, the business partner, the delivery head.

    Each None means "no constraint on that dimension"; all three None is the
    unscoped admin (the create-time default, every pre-pr_0024 account, and
    masters by definition — configuration outranks the table). Where more
    than one dimension is set they AND together: a row must answer every
    set dimension's token rule, because "delivery head Ramesh's people, but
    only my business unit" describes an intersection, not a choice.

    Scoped to a single word per dimension and matched as a comma-token (the
    roster's leader-role cells are ", "-joined name lists) — the same rule
    employee_repository's _token_condition applies to the filter dropdowns,
    so a scoped read and a hand-filtered one accept the same rows."""

    business_unit: str | None = None
    business_partner: str | None = None
    delivery_head: str | None = None

    @property
    def is_unscoped(self) -> bool:
        """Every dimension open — the record an unscoped admin carries.
        Letter-identical in effect to None, but explicit: callers that mean
        "no narrowing at all" read this instead of pattern-matching fields."""
        return (
            self.business_unit is None
            and self.business_partner is None
            and self.delivery_head is None
        )
