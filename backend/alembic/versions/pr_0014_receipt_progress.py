"""Receipts carry the progress the reminder cited.

The Logs page answers "what was the progress when the mail left" — a
question the roster read answers with today's number, not the send's. Each
receipt therefore stores the recipient's self-evaluation fill percentage as
it stood when Graph accepted the send. Nullable: receipts written before
this column carry no snapshot and the log shows them bare.
"""

import sqlalchemy as sa

from alembic import op

revision = "pr_0014_receipt_progress"
down_revision = "8c79f13bc48f"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column(
        "reminder_receipts",
        sa.Column("progress_percent", sa.Integer(), nullable=True),
    )
    op.create_check_constraint(
        "ck_reminder_receipts_progress",
        "reminder_receipts",
        "progress_percent IS NULL OR progress_percent BETWEEN 0 AND 100",
    )


def downgrade() -> None:
    op.drop_constraint("ck_reminder_receipts_progress", "reminder_receipts")
    op.drop_column("reminder_receipts", "progress_percent")
