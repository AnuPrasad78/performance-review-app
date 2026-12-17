"""Wire contracts for manager delegation: the coverage configuration the
assigner reads, and the covered reviews a delegate reads.

Internal fields stay snake_case (ApiModel aliases camelCase on the wire).
The assigned_by/status words are the stored vocabulary, lower-cased via the
same rule as the board's status words: no layer maps between two spellings.
"""

import datetime
from typing import Literal

from app.schemas.base import ApiModel
from app.schemas.employee import RosterEmployeeOut
from app.schemas.self_evaluation import BoardStatus

#: Who handed the coverage — stored verbatim (models/manager_delegation.py).
AssignedBy = Literal["MANAGER", "HR", "ADMIN"]

DelegationStatus = Literal["ACTIVE", "ENDED"]


class DelegationOut(ApiModel):
    delegation_id: int
    delegate: RosterEmployeeOut
    #: False = the whole direct-report team; True = the named employees.
    team_wide: bool
    covering_employees: list[RosterEmployeeOut]
    starts_on: datetime.date | None
    ends_on: datetime.date | None
    assigned_by: AssignedBy
    status: DelegationStatus


class DelegationPeerOut(ApiModel):
    #: One delegate candidate with the roles it holds on the roster
    #: (Reporting Manager / Delivery Head / Delivery Manager).
    employee: RosterEmployeeOut
    roles: list[str]


class DelegationListOut(ApiModel):
    delegations: list[DelegationOut]
    #: The roster's reporting managers, delivery heads and delivery managers
    #: minus the caller — the assign modal's delegate list, resolved to
    #: roster rows with the roles each one holds.
    peers: list[DelegationPeerOut] = []
    #: The roster's reporting managers minus the caller — the assign
    #: modal's delegate list, resolved to roster rows.


class DelegationAssignDraft(ApiModel):
    delegate_id: str
    #: None = the whole team; an empty list is refused — "nobody" is not a
    #: coverage, use the end action instead.
    employee_ids: list[str] | None = None
    starts_on: datetime.date | None = None
    ends_on: datetime.date | None = None


class DelegatedReviewEntry(ApiModel):
    employee: RosterEmployeeOut
    status: BoardStatus
    submitted_at: datetime.date | None
    #: The delegating manager's name — the covering banner's "who".
    delegated_by: str
    assigned_by: AssignedBy
    covered_until: datetime.date | None


class DelegatedReviewList(ApiModel):
    reviews: list[DelegatedReviewEntry]
    #: The covered reviews in full, before the page slice — the board
    #: footer's range and the page clamp read it. Equal to len(reviews)
    #: when the read carried no page params.
    total: int = 0
