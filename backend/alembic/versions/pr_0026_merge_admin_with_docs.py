"""merge the admin stamp leg with the document summaries leg

Revision ID: pr_0026_merge_admin_with_docs
Revises: pr_0025_admin_scope_stamp, pr_0025_document_summaries
Create Date: 2026-12-15

"""
from collections.abc import Sequence

# revision identifiers, used by Alembic.
revision: str = 'pr_0026_merge_admin_with_docs'
down_revision: str | Sequence[str] | None = ('pr_0025_admin_scope_stamp', 'pr_0025_document_summaries')
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    """Upgrade schema."""


def downgrade() -> None:
    """Downgrade schema."""
