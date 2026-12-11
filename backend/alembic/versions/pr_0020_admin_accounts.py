"""admin_accounts — the DB half of the hybrid role model.

Roles now have two carriers: the env allow-list (PR_STUB_ADMIN_EMAILS)
names the MASTER admins — console access by configuration, untouchable
from the app — and this table holds the ordinary admins a master admin
creates and deactivates at runtime. Deactivation is a status flip, never
a delete, so history (the activity ledger, module B) keeps naming real
people; a re-activated row resumes rather than resets.

The lower(email) unique index is the dedupe backstop for the app's
normalize-first rule, mirroring idx_employees_email_lower's shape — but
unique, because one address can hold at most one admin row.

Plain (create-then-index) build: an empty new table, no backfill, no
contention to bound.
"""

import sqlalchemy as sa

from alembic import op

revision = "pr_0020_admin_accounts"
down_revision = "pr_0019_roster_personas"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "admin_accounts",
        sa.Column("admin_account_id", sa.Integer(), primary_key=True, autoincrement=True),
        sa.Column("email", sa.String(255), nullable=False),
        sa.Column("display_name", sa.String(150), nullable=True),
        sa.Column("status", sa.String(20), nullable=False, server_default="ACTIVE"),
        sa.Column("created_by_email", sa.String(255), nullable=False),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            nullable=True,
            server_default=sa.text("now()"),
        ),
        sa.Column(
            "updated_at",
            sa.DateTime(timezone=True),
            nullable=True,
            server_default=sa.text("now()"),
        ),
        sa.Column("deactivated_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("deactivated_by", sa.String(255), nullable=True),
        sa.CheckConstraint(
            "status IN ('ACTIVE', 'INACTIVE')",
            name="ck_admin_accounts_status",
        ),
    )
    op.create_index(
        "uq_admin_accounts_email_lower",
        "admin_accounts",
        [sa.text("lower(email::text)")],
        unique=True,
    )


def downgrade() -> None:
    op.drop_index("uq_admin_accounts_email_lower", table_name="admin_accounts")
    op.drop_table("admin_accounts")
