"""merge the goal deadline with the manager meetings heads

Revision ID: f234a1a50db1
Revises: ('pr_0011_a9_manager_meetings', 'pr_0015_supporting_documents')
"""
from collections.abc import Sequence

revision: str = 'f234a1a50db1'
down_revision: str | Sequence[str] | None = (
    'pr_0011_a9_manager_meetings',
    'pr_0015_supporting_documents',
)
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    """Upgrade schema."""


def downgrade() -> None:
    """Downgrade schema."""
