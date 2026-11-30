"""A8: split the roster's Current Account / Project column in two.

The roster CSV now carries a Current Account column and a Project column —
one column each on employees, nullable varchar like the rest of the roster
name columns. Every stored row's old merged value reads as an account name
(decided with the roster owner), so this migration copies it into
current_account and starts project empty; the team's next roster upload
fills both properly. The old merged column is dropped once its data has
moved — down_revision keeps the migration-stairway test honest (its
downgrade restores the merged column first and its value second).
"""

import sqlalchemy as sa

from alembic import op

revision = "pr_0010_a8_account_project_split"
down_revision = "pr_0009_a7_joining_eligibility"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column(
        "employees",
        sa.Column("current_account", sa.String(150), nullable=True),
    )
    op.add_column(
        "employees",
        sa.Column("project", sa.String(150), nullable=True),
    )
    # The data carry: the merged value lands in current_account.
    op.execute("UPDATE employees SET current_account = current_account_project")
    op.drop_column("employees", "current_account_project")


def downgrade() -> None:
    op.add_column(
        "employees",
        sa.Column("current_account_project", sa.String(150), nullable=True),
    )
    op.execute("UPDATE employees SET current_account_project = current_account")
    op.drop_column("employees", "current_account")
    op.drop_column("employees", "project")
