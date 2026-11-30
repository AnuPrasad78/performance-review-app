"""Admin reminders — nudging selected employees toward an unfinished
self-evaluation.

The selection arrives as explicit ids (the recipient table's checkboxes);
"all" is the frontend checking every row it showed, never a second backend
semantics: one code path, one skip rule. That rule is the service's job:
already-submitted, unknown, and inactive rows are skipped with a reason, and
only live, unfinished forms get mail — so a nudge can never arrive after the
work is done.

Recipients are read and evaluated in batches (get_many / get_many_for_year,
never per id), and the sends go out ten at a time — enough parallelism for a
deadline-week batch to land quickly, few enough not to hammer Graph into
throttling; the token cache absorbs the rest of the cost.
"""

import asyncio
from collections.abc import Sequence

from app.core.auth import is_inactive
from app.core.config import Settings
from app.core.errors import AppError
from app.models.employee import Employee
from app.models.evaluation import Evaluation
from app.repositories.evaluation_repository import EvaluationRepository
from app.repositories.employee_repository import EmployeeRepository
from app.repositories.review_cycle_repository import ReviewCycleRepository
from app.schemas.notifications import (
    ReminderSkipOut,
    SelfEvalReminderSummary,
)
from app.services.mail import send_self_eval_reminder
from app.services.self_evaluation import (
    PAST_SUBMISSION_WORDS,
    current_cycle,
    self_eval_progress,
    submission_deadline_facts,
)

#: Upper bound for one request's selection — a whole roster fits, a runaway
#: double-submit of a thousand-row payload does not.
MAX_REMINDER_RECIPIENTS = 500

#: Parallel send wave size (see module docstring).
_REMINDER_WAVE = 10


def _normalized_selection(employee_ids: Sequence[str]) -> list[str]:
    cleaned = list(dict.fromkeys(id_.strip() for id_ in employee_ids if id_.strip()))
    if not cleaned:
        raise AppError(
            "Select at least one employee.", code="selection_empty", status_code=400
        )
    if len(cleaned) > MAX_REMINDER_RECIPIENTS:
        raise AppError(
            f"Send to at most {MAX_REMINDER_RECIPIENTS} employees per request.",
            code="selection_too_large",
            status_code=400,
        )
    return cleaned


def _skip(employee_id: str, employee: Employee | None, reason: str) -> ReminderSkipOut:
    return ReminderSkipOut(
        employee_id=employee_id,
        email=employee.email if employee is not None else "",
        name=employee.employee_name if employee is not None else "",
        reason=reason,  # type: ignore[arg-type]
    )


def _reminder_candidates(
    employees: dict[str, Employee],
    evaluations: dict[str, Evaluation],
    ids: list[str],
) -> tuple[list[tuple[Employee, int]], list[ReminderSkipOut]]:
    """Split the selection into (employee, progress) senders and skips —
    the single place the skip rule lives."""
    candidates: list[tuple[Employee, int]] = []
    skipped: list[ReminderSkipOut] = []
    for employee_id in ids:
        employee = employees.get(employee_id)
        if employee is None:
            skipped.append(_skip(employee_id, None, "not_found"))
            continue
        if is_inactive(employee):
            skipped.append(_skip(employee_id, employee, "inactive"))
            continue
        evaluation = evaluations.get(employee_id)
        if evaluation is not None and evaluation.status.lower() in PAST_SUBMISSION_WORDS:
            skipped.append(_skip(employee_id, employee, "already_submitted"))
            continue
        candidates.append((employee, self_eval_progress(evaluation)))
    return candidates, skipped


def _waves(
    candidates: Sequence[tuple[Employee, int]],
) -> list[list[tuple[Employee, int]]]:
    return [
        list(candidates[start : start + _REMINDER_WAVE])
        for start in range(0, len(candidates), _REMINDER_WAVE)
    ]


async def send_self_eval_reminders(
    employee_ids: list[str],
    *,
    employee_repository: EmployeeRepository,
    evaluation_repository: EvaluationRepository,
    cycle_repository: ReviewCycleRepository,
    settings: Settings,
) -> SelfEvalReminderSummary:
    ids = _normalized_selection(employee_ids)
    cycle = await current_cycle(cycle_repository)

    employees = await employee_repository.get_many(ids)
    evaluations = await evaluation_repository.get_many_for_year(
        [id_ for id_ in ids if id_ in employees], cycle.review_year
    )
    candidates, skipped = _reminder_candidates(employees, evaluations, ids)

    days_left, _passed = submission_deadline_facts(cycle)
    sent = 0
    failed = 0
    for wave in _waves(candidates):
        results = await asyncio.gather(
            *[
                send_self_eval_reminder(employee, cycle, progress, days_left, settings)
                for employee, progress in wave
            ]
        )
        sent += sum(1 for accepted in results if accepted)
        failed += sum(1 for accepted in results if not accepted)

    return SelfEvalReminderSummary(
        review_year=cycle.review_year,
        deadline=cycle.submission_deadline,
        sent_count=sent,
        failed_count=failed,
        skipped=skipped,
    )
