"""U9 (DL-302): one Invoice page for the Invoices screen and the Tenant bot's PDF.

``invoice_html`` fills the owner's approved template. The Tenant bot sends only an issued Invoice
with something to pay; the screen also shows a Draft and a Void Invoice with their stamps, and a
paid Invoice without a pay box. For an Invoice to pay, the two pages are the same page.
"""

from __future__ import annotations

from pathlib import Path

import pytest

from property_rental.invoice_pdf import GeneralQr, InvoicePdfError, invoice_html
from test_aba_invoice_qr import money, rent_invoice

PNG = b"\x89PNG\r\n\x1a\nnot-a-real-picture"


def screen(invoice: dict[str, object], qr: GeneralQr | None = None) -> str:
    return invoice_html(
        invoice,
        customer_name="Sok Dara",
        customer_phone="010 000 000",
        unit="U203",
        qr=qr,
        for_sending=False,
    )


def test_an_invoice_to_pay_is_the_same_page_on_the_screen_and_in_the_tenant_bots_pdf() -> None:
    for qr in (GeneralQr(PNG), None):
        sent = invoice_html(
            rent_invoice(),
            customer_name="Sok Dara",
            customer_phone="010 000 000",
            unit="U203",
            qr=qr,
        )
        assert screen(rent_invoice(), qr) == sent
        assert 'class="stamp"' not in sent


def test_a_draft_shows_its_stamp_no_number_and_no_pay_box() -> None:
    page = screen(rent_invoice(status="DRAFT", invoice_number=None), GeneralQr(PNG))
    assert '<div aria-hidden="true" class="stamp">DRAFT · <span class="kh">សេចក្តីព្រាង</span>' in (
        page
    )
    assert '<td class="dd">—</td>' in page  # no number and no Invoice date yet
    assert "— · Page 1 of 1" in page
    assert 'class="pay' not in page
    # The amount it will ask for once issued.
    assert '<span class="n">$353.00</span></div></div>' in page


def test_a_void_invoice_shows_its_stamp_nothing_to_pay_and_no_pay_box() -> None:
    page = screen(rent_invoice(status="VOID"), GeneralQr(PNG))
    assert '<div aria-hidden="true" class="stamp">VOID · <span class="kh">មោឃៈ</span>' in page
    assert "INV260015 · Page 1 of 1" in page
    assert '<span class="n">$0.00</span></div></div>' in page
    assert 'class="pay' not in page


def test_a_paid_invoice_shows_no_pay_box_and_is_never_sent() -> None:
    paid = rent_invoice(
        status="PAID", outstanding_balance=money(0), active_application_total=money(35300)
    )
    page = screen(paid, GeneralQr(PNG))
    assert 'class="stamp"' not in page
    assert 'class="pay' not in page
    assert "Paid so far" in page
    with pytest.raises(InvoicePdfError, match="invoice_nothing_to_pay"):
        invoice_html(paid, customer_name=None, customer_phone=None, unit=None, qr=None)
    for status in ("DRAFT", "VOID"):
        with pytest.raises(InvoicePdfError, match="invoice_not_issued"):
            invoice_html(
                rent_invoice(status=status),
                customer_name=None,
                customer_phone=None,
                unit=None,
                qr=None,
            )


def test_a_products_invoice_names_its_lines_products_in_khmer() -> None:
    """DL-221: the app's printed Invoice said ផលិតផល; the Tenant bot's PDF said ថ្លៃផ្សេងៗ."""
    products = rent_invoice(invoice_type="PRODUCTS", category="MISCELLANEOUS_CHARGES")
    page = screen(products)
    assert page.count('<span class="kh">ផលិតផល</span>') == 2
    assert "ថ្លៃផ្សេងៗ" not in page


def test_the_fonts_and_logo_come_from_the_given_address() -> None:
    page = invoice_html(
        rent_invoice(),
        customer_name=None,
        customer_phone=None,
        unit=None,
        qr=None,
        asset_base="/api/v1/invoice-document/assets",
    )
    assert 'src:url("/api/v1/invoice-document/assets/Montserrat-Variable.ttf")' in page
    assert 'src="/api/v1/invoice-document/assets/CHETANA_Logo_Horizontal_FullColor.svg"' in page
    assert "file:" not in page


def test_the_units_building_shows_its_khmer_name_between_its_name_and_address() -> None:
    """DL-250 step 5: the app's printed Invoice named the building, its Khmer name and its
    address; the Tenant bot's PDF left the Khmer name out. One page now shows all three."""
    page = invoice_html(
        rent_invoice(),
        customer_name=None,
        customer_phone=None,
        unit="B101",
        qr=None,
        building={"name": "Building Two", "name_km": "អគារ ២", "address": "Street 2"},
    )
    assert (
        '<b>CHETANA Residence</b><span class="bld">Building Two</span>'
        '<span class="bld kh" lang="km">អគារ ២</span><span class="bld">Street 2</span>'
    ) in page


def test_only_a_monthly_rent_invoice_has_the_late_payment_note() -> None:
    """BR-RENT-009: the Initial Rent Invoice never gets a late-payment charge, paid or not."""
    note = "a late-payment charge of 10% of the unpaid balance may be added"
    initial = rent_invoice()
    initial["lines"][1]["calculation_evidence"] = {"billing_kind": "INITIAL"}
    assert note not in screen(initial)
    paid = rent_invoice(status="PAID", outstanding_balance=money(0))
    paid["lines"][1]["calculation_evidence"] = {"billing_kind": "INITIAL"}
    assert note not in screen(paid)
    assert note in screen(rent_invoice())


def test_a_typed_item_shows_its_quantity_and_unit_price() -> None:
    """DL-103: each item of an Invoice made with Create Invoice."""
    items = rent_invoice(category="MISCELLANEOUS_CHARGES")
    items["lines"] = [
        {
            "sequence": 1,
            "category": "MISCELLANEOUS_CHARGES",
            "description": "Key copy",
            "adjusted_amount": money(3000),
            "calculation_evidence": {"quantity": 2, "unit_price_usd_cents": 1500},
        }
    ]
    assert '<div class="det">2 \u00d7 $15.00</div>' in screen(items)


def test_the_app_has_no_invoice_page_of_its_own() -> None:
    """U9 (DL-303): the server's page is the only Invoice page; the screens show it in a frame."""
    source = Path(__file__).parents[2] / "frontend" / "src"
    words = ("Pay via QR Code on invoice", "សូមបង់ប្រាក់តាមរយៈ ឃ្យូអកូដ")
    found = [
        f"{path.relative_to(source)}: {word}"
        for path in sorted(source.rglob("*.ts*"))
        if not path.name.endswith((".test.ts", ".test.tsx"))
        for word in words
        if word in path.read_text(encoding="utf-8")
    ]
    assert found == []
