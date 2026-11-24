"""The business's own ABA QR code for every Invoice (DL-270, owner 23 Nov 2026).

The owner uploads the general ABA QR code in Settings as a JPG, PNG or PDF. Each upload is made
into one PNG picture here before it is saved: the first page of a PDF is drawn as a picture, the
white margin around the code is cut off (an ABA QR saved as a full page would otherwise print
tiny), and the picture is made no larger than the Invoice needs. Pillow reads the pictures and
pypdfium2 draws the PDF page; nothing here reads the database.
"""

from __future__ import annotations

import io
from typing import Final

import pypdfium2 as pdfium  # type: ignore[import-untyped]
from PIL import Image, ImageChops, UnidentifiedImageError

MAX_UPLOAD_BYTES: Final = 10 * 1024 * 1024
MAX_SIDE: Final = 1600  # pixels: sharp at the QR box size on an A4 page
MIN_SIDE: Final = 100  # a smaller picture cannot hold a readable QR code
MAX_PIXELS: Final = 40_000_000  # a larger picture is refused before it is read
MARGIN: Final = 24  # white kept around the trimmed picture, in pixels
SOURCE_TYPES: Final = {
    "image/jpeg": b"\xff\xd8\xff",
    "image/png": b"\x89PNG\r\n\x1a\n",
    "application/pdf": b"%PDF-",
}


class InvoiceQrPictureError(ValueError):
    """The upload is not a JPG, PNG or PDF that can be made into a QR picture. The message is a
    fixed code, never the file's content."""


def to_png(content: bytes, source_type: str) -> bytes:
    """The upload as the PNG that is saved and printed on every Invoice."""
    signature = SOURCE_TYPES.get(source_type)
    if signature is None:
        raise InvoiceQrPictureError("file_type_not_allowed")
    if not content:
        raise InvoiceQrPictureError("file_empty")
    if len(content) > MAX_UPLOAD_BYTES:
        raise InvoiceQrPictureError("file_too_large")
    if not content.startswith(signature):
        raise InvoiceQrPictureError("file_not_its_type")
    try:
        if source_type == "application/pdf":
            picture = _pdf_first_page(content)
        else:
            Image.MAX_IMAGE_PIXELS = MAX_PIXELS
            with Image.open(io.BytesIO(content)) as opened:
                opened.load()
                picture = _on_white(opened)
    except InvoiceQrPictureError:
        raise
    except (UnidentifiedImageError, OSError, ValueError, Image.DecompressionBombError) as error:
        raise InvoiceQrPictureError("file_unreadable") from error

    # Cut the white (or nearly white) margin, keeping a little.
    background = Image.new("RGB", picture.size, (255, 255, 255))
    difference = ImageChops.difference(picture, background).convert("L")
    box = difference.point(lambda level: 255 if level > 24 else 0).getbbox()
    if box is None:
        raise InvoiceQrPictureError("picture_blank")
    left, top, right, bottom = box
    picture = picture.crop(
        (
            max(0, left - MARGIN),
            max(0, top - MARGIN),
            min(picture.width, right + MARGIN),
            min(picture.height, bottom + MARGIN),
        )
    )
    if min(picture.size) < MIN_SIDE:
        raise InvoiceQrPictureError("picture_too_small")
    picture.thumbnail((MAX_SIDE, MAX_SIDE), Image.Resampling.LANCZOS)
    saved = io.BytesIO()
    picture.save(saved, format="PNG", optimize=True)
    return saved.getvalue()


def _on_white(opened: Image.Image) -> Image.Image:
    """The picture in RGB, with any see-through part shown on white."""
    if opened.width * opened.height > MAX_PIXELS:
        raise InvoiceQrPictureError("picture_too_large")
    if opened.mode in ("RGBA", "LA") or (opened.mode == "P" and "transparency" in opened.info):
        rgba = opened.convert("RGBA")
        white = Image.new("RGB", rgba.size, (255, 255, 255))
        white.paste(rgba, mask=rgba.getchannel("A"))
        return white
    return opened.convert("RGB")


def _pdf_first_page(content: bytes) -> Image.Image:
    """The first page of the PDF as a picture, about 2,400 pixels on its longest side."""
    try:
        document = pdfium.PdfDocument(content)
    except pdfium.PdfiumError as error:
        raise InvoiceQrPictureError("file_unreadable") from error
    try:
        if len(document) < 1:
            raise InvoiceQrPictureError("pdf_no_page")
        page = document[0]
        width, height = page.get_size()
        if width <= 0 or height <= 0:
            raise InvoiceQrPictureError("pdf_no_page")
        scale = min(2400 / max(width, height), 10.0)
        drawn = page.render(scale=scale).to_pil()
        page.close()
        if not isinstance(drawn, Image.Image):  # pragma: no cover - pypdfium2 gives a PIL image
            raise InvoiceQrPictureError("file_unreadable")
        return drawn.convert("RGB")
    finally:
        document.close()
