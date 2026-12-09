"""Manager commitment comments — the goal sheet's third column, live.

Two moves in one migration (they belong together: the column speaks to
the rows the cap now permits):
1. evaluations.manager_commitment_comments: JSONB parallel array to
   forward_commitments — index i speaks for row i. A separate column,
   never a third key inside the employee's rows, so the employee's
   commitment re-saves can never clobber the manager's words by
   construction.
2. valid_forward_commitments re-created with the cap the service's
   COMMITMENT_CAP promises (≤ 10): employees may grow the sheet past the
   baseline three, and the words' positional contract survives because
   the MAY-save window rule (rule 1: the manager's row words unlock only
   after the goal deadline closes the sheet) pins the rows from then on.

Revision id note: the first draft read pr_0018_manager_commitment_comments
(34 characters) and alembic_version.version_num is a varchar(32) — renamed
to fit the same room every other revision id lives in.
"""

import sqlalchemy as sa
from sqlalchemy.dialects.postgresql import JSONB

from alembic import op

revision = "pr_0018_commitment_comments"
down_revision = "439d850c4cc4"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column(
        "evaluations",
        sa.Column("manager_commitment_comments", JSONB(), nullable=True),
    )
    op.create_check_constraint(
        "valid_manager_commitment_comments",
        "evaluations",
        "manager_commitment_comments IS NULL OR (jsonb_typeof(manager_commitment_comments) = 'array' AND jsonb_array_length(manager_commitment_comments) <= 10)",
    )
    op.drop_constraint("valid_forward_commitments", "evaluations", type_="check")
    op.create_check_constraint(
        "valid_forward_commitments",
        "evaluations",
        "jsonb_typeof(forward_commitments) = 'array' AND jsonb_array_length(forward_commitments) <= 10",
    )


def downgrade() -> None:
    op.drop_constraint("valid_forward_commitments", "evaluations", type_="check")
    op.create_check_constraint(
        "valid_forward_commitments",
        "evaluations",
        "jsonb_typeof(forward_commitments) = 'array' AND jsonb_array_length(forward_commitments) <= 3",
    )
    op.drop_constraint(
        "valid_manager_commitment_comments", "evaluations", type_="check"
    )
    op.drop_column("evaluations", "manager_commitment_comments")
