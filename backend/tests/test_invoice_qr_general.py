"""DL-270 (owner 23 Nov 2026): the business's own ABA QR code from Settings on every Invoice PDF.

When a QR is saved in Settings, each Invoice message of the Tenant bot goes as the PDF with that
QR and the template's words (enter the amount and the Invoice number), with no end date, and no
PayWay QR is made. Without one the Invoice goes as before (PayWay QR, or text)."""

from __future__ import annotations

from typing import Any

import pytest

from property_rental import aba_qr, payway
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

    def invoice_for_outbox(self, outbox_id: str) -> dict[str, Any] | None:
        self.asked.append(outbox_id)
        return self.info

    def invoice_qr_picture(self) -> bytes | None:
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


def test_a_saved_qr_goes_on_the_pdf_and_payway_is_not_asked() -> None:
    store = FakeQrStore(invoice_info(), PICTURE)

    def payway_documents(outbox_id: str) -> aba_qr.InvoiceDocument | None:
        raise AssertionError("no PayWay QR is made when the business's own QR is saved")

    made = invoice_documents(store, payway_documents)("m1")
    assert made is not None
    assert made.pdf.startswith(b"%PDF")
    assert made.file_name == "INV260015.pdf"
    assert store.asked == ["m1"]


def test_a_paid_invoice_goes_as_text_even_with_a_saved_qr() -> None:
    store = FakeQrStore(invoice_info(to_pay=0), PICTURE)
    assert invoice_documents(store, None)("m1") is None
    assert invoice_documents(FakeQrStore(None, PICTURE), None)("m2") is None


def test_without_a_saved_qr_the_invoice_goes_as_before() -> None:
    store = FakeQrStore(invoice_info(), None)
    assert invoice_documents(store, None)("m1") is None
    assert store.asked == []

    sent = aba_qr.InvoiceDocument(b"%PDF-1.7 payway", "INV260015.pdf", "INV260015-1")
    assert invoice_documents(store, lambda outbox_id: sent)("m1") is sent

    def not_ready(outbox_id: str) -> aba_qr.InvoiceDocument | None:
        raise payway.PayWayError("payway_not_ready")

    with pytest.raises(payway.PayWayError):
        invoice_documents(store, not_ready)("m1")
    # A saved QR is used even while PayWay is not ready.
    store.picture = PICTURE
    assert invoice_documents(store, not_ready)("m1") is not None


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
    made = invoice_documents(FakeQrStore(invoice_info(), whole), None)("m1")
    assert made is not None and made.pdf == b"%PDF-1.7 made"
    [qr_printed] = printed
    assert qr_printed == GeneralQr(qr_only(whole))
    assert qr_only(whole) != whole
