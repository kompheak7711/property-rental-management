"""DL-270 and U0 (owner 30 Nov 2026): the Invoice QR code saved in Settings on every Invoice PDF.

Each Invoice message of the Tenant bot goes as the PDF. With a QR saved, the PDF prints that QR
(cut out of the upload, DL-271) and the template's words (enter the amount and the Invoice
number), with no end date. With no QR saved, the PDF has no QR and says to pay at the office.
No PayWay QR is made for an Invoice any more and the picture that came with the app is never
used. The words around the QR are the same as on the app's printed Invoice: the frontend test
InvoicesPage.test.tsx (TEST-FE-2527, TEST-FE-2528) checks the sheet against the same words."""

from __future__ import annotations

import html
import re
from typing import Any

import pytest

from property_rental import aba_qr
from property_rental.invoice_pdf import GeneralQr, InvoicePdfError, invoice_html
from property_rental.telegram_send_job import invoice_documents
from test_aba_invoice_qr import qr, rent_invoice
from test_aba_qr_jobs import invoice_info

PICTURE = aba_qr.qr_png("general ABA KHQR of the business")


class FakeQrStore:
    def __init__(self, info: dict[str, Any] | None, picture: bytes | None) -> None:
        self.info = info
        self.picture = picture
        self.asked: list[str] = []
        self.sources: list[str] = []
        self.recorded: list[str] = []

    def invoice_for_outbox(self, outbox_id: str) -> dict[str, Any] | None:
        self.asked.append(outbox_id)
        return self.info

    def invoice_document_source(self, invoice_id: str) -> dict[str, Any] | None:
        """U9 (DL-302): the same source as the Invoices screen."""
        self.sources.append(invoice_id)
        if self.info is None:
            return None
        keys = ("invoice", "customer_name", "customer_phone", "unit", "building")
        return {key: self.info.get(key) for key in keys}

    def invoice_qr_for_pdf(self, outbox_id: str) -> bytes | None:
        """U9 (DL-302): the picture, with a record of the PDF it went on."""
        self.recorded.append(outbox_id)
        return self.picture


def test_the_page_with_the_general_qr_asks_for_the_amount_and_has_no_end_date() -> None:
    page = invoice_html(
        rent_invoice(),
        customer_name="Sok Dara",
        customer_phone=None,
        unit="U306",
        qr=GeneralQr(PICTURE),
    )
    assert "Pay via QR Code on invoice. Enter <b>$353.00</b> and write" in page
    assert "បញ្ចូលទឹកប្រាក់ <b>$353.00</b>" in page
    assert "in the payment note." in page
    assert "works until" not in page and "is already in the QR code" not in page
    # The PayWay page is unchanged.
    payway_page = invoice_html(
        rent_invoice(), customer_name="Sok Dara", customer_phone=None, unit="U306", qr=qr()
    )
    assert "is already in the QR code" in payway_page and "works until" in payway_page


def pay_words(page: str) -> dict[str, str]:
    """The words of the page's pay box: the Khmer line and the English line, as plain text."""
    box = re.search(r'<section class="pay[^"]*">(.*?)</section>', page, re.S)
    assert box is not None, "no pay box"
    words = re.search(r"<p>(.*)</p>", box.group(1), re.S)
    assert words is not None, "no pay words"
    kh = re.search(r'<span class="kh">(.*?)</span>(?=[A-Z])', words.group(1), re.S)
    assert kh is not None, "no Khmer line"

    def plain(part: str) -> str:
        return html.unescape(re.sub(r"<[^>]+>", "", part))

    return {"kh": plain(kh.group(1)), "en": plain(words.group(1)[kh.end() :])}


# U0: the same words as the app's printed Invoice (InvoicesPage.test.tsx, qrWords and
# OFFICE_WORDS); change both together.
def qr_words(amount: str, number: str) -> dict[str, str]:
    return {
        "kh": f"សូមបង់ប្រាក់តាមរយៈ ឃ្យូអកូដ នៅលើវិក្កយបត្រ។ បញ្ចូលទឹកប្រាក់ {amount} "
        f"និងសរសេរលេខ {number} នៅក្នុងកំណត់សម្គាល់។",
        "en": f"Pay via QR Code on invoice. Enter {amount} and write {number} in the payment note.",
    }


OFFICE_WORDS = {"kh": "សូមបង់ប្រាក់នៅការិយាល័យ។", "en": "Please pay at the office."}


def test_the_pay_words_match_the_apps_printed_invoice() -> None:
    page = invoice_html(
        rent_invoice(), customer_name="Sok Dara", customer_phone=None, unit="U306", qr=None
    )
    assert pay_words(page) == OFFICE_WORDS
    page = invoice_html(
        rent_invoice(),
        customer_name="Sok Dara",
        customer_phone=None,
        unit="U306",
        qr=GeneralQr(PICTURE),
    )
    assert pay_words(page) == qr_words("$353.00", "INV260015")


def test_with_no_qr_saved_the_page_has_no_qr_and_says_to_pay_at_the_office() -> None:
    page = invoice_html(
        rent_invoice(), customer_name="Sok Dara", customer_phone=None, unit="U306", qr=None
    )
    box = re.search(r'<section class="pay office">.*?</section>', page, re.S)
    assert box is not None
    assert "<img" not in box.group(0)
    assert "QR" not in box.group(0) and "ឃ្យូអកូដ" not in box.group(0)


def test_a_saved_qr_goes_on_the_pdf() -> None:
    store = FakeQrStore(invoice_info(), PICTURE)
    made = invoice_documents(store)("m1")
    assert made is not None
    assert made.pdf.startswith(b"%PDF")
    assert made.file_name == "INV260015.pdf"
    assert store.asked == ["m1"]


def test_the_pdf_takes_the_screens_source_and_records_its_qr(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """U9 (DL-302): the Customer, Unit and building come from the Invoices screen's source, and
    each PDF made records the Invoice QR it printed (one record per PDF, none for a message that
    goes as text)."""
    printed: list[dict[str, Any]] = []

    def capture(invoice: dict[str, Any], **parts: Any) -> bytes:
        printed.append(parts)
        return b"%PDF-1.7 made"

    monkeypatch.setattr(aba_qr, "invoice_pdf", capture)
    info = invoice_info(unit="Unit 306", building={"name": "Building B"})
    store = FakeQrStore(info, PICTURE)
    made = invoice_documents(store)("m1")
    assert made is not None
    assert store.sources == [info["invoice_id"]]
    assert store.recorded == ["m1"]
    [parts] = printed
    assert parts["unit"] == "Unit 306" and parts["building"] == {"name": "Building B"}
    assert parts["customer_name"] == "Sok Dara"
    paid = FakeQrStore(invoice_info(to_pay=0), PICTURE)
    assert invoice_documents(paid)("m2") is None
    assert paid.recorded == []


def test_a_paid_invoice_goes_as_text_with_or_without_a_saved_qr() -> None:
    for picture in (PICTURE, None):
        assert invoice_documents(FakeQrStore(invoice_info(to_pay=0), picture))("m1") is None
        assert invoice_documents(FakeQrStore(None, picture))("m2") is None


def test_with_no_qr_saved_the_invoice_still_goes_as_the_pdf_without_a_qr(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """U0 (owner 30 Nov 2026): no PayWay QR and no text-only message: the same PDF as the app's
    printed Invoice, with no QR and the words to pay at the office."""
    printed: list[object] = []

    def capture(invoice: dict[str, Any], **parts: Any) -> bytes:
        printed.append(parts["qr"])
        return b"%PDF-1.7 made"

    monkeypatch.setattr(aba_qr, "invoice_pdf", capture)
    store = FakeQrStore(invoice_info(), None)
    made = invoice_documents(store)("m1")
    assert made is not None and made.pdf == b"%PDF-1.7 made"
    assert made.file_name == "INV260015.pdf" and made.tran_id == ""
    assert printed == [None]
    assert store.asked == ["m1"]


def test_a_draft_or_void_invoice_is_never_made_with_the_general_qr() -> None:
    for status in ("DRAFT", "VOID"):
        with pytest.raises(InvoicePdfError):
            invoice_html(
                rent_invoice(status=status),
                customer_name=None,
                customer_phone=None,
                unit=None,
                qr=GeneralQr(PICTURE),
            )


def test_the_invoice_pdf_prints_only_the_qr_cut_out_of_the_sticker(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """DL-271 (owner 25 Nov 2026): the saved picture is the full ABA sticker (the Tenant bot's
    Pay with ABA QR sends it as it is); the Invoice PDF gets only the QR code cut out of it."""
    from property_rental.invoice_qr_picture import qr_only, to_png
    from test_invoice_qr_api import sticker

    whole = to_png(sticker("PNG"), "image/png")
    printed: list[object] = []

    def capture(invoice: dict[str, Any], **parts: Any) -> bytes:
        printed.append(parts["qr"])
        return b"%PDF-1.7 made"

    monkeypatch.setattr(aba_qr, "invoice_pdf", capture)
    made = invoice_documents(FakeQrStore(invoice_info(), whole))("m1")
    assert made is not None and made.pdf == b"%PDF-1.7 made"
    [qr_printed] = printed
    assert qr_printed == GeneralQr(qr_only(whole))
    assert qr_only(whole) != whole
