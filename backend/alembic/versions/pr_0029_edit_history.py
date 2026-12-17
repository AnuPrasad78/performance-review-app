"""The manager edit history on the manager phase.

edit_history is the append-only list of who touched the manager columns
on a review and when — the owner's saves and, under an active coverage
grant, the delegate's saves alike. Each entry carries the editor's
employee id, their roster name at edit time (denormalized on purpose:
the list is display-only and must survive roster renames), the UTC
timestamp, and whether the touch rode a delegation. manager_edited_at
mirrors the newest entry's timestamp as a plain column so the board can
sort and display "last edited" without parsing JSON.

Nullable by design — reviews completed before this migration carry no
history until a save touches them.
"""

import sqlalchemy as sa
from sqlalchemy.dialects.postgresql import JSONB

from alembic import op

revision = "pr_0029_edit_history"
down_revision = "pr_0028_manager_reviewed_by"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column(
        "evaluations",
        sa.Column("edit_history", JSONB(), nullable=True, server_default="[]"),
    )
    op.add_column(
        "evaluations",
        sa.Column(
            "manager_edited_at",
            sa.DateTime(timezone=True),
            nullable=True,
        ),
    )


def downgrade() -> None:
    op.drop_column("evaluations", "manager_edited_at")
    op.drop_column("evaluations", "edit_history")
