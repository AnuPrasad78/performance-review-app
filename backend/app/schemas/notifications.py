"""Contracts for the admin reminder endpoints.

The reminder nudges selected employees by email about a self-evaluation
still in their hands: the request names the recipients, the summary reports
what the send did (sent / failed / skipped with a reason each) plus the
deadline facts the email states.
"""

import datetime
from typing import Literal

from app.schemas.base import ApiModel
from app.schemas.employee import RosterEmployeeOut

#: Why one selected employee got no reminder: they already submitted (the
#: send's skip rule), their id left the roster, or their roster status is
#: Inactive (they cannot sign in; the email would find a dead inbox).
ReminderSkipReason = Literal[
    "already_submitted", "not_found", "inactive", "out_of_scope"
]


class SelfEvalReminderRequest(ApiModel):
    employee_ids: list[str]


class ReminderSkipOut(ApiModel):
    employee_id: str
    email: str
    name: str
    reason: ReminderSkipReason


class SelfEvalReminderSummary(ApiModel):
    review_year: int
    deadline: datetime.datetime
    sent_count: int
    failed_count: int
    skipped: list[ReminderSkipOut]


class ReminderRecipientIds(ApiModel):
    """Every employee the Notify page's filters match who would get mail —
    the "select all matching" read, in the board's own order."""

    employee_ids: list[str]


class SelfEvalReminderScheduleRequest(ApiModel):
    """The scheduled-shape reminder: the same selection, delivered at a
    moment the admin chose — one shot, not a repetition."""

    employee_ids: list[str]
    scheduled_at: datetime.datetime


class ScheduledReminderOut(ApiModel):
    id: int
    scheduled_at: datetime.datetime
    admin_email: str
    employee_count: int
    status: str
    sent_summary: dict | None = None


class ScheduledReminderList(ApiModel):
    """The page's strip: pending promises only — a sent row reads into the
    summary of its dispatch, not into what is still coming."""

    reminders: list[ScheduledReminderOut]


class NotifiedEntryOut(ApiModel):
    """One event the Notified tab lists, in full column fidelity: the
    employee as the roster serves them, plus what happened — kind `sent`
    carries the moment the mail left, kind `scheduled` carries the moment
    it will leave (the tab hangs its countdown on it). A sent entry also
    carries the self-evaluation progress the email quoted — frozen at the
    send, not today's number; null on receipts written before the column
    existed, and for promises (nothing has left the building yet). The
    entry's evaluation status and submission stamp ride along too — the
    Logs table renders its lifecycle pill and Submitted date straight off
    the event, with no second roster read to join against."""

    employee: RosterEmployeeOut
    state: Literal["sent", "scheduled"]
    emailed_at: datetime.datetime | None = None
    send_at: datetime.datetime | None = None
    progress_percent: int | None = None
    evaluation_status: str
    submitted_at: datetime.date | None = None


class NotifiedList(ApiModel):
    """The triggered-but-not-yet-sent promises first (the timers), then the
    mail history, newest moment first. No paging — one dispatch wave's
    worth is the table's ceiling."""

    entries: list[NotifiedEntryOut]


