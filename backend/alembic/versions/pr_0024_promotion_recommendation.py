"""The manager's promotion recommendation — the mandatory verdict slot.

One YES/NO answer beside the rating panel, and — only for a YES — the
justification points the manager's Submit demands. Nullable: reviews in
flight answer when their manager reaches the new panel, and the submit
gate (services/manager_view) turns an absent answer into the same 409 the
unfinished rating already answers with.
"""

import sqlalchemy as sa

from alembic import op

revision = "pr_0024_promotion_recommendation"
down_revision = "35f183563126"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column(
        "evaluations",
        sa.Column("promotion_recommendation", sa.String(length=10), nullable=True),
    )
    op.add_column(
        "evaluations",
        sa.Column("promotion_justification", sa.Text(), nullable=True),
    )
    op.create_check_constraint(
        "evaluations_promotion_recommendation_check",
        "evaluations",
        "promotion_recommendation IN ('YES', 'NO')",
    )


def downgrade() -> None:
    op.drop_constraint(
        "evaluations_promotion_recommendation_check",
        "evaluations",
        type_="check",
    )
    op.drop_column("evaluations", "promotion_justification")
    op.drop_column("evaluations", "promotion_recommendation")
