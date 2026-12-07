"""The prior-manager-review gate's yes/no answer joins the stored evaluation.

The 2026 form's Rate & Attach question was client-side view state; persisting
it makes the submitted form read the same answer in any browser. Nullable
until the employee answers: an unset row is an unanswered question, never a
stored "no". Drops the column on downgrade.
"""

import sqlalchemy as sa

from alembic import op

revision = "pr_0016_prior_manager_review"
down_revision = "pr_0015_supporting_documents"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column(
        "evaluations",
        sa.Column("prior_manager_review", sa.Boolean(), nullable=True),
    )


def downgrade() -> None:
    op.drop_column("evaluations", "prior_manager_review")
