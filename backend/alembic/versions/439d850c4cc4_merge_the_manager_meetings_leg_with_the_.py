"""merge the manager-meetings leg with the delegations module

Revision ID: 439d850c4cc4
Revises: pr_0011_a9_manager_meetings, pr_0017_manager_delegations
Create Date: 2026-12-07 12:01:05.303269

"""
from collections.abc import Sequence

# revision identifiers, used by Alembic.
revision: str = '439d850c4cc4'
down_revision: str | Sequence[str] | None = ('pr_0011_a9_manager_meetings', 'pr_0017_manager_delegations')
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    """Upgrade schema."""


def downgrade() -> None:
    """Downgrade schema."""
