"""Read and write contracts for the Manager View: the direct-report board,
the question-wise manager comments patch, and the meeting schedule.

The reportee board reuses the admin status board's ReviewStatusEntry (one
wire word for the lifecycle status, the same employee render) so the two
tables can never disagree about what a status means. Meetings reuse the
evaluations vocabulary for mode (ONLINE/IN_PERSON); they are fixed-length
intervals — starts_at/ends_at instants with an explicit timezone, so the
conflict comparison is SQL-side UTC math, not client-clock guesswork.

The Manager Progress contracts ride the same vocabulary one level up: the
per-manager counts key by the board's wire words, so the SPA's status
tally reads both tables with one switch — no second status vocabulary.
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
    #: The Manager Progress tab's flag: this manager's direct reports are
    #: themselves reporting managers. False — including for every plain
    #: manager — keeps today's manager shell byte-identical; the SPA shows
    #: the third tab only when this flag arrives true.
    manages_managers: bool = False


class ManagerReporteeList(ApiModel):
    reportees: list[ReviewStatusEntry]
    #: The rows the query matches after every filter, before the page slice —
    #: the board footer's "1–6 of 6" and the page clamp read it. Equal to
    #: len(reportees) when the read carried no page params.
    total: int = 0


class ManagerProgressEntry(ApiModel):
    """One manager-report's roll-up row: the roster render (the same
    RosterEmployeeOut every roster listing carries) beside their team's
    status counts, keyed by the board's wire words in lifecycle order.
    Counts-only by design — another manager's employee rows never cross
    this wire; `teamSize` answers "how many people does this manager
    review" without a second read. The coverage pair rides the same row:
    `delegatedCount` is how many of that manager's reportees an active
    grant covers today, and `delegates` names the delegate(s) — blank
    while the manager reviews their own team."""

    employee: RosterEmployeeOut
    team_size: int
    status_counts: dict[str, int]
    #: How many of this manager's reportees an ACTIVE, in-window grant
    #: covers today. 0 while the manager reviews their own team.
    delegated_count: int = 0
    #: The covering delegate(s)' roster names, newest grant first — the
    #: display pair for delegated_count. Empty when nothing is covered.
    delegates: list[str] = []


class ManagerProgressList(ApiModel):
    """The Manager Progress read: one entry per manager-report, in the
    listing convention's order. The KPI roll-up is deliberately absent —
    the SPA sums the per-manager counts client-side, so the wire carries
    the tallies once, never twice."""

    managers: list[ManagerProgressEntry]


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
    #: The warning modal's second attempt sets this: the manager saw the
    #: clash and chose to proceed. The default keeps the hard 409 — the
    #: probe stays the server's job, the client never derives conflicts.
    override_conflict: bool = False


class MeetingConflictPayload(ApiModel):
    """The 409 meeting_conflict payload: the busy meeting the probe found,
    so the SPA's warning modal can name it without parsing prose. The
    manager's Yes retries the create with overrideConflict; the modal's No
    leaves the slot free."""

    busy_employee_name: str
    busy_starts_at: datetime.datetime
    busy_ends_at: datetime.datetime
    same_reportee: bool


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
