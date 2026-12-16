"""The acting reviewer's stamp on the manager phase.

manager_reviewed_by records the employee who last saved the manager
columns on a review — the owner, or the delegate an active coverage
grant empowered. The team-status export's "Reviewing Manager" column
reads it: while a grant is in force, the grant decides who reviews;
once it ends, the stamp preserves who actually acted. Nullable by
design — reviews completed before this migration stay unstamped until
a save touches them, and the export answers those with the delegating
manager's own name.
"""

import sqlalchemy as sa

from alembic import op

revision = "pr_0028_manager_reviewed_by"
down_revision = "pr_0027_docs_align"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column(
        "evaluations",
        sa.Column("manager_reviewed_by", sa.String(length=50), nullable=True),
    )
    op.create_foreign_key(
        "evaluations_manager_reviewed_by_fkey",
        "evaluations",
        "employees",
        ["manager_reviewed_by"],
        ["employee_id"],
        ondelete="RESTRICT",
        onupdate="CASCADE",
    )


def downgrade() -> None:
    op.drop_constraint(
        "evaluations_manager_reviewed_by_fkey", "evaluations", type_="foreignkey"
    )
    op.drop_column("evaluations", "manager_reviewed_by")
