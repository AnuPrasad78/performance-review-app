"""admin_accounts.business_unit — the admin's data scope.

One nullable word per admin: the business unit every employee-data surface
is narrowed to (roster, board, exports, nudges). NULL — no value — means
"all business units": the create-time default, the state of every admin
that existed before this migration, and the masters' state by definition
(the env allow-list outranks the table, so a master is never scoped no
matter what any row says).

Deliberately NO CHECK constraint: the vocabulary of valid values is the
roster's own business-unit cells, discovered at runtime through the facets
read — a new business unit must not cost a migration (the same reason
admin_activity_log.action carries no CHECK). The app normalizes instead:
blank input means All (None), and over-150-char input is refused at the
service boundary (admin_scope_invalid).

Additive (one nullable column): plain build, no backfill — NULL is exactly
the pre-migration behavior, so every existing admin keeps their whole
view until a master scopes them.
"""

import sqlalchemy as sa

from alembic import op

revision = "pr_0023_admin_business_unit"
down_revision = "pr_0022_admin_access_level"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column(
        "admin_accounts",
        sa.Column("business_unit", sa.String(150), nullable=True),
    )


def downgrade() -> None:
    op.drop_column("admin_accounts", "business_unit")
