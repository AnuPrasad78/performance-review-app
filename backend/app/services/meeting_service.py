"""Meeting use cases: the schedule list, creating without conflicts, and
cancelling.

Business rules beyond the router's thin layer: a meeting may only pair the
signed-in manager with one of their direct reportees (the same roster rule
services/manager_access owns), a well-formed window must end after it
starts, and a create that would overlap another SCHEDULED meeting of the
same manager–employee pair is a 409 whose detail names the busy meeting —
the client renders the reason inline, it never derives conflicts itself.
Manager-wide and employee-wide overlaps are allowed on purpose: a manager
may hold review meetings with different reportees in parallel slots.
"""

import datetime

from app.core.auth import AuthUser
from app.core.errors import AppError
from app.models.employee import Employee
from app.models.meeting import Meeting
from app.repositories.employee_repository import EmployeeRepository
from app.repositories.meeting_repository import MeetingRepository
from app.repositories.review_cycle_repository import ReviewCycleRepository
from app.schemas.manager import MeetingCreate, MeetingList, MeetingOut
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
) -> MeetingList:
    rows = await meeting_repository.scheduled_for_manager(user.employee_id)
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
) -> MeetingOut:
    if payload.ends_at <= payload.starts_at:
        raise AppError(
            "A meeting must end after it starts.",
            code="meeting_window_invalid",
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
    conflicts = await meeting_repository.for_pair(
        user.employee_id, reportee.employee_id, payload.starts_at, payload.ends_at
    )
    if conflicts:
        raise AppError(
            (
                "This slot overlaps a meeting already scheduled with "
                f"{reportee.employee_name}. Cancel that meeting first, or "
                "pick a different time."
            ),
            code="meeting_conflict",
            status_code=409,
        )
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
    return _meeting_out(meeting, reportee)


async def cancel_meeting(
    user: AuthUser,
    meeting_id: int,
    *,
    employee_repository: EmployeeRepository,
    meeting_repository: MeetingRepository,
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
    employee = await employee_repository.get(meeting.employee_id)
    if employee is None:
        raise AppError(
            "Employee not found in the roster.",
            code="employee_missing",
            status_code=404,
        )
    return _meeting_out(meeting, employee)
