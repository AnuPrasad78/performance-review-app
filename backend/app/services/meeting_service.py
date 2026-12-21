"""Meeting use cases: the schedule list, creating without conflicts, and
cancelling.

Business rules beyond the router's thin layer: a meeting may only pair the
signed-in manager with one of their direct reportees (the same roster rule
services/manager_access owns), a well-formed window must end after it
starts and sit in the future, and a create that would overlap any SCHEDULED
meeting of the same manager is a 409 whose detail and payload name the busy
meeting — the client renders them in the warning modal, it never derives
conflicts itself. The modal's Yes retries the create with override_conflict
and the meeting schedules through the clash: the manager's calendar is
advisory, their call. One manager, one calendar: two review meetings cannot
run in parallel even across different reportees, and cancelled meetings
free their slot.
"""

import datetime

from app.core.auth import AuthUser
from app.core.config import Settings
from app.core.errors import AppError
from app.models.employee import Employee
from app.models.meeting import Meeting
from app.repositories.employee_repository import EmployeeRepository
from app.repositories.meeting_repository import MeetingRepository
from app.repositories.review_cycle_repository import ReviewCycleRepository
from app.schemas.manager import (
    MeetingConflictPayload,
    MeetingCreate,
    MeetingList,
    MeetingOut,
)
from app.services.mail import (
    calendar_event_exists,
    delete_meeting_event,
    send_meeting_invite,
)
from app.services.manager_view import reportee_pairs
from app.services.roster_mapping import to_row


def _meeting_out(meeting: Meeting, employee: Employee) -> MeetingOut:
    return MeetingOut(
        meeting_id=meeting.meeting_id,
        employee=to_row(employee),
        starts_at=meeting.starts_at,
        ends_at=meeting.ends_at,
        mode=meeting.mode,
        title=meeting.title or "",
        note=meeting.note or "",
        status=meeting.status,
    )


async def meetings(
    user: AuthUser,
    employee_repository: EmployeeRepository,
    meeting_repository: MeetingRepository,
    settings: Settings,
) -> MeetingList:
    rows = await meeting_repository.scheduled_for_manager(user.employee_id)
    # Reconcile against the manager's Outlook calendar: a meeting deleted or
    # cancelled there stops being scheduled here. The status move is written
    # (flush at request end) so the read stays a fact next round too, and a
    # transport hiccup keeps the meeting visible rather than hiding it.
    manager = await employee_repository.get(user.employee_id)
    if manager is not None:
        for row in rows:
            if row.calendar_event_id is None:
                continue
            if not await calendar_event_exists(manager.email, row.calendar_event_id, settings):
                row.status = "CANCELLED"
    rows = [row for row in rows if row.status == "SCHEDULED"]
    employees = await employee_repository.get_many([row.employee_id for row in rows])
    return MeetingList(
        meetings=[
            _meeting_out(row, employees[row.employee_id]) for row in rows
        ]
    )


async def create_meeting(
    user: AuthUser,
    payload: MeetingCreate,
    *,
    employee_repository: EmployeeRepository,
    meeting_repository: MeetingRepository,
    cycle_repository: ReviewCycleRepository,
    settings: Settings,
) -> MeetingOut:
    if payload.ends_at <= payload.starts_at:
        raise AppError(
            "A meeting must end after it starts.",
            code="meeting_window_invalid",
            status_code=422,
        )
    starts = (
        payload.starts_at
        if payload.starts_at.tzinfo is not None
        else payload.starts_at.replace(tzinfo=datetime.UTC)
    )
    if starts <= datetime.datetime.now(datetime.UTC):
        raise AppError(
            "This time has already passed — pick a future slot.",
            code="meeting_in_past",
            status_code=422,
        )
    _cycle, reportees = await reportee_pairs(user, employee_repository, cycle_repository)
    pair = next(
        (pair for pair in reportees if pair[0].employee_id == payload.employee_id),
        None,
    )
    if pair is None:
        raise AppError(
            "Only your direct reports' reviews are visible here.",
            code="not_a_direct_reportee",
            status_code=403,
        )
    reportee, _evaluation = pair
    conflicts = await meeting_repository.for_manager(
        user.employee_id, payload.starts_at, payload.ends_at
    )
    if conflicts:
        same_reportee = any(
            row.employee_id == reportee.employee_id for row in conflicts
        )
        busy = next(
            (row for row in conflicts if row.employee_id == reportee.employee_id),
            conflicts[0],
        )
        if not payload.override_conflict:
            if same_reportee:
                detail = (
                    "You already have a meeting scheduled with "
                    f"{reportee.employee_name} at this time."
                )
            else:
                detail = (
                    "You have a meeting scheduled with "
                    f"{busy.employee_name} at this time — you cannot be in "
                    "two review meetings at once."
                )
            raise AppError(
                detail,
                code="meeting_conflict",
                status_code=409,
                payload=MeetingConflictPayload(
                    busy_employee_name=busy.employee_name,
                    busy_starts_at=busy.starts_at,
                    busy_ends_at=busy.ends_at,
                    same_reportee=same_reportee,
                ),
            )
        # override_conflict: the manager confirmed through the warning
        # modal — the clash is their call, the create schedules anyway.
    manager = await employee_repository.get(user.employee_id)
    if manager is None:
        raise AppError(
            "Your roster entry could not be loaded.",
            code="employee_missing",
            status_code=500,
        )
    meeting = await meeting_repository.add(
        Meeting(
            manager_id=manager.employee_id,
            employee_id=reportee.employee_id,
            manager_name=manager.employee_name,
            employee_name=reportee.employee_name,
            starts_at=payload.starts_at,
            ends_at=payload.ends_at,
            mode=payload.mode,
            title=payload.title,
            note=payload.note,
            status="SCHEDULED",
        )
    )
    # The announcement and the calendar hold ride the create's success —
    # mail failures log and swallow inside, never break the schedule. The
    # stored event id is the bridge: cancelling here deletes it there, and
    # the schedule read reconciles against it.
    event_id, _join_url = await send_meeting_invite(
        manager,
        reportee,
        meeting,
        settings,
        review_year=_cycle.review_year,
    )
    meeting.calendar_event_id = event_id
    return _meeting_out(meeting, reportee)


async def cancel_meeting(
    user: AuthUser,
    meeting_id: int,
    *,
    employee_repository: EmployeeRepository,
    meeting_repository: MeetingRepository,
    settings: Settings,
) -> MeetingOut:
    meeting = await meeting_repository.get(meeting_id)
    if meeting is None:
        raise AppError(
            "Meeting not found.", code="meeting_missing", status_code=404
        )
    if meeting.manager_id != user.employee_id:
        raise AppError(
            "Only the scheduled manager can cancel this meeting.",
            code="not_meeting_owner",
            status_code=403,
        )
    meeting.status = "CANCELLED"
    # The Outlook stop mirrors the status move: the event leaves the
    # manager's calendar, failures log and swallow (the cancellation is
    # already recorded here).
    if meeting.calendar_event_id is not None:
        manager = await employee_repository.get(user.employee_id)
        if manager is not None:
            await delete_meeting_event(
                manager.email, meeting.calendar_event_id, settings
            )
    employee = await employee_repository.get(meeting.employee_id)
    if employee is None:
        raise AppError(
            "Employee not found in the roster.",
            code="employee_missing",
            status_code=404,
        )
    return _meeting_out(meeting, employee)
