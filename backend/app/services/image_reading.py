"""Supporting-document image bytes to AI-ready data URIs — the one Pillow
seam.

The vision reads consume images, not text: this module turns what a
document actually carries — a direct `.jpg/.jpeg/.png` attachment, or the
embedded page images of a scanned PDF — into base64 data URIs the OpenAI
wire accepts. Every image passes through one normalization: decode with
Pillow, scale down past the dimension ceiling, re-encode. An original PNG
that fits the size cap stays PNG (lossless keeps screenshot text crisp);
everything else lands on a size-capped JPEG. An image that cannot be
decoded, or cannot be brought under the size cap, is dropped — the
caller's graceful skip, never a raise. Pillow is imported here and
nowhere else.
"""

import base64
import io

from PIL import Image
from pydantic import BaseModel, Field

from app.core.config import Settings

#: The wire-friendly ceiling: vision models downsample past ~2000px anyway,
#: so a larger original only costs bytes.
_MAX_DIMENSION_PX = 2000
_JPEG_QUALITY = 85


class DocumentImage(BaseModel):
    #: The data URI — `data:image/jpeg;base64,...` — ready for the wire.
    data_uri: str
    #: The declared MIME; informational, the URI already carries it.
    mime: str = Field(pattern=r"^image/(png|jpeg)$")


def image_data_uris(
    data: bytes, mime: str, settings: Settings
) -> list[DocumentImage]:
    """One direct image attachment's payload — a one-element list, or `[]`
    when the bytes cannot serve the vision read. The caller decides what
    `[]` means."""
    try:
        image = Image.open(io.BytesIO(data))
        image.load()
    except Exception:
        return []
    return _normalize(image, mime, settings)


def pdf_page_images(data: bytes, settings: Settings) -> list[DocumentImage]:
    """The embedded page images of a scanned PDF, in page order — `[]` when
    the PDF carries none or cannot be read. A page whose images pypdf
    cannot extract is skipped, never fatal for the document."""
    from pypdf import PdfReader

    try:
        reader = PdfReader(io.BytesIO(data))
        pages = list(reader.pages)
    except Exception:
        return []
    raw: list[bytes] = []
    for page in pages:
        try:
            for embedded in page.images:
                raw.append(embedded.data)
        except Exception:
            continue
    payloads: list[DocumentImage] = []
    for image_bytes in raw:
        payloads.extend(image_data_uris(image_bytes, "image/jpeg", settings))
    return payloads[: settings.ai_vision_max_images_per_document]


def _normalize(
    image: Image.Image, mime: str, settings: Settings
) -> list[DocumentImage]:
    resized = False
    if image.width > _MAX_DIMENSION_PX or image.height > _MAX_DIMENSION_PX:
        scale = min(_MAX_DIMENSION_PX / image.width, _MAX_DIMENSION_PX / image.height)
        image = image.resize(
            (max(1, round(image.width * scale)), max(1, round(image.height * scale)))
        )
        resized = True
    if mime == "image/png" and not resized:
        png = _encode(image, "PNG")
        if len(png) <= settings.ai_vision_max_image_bytes:
            return [_data_uri(png, "image/png")]
    image = image.convert("RGB")
    jpeg = _encode_jpeg(image)
    if len(jpeg) > settings.ai_vision_max_image_bytes:
        return []
    return [_data_uri(jpeg, "image/jpeg")]


def _encode(image: Image.Image, format: str) -> bytes:
    buffer = io.BytesIO()
    image.save(buffer, format=format)
    return buffer.getvalue()


def _encode_jpeg(image: Image.Image) -> bytes:
    buffer = io.BytesIO()
    image.save(buffer, format="JPEG", quality=_JPEG_QUALITY)
    return buffer.getvalue()


def _data_uri(data: bytes, mime: str) -> DocumentImage:
    return DocumentImage(
        data_uri=f"data:{mime};base64,{base64.b64encode(data).decode()}",
        mime=mime,
    )
