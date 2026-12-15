"""Models package. Importing any model here joins it to Base's registry —
keep this list complete so `Base.metadata` always describes the real schema."""

from app.models.admin_account import AdminAccount
from app.models.admin_activity import AdminActivity
from app.models.base import Base
from app.models.document import SupportingDocument
from app.models.document_summary import DocumentSummaryRecord
from app.models.employee import Employee
from app.models.evaluation import Evaluation
from app.models.manager_delegation import ManagerDelegation
from app.models.meeting import Meeting
from app.models.reminder_receipt import ReminderReceipt
from app.models.review_cycle import ReviewCycle
from app.models.scheduled_reminder import ScheduledReminder

__all__ = [
    "AdminAccount",
    "AdminActivity",
    "Base",
    "DocumentSummaryRecord",
    "Employee",
    "Evaluation",
    "ManagerDelegation",
    "Meeting",
    "ReminderReceipt",
    "ReviewCycle",
    "ScheduledReminder",
    "SupportingDocument",
]
