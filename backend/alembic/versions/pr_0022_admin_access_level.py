"""admin_accounts.access_level — what an admin may do on the Users surface.

One word per admin: 'view_only' (read the roster, nothing else),
'edit' (single-row writes on top), 'full' (edit plus the CSV import's
analyze and apply — uploading bulk-writes the roster, so the ladder treats
it as the most powerful level). The master admin chooses the word at
create time and can change it later; every change rides the activity
ledger as admin_access_updated.

The column defaults to 'full' on purpose: admins that existed before this
migration keep doing everything they did, and the master narrows anyone
afterwards. Config masters never read this column — their level is full
by definition (configuration is untouchable from the app).

Additive (one column + one CHECK): plain build, no backfill needed — the
server default fills the existing rows at add time.
"""

import sqlalchemy as sa

from alembic import op

revision = "pr_0022_admin_access_level"
down_revision = "pr_0021_admin_activity_log"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column(
        "admin_accounts",
        sa.Column(
            "access_level",
            sa.String(20),
            nullable=False,
            server_default="full",
        ),
    )
    op.create_check_constraint(
        "ck_admin_accounts_access_level",
        "admin_accounts",
        "access_level IN ('view_only', 'edit', 'full')",
    )


def downgrade() -> None:
    op.drop_constraint(
        "ck_admin_accounts_access_level",
        "admin_accounts",
        type_="check",
    )
    op.drop_column("admin_accounts", "access_level")
