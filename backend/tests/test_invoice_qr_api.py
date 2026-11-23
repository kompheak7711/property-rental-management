"""The business's own ABA QR code in Settings (DL-270): upload a JPG, PNG or PDF, read it, and
remove it. The flow is an in-memory double; the picture is made by the real code."""

from __future__ import annotations

import io
from dataclasses import dataclass, field
from typing import Any
from uuid import UUID, uuid4

import pytest
from fastapi.testclient import TestClient
from PIL import Image

from property_rental.app import create_app
from property_rental.identity import AuthenticatedActor, CapabilityGrant
from property_rental.invoice_qr_picture import InvoiceQrPictureError, to_png

PROPERTY = uuid4()
ACTOR = str(uuid4())
BROWSER = {
    "Origin": "https://localhost",
    "Cookie": "__Host-prm_csrf=csrf-test-token",
    "X-CSRF-Token": "csrf-test-token",
}


def qr_page(kind: str, *, page: tuple[int, int] = (1240, 1754)) -> bytes:
    """A QR-like black square in the middle of a white A4 page, saved as ``kind``."""
    picture = Image.new("RGB", page, (255, 255, 255))
    square = Image.new("RGB", (400, 400), (0, 0, 0))
    for x in range(0, 400, 40):
        for y in range(0, 400, 40):
            if (x + y) // 40 % 2:
                square.paste((255, 255, 255), (x, y, x + 40, y + 40))
    picture.paste(square, (420, 600))
    saved = io.BytesIO()
    picture.save(saved, format=kind)
    return saved.getvalue()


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
        assert width == height
        assert 400 <= width <= 700, made.size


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
