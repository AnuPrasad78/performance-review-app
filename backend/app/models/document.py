"""documents — supporting attachments an employee uploads to their
self-evaluation.

Bytes live in the same row as the metadata: one Postgres store for both the
file and its ownership, backed up together, no extra storage seam in a dev
environment. file_data is deferred so list reads (metadata only) never drag
the payloads; the download path re-selects it explicitly.

Attachments inherit the review row's ownership entirely — employees is not a
second FK — so deleting an evaluation removes its documents and the
evaluation's employee_id remains the single ownership discriminator.
"""

import datetime

from sqlalchemy import (
    BigInteger,
    CheckConstraint,
    DateTime,
    ForeignKey,
    Identity,
    Index,
    LargeBinary,
    String,
    UniqueConstraint,
    func,
)
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.models.base import Base
from app.models.evaluation import Evaluation


class SupportingDocument(Base):
    __tablename__ = "documents"
    __table_args__ = (
        UniqueConstraint("evaluation_id", "file_name", name="unique_evaluation_file"),
        Index("idx_documents_evaluation_id", "evaluation_id"),
        CheckConstraint("size_bytes > 0", name="ck_documents_size_bytes"),
    )

    document_id: Mapped[int] = mapped_column(
        BigInteger, Identity(always=True), primary_key=True
    )
    evaluation_id: Mapped[int] = mapped_column(
        ForeignKey("evaluations.evaluation_id", ondelete="CASCADE"),
        nullable=False,
    )
    # The client-presented name, extension included — never decoded for
    # anything; the extension check at the upload seam is the only reader.
    file_name: Mapped[str] = mapped_column(String(255), nullable=False)
    content_type: Mapped[str] = mapped_column(String(255), nullable=False)
    size_bytes: Mapped[int] = mapped_column(BigInteger, nullable=False)
    file_data: Mapped[bytes] = mapped_column(LargeBinary(), deferred=True)
    created_at: Mapped[datetime.datetime | None] = mapped_column(
        DateTime(timezone=True), server_default=func.now()
    )
    updated_at: Mapped[datetime.datetime | None] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now()
    )

    # lazy="raise": services pair documents with the evaluation row they
    # already resolved for authorization — traversal is a bug by construction.
    evaluation: Mapped[Evaluation] = relationship(lazy="raise")
