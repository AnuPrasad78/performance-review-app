"""`text_extraction.extract_text` against real (minimal) pdf, docx, eml
and image bytes, plus one checked-in sample `.msg`: the supported formats
extract — text documents as text, image-bearing documents as normalized
data URIs — unknown and unparseable types are a graceful
`not_summarizable`, and documents that parse but yield neither text nor
images are `empty`. Every fixture except the .msg sample is built
in-test; the sample is the extract-msg project's own example file,
carrying a subject and a body worth asserting on."""

import base64
import io
from pathlib import Path

from docx import Document as write_docx
from PIL import Image, ImageDraw
from pypdf import PdfWriter

from app.core.config import Settings
from app.services.text_extraction import extract_text

_MSG_SAMPLE_PATH = Path(__file__).parent / "data" / "sample-outlook.msg"


def settings(**overrides: object) -> Settings:
    values: dict[str, object] = {
        "database_url": "postgresql+asyncpg://user:password@localhost:5432/review",
    }
    values.update(overrides)
    return Settings(**values)  # type: ignore[arg-type]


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


def text_image_bytes(mode: str = "RGB") -> bytes:
    """A small real image whose pixels draw readable words — the shape of a
    screenshot or photo a employee attaches."""
    image = Image.new(mode, (400, 120), color=(255, 255, 255))
    draw = ImageDraw.Draw(image)
    draw.text((10, 10), "Certified Scrum Master - 2026", fill=(0, 0, 0))
    buffer = io.BytesIO()
    image.save(buffer, format="PNG")
    return buffer.getvalue()


def scanned_pdf_bytes(pages: int = 1) -> bytes:
    """A scanned-look PDF: image-only pages (no text layer), the way a
    photographed or scanned document arrives."""
    page_images = []
    for index in range(pages):
        image = Image.new("RGB", (300, 200), color=(255, 255, 255))
        draw = ImageDraw.Draw(image)
        draw.text((10, 20), f"Supporting document, page {index + 1}", fill=(0, 0, 0))
        page_images.append(image)
    buffer = io.BytesIO()
    page_images[0].save(
        buffer, format="PDF", save_all=True, append_images=page_images[1:]
    )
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
    extraction = extract_text(
        "goals.pdf", pdf_bytes_with_text("Hello review"), settings()
    )

    assert extraction.status == "ok"
    assert "Hello review" in extraction.text


def test_docx_extracts_its_paragraphs_on_boundaries() -> None:
    extraction = extract_text(
        "notes.docx", docx_bytes("first paragraph", "second paragraph"), settings()
    )

    assert extraction.status == "ok"
    assert extraction.text == "first paragraph\n\nsecond paragraph"


def test_png_attachment_becomes_a_png_data_uri() -> None:
    extraction = extract_text("proposal.png", text_image_bytes(), settings())

    assert extraction.status == "image"
    assert extraction.text == ""
    assert len(extraction.images) == 1
    payload = extraction.images[0]
    assert payload.mime == "image/png"
    assert payload.data_uri.startswith("data:image/png;base64,")
    decoded = base64.b64decode(payload.data_uri.split(",", 1)[1])
    assert decoded[:8] == b"\x89PNG\r\n\x1a\n"


def test_jpeg_attachment_becomes_a_jpeg_data_uri() -> None:
    image = Image.new("RGB", (200, 100), color=(255, 255, 255))
    buffer = io.BytesIO()
    image.save(buffer, format="JPEG", quality=90)
    extraction = extract_text("photo.jpg", buffer.getvalue(), settings())

    assert extraction.status == "image"
    assert len(extraction.images) == 1
    assert extraction.images[0].mime == "image/jpeg"
    assert extraction.images[0].data_uri.startswith("data:image/jpeg;base64,")


def test_oversized_image_scales_and_reencodes() -> None:
    image = Image.new("RGB", (4000, 4000), color=(255, 255, 255))
    buffer = io.BytesIO()
    image.save(buffer, format="PNG")
    extraction = extract_text("big.png", buffer.getvalue(), settings())

    assert extraction.status == "image"
    payload = extraction.images[0]
    # The wire copy is the dimension-capped JPEG, whatever the upload was.
    assert payload.mime == "image/jpeg"
    decoded = base64.b64decode(payload.data_uri.split(",", 1)[1])
    reopened = Image.open(io.BytesIO(decoded))
    assert reopened.width == 2000 and reopened.height == 2000


def test_image_beyond_the_size_cap_is_not_summarizable() -> None:
    extraction = extract_text(
        "big.png",
        text_image_bytes(),
        settings(ai_vision_max_image_bytes=1),
    )

    assert extraction.status == "not_summarizable"


def test_unreadable_image_bytes_are_not_summarizable() -> None:
    for file_name in ("scan.jpg", "photo.jpeg", "picture.png"):
        extraction = extract_text(file_name, b"pretend image bytes", settings())

        assert extraction.status == "not_summarizable"
        assert extraction.text == ""


def test_unknown_and_legacy_extensions_are_not_summarizable() -> None:
    for file_name in ("notes.txt", "legacy.doc", "archive.zip", "noextension"):
        extraction = extract_text(file_name, b"whatever", settings())

        assert extraction.status == "not_summarizable"


def test_unparseable_bytes_never_raise() -> None:
    extraction = extract_text("broken.pdf", b"this is not a pdf at all", settings())

    assert extraction.status == "not_summarizable"


def test_scanned_pdf_becomes_page_images() -> None:
    extraction = extract_text("scanned.pdf", scanned_pdf_bytes(pages=1), settings())

    assert extraction.status == "image"
    assert len(extraction.images) == 1
    assert extraction.images[0].mime == "image/jpeg"
    assert extraction.images[0].data_uri.startswith("data:image/jpeg;base64,")


def test_scanned_pdf_pages_obey_the_count_cap() -> None:
    extraction = extract_text(
        "scanned.pdf",
        scanned_pdf_bytes(pages=5),
        settings(ai_vision_max_images_per_document=2),
    )

    assert extraction.status == "image"
    assert len(extraction.images) == 2


def test_textless_imageless_pdf_is_empty() -> None:
    extraction = extract_text("scanned.pdf", blank_pdf_bytes(), settings())

    assert extraction.status == "empty"
    assert extraction.text == ""


def test_paragraph_free_docx_is_empty() -> None:
    extraction = extract_text("blank.docx", docx_bytes(), settings())

    assert extraction.status == "empty"
    assert extraction.text == ""


def eml_bytes(subject: str | None, body: str, *, html_body: str | None = None) -> bytes:
    lines = [f"From: sender@example.com", "To: reviewer@emids.com"]
    if subject is not None:
        lines.append(f"Subject: {subject}")
    lines.append("MIME-Version: 1.0")
    if html_body is None:
        lines += ["Content-Type: text/plain; charset=utf-8", "", body]
    else:
        boundary = "=-boundary"
        lines += [
            f'Content-Type: multipart/alternative; boundary="{boundary}"',
            "",
            f"--{boundary}",
            "Content-Type: text/plain; charset=utf-8",
            "",
            body,
            f"--{boundary}",
            "Content-Type: text/html; charset=utf-8",
            "",
            html_body,
            f"--{boundary}--",
        ]
    return ("\r\n".join(lines) + "\r\n").encode("utf-8")


def test_eml_extracts_subject_and_plain_body() -> None:
    extraction = extract_text(
        "client-note.eml",
        eml_bytes("Great work on the delivery", "Thank you for the support."),
        settings(),
    )

    assert extraction.status == "ok"
    assert extraction.text == "Great work on the delivery\n\nThank you for the support."


def test_eml_prefers_the_plain_part_over_html() -> None:
    extraction = extract_text(
        "client-note.eml",
        eml_bytes(
            "Great work",
            "Thank you for the support.",
            html_body="<html><body><p>Thank you for the support.</p></body></html>",
        ),
        settings(),
    )

    assert extraction.status == "ok"
    assert extraction.text == "Great work\n\nThank you for the support."


def test_eml_html_only_body_flattens_to_text() -> None:
    extraction = extract_text(
        "client-note.eml",
        eml_bytes(
            "Great work",
            "",
            html_body="<html><body><p>Thank you</p><p>for the support</p></body></html>",
        ),
        settings(),
    )

    assert extraction.status == "ok"
    assert "Thank you" in extraction.text
    assert "for the support" in extraction.text
    assert "<p>" not in extraction.text


def test_blank_eml_is_empty() -> None:
    extraction = extract_text("blank.eml", b"", settings())

    assert extraction.status == "empty"
    assert extraction.text == ""


def test_garbage_eml_still_yields_its_bytes_as_text() -> None:
    """The stdlib parser is lenient: bytes without headers read as a bare
    body rather than raising — the AI then judges the text as-is."""
    extraction = extract_text("weird.eml", b"this is not an email", settings())

    assert extraction.status == "ok"
    assert extraction.text == "this is not an email"


def test_msg_extracts_subject_and_body() -> None:
    extraction = extract_text(
        "award.msg", _MSG_SAMPLE_PATH.read_bytes(), settings()
    )

    assert extraction.status == "ok"
    assert extraction.text == "Test: multiple To recipients\n\nTest email body."


def test_unparseable_msg_bytes_are_not_summarizable() -> None:
    extraction = extract_text("broken.msg", b"this is not an msg file", settings())

    assert extraction.status == "not_summarizable"
