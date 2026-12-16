"""Who counts as a "Reporting Manager" — the Manager View's role rule — and
when the Manager View may be used: the review cycle's manager window.

The role rule: a manager is a roster employee whose name another roster row
names in its reporting_manager column — the roster is the single source of
the role, and no flag or table is introduced for it. The match is
case-insensitive and whitespace-trimmed because roster name strings are not
normalized upstream; the employee's own row is excluded so someone who lists
themselves as their own reporting manager does not become their own manager
view's subject.

The window rule: the manager view is visible from the cycle's start, but
its review actions (delegation, opening and editing reviews, scheduling,
exports) exist only once the cycle's manager_review_start has arrived
(day-based, the same clock the deadline comparisons run on) — the action
routes hang the verdict on, so the gate holds even when a client calls
the API directly. The self-evaluation reminder is deliberately exempt: a
manager nudges unfinished employee forms before the window too. The
window never re-closes on manager_review_end: the HR release phase
follows it and a manager's own team record stays theirs to read.
"""

import datetime

from app.core.errors import AppError
from app.models.review_cycle import ReviewCycle
from app.repositories.employee_repository import EmployeeRepository


async def is_manager(
    manager_name: str,
    manager_employee_id: str,
    employee_repository: EmployeeRepository,
) -> bool:
    return await employee_repository.has_direct_reportees(
        manager_name, exclude_employee_id=manager_employee_id
    )


def ensure_manager_window(cycle: ReviewCycle, today: datetime.date) -> None:
    """The one window verdict the manager endpoints hang on: raising here
    means every /manager data route refuses identically (one 403 envelope,
    one code the SPA keys its "not open yet" notice to)."""
    if today < cycle.manager_review_start:
        raise AppError(
            f"The manager view opens when the review window begins on "
            f"{cycle.manager_review_start.isoformat()}.",
            code="manager_review_not_open",
            status_code=403,
        )
