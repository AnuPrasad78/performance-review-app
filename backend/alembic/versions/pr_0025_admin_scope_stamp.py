"""scheduled_reminders.admin_scope — the maker's boundary rides the promise.

A scheduled reminder is a promise made under a boundary: the admin who
scheduled it could only see (and only promised mail for) the employees
their scope answered. The cron has no admin to ask at send time, so this
column stamps the maker's scope ON the promise — the send then runs under
exactly the boundary its maker saw, and rows that drifted out skip like
any other out-of-scope selection (recorded in the send's summary, never
silently mailed).

NULL — no value — means unscoped: the masters' promises (masters are
unscoped by definition) and every row that existed before this migration,
which send unscoped exactly as they always did. No backfill on purpose:
re-deriving a historical boundary would be guesswork, and the honest
answer for old rows is "no boundary was recorded".

JSONB rather than three columns: the stamp is written once and read once,
never queried or joined on — a document, not a dimension to filter by.
"""

import sqlalchemy as sa
from sqlalchemy.dialects import postgresql

from alembic import op

revision = "pr_0025_admin_scope_stamp"
down_revision = "pr_0024_admin_scope_dimensions"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column(
        "scheduled_reminders",
        sa.Column("admin_scope", postgresql.JSONB(), nullable=True),
    )


def downgrade() -> None:
    op.drop_column("scheduled_reminders", "admin_scope")
