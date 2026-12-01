"""merge the goal-deadline branch with the reminder chain

Revision ID: 8c79f13bc48f
Revises: pr_0011_a9_goal_deadline, pr_0013_reminder_receipts
Create Date: 2026-12-01 07:20:03.289499

"""
from collections.abc import Sequence

# revision identifiers, used by Alembic.
revision: str = '8c79f13bc48f'
down_revision: str | Sequence[str] | None = ('pr_0011_a9_goal_deadline', 'pr_0013_reminder_receipts')
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    """Upgrade schema."""


def downgrade() -> None:
    """Downgrade schema."""
