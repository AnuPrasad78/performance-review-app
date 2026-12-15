"""admin_accounts.business_partner + delivery_head — the scope's other two
dimensions (pr_0024).

pr_0023 gave every admin one scope dimension, the business unit. A real
delivery organization narrows along three axes at once: the business unit,
the business partner (the HR-facing relationship owner) and the delivery
head (the person accountable for the work). This migration adds the two
missing columns so an admin's scope is the conjunction — an admin scoped to
BU "Healthcare" AND delivery head "Ramesh" sees exactly the rows answering
both.

Same contract as business_unit, one detail different: the new columns are
String(500), not String(150). The roster's BP/DH cells are ", "-joined
multi-name lists (pr_0017) whose single names can run long, and a scope
must be able to hold any token the roster can — a valid roster name refused
as over-long would be a scope that cannot express its own vocabulary.

Deliberately NO CHECK constraint and no backfill, exactly as pr_0023: the
valid words are the roster's own cells, discovered at runtime through the
facets read — a new business partner must not cost a migration. NULL means
"no constraint on this dimension"; a row with all three NULL is the
unscoped admin every pre-pr_0024 account already is.
"""

import sqlalchemy as sa

from alembic import op

revision = "pr_0024_admin_scope_dimensions"
down_revision = "pr_0023_admin_business_unit"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column(
        "admin_accounts",
        sa.Column("business_partner", sa.String(500), nullable=True),
    )
    op.add_column(
        "admin_accounts",
        sa.Column("delivery_head", sa.String(500), nullable=True),
    )


def downgrade() -> None:
    op.drop_column("admin_accounts", "delivery_head")
    op.drop_column("admin_accounts", "business_partner")
