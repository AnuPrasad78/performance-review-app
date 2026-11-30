"""Scheduled self-evaluation reminders: the admin Notify page's "Schedule
reminder" promise, one row per scheduled batch.

The cron's only index is due-pending rows; the status CHECK names the
dispatch lifecycle in app/models/scheduled_reminder.py. Plain
(create-then-index) build: an empty new table, no backfill, no contention
to bound.
"""

import sqlalchemy as sa
from sqlalchemy.dialects.postgresql import JSONB

from alembic import op

revision = "pr_0012_scheduled_self_eval_reminders"
down_revision = "fe4418f2117c"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "scheduled_reminders",
        sa.Column("id", sa.Integer(), primary_key=True, autoincrement=True),
        sa.Column("employee_ids", JSONB(), nullable=False),
        sa.Column("admin_email", sa.String(255), nullable=False),
        sa.Column("scheduled_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column(
            "status",
            sa.String(20),
            nullable=False,
            server_default="PENDING",
        ),
        sa.Column("sent_summary", JSONB(), nullable=True),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            nullable=True,
            server_default=sa.text("now()"),
        ),
        sa.Column(
            "updated_at",
            sa.DateTime(timezone=True),
            nullable=True,
            server_default=sa.text("now()"),
        ),
        sa.CheckConstraint(
            "status IN ('PENDING', 'SENT', 'CANCELLED', 'FAILED')",
            name="ck_scheduled_reminders_status",
        ),
    )
    op.create_index(
        "idx_scheduled_reminders_due",
        "scheduled_reminders",
        ["scheduled_at"],
        postgresql_where=sa.text("status = 'PENDING'"),
    )


def downgrade() -> None:
    op.drop_index("idx_scheduled_reminders_due", table_name="scheduled_reminders")
    op.drop_table("scheduled_reminders")
