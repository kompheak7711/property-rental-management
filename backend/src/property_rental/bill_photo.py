"""The bill photo of an Expense form (Accountant AI, DL-281).

Owner (Accountant AI thread, phase 2, 24 Nov 2026): the person takes a photo or picks a file, a
JPG, PNG, WebP or PDF of up to 15 MB. Each upload is made into one JPEG of at most 1600 pixels a
side, turned the way the camera held it, without the camera's details (place, time, device), the
same as the Front desk AI's photos. A PDF's first page is drawn as the picture. Nothing here
reads the database.
"""

from __future__ import annotations

import io
from typing import Final

import pypdfium2 as pdfium  # type: ignore[import-untyped]
from PIL import Image

from property_rental.front_desk_photo import MAX_UPLOAD_BYTES, FrontDeskPhotoError, to_jpeg

PDF: Final = "application/pdf"
MEDIA_TYPES: Final = ("image/jpeg", "image/png", "image/webp", PDF)
PDF_SIDE: Final = 2400


def to_bill_jpeg(content: bytes, media_type: str) -> tuple[bytes, int, int]:
    """The upload as the JPEG kept with the bill, with its width and height. Raises
    FrontDeskPhotoError with a fixed code (never the file's content)."""
    if media_type != PDF:
        return to_jpeg(content, media_type)
    if not content:
        raise FrontDeskPhotoError("file_empty")
    if len(content) > MAX_UPLOAD_BYTES:
        raise FrontDeskPhotoError("file_too_large")
    if not content.startswith(b"%PDF-"):
        raise FrontDeskPhotoError("file_type_mismatch")
    out = io.BytesIO()
    _first_page(content).save(out, format="PNG")
    return to_jpeg(out.getvalue(), "image/png")


def _first_page(content: bytes) -> Image.Image:
    """The first page of the PDF as a picture, about 2,400 pixels on its longest side."""
    try:
        document = pdfium.PdfDocument(content)
    except pdfium.PdfiumError as error:
        raise FrontDeskPhotoError("picture_unreadable") from error
    try:
        if len(document) < 1:
            raise FrontDeskPhotoError("pdf_no_page")
        page = document[0]
        width, height = page.get_size()
        if width <= 0 or height <= 0:
            raise FrontDeskPhotoError("pdf_no_page")
        drawn = page.render(scale=min(PDF_SIDE / max(width, height), 10.0)).to_pil()
        page.close()
        if not isinstance(drawn, Image.Image):  # pragma: no cover - pypdfium2 gives a PIL image
            raise FrontDeskPhotoError("picture_unreadable")
        return drawn.convert("RGB")
    finally:
        document.close()
