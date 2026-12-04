"""Wire contracts for the self-evaluation's supporting attachments.

file_data is storage-internal — it must never appear in any schema here:
list endpoints serve metadata only, and the payload's bytes ride the
binary content route, never these models.
"""

import datetime

from app.schemas.base import ApiModel


class SupportingDocumentOut(ApiModel):
    document_id: int
    file_name: str
    content_type: str
    size_bytes: int
    uploaded_at: datetime.datetime | None


class SupportingDocumentList(ApiModel):
    documents: list[SupportingDocumentOut]
