"""Supporting-document bytes to plain text, dispatched on the file extension.

The one extraction seam the summarizer uses. Only formats the AI pipeline
can actually read are extracted: `.pdf` via pypdf and `.docx` via
python-docx. Everything else a user may legitimately attach — images
(`.jpg/.jpeg/.png`), the legacy `.doc`, anything unknown — and anything a
reader refuses to parse comes back as `not_summarizable`: a graceful skip
the caller renders per document, never an HTTP error for the whole request.
A document that parses but yields no text is `empty` for the same reason.

The AI never receives raw bytes — only the text this module returns.
"""

import io
import posixpath
from collections.abc import Callable
from dataclasses import dataclass
from typing import Literal

from docx import Document as read_docx
from pypdf import PdfReader

ExtractionStatus = Literal["ok", "not_summarizable", "empty"]


@dataclass(frozen=True)
class Extraction:
    status: ExtractionStatus
    #: The extracted text; always "" unless status is "ok".
    text: str


def extract_text(file_name: str, data: bytes) -> Extraction:
    reader = _READERS.get(posixpath.splitext(file_name)[1].lower())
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
