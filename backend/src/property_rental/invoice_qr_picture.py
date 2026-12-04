"""The business's own ABA QR code for every Invoice (DL-270, owner 23 Nov 2026).

The owner uploads the general ABA QR code in Settings as a JPG, PNG or PDF. Each upload is made
into one PNG picture here before it is saved: the first page of a PDF is drawn as a picture, the
white margin around it is cut off, and the picture is made no larger than needed. An upload with
no QR code that can be read is refused.

DL-271 (owner 25 Nov 2026): the upload is the full ABA sticker (ABA above the code, the business
name under it). The Tenant bot's "Pay with ABA QR" sends it as it is; every Invoice prints only
the QR code, cut out of it here (``qr_only``), so the code prints big enough to scan. Pillow reads
the pictures, pypdfium2 draws the PDF page and zxing-cpp finds the QR code; nothing here reads
the database.
"""

from __future__ import annotations

import io
from functools import lru_cache
from typing import Final

import pypdfium2 as pdfium  # type: ignore[import-untyped]
import zxingcpp
from PIL import Image, ImageChops, UnidentifiedImageError

MAX_UPLOAD_BYTES: Final = 10 * 1024 * 1024
MAX_SIDE: Final = 1600  # pixels: sharp at the QR box size on an A4 page
MIN_SIDE: Final = 100  # a smaller picture cannot hold a readable QR code
MAX_PIXELS: Final = 40_000_000  # a larger picture is refused before it is read
MARGIN: Final = 24  # white kept around the trimmed picture, in pixels
QUIET_ZONE: Final = 0.12  # white put around the cut-out QR code, as a part of its side
QR_ONLY: Final = zxingcpp.barcode_formats_from_str("QRCode")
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
    if _qr_box(picture) is None:
        raise InvoiceQrPictureError("qr_not_found")
    return _png(picture)


@lru_cache(maxsize=8)
def qr_only(png: bytes) -> bytes:
    """The QR code alone, cut out of a saved picture (a full ABA sticker) with white around it,
    as printed on every Invoice (DL-271). A picture where no code is found is given back as it
    is."""
    try:
        with Image.open(io.BytesIO(png)) as opened:
            picture = opened.convert("RGB")
    except (UnidentifiedImageError, OSError, ValueError):
        return png
    box = _qr_box(picture)
    if box is None:
        return png
    left, top, right, bottom = box
    code = picture.crop(box)
    quiet = max(8, round(max(right - left, bottom - top) * QUIET_ZONE))
    framed = Image.new("RGB", (code.width + 2 * quiet, code.height + 2 * quiet), (255, 255, 255))
    framed.paste(code, (quiet, quiet))
    return _png(framed)


@lru_cache(maxsize=8)
def qr_text(png: bytes) -> str | None:
    """What the largest QR code in a saved picture says (for ABA, the account it pays into), or
    None when no code can be read. DL-298: Settings warns when the Tenant bot's QR and the
    Invoice QR say different things."""
    try:
        with Image.open(io.BytesIO(png)) as opened:
            picture = opened.convert("RGB")
    except (UnidentifiedImageError, OSError, ValueError):
        return None
    largest = _largest_qr(picture)
    return None if largest is None else largest[1]


def _qr_box(picture: Image.Image) -> tuple[int, int, int, int] | None:
    """The box around the largest QR code that can be read in the picture, or None."""
    largest = _largest_qr(picture)
    return None if largest is None else largest[0]


def _largest_qr(picture: Image.Image) -> tuple[tuple[int, int, int, int], str] | None:
    """The box around the largest QR code that can be read in the picture, and its text."""
    found = zxingcpp.read_barcodes(picture, formats=QR_ONLY)
    boxes: list[tuple[tuple[int, int, int, int], str]] = []
    for code in found:
        if not code.valid:
            continue
        corners = (
            code.position.top_left,
            code.position.top_right,
            code.position.bottom_right,
            code.position.bottom_left,
        )
        xs = [corner.x for corner in corners]
        ys = [corner.y for corner in corners]
        # One pixel more on each side, so the edge modules are never cut.
        boxes.append(
            (
                (
                    max(0, min(xs) - 1),
                    max(0, min(ys) - 1),
                    min(picture.width, max(xs) + 2),
                    min(picture.height, max(ys) + 2),
                ),
                code.text,
            )
        )
    if not boxes:
        return None
    return max(boxes, key=lambda found: (found[0][2] - found[0][0]) * (found[0][3] - found[0][1]))


def _png(picture: Image.Image) -> bytes:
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
