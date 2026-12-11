"""merge the admin legs with the meeting calendar leg

Revision ID: 35f183563126
Revises: pr_0020_meeting_calendar_event, pr_0022_admin_access_level
Create Date: 2026-12-11 13:26:50.846034

"""
from collections.abc import Sequence

# revision identifiers, used by Alembic.
revision: str = '35f183563126'
down_revision: str | Sequence[str] | None = ('pr_0020_meeting_calendar_event', 'pr_0022_admin_access_level')
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    """Upgrade schema."""


def downgrade() -> None:
    """Downgrade schema."""
