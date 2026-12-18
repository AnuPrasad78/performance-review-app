"""Supporting-document bytes to what the AI pipeline can read, dispatched
on the file extension.

The one extraction seam the summarizer uses. Text documents come back as
`ok` with their plain text: `.pdf` via pypdf and `.docx` via python-docx.
Image-bearing documents come back as `image` with their normalized data
URIs (`image_reading`): direct `.jpg/.jpeg/.png` attachments, and PDFs
whose text extraction yields nothing but whose pages carry embedded
images (scanned documents) — a hybrid PDF with real text still answers as
text. Everything else a user may legitimately attach — the legacy `.doc`,
anything unknown — and anything a reader refuses to parse comes back as
`not_summarizable`: a graceful skip the caller renders per document, never
an HTTP error for the whole request. A document that parses but yields no
text and no images is `empty` for the same reason.

The AI receives only what this module returns — text or data URIs, never
raw bytes.
"""

import io
import posixpath
from collections.abc import Callable
from dataclasses import dataclass
from typing import Literal

from docx import Document as read_docx
from pypdf import PdfReader

from app.core.config import Settings
from app.services.image_reading import DocumentImage, image_data_uris, pdf_page_images

ExtractionStatus = Literal["ok", "image", "not_summarizable", "empty"]

_IMAGE_MIMES = {
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".png": "image/png",
}


@dataclass(frozen=True)
class Extraction:
    status: ExtractionStatus
    #: The extracted text; always "" unless status is "ok".
    text: str
    #: The image payloads; always () unless status is "image".
    images: tuple[DocumentImage, ...] = ()


def extract_text(file_name: str, data: bytes, settings: Settings) -> Extraction:
    extension = posixpath.splitext(file_name)[1].lower()
    if extension in _IMAGE_MIMES:
        payloads = image_data_uris(data, _IMAGE_MIMES[extension], settings)
        if not payloads:
            return Extraction(status="not_summarizable", text="")
        return Extraction(status="image", text="", images=tuple(payloads))
    reader = _READERS.get(extension)
    if reader is None:
        return Extraction(status="not_summarizable", text="")
    try:
        text = reader(data).strip()
    except Exception:
        # The bytes passed upload validation, but that never proved they are
        # a well-formed file of the claimed kind — a reader rejection is the
        # same graceful skip as a type we never supported.
        return Extraction(status="not_summarizable", text="")
    if text == "":
        if extension == ".pdf":
            payloads = pdf_page_images(data, settings)
            if payloads:
                return Extraction(status="image", text="", images=tuple(payloads))
        return Extraction(status="empty", text="")
    return Extraction(status="ok", text=text)


def _pdf_text(data: bytes) -> str:
    reader = PdfReader(io.BytesIO(data))
    # Pages are separate paragraphs; blank pages contribute nothing.
    return "\n\n".join(page.extract_text() or "" for page in reader.pages)


def _docx_text(data: bytes) -> str:
    document = read_docx(io.BytesIO(data))
    return "\n\n".join(paragraph.text for paragraph in document.paragraphs)


_READERS: dict[str, Callable[[bytes], str]] = {
    ".pdf": _pdf_text,
    ".docx": _docx_text,
}
