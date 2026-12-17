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

import datetime

from app.core.auth import AuthUser
from app.core.errors import AppError
from app.repositories.employee_repository import EmployeeRepository
from app.repositories.manager_delegation_repository import (
    ManagerDelegationRepository,
)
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
    delegation_repository: ManagerDelegationRepository,
) -> ManagerProgressList:
    """The reporting managers under `user`, each beside their team's status
    counts and their active coverage — the read behind the Manager Progress
    tab. The cycle is the same current_cycle every /manager read shares
    (the window gate the router hangs on comes from it), and the counts
    ride the repository's one grouped statement — no per-manager round
    trip. The coverage read is one statement over all the managers' grants:
    how many reportees each grant covers today, and who covers them."""
    manager = await _manager_employee(user, employee_repository)
    cycle = await current_cycle(cycle_repository)
    rows = await employee_repository.manager_reportees(
        manager.employee_name, user.employee_id, cycle.review_year
    )
    # The coverage tallies: per delegating manager, the count of their
    # reportees an ACTIVE in-window grant covers, and the delegate names
    # (newest grant first — the same order the banner renders). A
    # team-wide grant (employee_ids NULL) covers the manager's whole
    # direct-report team, so its count is that team's size.
    today = datetime.date.today()
    grants = await delegation_repository.active_for_delegating_managers(
        [employee.employee_id for employee, _counts in rows], today
    )
    delegate_ids = sorted({grant.delegate_id for grant in grants})
    delegate_names: dict[str, str] = (
        {
            delegate_id: employee.employee_name
            for delegate_id, employee in (
                await employee_repository.get_many(delegate_ids)
            ).items()
        }
        if delegate_ids
        else {}
    )
    covered_counts: dict[str, int] = {}
    covered_delegates: dict[str, list[str]] = {}
    for grant in grants:
        covered = (
            None
            if grant.employee_ids is None
            else len(set(grant.employee_ids))
        )
        if covered is None:
            # The team-wide reading: the delegating manager's own direct
            # reports — the same set the covered board resolves the grant
            # against. One extra read per covered manager, never per row.
            source = await employee_repository.get(grant.delegating_manager_id)
            if source is not None:
                pairs = await employee_repository.direct_reportees(
                    source.employee_name,
                    grant.delegating_manager_id,
                    cycle.review_year,
                )
                covered = len(pairs)
            else:
                covered = 0
        covered_counts[grant.delegating_manager_id] = covered
        covered_delegates.setdefault(grant.delegating_manager_id, []).append(
            delegate_names.get(grant.delegate_id, "")
        )
    entries = [
        ManagerProgressEntry(
            employee=to_row(employee),
            team_size=sum(counts.values()),
            status_counts=counts,
            delegated_count=covered_counts.get(employee.employee_id, 0),
            delegates=covered_delegates.get(employee.employee_id, []),
        )
        for employee, counts in rows
    ]
    return ManagerProgressList(managers=entries)
