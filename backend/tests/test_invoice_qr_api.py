"""The business's own ABA QR code in Settings (DL-270): upload a JPG, PNG or PDF, read it, and
remove it. DL-271: the upload is the full ABA sticker; the Invoice gets only the QR code cut out
of it. The flow is an in-memory double; the pictures are made by the real code."""

from __future__ import annotations

import io
from dataclasses import dataclass, field
from typing import Any
from uuid import UUID, uuid4

import pytest
import zxingcpp
from fastapi.testclient import TestClient
from PIL import Image, ImageDraw

from property_rental.aba_qr import qr_png
from property_rental.app import create_app
from property_rental.identity import AuthenticatedActor, CapabilityGrant
from property_rental.invoice_qr_picture import InvoiceQrPictureError, qr_only, to_png

PROPERTY = uuid4()
ACTOR = str(uuid4())
BROWSER = {
    "Origin": "https://localhost",
    "Cookie": "__Host-prm_csrf=csrf-test-token",
    "X-CSRF-Token": "csrf-test-token",
}


KHQR = "00020101021130450016abaakhppxxx@abaa01090123456780208ABA Bank5204599953038405802KH"


def qr_code(side: int = 400) -> Image.Image:
    with Image.open(io.BytesIO(qr_png(KHQR))) as made:
        return made.convert("RGB").resize((side, side), Image.Resampling.NEAREST)


def qr_page(kind: str, *, page: tuple[int, int] = (1240, 1754)) -> bytes:
    """A real QR code in the middle of a white A4 page, saved as ``kind``."""
    picture = Image.new("RGB", page, (255, 255, 255))
    picture.paste(qr_code(), (420, 600))
    saved = io.BytesIO()
    picture.save(saved, format=kind)
    return saved.getvalue()


def sticker(kind: str) -> bytes:
    """Like ABA's sticker: a coloured band and "ABA PAY" above the code, the name under it."""
    picture = Image.new("RGB", (1240, 1754), (255, 255, 255))
    draw = ImageDraw.Draw(picture)
    draw.rectangle((0, 0, 1240, 60), fill=(0, 80, 110))
    draw.rectangle((260, 180, 980, 300), fill=(0, 80, 110))  # "ABA PAY"
    draw.rectangle((330, 560, 910, 1140), outline=(200, 200, 200), width=8)  # the frame
    picture.paste(qr_code(), (420, 650))
    draw.rectangle((300, 1240, 940, 1300), fill=(0, 0, 0))  # "CHETANA APARTMENT"
    draw.rectangle((0, 1690, 1240, 1754), fill=(200, 30, 40))
    saved = io.BytesIO()
    picture.save(saved, format=kind)
    return saved.getvalue()


def read(png: bytes) -> list[str]:
    with Image.open(io.BytesIO(png)) as opened:
        return [found.text for found in zxingcpp.read_barcodes(opened)]


@dataclass
class MemoryFlow:
    saved: list[tuple[bytes | None, str | None, str]] = field(default_factory=list)

    def details(self, property_id: UUID) -> dict[str, Any] | None:
        if not self.saved or self.saved[-1][0] is None:
            return None
        picture, source_type, _ = self.saved[-1]
        assert picture is not None
        return {
            "id": uuid4(),
            "source_type": source_type,
            "bytes": len(picture),
            "saved_at": "2026-11-23T09:40:00+00:00",
            "saved_by_name": "Owner",
        }

    def picture(self, property_id: UUID) -> bytes | None:
        return self.saved[-1][0] if self.saved else None

    def save(
        self,
        property_id: UUID,
        *,
        actor_id: str,
        picture: bytes | None,
        source_type: str | None,
    ) -> dict[str, Any] | None:
        self.saved.append((picture, source_type, actor_id))
        return self.details(property_id)


def actor(*capabilities: str) -> AuthenticatedActor:
    return AuthenticatedActor(
        actor_id=ACTOR,
        capability_grants=frozenset(
            CapabilityGrant(capability=capability, property_ids=frozenset({str(PROPERTY)}))
            for capability in capabilities
        ),
    )


def client(flow: MemoryFlow, *capabilities: str) -> TestClient:
    return TestClient(
        create_app(actor_resolver=lambda _: actor(*capabilities), invoice_qr_flow=flow)
    )


@pytest.mark.parametrize("kind", ["PNG", "JPEG", "PDF"])
def test_each_upload_becomes_one_trimmed_png(kind: str) -> None:
    source_type = {"PNG": "image/png", "JPEG": "image/jpeg", "PDF": "application/pdf"}[kind]
    picture = to_png(qr_page(kind), source_type)
    with Image.open(io.BytesIO(picture)) as made:
        assert made.format == "PNG"
        # The white page around the code is cut off; a little white margin stays.
        width, height = made.size
        assert abs(width - height) <= 2, made.size
        assert 400 <= width <= 700, made.size
    assert read(picture) == [KHQR]


def test_wrong_or_broken_files_are_refused_with_a_code() -> None:
    with pytest.raises(InvoiceQrPictureError, match="file_type_not_allowed"):
        to_png(qr_page("GIF"), "image/gif")
    with pytest.raises(InvoiceQrPictureError, match="file_not_its_type"):
        to_png(qr_page("PNG"), "application/pdf")
    with pytest.raises(InvoiceQrPictureError, match="file_unreadable"):
        to_png(b"%PDF-1.7 broken", "application/pdf")
    with pytest.raises(InvoiceQrPictureError, match="file_empty"):
        to_png(b"", "image/png")
    blank = io.BytesIO()
    Image.new("RGB", (500, 500), (255, 255, 255)).save(blank, format="PNG")
    with pytest.raises(InvoiceQrPictureError, match="picture_blank"):
        to_png(blank.getvalue(), "image/png")


def test_a_file_with_no_qr_code_in_it_is_refused() -> None:
    """DL-271: a picture with no QR code that can be read is never saved."""
    no_code = io.BytesIO()
    Image.new("RGB", (600, 600), (0, 80, 110)).save(no_code, format="PNG")
    with pytest.raises(InvoiceQrPictureError, match="qr_not_found"):
        to_png(no_code.getvalue(), "image/png")
    api = client(MemoryFlow(), "settings.manage", "property.read")
    refused = api.put(
        f"/properties/{PROPERTY}/invoice-qr/picture",
        content=no_code.getvalue(),
        headers=BROWSER | {"Content-Type": "image/png"},
    )
    assert refused.status_code == 422
    assert refused.json()["error"]["code"] == "INVOICE_QR_QR_NOT_FOUND"


@pytest.mark.parametrize("kind", ["PNG", "JPEG", "PDF"])
def test_the_full_sticker_is_kept_and_the_invoice_gets_only_the_qr(kind: str) -> None:
    """DL-271 (owner 25 Nov 2026): the Tenant bot shows the whole sticker; the Invoice prints the
    QR code alone, cut out of it, with white around it, and it still reads the same."""
    source_type = {"PNG": "image/png", "JPEG": "image/jpeg", "PDF": "application/pdf"}[kind]
    whole = to_png(sticker(kind), source_type)
    with Image.open(io.BytesIO(whole)) as kept:
        # Only the white edge is cut: the band at the top and the name under the code stay.
        assert kept.height > kept.width * 1.3, kept.size
    code = qr_only(whole)
    with Image.open(io.BytesIO(code)) as cut:
        assert cut.format == "PNG"
        width, height = cut.size
        assert abs(width - height) <= 4, cut.size
        assert 440 <= width <= 520, cut.size
        # The white quiet zone: the frame and the name are not in it.
        assert cut.convert("L").getpixel((4, 4)) == 255
        assert cut.convert("L").getpixel((width // 2, height - 4)) == 255
    assert read(code) == [KHQR]
    # An upload that is only the code is given back as it is cut, still readable.
    assert read(qr_only(to_png(qr_page("PNG"), "image/png"))) == [KHQR]
    # A picture with no code (never saved, but old data could be) is given back unchanged.
    assert qr_only(b"not a picture") == b"not a picture"


def test_the_printed_invoice_reads_only_the_qr_and_settings_the_sticker() -> None:
    flow = MemoryFlow()
    api = client(flow, "settings.manage", "property.read")
    base = f"/properties/{PROPERTY}/invoice-qr"
    saved = api.put(
        f"{base}/picture", content=sticker("PNG"), headers=BROWSER | {"Content-Type": "image/png"}
    )
    assert saved.status_code == 200, saved.text
    whole = api.get(f"{base}/picture").content
    code = api.get(f"{base}/picture", params={"part": "qr"}).content
    assert whole == flow.saved[-1][0]
    assert code == qr_only(whole) and code != whole
    assert read(code) == [KHQR]
    assert api.get(f"{base}/picture", params={"part": "other"}).status_code == 422


def test_settings_uploads_reads_and_removes_the_invoice_qr() -> None:
    flow = MemoryFlow()
    api = client(flow, "settings.manage", "property.read")
    base = f"/properties/{PROPERTY}/invoice-qr"
    assert api.get(base).json()["data"] is None
    assert api.get(f"{base}/picture").status_code == 404

    answer = api.put(
        f"{base}/picture",
        content=qr_page("PDF"),
        headers=BROWSER | {"Content-Type": "application/pdf"},
    )
    assert answer.status_code == 200, answer.text
    assert answer.json()["data"]["source_type"] == "application/pdf"
    assert flow.saved[-1][2] == ACTOR
    shown = api.get(f"{base}/picture")
    assert shown.status_code == 200
    assert shown.headers["content-type"] == "image/png"
    assert shown.content.startswith(b"\x89PNG")
    assert api.get(base).json()["data"]["saved_by_name"] == "Owner"

    removed = api.delete(f"{base}/picture", headers=BROWSER)
    assert removed.status_code == 200
    assert removed.json()["data"] is None
    assert api.get(base).json()["data"] is None


def test_a_bad_file_or_a_person_without_settings_is_refused() -> None:
    flow = MemoryFlow()
    base = f"/properties/{PROPERTY}/invoice-qr"
    api = client(flow, "settings.manage", "property.read")
    gif = api.put(
        f"{base}/picture", content=qr_page("GIF"), headers=BROWSER | {"Content-Type": "image/gif"}
    )
    assert gif.status_code == 415
    assert gif.json()["error"]["code"] == "INVOICE_QR_FILE_TYPE_NOT_ALLOWED"
    broken = api.put(
        f"{base}/picture",
        content=b"\xff\xd8\xff nope",
        headers=BROWSER | {"Content-Type": "image/jpeg"},
    )
    assert broken.status_code == 422
    assert broken.json()["error"]["code"] == "INVOICE_QR_FILE_UNREADABLE"
    assert broken.json()["error"]["message"] == "The file cannot be read"
    # No CSRF pair: refused before the file is read.
    assert (
        api.put(
            f"{base}/picture", content=qr_page("PNG"), headers={"Content-Type": "image/png"}
        ).status_code
        == 403
    )

    reader = client(flow, "property.read")
    assert reader.get(base).status_code == 200
    assert (
        reader.put(
            f"{base}/picture",
            content=qr_page("PNG"),
            headers=BROWSER | {"Content-Type": "image/png"},
        ).status_code
        == 403
    )
    assert reader.delete(f"{base}/picture", headers=BROWSER).status_code == 403
    assert client(flow).get(base).status_code == 403
    assert flow.saved == []
