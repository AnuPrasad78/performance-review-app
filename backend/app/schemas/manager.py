"""Read and write contracts for the Manager View: the direct-report board,
the question-wise manager comments patch, and the meeting schedule.

The reportee board reuses the admin status board's ReviewStatusEntry (one
wire word for the lifecycle status, the same employee render) so the two
tables can never disagree about what a status means. Meetings reuse the
evaluations vocabulary for mode (ONLINE/IN_PERSON); they are fixed-length
intervals — starts_at/ends_at instants with an explicit timezone, so the
conflict comparison is SQL-side UTC math, not client-clock guesswork.
"""

import datetime
from typing import Literal

from app.schemas.base import ApiModel
from app.schemas.employee import RosterEmployeeOut
from app.schemas.self_evaluation import (
    QuestionResponses,
    ReviewStatusEntry,
)

MeetingMode = Literal["ONLINE", "IN_PERSON"]
MeetingStatus = Literal["SCHEDULED", "CANCELLED"]


class ManagerStatusOut(ApiModel):
    is_manager: bool


class ManagerReporteeList(ApiModel):
    reportees: list[ReviewStatusEntry]
    #: The rows the query matches after every filter, before the page slice —
    #: the board footer's "1–6 of 6" and the page clamp read it. Equal to
    #: len(reportees) when the read carried no page params.
    total: int = 0


class ManagerCommentsPatch(ApiModel):
    """Presence-shaped partial update over the manager's columns only — the
    schema cannot mention employee-owned fields, so the privilege line the
    employee PATCH enforces by construction holds mirrored here. The
    commitment comments are positional against forward_commitments (blank
    entries allowed) and lock with the sheet — see rule 1."""

    manager_comments: QuestionResponses | None = None
    manager_rating: int | None = None
    manager_overall_comments: str | None = None
    commitment_comments: list[str] | None = None
    promotion_recommendation: Literal["YES", "NO"] | None = None
    promotion_justification: str | None = None


class MeetingCreate(ApiModel):
    employee_id: str
    starts_at: datetime.datetime
    ends_at: datetime.datetime
    mode: MeetingMode
    title: str = ""
    note: str = ""


class MeetingOut(ApiModel):
    meeting_id: int
    employee: RosterEmployeeOut
    starts_at: datetime.datetime
    ends_at: datetime.datetime
    mode: MeetingMode
    title: str
    note: str
    status: MeetingStatus


class MeetingList(ApiModel):
    meetings: list[MeetingOut]


class ReporteeReminderOut(ApiModel):
    """One manager-sent nudge's outcome: sent, or the single-recipient skip
    reason (the same vocabulary the admin reminder's skips answer). A
    transport failure answers sent=False with no skip reason."""

    sent: bool
    skipped: str | None = None
