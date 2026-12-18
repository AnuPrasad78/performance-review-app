"""Admin reminder endpoints — the Notify surface, immediate and scheduled.

Every admin route stacks get_admin_user, as the board routes do; the one
exception is the cron's dispatch, which carries the settings' own token
instead of a session (nobody is signed in at the scheduled moment; an
empty token keeps the whole dispatch off). The use cases — selection,
skip rules, scheduling, the due send — live in services/notify.

Data scope (pr_0023): the acting admin's business-unit scope rides the
nudge (out-of-scope recipients are skipped with their reason, like every
other skip rule), the schedule (an out-of-scope selection answers the one
403 word — a promise must never contain employees the admin cannot see),
and the Notified tab (entries whose employees answer no token of the scope
drop out, silently like the roster-gone ones). The cron's dispatch carries
no scope: it is the system turning promises into mail, not a person.

The nudge, the schedule and the cancel also write the master admin's
activity ledger with their summary facts; the cron's dispatch does not —
no actor performed it (the ledger's actor column is a person).
"""

from typing import Annotated

from fastapi import APIRouter, Depends, Header

from app.core.auth import (
    AuthUser,
    EmployeeScope,
    get_admin_user,
    get_employee_scope,
)
from app.core.config import Settings, get_settings
from app.core.errors import AppError
from app.models.admin_activity import (
    ACTION_NUDGE_SENT,
    ACTION_REMINDER_CANCELLED,
    ACTION_REMINDER_SCHEDULED,
)
from app.repositories.admin_activity_repository import (
    AdminActivityRepository,
    get_admin_activity_repository,
)
from app.repositories.employee_repository import EmployeeRepository, get_employee_repository
from app.repositories.evaluation_repository import (
    EvaluationRepository,
    get_evaluation_repository,
)
from app.repositories.reminder_receipt_repository import (
    ReminderReceiptRepository,
    get_reminder_receipt_repository,
)
from app.repositories.review_cycle_repository import (
    ReviewCycleRepository,
    get_review_cycle_repository,
)
from app.repositories.scheduled_reminder_repository import (
    ScheduledReminderRepository,
    get_scheduled_reminder_repository,
)
from app.schemas.notifications import (
    NotifiedList,
    ScheduledReminderList,
    ScheduledReminderOut,
    SelfEvalReminderRequest,
    SelfEvalReminderScheduleRequest,
    SelfEvalReminderSummary,
)
from app.services.admin_activity import record
from app.services.notify import (
    cancel_scheduled_reminder,
    dispatch_due_reminders,
    notified_entries,
    pending_scheduled_reminders,
    schedule_self_eval_reminders,
    send_self_eval_reminders,
)

router = APIRouter(tags=["notifications"])


@router.post(
    "/notifications/self-eval-reminders",
    response_model=SelfEvalReminderSummary,
)
async def post_self_eval_reminders(
    request: SelfEvalReminderRequest,
    admin: Annotated[AuthUser, Depends(get_admin_user)],
    scope: Annotated[EmployeeScope, Depends(get_employee_scope)],
    employee_repository: Annotated[EmployeeRepository, Depends(get_employee_repository)],
    evaluation_repository: Annotated[EvaluationRepository, Depends(get_evaluation_repository)],
    cycle_repository: Annotated[ReviewCycleRepository, Depends(get_review_cycle_repository)],
    reminder_receipt_repository: Annotated[
        ReminderReceiptRepository, Depends(get_reminder_receipt_repository)
    ],
    activity_repository: Annotated[
        AdminActivityRepository, Depends(get_admin_activity_repository)
    ],
    settings: Annotated[Settings, Depends(get_settings)],
) -> SelfEvalReminderSummary:
    """Nudge the selected employees whose self-evaluation still belongs to
    them; the summary counts sends, per-recipient failures, and who was
    skipped and why (a scoped admin's out-of-scope selections read as
    out_of_scope skips). Every mail that leaves receipts into the Notified
    ledger, and the summary that leaves the activity ledger."""
    summary = await send_self_eval_reminders(
        request.employee_ids,
        employee_repository=employee_repository,
        evaluation_repository=evaluation_repository,
        cycle_repository=cycle_repository,
        reminder_receipt_repository=reminder_receipt_repository,
        notification_kind="IMMEDIATE",
        settings=settings,
        scope=scope,
    )
    await record(
        activity_repository,
        admin,
        ACTION_NUDGE_SENT,
        detail={
            "reviewYear": summary.review_year,
            "sent": summary.sent_count,
            "failed": summary.failed_count,
            "skipped": len(summary.skipped),
        },
    )
    return summary


@router.post(
    "/notifications/self-eval-reminders/schedule",
    response_model=ScheduledReminderOut,
)
async def post_scheduled_self_eval_reminders(
    request: SelfEvalReminderScheduleRequest,
    admin: Annotated[AuthUser, Depends(get_admin_user)],
    scope: Annotated[EmployeeScope, Depends(get_employee_scope)],
    employee_repository: Annotated[EmployeeRepository, Depends(get_employee_repository)],
    cycle_repository: Annotated[ReviewCycleRepository, Depends(get_review_cycle_repository)],
    scheduled_reminder_repository: Annotated[
        ScheduledReminderRepository, Depends(get_scheduled_reminder_repository)
    ],
    activity_repository: Annotated[
        AdminActivityRepository, Depends(get_admin_activity_repository)
    ],
) -> ScheduledReminderOut:
    """Promise the same nudge at a chosen future moment — one shot; the
    dispatch (the cron's pass) sends it through the immediate path. A
    scoped admin's selection is scope-checked now (the 403 word): the
    stored promise must never name employees their console cannot see."""
    scheduled = await schedule_self_eval_reminders(
        request,
        admin.email,
        cycle_repository=cycle_repository,
        scheduled_reminder_repository=scheduled_reminder_repository,
        employee_repository=employee_repository,
        scope=scope,
    )
    await record(
        activity_repository,
        admin,
        ACTION_REMINDER_SCHEDULED,
        detail={
            "count": len(request.employee_ids),
            "scheduledAt": request.scheduled_at.isoformat(),
        },
    )
    return scheduled


@router.get(
    "/notifications/self-eval-reminders/scheduled",
    response_model=ScheduledReminderList,
)
async def get_scheduled_self_eval_reminders(
    admin: Annotated[AuthUser, Depends(get_admin_user)],
    scheduled_reminder_repository: Annotated[
        ScheduledReminderRepository, Depends(get_scheduled_reminder_repository)
    ],
) -> ScheduledReminderList:
    """The page's pending strip: what is still coming, oldest moment last —
    a plain admin sees the promises they made, a master every admin's."""
    return await pending_scheduled_reminders(
        scheduled_reminder_repository,
        admin_email=None if admin.role == "master_admin" else admin.email,
    )


@router.delete(
    "/notifications/self-eval-reminders/scheduled/{reminder_id}",
    response_model=ScheduledReminderOut,
)
async def delete_scheduled_self_eval_reminder(
    reminder_id: int,
    admin: Annotated[AuthUser, Depends(get_admin_user)],
    scheduled_reminder_repository: Annotated[
        ScheduledReminderRepository, Depends(get_scheduled_reminder_repository)
    ],
    activity_repository: Annotated[
        AdminActivityRepository, Depends(get_admin_activity_repository)
    ],
) -> ScheduledReminderOut:
    """Take a pending promise back; an already-sent row is history, not a
    pending promise, and answers its 409."""
    cancelled = await cancel_scheduled_reminder(
        reminder_id,
        scheduled_reminder_repository=scheduled_reminder_repository,
        admin_email=None if admin.role == "master_admin" else admin.email,
    )
    await record(
        activity_repository,
        admin,
        ACTION_REMINDER_CANCELLED,
        detail={"reminderId": reminder_id},
    )
    return cancelled


@router.get(
    "/notifications/reminders/notified",
    response_model=NotifiedList,
)
async def get_notified_reminders(
    admin: Annotated[AuthUser, Depends(get_admin_user)],
    scope: Annotated[EmployeeScope, Depends(get_employee_scope)],
    employee_repository: Annotated[EmployeeRepository, Depends(get_employee_repository)],
    scheduled_reminder_repository: Annotated[
        ScheduledReminderRepository, Depends(get_scheduled_reminder_repository)
    ],
    reminder_receipt_repository: Annotated[
        ReminderReceiptRepository, Depends(get_reminder_receipt_repository)
    ],
    evaluation_repository: Annotated[EvaluationRepository, Depends(get_evaluation_repository)],
    cycle_repository: Annotated[
        ReviewCycleRepository, Depends(get_review_cycle_repository)
    ],
) -> NotifiedList:
    """The Notified tab: every triggered notification — a due moment still
    counting down (kind scheduled), or mail that already left (kind sent)
    — one entry per event, roster columns riding along. A scoped admin's
    tab shows only the entries whose employees answer their scope."""
    return await notified_entries(
        reminder_receipt_repository=reminder_receipt_repository,
        scheduled_reminder_repository=scheduled_reminder_repository,
        employee_repository=employee_repository,
        evaluation_repository=evaluation_repository,
        cycle_repository=cycle_repository,
        scope=scope,
        admin_email=None if admin.role == "master_admin" else admin.email,
    )


@router.post("/notifications/self-eval-reminders/dispatch", response_model=int)
async def post_dispatch_due_reminders(
    settings: Annotated[Settings, Depends(get_settings)],
    employee_repository: Annotated[EmployeeRepository, Depends(get_employee_repository)],
    evaluation_repository: Annotated[EvaluationRepository, Depends(get_evaluation_repository)],
    cycle_repository: Annotated[ReviewCycleRepository, Depends(get_review_cycle_repository)],
    scheduled_reminder_repository: Annotated[
        ScheduledReminderRepository, Depends(get_scheduled_reminder_repository)
    ],
    reminder_receipt_repository: Annotated[
        ReminderReceiptRepository, Depends(get_reminder_receipt_repository)
    ],
    authorization: Annotated[str | None, Header()] = None,
) -> int:
    """One cron pass: send every scheduled reminder whose moment has come.
    The cron presents the Bearer token the settings hold; an unconfigured
    (empty) token keeps the whole dispatch disabled."""
    expected = settings.dispatch_token.strip()
    presented = (authorization or "").strip()
    token = presented[7:] if presented.lower().startswith("bearer ") else presented
    if expected == "" or token == "" or token != expected:
        raise AppError(
            "The reminder dispatch is not enabled.",
            code="dispatch_disabled",
            status_code=403,
        )
    return await dispatch_due_reminders(
        scheduled_reminder_repository=scheduled_reminder_repository,
        employee_repository=employee_repository,
        evaluation_repository=evaluation_repository,
        cycle_repository=cycle_repository,
        reminder_receipt_repository=reminder_receipt_repository,
        settings=settings,
    )
