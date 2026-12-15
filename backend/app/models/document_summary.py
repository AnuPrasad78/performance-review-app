"""document_summaries — the stored AI document summaries of one review.

One row per evaluation: the per-document outcomes live as a JSONB array in
the exact wire shape the manager view renders (the keys are camelCase for
that reason), and the consolidated summary rides beside them. The row is a
cache with a fingerprint: `document_ids` lists the attachments the summaries
were built from, and a read compares it against the evaluation's current
attachments — a changed set (an upload after the summaries were produced)
makes the stored row stale and the next read regenerates.

Ephemeral by design otherwise: a fresh generation overwrites the row, and
the AI pipeline itself stays storage-free (services/document_summarizer.py
persists nothing — this model is the only place summaries land).
"""

import datetime

from sqlalchemy import (
    BigInteger,
    DateTime,
    ForeignKey,
    Identity,
    Index,
    Text,
    UniqueConstraint,
    func,
)
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Mapped, mapped_column

from app.models.base import Base


class DocumentSummaryRecord(Base):
    __tablename__ = "document_summaries"
    __table_args__ = (
        Index("idx_document_summaries_evaluation", "evaluation_id"),
        UniqueConstraint("evaluation_id", name="document_summaries_evaluation_key"),
    )

    document_summary_id: Mapped[int] = mapped_column(
        BigInteger, Identity(always=True), primary_key=True
    )
    evaluation_id: Mapped[int] = mapped_column(
        ForeignKey(
            "evaluations.evaluation_id",
            name="document_summaries_evaluation_id_fkey",
            ondelete="CASCADE",
            onupdate="CASCADE",
        ),
        nullable=False,
    )
    #: The fingerprint: the attachment ids the summaries were built from.
    document_ids: Mapped[list] = mapped_column(JSONB())
    #: The per-document outcomes in the wire shape the manager view renders.
    documents: Mapped[list] = mapped_column(JSONB())
    #: The consolidated lead summary; None until two or more summaries
    #: reduced into one.
    consolidated_summary: Mapped[str | None] = mapped_column(Text())
    created_at: Mapped[datetime.datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now()
    )
    updated_at: Mapped[datetime.datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now()
    )
