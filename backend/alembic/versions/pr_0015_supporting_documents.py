"""Supporting documents — attachments an employee uploads to their
self-evaluation.

Bytes and metadata share one row (LargeBinary; no external storage seam).
file_name is unique per evaluation: a re-upload of the same name is a 409,
the client renames and retries. Deleting an evaluation row removes its
documents through the FK's CASCADE.
"""

import sqlalchemy as sa

from alembic import op

revision = "pr_0015_supporting_documents"
down_revision = "pr_0014_receipt_progress"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "documents",
        sa.Column(
            "document_id",
            sa.BigInteger(),
            sa.Identity(always=True),
            primary_key=True,
        ),
        sa.Column("evaluation_id", sa.BigInteger(), nullable=False),
        sa.Column("file_name", sa.String(255), nullable=False),
        sa.Column("content_type", sa.String(255), nullable=False),
        sa.Column("size_bytes", sa.BigInteger(), nullable=False),
        sa.Column("file_data", sa.LargeBinary(), nullable=False),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            nullable=True,
            server_default=sa.text("now()"),
        ),
        sa.Column(
            "updated_at",
            sa.DateTime(timezone=True),
            nullable=True,
            server_default=sa.text("now()"),
        ),
        sa.ForeignKeyConstraint(
            ["evaluation_id"],
            ["evaluations.evaluation_id"],
            ondelete="CASCADE",
            name="documents_evaluation_id_fkey",
        ),
        sa.CheckConstraint("size_bytes > 0", name="ck_documents_size_bytes"),
    )
    op.create_index("idx_documents_evaluation_id", "documents", ["evaluation_id"])
    op.create_unique_constraint(
        "unique_evaluation_file", "documents", ["evaluation_id", "file_name"]
    )


def downgrade() -> None:
    op.drop_constraint("unique_evaluation_file", "documents", type_="unique")
    op.drop_index("idx_documents_evaluation_id", table_name="documents")
    op.drop_table("documents")
