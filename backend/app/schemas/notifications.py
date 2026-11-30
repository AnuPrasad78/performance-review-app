"""Contracts for the admin reminder endpoints.

The reminder nudges selected employees by email about a self-evaluation
still in their hands: the request names the recipients, the summary reports
what the send did (sent / failed / skipped with a reason each) plus the
deadline facts the email states.
"""

import datetime
from typing import Literal

from app.schemas.base import ApiModel

#: Why one selected employee got no reminder: they already submitted (the
#: send's skip rule), their id left the roster, or their roster status is
#: Inactive (they cannot sign in; the email would find a dead inbox).
ReminderSkipReason = Literal["already_submitted", "not_found", "inactive"]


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
