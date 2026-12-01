"""Manager use cases: reportee board, a reportee's submitted document, and
the saving of the manager's columns on it.

Reuse rules this module lives for: the cycle is the same current_cycle the
employee view and the admin board read, the wire status word and submitted
stamp are the same mappings the board renders, and the document is the same
render_document the employee GET and the admin download serve — one client
parser covers all three.

The gates beyond get_manager_user are object-level (CLAUDE.md's security
rule): a manager may only touch evaluations of rows that name them as
reporting manager, and only once the review left the employee's hands (the
shared PAST_SUBMISSION_WORDS bucket). Saving the manager's columns stamps
manager_started_at once but never advances the lifecycle — status moves are
their own feature, not this one.
"""

import datetime

from app.core.auth import AuthUser
from app.core.errors import AppError
from app.models.employee import Employee
from app.models.evaluation import RESPONSE_TOPICS, Evaluation
from app.repositories.employee_repository import EmployeeRepository
from app.repositories.evaluation_repository import EvaluationRepository
from app.models.review_cycle import ReviewCycle
from app.repositories.review_cycle_repository import ReviewCycleRepository
from app.schemas.manager import ManagerCommentsPatch, ManagerReporteeList
from app.schemas.self_evaluation import ReviewStatusEntry, SelfEvaluationOut
from app.services.roster_mapping import to_row
from app.services.self_evaluation import (
    PAST_SUBMISSION_WORDS,
    _board_status,
    _signed_at,
    current_cycle,
    render_document,
)

def _not_a_direct_reportee() -> AppError:
    return AppError(
        "Only your direct reports' reviews are visible here.",
        code="not_a_direct_reportee",
        status_code=403,
    )


async def _manager_employee(
    user: AuthUser, employee_repository: EmployeeRepository
) -> Employee:
    employee = await employee_repository.get(user.employee_id)
    if employee is None:
        raise AppError(
            "Your roster entry could not be loaded.",
            code="employee_missing",
            status_code=500,
        )
    return employee


async def reportee_pairs(
    user: AuthUser,
    employee_repository: EmployeeRepository,
    cycle_repository: ReviewCycleRepository,
) -> tuple[ReviewCycle, list[tuple[Employee, Evaluation | None]]]:
    """The cycle and the manager's direct reports beside their evaluations —
    the shared read behind the board, the document and the comments save.
    The cycle returns with the pairs so a save can render its document
    without another await after the mutation (the flush's own business)."""
    manager = await _manager_employee(user, employee_repository)
    cycle = await current_cycle(cycle_repository)
    pairs = await employee_repository.direct_reportees(
        manager.employee_name, user.employee_id, cycle.review_year
    )
    return cycle, pairs


def _reportee_pair(
    employee_id: str, reportees: list[tuple[Employee, Evaluation | None]]
) -> tuple[Employee, Evaluation | None]:
    pair = next((pair for pair in reportees if pair[0].employee_id == employee_id), None)
    if pair is None:
        raise _not_a_direct_reportee()
    return pair


def _submitted_evaluation(evaluation: Evaluation | None) -> Evaluation:
    if evaluation is None or evaluation.status.lower() not in PAST_SUBMISSION_WORDS:
        raise AppError(
            "This self-evaluation has not been submitted yet.",
            code="review_not_completed",
            status_code=409,
        )
    return evaluation


async def reportees(
    user: AuthUser,
    employee_repository: EmployeeRepository,
    cycle_repository: ReviewCycleRepository,
) -> ManagerReporteeList:
    _cycle, pairs = await reportee_pairs(user, employee_repository, cycle_repository)
    return ManagerReporteeList(
        reportees=[
            ReviewStatusEntry(
                employee=to_row(employee),
                status=_board_status(evaluation),
                submitted_at=_signed_at(evaluation),
            )
            for employee, evaluation in pairs
        ]
    )


async def reportee_evaluation(
    user: AuthUser,
    employee_id: str,
    *,
    employee_repository: EmployeeRepository,
    cycle_repository: ReviewCycleRepository,
) -> SelfEvaluationOut:
    cycle, pairs = await reportee_pairs(user, employee_repository, cycle_repository)
    reportee, evaluation = _reportee_pair(employee_id, pairs)
    _submitted_evaluation(evaluation)
    return render_document(reportee, cycle, evaluation)


async def save_manager_comments(
    user: AuthUser,
    employee_id: str,
    patch: ManagerCommentsPatch,
    *,
    employee_repository: EmployeeRepository,
    cycle_repository: ReviewCycleRepository,
) -> SelfEvaluationOut:
    if (
        patch.manager_comments is None
        and patch.manager_rating is None
        and patch.manager_overall_comments is None
    ):
        raise AppError("Nothing to save.", code="empty_update", status_code=400)
    if patch.manager_rating is not None and not (1 <= patch.manager_rating <= 5):
        raise AppError(
            "The overall manager rating must be between 1 and 5.",
            code="manager_rating_range",
            status_code=400,
        )
    cycle, pairs = await reportee_pairs(user, employee_repository, cycle_repository)
    reportee, evaluation = _reportee_pair(employee_id, pairs)
    evaluation = _submitted_evaluation(evaluation)

    if evaluation.manager_started_at is None:
        evaluation.manager_started_at = datetime.datetime.now(datetime.timezone.utc)
    if patch.manager_comments is not None:
        by_id = patch.manager_comments.model_dump()
        for _topic, _employee_column, manager_column in RESPONSE_TOPICS:
            setattr(evaluation, manager_column, by_id[_topic])
    if patch.manager_rating is not None:
        evaluation.manager_rating = patch.manager_rating
    if patch.manager_overall_comments is not None:
        evaluation.manager_overall_comments = patch.manager_overall_comments

    return render_document(reportee, cycle, evaluation)
