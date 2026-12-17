"""Coverage use cases: a reporting manager hands their direct reports'
reviews to a peer while away, and the delegate reads and reviews them.

Audience split, exactly two roles in every function:
- the delegating side (my coverage configuration, assign, end) — the
  rules run against the assigner's own roster facts;
- the delegate side (covered reviews list, open covered evaluation, save
  covered columns) — the rules resolve a pair through the delegating
  manager's direct reports, so a covered board entry is never loosely
  "anyone delegated to me" but "this manager's report, if the row covers
  them".

Supersede rule: assigning ends every ACTIVE row the delegating manager
holds before the new grant is added — one decision per manager at a
time, mirroring the mock's Change flow. End-early is owner-only and
idempotent: an already ENDED row returns its stored state.

Column saving rides the exact rule set the own-team path runs
(manager_view.save_columns was extracted for this service) — same
validation order, same stamps, so the covered and owner's saves cannot
drift. Meetings deliberately stay own-team-only: a delegate attends
someone else's review discussion, not building their own schedule.
"""

import datetime

from app.core.auth import AuthUser
from app.core.config import Settings
from app.core.errors import AppError
from app.models.employee import Employee
from app.models.evaluation import Evaluation
from app.models.manager_delegation import (
    ASSIGNED_BY_MANAGER,
    DELEGATION_ACTIVE,
    ManagerDelegation,
)
from app.repositories.employee_repository import EmployeeRepository
from app.repositories.manager_delegation_repository import (
    ManagerDelegationRepository,
)
from app.repositories.review_cycle_repository import ReviewCycleRepository
from app.schemas.delegations import (
    DelegatedReviewEntry,
    DelegatedReviewList,
    DelegationAssignDraft,
    DelegationListOut,
    DelegationOut,
    DelegationPeerOut,
)
from app.schemas.manager import ManagerCommentsPatch
from app.schemas.self_evaluation import SelfEvaluationOut
from app.services.mail import send_delegation_bp_notice, send_delegation_notice
from app.services.manager_view import open_for_review, save_columns, submit_columns
from app.services.roster_mapping import to_row
from app.services.self_evaluation import (
    PAST_SUBMISSION_WORDS,
    _board_status,
    _signed_at,
    current_cycle,
    render_document,
)


def _today() -> datetime.date:
    return datetime.datetime.now(datetime.UTC).date()


def _employee_missing() -> AppError:
    return AppError(
        "An employee on this grant could not be loaded.",
        code="employee_missing",
        status_code=500,
    )


async def _manager_employee(
    user: AuthUser, employee_repository: EmployeeRepository
) -> Employee:
    employee = await employee_repository.get(user.employee_id)
    if employee is None:
        raise _employee_missing()
    return employee


async def _names(
    employee_ids: set[str], employee_repository: EmployeeRepository
) -> dict[str, Employee]:
    if not employee_ids:
        return {}
    names: dict[str, Employee] = await employee_repository.get_many(
        sorted(employee_ids)
    )
    if len(names) != len(employee_ids):
        raise _employee_missing()
    return names


def _to_out(
    row: ManagerDelegation, names: dict[str, Employee]
) -> DelegationOut:
    return DelegationOut(
        delegation_id=row.delegation_id,
        delegate=to_row(names[row.delegate_id]),
        team_wide=row.employee_ids is None,
        covering_employees=[
            to_row(names[one]) for one in (row.employee_ids or [])
        ],
        starts_on=row.starts_on,
        ends_on=row.ends_on,
        assigned_by=row.assigned_by,
        status=row.status,
    )


# Delegating side -------------------------------------------------------------


async def my_coverage(
    user: AuthUser,
    *,
    employee_repository: EmployeeRepository,
    delegation_repository: ManagerDelegationRepository,
) -> DelegationListOut:
    """The banner's and update modal's read every team-tab render starts
    from: this manager's ACTIVE grants, employees resolved live."""
    rows = await delegation_repository.active_by_manager(user.employee_id)
    ids: set[str] = {row.delegate_id for row in rows}
    for row in rows:
        ids.update(row.employee_ids or [])
    names = await _names(ids, employee_repository)
    peers = [
        DelegationPeerOut(employee=to_row(employee), roles=roles)
        for employee, roles in await employee_repository.distinct_covering_managers()
        if employee.employee_id != user.employee_id
    ]
    return DelegationListOut(
        delegations=[_to_out(row, names) for row in rows],
        peers=peers,
    )


async def assign(
    user: AuthUser,
    draft: DelegationAssignDraft,
    *,
    employee_repository: EmployeeRepository,
    cycle_repository: ReviewCycleRepository,
    delegation_repository: ManagerDelegationRepository,
    settings: Settings,
) -> DelegationOut:
    """Hand coverage to a peer — the whole rule set of the assign seam,
    in argument order: roster-fact delegate, not-self, sane window, a
    scope that is either the team or a subset of the assigner's own direct
    reports, then supersede + add in one transaction."""
    cycle = await current_cycle(cycle_repository)
    me = await _manager_employee(user, employee_repository)

    delegate = await employee_repository.get(draft.delegate_id)
    if delegate is None:
        raise AppError(
            "The delegate is not on the roster.",
            code="delegate_missing",
            status_code=404,
        )
    if draft.delegate_id == user.employee_id:
        raise AppError(
            "You cannot hand your reviews to yourself.",
            code="delegation_self",
            status_code=400,
        )
    if (
        draft.starts_on is not None
        and draft.ends_on is not None
        and draft.ends_on < draft.starts_on
    ):
        raise AppError(
            "The coverage window runs backwards.",
            code="delegation_window_invalid",
            status_code=422,
        )

    pairs = await employee_repository.direct_reportees(
        me.employee_name, user.employee_id, cycle.review_year
    )
    own = [employee.employee_id for employee, _evaluation in pairs]

    employee_ids = draft.employee_ids
    if employee_ids is None:
        wanted: list[str] | None = None
    else:
        if not employee_ids:
            raise AppError(
                "Pick at least one employee, or cover the whole team.",
                code="delegation_scope_empty",
                status_code=400,
            )
        wanted = list(dict.fromkeys(employee_ids))
        if any(one not in set(own) for one in wanted):
            raise AppError(
                "Coverage can only be handed for your own direct reports.",
                code="delegation_scope_invalid",
                status_code=403,
            )

    # Supersede: a whole-team grant takes over everything; a subset grant
    # only takes the named records — each ACTIVE grant keeps whichever of
    # its records the new one does not name, so several delegates can hold
    # different slices of the same team at once.
    if wanted is None:
        await delegation_repository.end_active_for_manager(user.employee_id)
    else:
        named = set(wanted)
        for existing in await delegation_repository.active_by_manager(
            user.employee_id
        ):
            remainder = (
                [one for one in own if one not in named]
                if existing.employee_ids is None
                else [one for one in existing.employee_ids if one not in named]
            )
            if remainder:
                existing.employee_ids = remainder
                await delegation_repository.save(existing)
            else:
                await delegation_repository.end(existing)
    row = ManagerDelegation(
        delegating_manager_id=user.employee_id,
        delegate_id=draft.delegate_id,
        employee_ids=wanted,
        cycle_id=cycle.cycle_id,
        starts_on=draft.starts_on,
        ends_on=draft.ends_on,
        assigned_by=ASSIGNED_BY_MANAGER,
        status=DELEGATION_ACTIVE,
    )
    await delegation_repository.add(row)

    names = await _names(
        {row.delegate_id, *(row.employee_ids or [])}, employee_repository
    )
    # The delegate hears it from the assigner: the receipt-design notice
    # naming the scope, the window and the portal door, under the
    # delegating manager's own mailbox. Mail failures log and swallow
    # inside — the assignment is already recorded.
    await send_delegation_notice(
        me,
        names[row.delegate_id],
        [names[one].employee_name for one in (row.employee_ids or [])],
        team_wide=row.employee_ids is None,
        starts_on=row.starts_on,
        ends_on=row.ends_on,
        review_year=cycle.review_year,
        settings=settings,
    )
    # The manager's business partner (TnC BP/BP) hears it too — the same
    # receipt-design notice, formal tone, from the manager's own mailbox.
    await send_delegation_bp_notice(
        me,
        names[row.delegate_id],
        [names[one].employee_name for one in (row.employee_ids or [])],
        team_wide=row.employee_ids is None,
        starts_on=row.starts_on,
        ends_on=row.ends_on,
        review_year=cycle.review_year,
        settings=settings,
    )
    return _to_out(row, names)


async def end(
    user: AuthUser,
    delegation_id: int,
    *,
    employee_repository: EmployeeRepository,
    delegation_repository: ManagerDelegationRepository,
) -> DelegationOut:
    """End one grant early — owner-only, idempotent; the banner's End
    action is this route, and an already-ENDED row returns as stored."""
    row = await delegation_repository.get(delegation_id)
    if row is None:
        raise AppError(
            "That coverage is not on your record.",
            code="delegation_missing",
            status_code=404,
        )
    if row.delegating_manager_id != user.employee_id:
        raise AppError(
            "Only the delegating manager can end their coverage.",
            code="not_delegation_owner",
            status_code=403,
        )
    if row.status == DELEGATION_ACTIVE:
        await delegation_repository.end(row)
    names = await _names(
        {row.delegate_id, *(row.employee_ids or [])}, employee_repository
    )
    return _to_out(row, names)


# Delegate side ---------------------------------------------------------------


def _not_a_covered_review() -> AppError:
    return AppError(
        "This review is not covered for you.",
        code="not_a_covered_review",
        status_code=403,
    )


def _review_not_submitted() -> AppError:
    return AppError(
        "This self-evaluation has not been submitted yet.",
        code="review_not_completed",
        status_code=409,
    )


def _superseded_by(row: ManagerDelegation, other: ManagerDelegation) -> bool:
    """True when `row` loses to `other` for the same employee: the grant
    whose reach extends farther wins — an unbounded end (NULL) reaches
    farther than any date — and a tie goes to the newer id."""

    def reach(one: ManagerDelegation) -> tuple[bool, datetime.date, int]:
        return (
            one.ends_on is None,
            one.ends_on or datetime.date.min,
            one.delegation_id,
        )

    return reach(row) < reach(other)


async def _covered_bundles(
    user: AuthUser,
    *,
    employee_repository: EmployeeRepository,
    cycle_repository: ReviewCycleRepository,
    delegation_repository: ManagerDelegationRepository,
) -> tuple[
    dict[str, tuple[Employee, Evaluation | None]],
    dict[str, ManagerDelegation],
    dict[str, Employee],
]:
    """The whole rule of the covered board, keyed by employee id:
    (pairs by employee, the winning grant per employee, live managers).
    The grant's row decides scope (whole team when employee_ids is NULL),
    the delegating manager's own direct-report read supplies the pairs, and
    two managers covering the same name resolve to one entry — the
    farther-reaching grant — never a stack."""
    rows = await delegation_repository.active_for_delegate(
        user.employee_id, _today()
    )
    if not rows:
        return {}, {}, {}
    cycle = await current_cycle(cycle_repository)
    source_ids = sorted({row.delegating_manager_id for row in rows})
    sources: dict[str, Employee] = await employee_repository.get_many(source_ids)
    if len(sources) != len(source_ids):
        raise _employee_missing()

    pairs_by_id: dict[str, tuple[Employee, Evaluation | None]] = {}
    grants_by_id: dict[str, ManagerDelegation] = {}
    for row in rows:
        source = sources[row.delegating_manager_id]
        allowed = None if row.employee_ids is None else set(row.employee_ids)
        pairs = await employee_repository.direct_reportees(
            source.employee_name, row.delegating_manager_id, cycle.review_year
        )
        for employee, evaluation in pairs:
            if allowed is not None and employee.employee_id not in allowed:
                continue
            winning = grants_by_id.get(employee.employee_id)
            if winning is not None and _superseded_by(row, winning):
                continue
            pairs_by_id[employee.employee_id] = (employee, evaluation)
            grants_by_id[employee.employee_id] = row
    return pairs_by_id, grants_by_id, sources


async def delegated_reviews(
    user: AuthUser,
    *,
    employee_repository: EmployeeRepository,
    cycle_repository: ReviewCycleRepository,
    delegation_repository: ManagerDelegationRepository,
    page: int | None = None,
    page_size: int | None = None,
) -> DelegatedReviewList:
    """The "Delegated to me" tab: the covered reviews beside each one's
    source manager, board status words, and the reach of the grant.

    Like the direct-report board, the paging round is server-side: `total`
    counts the covered reviews in full and only then does the page slice
    cut the response. Omitting the page params keeps the whole list — the
    overview header's delegated counts read it whole."""
    pairs_by_id, grants_by_id, sources = await _covered_bundles(
        user,
        employee_repository=employee_repository,
        cycle_repository=cycle_repository,
        delegation_repository=delegation_repository,
    )
    entries = []
    for employee_id, (employee, evaluation) in sorted(
        pairs_by_id.items(),
        key=lambda item: (item[1][0].employee_name, item[0]),
    ):
        grant = grants_by_id[employee_id]
        entries.append(
            DelegatedReviewEntry(
                employee=to_row(employee),
                status=_board_status(evaluation),
                submitted_at=_signed_at(evaluation),
                delegated_by=sources[grant.delegating_manager_id].employee_name,
                assigned_by=grant.assigned_by,
                covered_until=grant.ends_on,
            )
        )
    total = len(entries)
    if page is not None and page_size is not None:
        start = (page - 1) * page_size
        entries = entries[start : start + page_size]
    return DelegatedReviewList(reviews=entries, total=total)


async def _covered_pair(
    user: AuthUser,
    employee_id: str,
    *,
    employee_repository: EmployeeRepository,
    cycle_repository: ReviewCycleRepository,
    delegation_repository: ManagerDelegationRepository,
) -> tuple[Employee, Evaluation | None, ManagerDelegation]:
    """One covered employee's pair — the object-level check of the covered
    review routes: the employee id not being in the covered map is the
    refusal, not a soft miss."""
    pairs_by_id, grants_by_id, _sources = await _covered_bundles(
        user,
        employee_repository=employee_repository,
        cycle_repository=cycle_repository,
        delegation_repository=delegation_repository,
    )
    found = pairs_by_id.get(employee_id)
    if found is None:
        raise _not_a_covered_review()
    employee, evaluation = found
    grant = grants_by_id[employee_id]
    return employee, evaluation, grant


async def delegated_evaluation(
    user: AuthUser,
    employee_id: str,
    *,
    employee_repository: EmployeeRepository,
    cycle_repository: ReviewCycleRepository,
    delegation_repository: ManagerDelegationRepository,
) -> SelfEvaluationOut:
    """A covered review's document — the same wire and the same
    submitted-only rule the owner's document read serves."""
    employee, evaluation, _grant = await _covered_pair(
        user,
        employee_id,
        employee_repository=employee_repository,
        cycle_repository=cycle_repository,
        delegation_repository=delegation_repository,
    )
    if evaluation is None or evaluation.status.lower() not in PAST_SUBMISSION_WORDS:
        raise _review_not_submitted()
    cycle = await current_cycle(cycle_repository)
    open_for_review(evaluation, cycle)
    return render_document(employee, cycle, evaluation)


async def covered_save(
    user: AuthUser,
    employee_id: str,
    patch: ManagerCommentsPatch,
    *,
    employee_repository: EmployeeRepository,
    cycle_repository: ReviewCycleRepository,
    delegation_repository: ManagerDelegationRepository,
) -> SelfEvaluationOut:
    """Save the manager columns on a covered review — the owner rule set
    (save_columns) on a pair the coverage resolved, so a delegate's save
    cannot drift from the owner's."""
    employee, evaluation, _grant = await _covered_pair(
        user,
        employee_id,
        employee_repository=employee_repository,
        cycle_repository=cycle_repository,
        delegation_repository=delegation_repository,
    )
    if evaluation is None or evaluation.status.lower() not in PAST_SUBMISSION_WORDS:
        raise _review_not_submitted()
    cycle = await current_cycle(cycle_repository)
    return save_columns(
        employee,
        cycle,
        evaluation,
        patch,
        reviewed_by=user.employee_id,
        reviewer_name=user.name,
        via_delegation=True,
    )


async def covered_submit(
    user: AuthUser,
    employee_id: str,
    *,
    employee_repository: EmployeeRepository,
    cycle_repository: ReviewCycleRepository,
    delegation_repository: ManagerDelegationRepository,
) -> SelfEvaluationOut:
    """Submit a covered review — the owner rule set (submit_columns) on a
    pair the coverage resolved, so a delegate's submit cannot drift from
    the owner's: the same required slots, the same window lock, and the
    delegate stamped as the reviewer with the delegation trail."""
    employee, evaluation, _grant = await _covered_pair(
        user,
        employee_id,
        employee_repository=employee_repository,
        cycle_repository=cycle_repository,
        delegation_repository=delegation_repository,
    )
    if evaluation is None or evaluation.status.lower() not in PAST_SUBMISSION_WORDS:
        raise _review_not_submitted()
    cycle = await current_cycle(cycle_repository)
    return submit_columns(
        employee,
        cycle,
        evaluation,
        reviewed_by=user.employee_id,
        reviewer_name=user.name,
        via_delegation=True,
    )
