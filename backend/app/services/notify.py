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
import datetime
from collections.abc import Sequence

from app.core.auth import is_inactive
from app.core.config import Settings
from app.core.errors import AppError
from app.models.employee import Employee
from app.models.evaluation import Evaluation
from app.models.reminder_receipt import (
    KIND_IMMEDIATE,
    KIND_SCHEDULED,
    ReminderReceipt,
)
from app.models.scheduled_reminder import (
    STATUS_FAILED,
    STATUS_PENDING,
    STATUS_SENT,
    ScheduledReminder,
)
from app.repositories.employee_repository import EmployeeRepository
from app.repositories.evaluation_repository import EvaluationRepository
from app.repositories.reminder_receipt_repository import ReminderReceiptRepository
from app.repositories.review_cycle_repository import ReviewCycleRepository
from app.repositories.scheduled_reminder_repository import ScheduledReminderRepository
from app.schemas.notifications import (
    NotifiedEntryOut,
    NotifiedList,
    ReminderSkipOut,
    ScheduledReminderList,
    ScheduledReminderOut,
    SelfEvalReminderScheduleRequest,
    SelfEvalReminderSummary,
)
from app.services.mail import send_self_eval_reminder
from app.services.roster_mapping import to_row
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
    reminder_receipt_repository: ReminderReceiptRepository | None = None,
    notification_kind: str = KIND_IMMEDIATE,
    scheduled_reminder_id: int | None = None,
    sender_address: str = "",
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
    mailed: list[tuple[Employee, int]] = []
    for wave in _waves(candidates):
        results = await asyncio.gather(
            *[
                send_self_eval_reminder(
                    employee, cycle, progress, days_left, settings, sender_address
                )
                for employee, progress in wave
            ]
        )
        mailed.extend(
            (employee, progress)
            for (employee, progress), accepted in zip(wave, results, strict=True)
            if accepted
        )
        sent += sum(1 for accepted in results if accepted)
        failed += sum(1 for accepted in results if not accepted)

    # The ledger reads after Graph's acceptance — only mail that left is
    # receipted, so the Notified tab stays a list of facts. Each receipt
    # freezes the progress the email quoted, so the log can answer "what
    # was the progress when the mail left" without the roster's hindsight.
    if reminder_receipt_repository is not None and mailed:
        now = datetime.datetime.now(datetime.UTC)
        await reminder_receipt_repository.add_many(
            [
                ReminderReceipt(
                    employee_id=employee.employee_id,
                    notification_kind=notification_kind,
                    scheduled_reminder_id=scheduled_reminder_id,
                    emailed_at=now,
                    progress_percent=progress,
                )
                for employee, progress in mailed
            ]
        )

    return SelfEvalReminderSummary(
        review_year=cycle.review_year,
        deadline=cycle.submission_deadline,
        sent_count=sent,
        failed_count=failed,
        skipped=skipped,
    )


def _summary_wire(summary: SelfEvalReminderSummary) -> dict:
    return {
        "review_year": summary.review_year,
        "deadline": summary.deadline.isoformat(),
        "sent_count": summary.sent_count,
        "failed_count": summary.failed_count,
        "skipped": [
            skip.model_dump()
            for skip in summary.skipped
        ],
    }


def _schedule_out(reminder: ScheduledReminder) -> ScheduledReminderOut:
    return ScheduledReminderOut(
        id=reminder.id,
        scheduled_at=reminder.scheduled_at,
        admin_email=reminder.admin_email,
        employee_count=len(reminder.employee_ids or []),
        status=reminder.status.lower(),
        sent_summary=reminder.sent_summary,
    )


async def schedule_self_eval_reminders(
    request: SelfEvalReminderScheduleRequest,
    admin_email: str,
    *,
    cycle_repository: ReviewCycleRepository,
    scheduled_reminder_repository: ScheduledReminderRepository,
) -> ScheduledReminderOut:
    """Promise one send: a moment in the future, the selection as given. The
    skip rule plays at the send's own turn — a scheduled promise names who
    to try, not who will get mail; validating recipients now would lie about
    a roster that still changes before the moment arrives."""
    ids = _normalized_selection(request.employee_ids)
    moment = request.scheduled_at
    if moment.tzinfo is None:
        moment = moment.replace(tzinfo=datetime.UTC)
    now = datetime.datetime.now(datetime.UTC)
    if moment <= now:
        raise AppError(
            "Pick a moment in the future.", code="schedule_in_past", status_code=400
        )
    # The cycle read stays the same 404 every reminder surface answers: a
    # schedule without an open cycle has nothing to remind about anyway.
    await current_cycle(cycle_repository)
    reminder = await scheduled_reminder_repository.add(
        ScheduledReminder(
            employee_ids=ids,
            admin_email=admin_email,
            scheduled_at=moment,
            # Written explicitly: the column's server default covers SQL
            # inserts, but an in-memory stub (and any same-flush read) sees
            # the creation's own value, not the database's.
            status=STATUS_PENDING,
        )
    )
    return ScheduledReminderOut(
        id=reminder.id,
        scheduled_at=reminder.scheduled_at,
        admin_email=reminder.admin_email,
        employee_count=len(reminder.employee_ids),
        status=reminder.status.lower(),
        sent_summary=None,
    )


async def pending_scheduled_reminders(
    scheduled_reminder_repository: ScheduledReminderRepository,
) -> ScheduledReminderList:
    pending = await scheduled_reminder_repository.list_pending()
    return ScheduledReminderList(
        reminders=[_schedule_out(reminder) for reminder in pending]
    )


async def cancel_scheduled_reminder(
    reminder_id: int,
    *,
    scheduled_reminder_repository: ScheduledReminderRepository,
) -> ScheduledReminderOut:
    reminder = await scheduled_reminder_repository.cancel(reminder_id)
    if reminder is None:
        raise AppError(
            "This scheduled reminder is no longer pending.",
            code="schedule_not_pending",
            status_code=409,
        )
    return _schedule_out(reminder)


#: The dispatch wave: one cron pass emits at most this many batches, each
#: bounded by the regular send's own 500 cap and its wave-of-10 transport.
_DISPATCH_BATCH_LIMIT = 20


async def dispatch_due_reminders(
    *,
    scheduled_reminder_repository: ScheduledReminderRepository,
    employee_repository: EmployeeRepository,
    evaluation_repository: EvaluationRepository,
    cycle_repository: ReviewCycleRepository,
    reminder_receipt_repository: ReminderReceiptRepository,
    settings: Settings,
) -> int:
    """The cron's turn: every pending promise whose moment has come sends
    through the same one code path the immediate button uses — one schedule
    shape, one skip rule. Rows read as their own turns (the repository's
    wave limit keeps a backlog bounded); the summary is stamped onto the row
    whether the mail layer swallowed failures or not, and every accepted
    send receipts into the ledger."""
    await current_cycle(cycle_repository)
    due = await scheduled_reminder_repository.due(
        now=datetime.datetime.now(datetime.UTC), limit=_DISPATCH_BATCH_LIMIT
    )
    for reminder in due:
        try:
            summary = await send_self_eval_reminders(
                reminder.employee_ids,
                employee_repository=employee_repository,
                evaluation_repository=evaluation_repository,
                cycle_repository=cycle_repository,
                settings=settings,
                reminder_receipt_repository=reminder_receipt_repository,
                notification_kind=KIND_SCHEDULED,
                scheduled_reminder_id=reminder.id,
            )
            await scheduled_reminder_repository.mark_status(
                reminder.id, STATUS_SENT, sent_summary=_summary_wire(summary)
            )
        except Exception:
            # The send's own failures swallow inside; a raise here means the
            # batch read itself broke (missing cycle mid-flight and the like)
            # — record the turn failed and let the next cron pass retry.
            await scheduled_reminder_repository.mark_status(
                reminder.id, STATUS_FAILED
            )
    return len(due)


#: The Notified tab's ceiling — receipts and pending promises both ride the
#: dispatch's own cap, so one pass's worth always fits the read.
_NOTIFIED_LIMIT = 500


async def notified_entries(
    *,
    reminder_receipt_repository: ReminderReceiptRepository,
    scheduled_reminder_repository: ScheduledReminderRepository,
    employee_repository: EmployeeRepository,
) -> NotifiedList:
    """The tab's read: every triggered notification, one entry per event —
    up-and-coming moments first (the timers), mail history after them,
    newest moment first. Employees long gone from the roster or receipts
    whose ids no longer resolve drop out, silently."""
    receipts = await reminder_receipt_repository.latest(_NOTIFIED_LIMIT)
    pending = await scheduled_reminder_repository.list_pending()

    wanted: list[str] = []
    for receipt in receipts:
        wanted.append(receipt.employee_id)
    for promise in pending:
        wanted.extend(promise.employee_ids or [])
    employees = await employee_repository.get_many(list(dict.fromkeys(wanted)))

    entries: list[NotifiedEntryOut] = []
    for promise in pending:
        for employee_id in promise.employee_ids or []:
            employee = employees.get(employee_id)
            if employee is None:
                continue
            entries.append(
                NotifiedEntryOut(
                    employee=to_row(employee),
                    state="scheduled",
                    send_at=promise.scheduled_at,
                )
            )
    # The promise half reads oldest-moment-first: the timer the admin waits
    # on is the top one of its kind.
    entries.sort(key=lambda entry: (entry.send_at or entry.emailed_at or _EPOCH).timestamp())
    for receipt in receipts:
        employee = employees.get(receipt.employee_id)
        if employee is None:
            continue
        entries.append(
            NotifiedEntryOut(
                employee=to_row(employee),
                state="sent",
                emailed_at=receipt.emailed_at,
                progress_percent=receipt.progress_percent,
            )
        )
    return NotifiedList(entries=entries)


_EPOCH = datetime.datetime(1970, 1, 1, tzinfo=datetime.UTC)
