"""The photos of each Unit type for the Front desk AI (DL-278, DL-280).

The Owner uploads a JPG, PNG or WebP photo in Settings. Each upload is made into one JPEG of at
most 1600 pixels a side before it is saved (Telegram shows photos at most that size), turned the
way the camera held it, without the camera's details (place, time, device). Pillow reads the
picture; nothing here reads the database.
"""

from __future__ import annotations

import io
from typing import Final

from PIL import Image, ImageOps, UnidentifiedImageError

MAX_UPLOAD_BYTES: Final = 15 * 1024 * 1024
MAX_SIDE: Final = 1600
MIN_SIDE: Final = 100
MAX_PIXELS: Final = 60_000_000  # a larger picture is refused before it is read
QUALITY: Final = 85
SOURCE_TYPES: Final = {
    "image/jpeg": (b"\xff\xd8\xff",),
    "image/png": (b"\x89PNG\r\n\x1a\n",),
    "image/webp": (b"RIFF",),
}


class FrontDeskPhotoError(ValueError):
    """The upload is not a photo that can be used. The message is a fixed code, never the
    file's content."""


def to_jpeg(content: bytes, source_type: str) -> tuple[bytes, int, int]:
    """The upload as the JPEG that is saved and sent, with its width and height."""
    signatures = SOURCE_TYPES.get(source_type)
    if signatures is None:
        raise FrontDeskPhotoError("file_type_not_allowed")
    if not content:
        raise FrontDeskPhotoError("file_empty")
    if len(content) > MAX_UPLOAD_BYTES:
        raise FrontDeskPhotoError("file_too_large")
    if not any(content.startswith(signature) for signature in signatures):
        raise FrontDeskPhotoError("file_type_mismatch")
    if source_type == "image/webp" and content[8:12] != b"WEBP":
        raise FrontDeskPhotoError("file_type_mismatch")
    try:
        with Image.open(io.BytesIO(content)) as opened:
            if opened.width * opened.height > MAX_PIXELS:
                raise FrontDeskPhotoError("picture_too_large")
            opened.load()
            picture = ImageOps.exif_transpose(opened) or opened
            picture = picture.convert("RGB")
    except (UnidentifiedImageError, OSError, Image.DecompressionBombError) as error:
        raise FrontDeskPhotoError("picture_unreadable") from error
    if min(picture.size) < MIN_SIDE:
        raise FrontDeskPhotoError("picture_too_small")
    picture.thumbnail((MAX_SIDE, MAX_SIDE), Image.Resampling.LANCZOS)
    if min(picture.size) < MIN_SIDE:
        # A very long, thin picture: too narrow once it fits.
        raise FrontDeskPhotoError("picture_too_thin")
    out = io.BytesIO()
    picture.save(out, format="JPEG", quality=QUALITY, optimize=True)
    return out.getvalue(), picture.width, picture.height
