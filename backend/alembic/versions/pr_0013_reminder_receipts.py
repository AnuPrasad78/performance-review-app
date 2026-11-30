"""Reminder receipts — the Notified tab's ledger.

One row per reminder actually accepted by Graph, whether it went when the
admin hit Send right away or when a scheduled batch's turn came. Kinds are
the two paths into the same send; a scheduled batch's id rides along and
is kept (SET NULL if its promise row is ever removed).
"""

import sqlalchemy as sa
from sqlalchemy.dialects.postgresql import JSONB

from alembic import op

revision = "pr_0013_reminder_receipts"
down_revision = "pr_0012_scheduled_self_eval_reminders"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "reminder_receipts",
        sa.Column("id", sa.Integer(), primary_key=True, autoincrement=True),
        sa.Column("employee_id", sa.String(50), nullable=False),
        sa.Column("notification_kind", sa.String(20), nullable=False),
        sa.Column("scheduled_reminder_id", sa.Integer(), nullable=True),
        sa.Column("emailed_at", sa.DateTime(timezone=True), nullable=False),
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
        sa.ForeignKeyConstraint(
            ["employee_id"],
            ["employees.employee_id"],
            ondelete="CASCADE",
            name="fk_reminder_receipts_employee",
        ),
        sa.ForeignKeyConstraint(
            ["scheduled_reminder_id"],
            ["scheduled_reminders.id"],
            ondelete="SET NULL",
            name="fk_reminder_receipts_batch",
        ),
        sa.CheckConstraint(
            "notification_kind IN ('IMMEDIATE', 'SCHEDULED')",
            name="ck_reminder_receipts_kind",
        ),
    )
    op.create_index("idx_reminder_receipts_newest", "reminder_receipts", ["emailed_at"])


def downgrade() -> None:
    op.drop_index("idx_reminder_receipts_newest", table_name="reminder_receipts")
    op.drop_table("reminder_receipts")
