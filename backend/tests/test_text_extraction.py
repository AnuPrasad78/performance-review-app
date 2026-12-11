"""`text_extraction.extract_text` against real (minimal) pdf and docx bytes:
the two supported formats extract, images and unknown types are a graceful
`not_summarizable`, unparseable bytes never raise, and textless documents
are `empty`. Fixtures are built in-test — no checked-in binaries."""

import io

from docx import Document as write_docx
from pypdf import PdfWriter

from app.services.text_extraction import extract_text


def docx_bytes(*paragraphs: str) -> bytes:
    document = write_docx()
    for paragraph in paragraphs:
        document.add_paragraph(paragraph)
    buffer = io.BytesIO()
    document.save(buffer)
    return buffer.getvalue()


def blank_pdf_bytes() -> bytes:
    writer = PdfWriter()
    writer.add_blank_page(width=200, height=200)
    buffer = io.BytesIO()
    writer.write(buffer)
    return buffer.getvalue()


def pdf_bytes_with_text(text: str) -> bytes:
    """One-page PDF whose content stream draws `text` once — assembled by
    hand (object offsets and xref computed here) because pypdf only writes,
    not draws."""
    content = f"BT /F1 12 Tf 72 720 Td ({text}) Tj ET".encode("latin-1")
    objects = [
        b"<< /Type /Catalog /Pages 2 0 R >>",
        b"<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
        b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] "
        b"/Resources << /Font << /F1 5 0 R >> >> /Contents 4 0 R >>",
        b"<< /Length " + str(len(content)).encode() + b" >>\nstream\n"
        + content + b"\nendstream",
        b"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
    ]
    out = bytearray(b"%PDF-1.4\n")
    offsets: list[int] = []
    for index, body in enumerate(objects, start=1):
        offsets.append(len(out))
        out += str(index).encode() + b" 0 obj\n" + body + b"\nendobj\n"
    xref_start = len(out)
    out += b"xref\n0 " + str(len(objects) + 1).encode() + b"\n"
    out += b"0000000000 65535 f \n"
    for offset in offsets:
        out += f"{offset:010d} 00000 n \n".encode()
    out += (
        b"trailer\n<< /Size " + str(len(objects) + 1).encode() + b" /Root 1 0 R >>\n"
        b"startxref\n" + str(xref_start).encode() + b"\n%%EOF\n"
    )
    return bytes(out)


def test_pdf_extracts_the_drawn_text() -> None:
    extraction = extract_text("goals.pdf", pdf_bytes_with_text("Hello review"))

    assert extraction.status == "ok"
    assert "Hello review" in extraction.text


def test_docx_extracts_its_paragraphs_on_boundaries() -> None:
    extraction = extract_text(
        "notes.docx", docx_bytes("first paragraph", "second paragraph")
    )

    assert extraction.status == "ok"
    assert extraction.text == "first paragraph\n\nsecond paragraph"


def test_image_extensions_are_not_summarizable() -> None:
    for file_name in ("scan.jpg", "photo.jpeg", "picture.png"):
        extraction = extract_text(file_name, b"pretend image bytes")

        assert extraction.status == "not_summarizable"
        assert extraction.text == ""


def test_unknown_and_legacy_extensions_are_not_summarizable() -> None:
    for file_name in ("notes.txt", "legacy.doc", "archive.zip", "noextension"):
        extraction = extract_text(file_name, b"whatever")

        assert extraction.status == "not_summarizable"


def test_unparseable_bytes_never_raise() -> None:
    extraction = extract_text("broken.pdf", b"this is not a pdf at all")

    assert extraction.status == "not_summarizable"


def test_textless_pdf_is_empty() -> None:
    extraction = extract_text("scanned.pdf", blank_pdf_bytes())

    assert extraction.status == "empty"
    assert extraction.text == ""


def test_paragraph_free_docx_is_empty() -> None:
    extraction = extract_text("blank.docx", docx_bytes())

    assert extraction.status == "empty"
    assert extraction.text == ""
