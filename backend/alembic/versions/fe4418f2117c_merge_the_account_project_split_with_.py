"""Merge the account/project split with the email-lower index

Revision ID: fe4418f2117c
Revises: pr_0010_a8_account_project_split, pr_0010_employees_email_lower
Create Date: 2026-11-27 11:49:58.983220

"""
from collections.abc import Sequence

# revision identifiers, used by Alembic.
revision: str = 'fe4418f2117c'
down_revision: str | Sequence[str] | None = ('pr_0010_a8_account_project_split', 'pr_0010_employees_email_lower')
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    """Upgrade schema."""


def downgrade() -> None:
    """Downgrade schema."""
