"""document_summaries — the stored AI document summaries of one review.

One row per evaluation carrying the per-document outcomes (JSONB, in the
wire shape) and the consolidated lead summary, fingerprinted by the
attachment ids they were built from. A fresh generation overwrites the row;
a read compares the fingerprint against the evaluation's current
attachments — a changed set makes the row stale and the next read
regenerates.
"""

import sqlalchemy as sa
from sqlalchemy.dialects import postgresql

from alembic import op

revision = "pr_0025_document_summaries"
down_revision = "pr_0024_promotion_recommendation"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "document_summaries",
        sa.Column(
            "document_summary_id",
            sa.BigInteger(),
            sa.Identity(always=True),
            primary_key=True,
        ),
        sa.Column("evaluation_id", sa.Integer(), nullable=False),
        sa.Column("document_ids", postgresql.JSONB(), nullable=False),
        sa.Column("documents", postgresql.JSONB(), nullable=False),
        sa.Column("consolidated_summary", sa.Text(), nullable=True),
        sa.Column(
            "created_at", sa.DateTime(timezone=True), server_default=sa.func.now()
        ),
        sa.Column(
            "updated_at", sa.DateTime(timezone=True), server_default=sa.func.now()
        ),
        sa.ForeignKeyConstraint(
            ["evaluation_id"],
            ["evaluations.evaluation_id"],
            name="document_summaries_evaluation_id_fkey",
            ondelete="CASCADE",
            onupdate="CASCADE",
        ),
        sa.UniqueConstraint("evaluation_id", name="document_summaries_evaluation_key"),
        sa.CheckConstraint(
            "document_summary_id >= 1", name="document_summaries_id_check"
        ),
    )
    op.create_index(
        "idx_document_summaries_evaluation",
        "document_summaries",
        ["evaluation_id"],
    )


def downgrade() -> None:
    op.drop_index("idx_document_summaries_evaluation", table_name="document_summaries")
    op.drop_table("document_summaries")
