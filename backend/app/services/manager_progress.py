"""Manager Progress — the manager-of-managers roll-up read.

One level above the reportee board: where the Manager View counts the
manager's own team, this read answers "how far along are the managers
under me in reviewing their teams". The roster stays the single source of
the hierarchy — a direct report qualifies when another row names them in
its reporting_manager cell, the same rule manager_access applies one
level up, no flag or table introduced for it — and the counts reuse the
board's wire words, so the SPA's status tally reads both tables the same
way. The view is counts-only by design: a delivery manager sees numbers
per manager, never another manager's employee rows, and the KPI roll-up
is the client's sum of the per-manager counts rather than a second
server-side derivation of the same tallies.
"""

from app.core.auth import AuthUser
from app.core.errors import AppError
from app.repositories.employee_repository import EmployeeRepository
from app.repositories.review_cycle_repository import ReviewCycleRepository
from app.schemas.manager import ManagerProgressEntry, ManagerProgressList
from app.services.roster_mapping import to_row
from app.services.self_evaluation import current_cycle


async def _manager_employee(
    user: AuthUser, employee_repository: EmployeeRepository
):
    """The signed-in manager's roster row — the same rule
    services.manager_view._manager_employee applies (kept local so the
    service boundaries stay clean; the mirror is one the pair shares)."""
    employee = await employee_repository.get(user.employee_id)
    if employee is None:
        raise AppError(
            "Your roster entry could not be loaded.",
            code="employee_missing",
            status_code=500,
        )
    return employee


async def manager_progress(
    user: AuthUser,
    employee_repository: EmployeeRepository,
    cycle_repository: ReviewCycleRepository,
) -> ManagerProgressList:
    """The reporting managers under `user`, each beside their team's status
    counts — the read behind the Manager Progress tab. The cycle is the
    same current_cycle every /manager read shares (the window gate the
    router hangs on comes from it), and the counts ride the repository's
    one grouped statement — no per-manager round trip."""
    manager = await _manager_employee(user, employee_repository)
    cycle = await current_cycle(cycle_repository)
    rows = await employee_repository.manager_reportees(
        manager.employee_name, user.employee_id, cycle.review_year
    )
    entries = [
        ManagerProgressEntry(
            employee=to_row(employee),
            team_size=sum(counts.values()),
            status_counts=counts,
        )
        for employee, counts in rows
    ]
    return ManagerProgressList(managers=entries)
