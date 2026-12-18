"""Admin reminders — nudging selected employees toward an unfinished
self-evaluation.

The selection arrives as explicit ids (the recipient table's checkboxes);
"all" is the frontend checking every row it showed, never a second backend
semantics: one code path, one skip rule. That rule is the service's job:
already-submitted, unknown, out-of-scope (pr_0023), and inactive rows are
skipped with a reason, and only live, unfinished forms get mail — so a
nudge can never arrive after the work is done.

Recipients are read and evaluated in batches (get_many / get_many_for_year,
never per id), and every send is handed to the mail layer at once: its
mailbox gate holds Graph to the concurrency Exchange allows and retries what
Graph defers, so pacing lives in one place and a deferred send never stalls
the others.
"""

import asyncio
import datetime
from collections.abc import Sequence

from app.core.auth import EmployeeScope, employee_in_scope, is_inactive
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
    ReminderRecipientIds,
    ReminderSkipOut,
    ScheduledReminderList,
    ScheduledReminderOut,
    SelfEvalReminderScheduleRequest,
    SelfEvalReminderSummary,
)
from app.schemas.table_query import TableQuery
from app.services.mail import send_self_eval_reminder
from app.services.roster_mapping import to_row
from app.services.self_evaluation import (
    FILTER_STATUS_WORDS,
    PAST_SUBMISSION_WORDS,
    _board_status,
    _signed_at,
    current_cycle,
    self_eval_progress,
    submission_deadline_facts,
)

#: Upper bound for one request's selection — a whole roster fits, a runaway
#: double-submit of a thousand-row payload does not.
MAX_REMINDER_RECIPIENTS = 500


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


async def reminder_recipient_ids(
    query: TableQuery,
    *,
    employee_repository: EmployeeRepository,
    cycle_repository: ReviewCycleRepository,
) -> ReminderRecipientIds:
    """The page's "select all matching": every employee the composed board
    query matches (already scoped by the caller) whose form is still open
    and who is active — exactly who a send would mail, so the count the admin
    confirms is the count that goes out. Reads ids only for the page; the
    send itself still takes explicit ids through the one skip rule."""
    cycle = await current_cycle(cycle_repository)
    open_words = FILTER_STATUS_WORDS["self_evaluation_open"]
    chosen = FILTER_STATUS_WORDS[query.status]
    statuses = open_words if not chosen else chosen & open_words
    if not statuses:
        return ReminderRecipientIds(employee_ids=[])
    rows = await employee_repository.roster_year_matching(
        cycle.review_year, query, statuses=sorted(statuses)
    )
    return ReminderRecipientIds(
        employee_ids=[
            employee.employee_id for employee, _evaluation in rows if not is_inactive(employee)
        ]
    )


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
    scope: EmployeeScope | None = None,
) -> tuple[list[tuple[Employee, int]], list[ReminderSkipOut]]:
    """Split the selection into (employee, progress) senders and skips —
    the single place the skip rule lives. A scoped admin's selection is
    filtered by their data scope with the same token rule every other
    surface applies; the skip lands before the status checks, so an
    out-of-scope row never leaks its activity status either."""
    candidates: list[tuple[Employee, int]] = []
    skipped: list[ReminderSkipOut] = []
    for employee_id in ids:
        employee = employees.get(employee_id)
        if employee is None:
            skipped.append(_skip(employee_id, None, "not_found"))
            continue
        if not employee_in_scope(employee, scope):
            skipped.append(_skip(employee_id, employee, "out_of_scope"))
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
    scope: EmployeeScope | None = None,
) -> SelfEvalReminderSummary:
    ids = _normalized_selection(employee_ids)
    cycle = await current_cycle(cycle_repository)

    employees = await employee_repository.get_many(ids)
    evaluations = await evaluation_repository.get_many_for_year(
        [id_ for id_ in ids if id_ in employees], cycle.review_year
    )
    candidates, skipped = _reminder_candidates(
        employees, evaluations, ids, scope
    )

    days_left, _passed = submission_deadline_facts(cycle)
    results = await asyncio.gather(
        *[
            send_self_eval_reminder(
                employee, cycle, progress, days_left, settings, sender_address
            )
            for employee, progress in candidates
        ]
    )
    mailed: list[tuple[Employee, int]] = [
        candidate
        for candidate, accepted in zip(candidates, results, strict=True)
        if accepted
    ]
    sent = len(mailed)
    failed = len(results) - sent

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
    employee_repository: EmployeeRepository | None = None,
    scope: EmployeeScope | None = None,
) -> ScheduledReminderOut:
    """Promise one send: a moment in the future, the selection as given. The
    skip rule plays at the send's own turn — a scheduled promise names who
    to try, not who will get mail; validating recipients now would lie about
    a roster that still changes before the moment arrives.

    The scope, though, is not a roster fact that changes — it is the
    actor's own boundary, and it is checked NOW (pr_0023): a scoped admin
    may only promise reminders for employees their scope answers for. An
    out-of-scope id in the selection is a stale page or a hand-built
    request, and it answers the one 403 word instead of being silently
    dropped into a promise the admin cannot see."""
    ids = _normalized_selection(request.employee_ids)
    if (
        employee_repository is not None
        and scope is not None
        and not scope.is_unscoped
    ):
        employees = await employee_repository.get_many(ids)
        outside = [
            employee_id
            for employee_id in ids
            if employee_id in employees
            and not employee_in_scope(employees[employee_id], scope)
        ]
        if outside:
            raise AppError(
                "Your selection includes employees outside your data scope.",
                code="employee_out_of_scope",
                status_code=403,
            )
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
            # The maker's boundary rides the promise (pr_0025): the cron
            # has no admin to ask at send time, so the send runs under
            # exactly the scope its maker saw when scheduling. NULL for
            # masters' promises and every pre-stamp row — those send
            # unscoped, as they always did.
            admin_scope=None
            if scope is None or scope.is_unscoped
            else {
                "businessUnit": scope.business_unit,
                "businessPartner": scope.business_partner,
                "deliveryHead": scope.delivery_head,
            },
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
    admin_email: str | None = None,
) -> ScheduledReminderList:
    """The page's pending strip: every promise still coming, oldest moment
    last. A promise is its maker's own choice, not shared state — a plain
    admin sees only the promises they made (their email rides the row), a
    master (admin_email None) sees every admin's, so stale ones stay
    reachable for a master to cancel."""
    pending = [
        reminder
        for reminder in await scheduled_reminder_repository.list_pending()
        if admin_email is None or reminder.admin_email == admin_email
    ]
    return ScheduledReminderList(
        reminders=[_schedule_out(reminder) for reminder in pending]
    )


async def cancel_scheduled_reminder(
    reminder_id: int,
    *,
    scheduled_reminder_repository: ScheduledReminderRepository,
    admin_email: str | None = None,
) -> ScheduledReminderOut:
    """Take a pending promise back — but only your own, unless you are a
    master (admin_email None). The ownership read rides the pending list,
    so the refusal for someone else's promise is the same 404 an unknown
    id answers: nobody learns that the id exists."""
    pending = await scheduled_reminder_repository.list_pending()
    if any(
        one.id == reminder_id
        and admin_email is not None
        and one.admin_email != admin_email
        for one in pending
    ):
        raise AppError(
            "No such scheduled reminder.",
            code="schedule_not_found",
            status_code=404,
        )
    reminder = await scheduled_reminder_repository.cancel(reminder_id)
    if reminder is None:
        raise AppError(
            "This scheduled reminder is no longer pending.",
            code="schedule_not_pending",
            status_code=409,
        )
    return _schedule_out(reminder)


#: The dispatch wave: one cron pass emits at most this many batches, each
#: bounded by the regular send's own 500 cap and the mail layer's mailbox gate.
_DISPATCH_BATCH_LIMIT = 20


def _stamped_scope(reminder: ScheduledReminder) -> EmployeeScope | None:
    """The boundary stamped on the promise when its maker scheduled it
    (pr_0025). NULL — masters' promises and every pre-stamp row — reads as
    unscoped, sending exactly as it always did; a stamp governs the send:
    the cron has no admin to ask, so the promise itself speaks, and rows
    that drifted out of the maker's boundary skip like any other
    out-of-scope selection (recorded in the send's summary, never
    silently mailed)."""
    stamp = reminder.admin_scope
    if not stamp:
        return None
    return EmployeeScope(
        business_unit=stamp.get("businessUnit"),
        business_partner=stamp.get("businessPartner"),
        delivery_head=stamp.get("deliveryHead"),
    )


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
                scope=_stamped_scope(reminder),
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
    evaluation_repository: EvaluationRepository,
    cycle_repository: ReviewCycleRepository,
    scope: EmployeeScope | None = None,
    admin_email: str | None = None,
) -> NotifiedList:
    """The tab's read: every triggered notification, one entry per event —
    up-and-coming moments first (the timers), mail history after them,
    newest moment first. Employees long gone from the roster or receipts
    whose ids no longer resolve drop out, silently — and a scoped admin's
    tab drops the entries whose employees answer no token of their scope
    (pr_0023), by the same token rule every other surface applies.

    Each entry also carries its employee's evaluation status and
    submission stamp for the current cycle, so the Logs table renders its
    lifecycle pill and Submitted date straight off the event — the table
    answers the whole ledger with no second roster read to join against,
    so no roster paging cap can ever drop an event below the fold."""
    receipts = await reminder_receipt_repository.latest(_NOTIFIED_LIMIT)
    # A promise is its maker's own choice, not shared state: a plain
    # admin's tab lists only the promises they made (masters see all).
    pending = [
        promise
        for promise in await scheduled_reminder_repository.list_pending()
        if admin_email is None or promise.admin_email == admin_email
    ]

    wanted: list[str] = []
    for receipt in receipts:
        wanted.append(receipt.employee_id)
    for promise in pending:
        wanted.extend(promise.employee_ids or [])
    wanted_ids = list(dict.fromkeys(wanted))
    employees = await employee_repository.get_many(wanted_ids)
    # The status columns ride the current cycle's evaluations — one keyed
    # read over the event ids, the same words the board read serves. No
    # configured cycle answers an unstatus'd entry rather than failing the
    # whole ledger.
    cycle = await cycle_repository.current()
    evaluations: dict[str, Evaluation] = {}
    if cycle is not None:
        evaluations = await evaluation_repository.get_many_for_year(
            wanted_ids, cycle.review_year
        )

    def _in_scope(employee: Employee) -> bool:
        return employee_in_scope(employee, scope)

    def _columns(employee_id: str) -> dict[str, object]:
        evaluation = evaluations.get(employee_id)
        return {
            "evaluation_status": _board_status(evaluation),
            "submitted_at": _signed_at(evaluation),
        }

    entries: list[NotifiedEntryOut] = []
    for promise in pending:
        for employee_id in promise.employee_ids or []:
            employee = employees.get(employee_id)
            if employee is None:
                continue
            if not _in_scope(employee):
                continue
            entries.append(
                NotifiedEntryOut(
                    employee=to_row(employee),
                    state="scheduled",
                    send_at=promise.scheduled_at,
                    **_columns(employee_id),  # type: ignore[arg-type]
                )
            )
    # The promise half reads oldest-moment-first: the timer the admin waits
    # on is the top one of its kind.
    entries.sort(key=lambda entry: (entry.send_at or entry.emailed_at or _EPOCH).timestamp())
    for receipt in receipts:
        employee = employees.get(receipt.employee_id)
        if employee is None:
            continue
        if not _in_scope(employee):
            continue
        entries.append(
            NotifiedEntryOut(
                employee=to_row(employee),
                state="sent",
                emailed_at=receipt.emailed_at,
                progress_percent=receipt.progress_percent,
                **_columns(receipt.employee_id),  # type: ignore[arg-type]
            )
        )
    return NotifiedList(entries=entries)


_EPOCH = datetime.datetime(1970, 1, 1, tzinfo=datetime.UTC)
