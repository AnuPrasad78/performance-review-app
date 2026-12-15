"""document_summaries — align the stored table with the model.

pr_0025 wrote evaluation_id as INTEGER (the FK target
evaluations.evaluation_id is BIGINT) and left created_at/updated_at
nullable, while the model describes a BIGINT key and NOT NULL audit
columns. The no-drift release gate (alembic check) catches the
difference; this revision moves the stored table to the model's shape.
"""

import sqlalchemy as sa

from alembic import op

revision = "pr_0027_docs_align"
down_revision = "pr_0026_merge_admin_with_docs"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute(
        "UPDATE document_summaries SET created_at = now() WHERE created_at IS NULL"
    )
    op.execute(
        "UPDATE document_summaries SET updated_at = now() WHERE updated_at IS NULL"
    )
    op.alter_column(
        "document_summaries",
        "evaluation_id",
        existing_type=sa.Integer(),
        type_=sa.BigInteger(),
    )
    op.alter_column(
        "document_summaries",
        "created_at",
        existing_type=sa.DateTime(timezone=True),
        existing_server_default=sa.func.now(),
        nullable=False,
    )
    op.alter_column(
        "document_summaries",
        "updated_at",
        existing_type=sa.DateTime(timezone=True),
        existing_server_default=sa.func.now(),
        nullable=False,
    )


def downgrade() -> None:
    op.alter_column(
        "document_summaries",
        "updated_at",
        existing_type=sa.DateTime(timezone=True),
        existing_server_default=sa.func.now(),
        nullable=True,
    )
    op.alter_column(
        "document_summaries",
        "created_at",
        existing_type=sa.DateTime(timezone=True),
        existing_server_default=sa.func.now(),
        nullable=True,
    )
    op.alter_column(
        "document_summaries",
        "evaluation_id",
        existing_type=sa.BigInteger(),
        type_=sa.Integer(),
    )
