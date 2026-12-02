"""The Tenant bot's own QR picture in Settings (DL-298): upload a JPG, PNG or PDF, read it, and
remove it, apart from the Invoice QR. Its details say whether its QR code is the same as the
Invoice QR's, so Settings can warn when the two pay into different accounts. The flows are
in-memory doubles; the pictures are made and read by the real code."""

from __future__ import annotations

import io

import pytest
from fastapi.testclient import TestClient
from PIL import Image

from property_rental.aba_qr import qr_png
from property_rental.app import create_app
from property_rental.invoice_qr_picture import qr_text, to_png
from test_invoice_qr_api import BROWSER, KHQR, PROPERTY, MemoryFlow, actor, qr_page, sticker

OTHER_KHQR = "00020101021130450016abaakhppxxx@abaa01090987654320208ABA Bank5204599953038405802KH"
BOT = f"/properties/{PROPERTY}/tenant-bot-qr"
INVOICE = f"/properties/{PROPERTY}/invoice-qr"


def other_qr_page() -> bytes:
    """A different QR code (another account) on a white page, as a PNG."""
    page = Image.new("RGB", (1240, 1754), (255, 255, 255))
    with Image.open(io.BytesIO(qr_png(OTHER_KHQR))) as made:
        page.paste(made.convert("RGB").resize((400, 400), Image.Resampling.NEAREST), (420, 600))
    saved = io.BytesIO()
    page.save(saved, format="PNG")
    return saved.getvalue()


def client(bot: MemoryFlow, invoice: MemoryFlow, *capabilities: str) -> TestClient:
    return TestClient(
        create_app(
            actor_resolver=lambda _: actor(*capabilities),
            invoice_qr_flow=invoice,
            tenant_bot_qr_flow=bot,
        )
    )


def upload(api: TestClient, base: str, content: bytes, source_type: str = "image/png") -> object:
    answer = api.put(
        f"{base}/picture", content=content, headers=BROWSER | {"Content-Type": source_type}
    )
    assert answer.status_code == 200, answer.text
    return answer.json()["data"]


def test_the_qr_code_in_a_saved_picture_is_read() -> None:
    assert qr_text(to_png(sticker("PNG"), "image/png")) == KHQR
    assert qr_text(to_png(other_qr_page(), "image/png")) == OTHER_KHQR
    no_code = io.BytesIO()
    Image.new("RGB", (600, 600), (0, 80, 110)).save(no_code, format="PNG")
    assert qr_text(no_code.getvalue()) is None
    assert qr_text(b"not a picture") is None


def test_settings_uploads_reads_and_removes_the_tenant_bot_qr_apart_from_the_invoice_qr() -> None:
    bot, invoice = MemoryFlow(), MemoryFlow()
    api = client(bot, invoice, "settings.manage", "property.read")
    assert api.get(BOT).json()["data"] is None
    assert api.get(f"{BOT}/picture").status_code == 404

    data = upload(api, BOT, qr_page("PDF"), "application/pdf")
    assert isinstance(data, dict)
    assert data["source_type"] == "application/pdf"
    assert data["saved_by_name"] == "Owner"
    assert invoice.saved == []
    assert bot.saved[-1][2] == actor().actor_id
    shown = api.get(f"{BOT}/picture")
    assert shown.status_code == 200
    assert shown.headers["content-type"] == "image/png"
    assert shown.headers["cache-control"] == "private, no-cache"
    # The bot sends the whole picture: it is given back as it was saved.
    assert shown.content == bot.saved[-1][0]
    assert api.get(INVOICE).json()["data"] is None

    removed = api.delete(f"{BOT}/picture", headers=BROWSER)
    assert removed.status_code == 200
    assert removed.json()["data"] is None
    assert api.get(BOT).json()["data"] is None
    assert invoice.saved == []


def test_the_details_say_whether_the_two_qr_codes_are_the_same() -> None:
    bot, invoice = MemoryFlow(), MemoryFlow()
    api = client(bot, invoice, "settings.manage", "property.read")
    # Only the bot's QR is saved: nothing to compare.
    data = upload(api, BOT, sticker("PNG"))
    assert isinstance(data, dict)
    assert data["same_code_as_invoice_qr"] is None
    # The same code (here as a different picture: the sticker and the code alone).
    upload(api, INVOICE, qr_page("PNG"))
    assert api.get(BOT).json()["data"]["same_code_as_invoice_qr"] is True
    # A different code: another account.
    data = upload(api, BOT, other_qr_page())
    assert isinstance(data, dict)
    assert data["same_code_as_invoice_qr"] is False
    assert api.get(BOT).json()["data"]["same_code_as_invoice_qr"] is False
    # The Invoice QR answers as before, with no new field.
    assert "same_code_as_invoice_qr" not in api.get(INVOICE).json()["data"]


@pytest.mark.parametrize(
    ("content", "source_type", "status", "code"),
    [
        (b"GIF89a", "image/gif", 415, "TENANT_BOT_QR_FILE_TYPE_NOT_ALLOWED"),
        (b"\xff\xd8\xff nope", "image/jpeg", 422, "TENANT_BOT_QR_FILE_UNREADABLE"),
        (b"", "image/png", 422, "TENANT_BOT_QR_FILE_EMPTY"),
    ],
)
def test_a_bad_file_is_refused_with_a_tenant_bot_code(
    content: bytes, source_type: str, status: int, code: str
) -> None:
    bot = MemoryFlow()
    api = client(bot, MemoryFlow(), "settings.manage", "property.read")
    answer = api.put(
        f"{BOT}/picture", content=content, headers=BROWSER | {"Content-Type": source_type}
    )
    assert answer.status_code == status
    assert answer.json()["error"]["code"] == code
    assert bot.saved == []


def test_a_picture_with_no_qr_code_is_refused() -> None:
    no_code = io.BytesIO()
    Image.new("RGB", (600, 600), (0, 80, 110)).save(no_code, format="PNG")
    bot = MemoryFlow()
    api = client(bot, MemoryFlow(), "settings.manage", "property.read")
    answer = api.put(
        f"{BOT}/picture",
        content=no_code.getvalue(),
        headers=BROWSER | {"Content-Type": "image/png"},
    )
    assert answer.status_code == 422
    assert answer.json()["error"]["code"] == "TENANT_BOT_QR_QR_NOT_FOUND"
    assert answer.json()["error"]["message"] == "No QR code can be read in the file"
    assert bot.saved == []


def test_only_settings_people_change_the_tenant_bot_qr() -> None:
    bot = MemoryFlow()
    api = client(bot, MemoryFlow(), "settings.manage", "property.read")
    # No CSRF pair: refused before the file is read.
    assert (
        api.put(
            f"{BOT}/picture", content=qr_page("PNG"), headers={"Content-Type": "image/png"}
        ).status_code
        == 403
    )
    assert api.delete(f"{BOT}/picture").status_code == 403

    reader = client(bot, MemoryFlow(), "property.read")
    assert reader.get(BOT).status_code == 200
    assert (
        reader.put(
            f"{BOT}/picture",
            content=qr_page("PNG"),
            headers=BROWSER | {"Content-Type": "image/png"},
        ).status_code
        == 403
    )
    assert reader.delete(f"{BOT}/picture", headers=BROWSER).status_code == 403
    nobody = client(bot, MemoryFlow())
    assert nobody.get(BOT).status_code == 403
    assert nobody.get(f"{BOT}/picture").status_code == 403
    assert bot.saved == []
