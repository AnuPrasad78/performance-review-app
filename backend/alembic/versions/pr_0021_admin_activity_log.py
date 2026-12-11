"""admin_activity_log — the master admin's ledger of console actions.

One row per admin action the console performs: roster CSV analyzed and
applied, admin accounts created/deactivated/reactivated, cycle settings
saved, nudges sent, reminders scheduled and cancelled. The master admin's
Logs page reads it newest-first, and a row that carries an uploaded CSV
also carries the file's exact bytes for download.

No CHECK on `action` — deliberately, unlike the status columns elsewhere:
the event vocabulary grows with every future admin feature, and a CHECK
would turn each new event type into a schema migration. The vocabulary
lives as constants in app/models/admin_activity.py; the service layer is
its only writer (record_admin_activity-style calls, same transaction as
the action they describe).

csv_content is nullable by design: only CSV events carry bytes, and only
while the upload fits the storage cap (PR_ACTIVITY_MAX_CSV_BYTES — larger
files keep their name, lose their content). Plain (create-then-index)
build: an empty new table, no backfill, no contention to bound.
"""

import sqlalchemy as sa
from sqlalchemy.dialects.postgresql import JSONB

from alembic import op

revision = "pr_0021_admin_activity_log"
down_revision = "pr_0020_admin_accounts"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "admin_activity_log",
        sa.Column("log_id", sa.BigInteger(), primary_key=True, autoincrement=True),
        sa.Column("actor_email", sa.String(255), nullable=False),
        sa.Column("actor_role", sa.String(20), nullable=False),
        sa.Column("action", sa.String(50), nullable=False),
        sa.Column("detail", JSONB(), nullable=True),
        sa.Column("csv_filename", sa.String(255), nullable=True),
        sa.Column("csv_content", sa.LargeBinary(), nullable=True),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            nullable=True,
            server_default=sa.text("now()"),
        ),
    )
    # The page's only query: newest first, windowed.
    op.create_index(
        "idx_admin_activity_newest",
        "admin_activity_log",
        ["created_at"],
    )


def downgrade() -> None:
    op.drop_index("idx_admin_activity_newest", table_name="admin_activity_log")
    op.drop_table("admin_activity_log")
