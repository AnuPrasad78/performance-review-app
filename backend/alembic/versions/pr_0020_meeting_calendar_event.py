"""Meetings remember their Outlook calendar event.

Every scheduling creates an event on the manager's Outlook calendar; the
event id is the bridge between the two calendars. Cancelling here deletes
the event there, and the schedule read reconciles against it — a meeting
deleted in Outlook stops being scheduled here. Nullable: meetings created
before the column (or whose event creation failed) simply have none.
"""

import sqlalchemy as sa

from alembic import op

revision = "pr_0020_meeting_calendar_event"
down_revision = "pr_0019_roster_personas"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column(
        "meetings",
        sa.Column("calendar_event_id", sa.String(length=200), nullable=True),
    )


def downgrade() -> None:
    op.drop_column("meetings", "calendar_event_id")
