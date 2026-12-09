"""Leader-role emails and comma-separated role lists join the employees table.

The 2026 master-data template (19 columns) adds one email column beside each
leader role — delivery head, delivery manager, business partner, reporting
manager — and lets the leader-role cells plus Current Account and Project
hold several comma-separated values. The four columns are added; the six
list-carrying ones widen from 150 to 500 characters so a list fits.

Nullability is unchanged on purpose: the table never decides who a complete
row is, the upload validator does. In-place varchar widenings were chosen off
the existing wrapping, not added wholesale, so the ORM models (String(500))
and this revision stay one drift apart forever.
"""

import sqlalchemy as sa

from alembic import op

revision = "pr_0019_roster_personas"
down_revision = "pr_0018_commitment_comments"
branch_labels = None
depends_on = None

_EMAIL_COLUMNS = (
    "delivery_head",
    "delivery_manager",
    "business_partner",
    "reporting_manager",
)
#: The columns whose single value became a comma-separated list.
_LIST_COLUMNS = (
    "current_account",
    "project",
    *_EMAIL_COLUMNS,
)


def upgrade() -> None:
    for column in _EMAIL_COLUMNS:
        op.add_column(
            "employees",
            sa.Column(f"{column}_email", sa.String(500), nullable=True),
        )
    for column in _LIST_COLUMNS:
        op.alter_column(
            "employees",
            column,
            existing_type=sa.String(150),
            type_=sa.String(500),
        )


def downgrade() -> None:
    # Values longer than 150 characters would fail the narrowing — restore a
    # shorter length only after trimming whatever the widenings admitted.
    for column in _LIST_COLUMNS:
        op.alter_column(
            "employees",
            column,
            existing_type=sa.String(500),
            type_=sa.String(150),
        )
    for column in _EMAIL_COLUMNS:
        op.drop_column("employees", f"{column}_email")
