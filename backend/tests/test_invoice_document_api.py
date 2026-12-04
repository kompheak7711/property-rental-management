"""U9 (DL-302): the Invoice page and its PDF for the Invoices screen, from the server.

The screen shows the same page the Tenant bot sends (``invoice_html``), in a frame where no
script runs, and Print Invoice opens the PDF made from it. The Customer's name, phone and Unit
show only to people the app showed them to before: the name and the Unit with Lease or Customer
read rights, the phone with Customer read rights.
"""

from __future__ import annotations

from typing import Any
from uuid import UUID, uuid4

import pytest
from fastapi.testclient import TestClient

from property_rental.app import create_app
from property_rental.invoice_document_api import ASSET_BASE, InvoiceDocumentUnavailable
from property_rental.invoice_pdf import GeneralQr, invoice_html
from property_rental.invoice_qr_picture import qr_only, to_png
from test_aba_invoice_qr import rent_invoice
from test_invoice_qr_api import PROPERTY, actor, sticker

INVOICE = uuid4()
READ_ALL = ("invoices.read", "customers.read", "leases.read")
PICTURE = to_png(sticker("PNG"), "image/png")
BUILDING = {"name": "Building B", "address": "Street 2"}


class FakeDocumentFlow:
    def __init__(self, invoice: dict[str, Any] | None = None, picture: bytes | None = PICTURE):
        self.invoice = rent_invoice() if invoice is None else invoice
        self.picture = picture
        self.down = False

    def source(self, invoice_id: UUID) -> dict[str, Any] | None:
        if self.down:
            raise InvoiceDocumentUnavailable
        if invoice_id != INVOICE:
            return None
        return {
            "invoice_id": str(INVOICE),
            "property_id": str(PROPERTY),
            "invoice": self.invoice,
            "customer_name": "Sok Dara",
            "customer_phone": "012 888 999",
            "unit": "Unit 306",
            "building": BUILDING,
        }

    def invoice_qr(self, property_id: UUID) -> bytes | None:
        assert property_id == PROPERTY
        return self.picture


def client(flow: FakeDocumentFlow, *capabilities: str, pdfs: list[str] | None = None) -> TestClient:
    def make_pdf(page: str) -> bytes:
        if pdfs is not None:
            pdfs.append(page)
        return b"%PDF-1.7 made"

    return TestClient(
        create_app(
            actor_resolver=lambda _: actor(*capabilities) if capabilities else None,
            invoice_document_flow=flow,
            invoice_document_pdf=make_pdf,
        )
    )


def page_path(invoice_id: UUID = INVOICE) -> str:
    return f"/api/v1/invoices/{invoice_id}/document"


def test_the_screen_shows_the_page_the_tenant_bot_sends() -> None:
    answer = client(FakeDocumentFlow(), *READ_ALL).get(page_path())
    assert answer.status_code == 200
    assert answer.headers["content-type"] == "text/html; charset=utf-8"
    assert answer.headers["cache-control"] == "private, no-store"
    policy = answer.headers["content-security-policy"]
    assert "default-src 'none'" in policy and "script" not in policy
    assert "frame-ancestors 'self'" in policy
    # The same page as the Tenant bot's PDF, with the fonts and the logo from this server.
    assert answer.text == invoice_html(
        rent_invoice(),
        customer_name="Sok Dara",
        customer_phone="012 888 999",
        unit="Unit 306",
        qr=GeneralQr(qr_only(PICTURE)),
        building=BUILDING,
        asset_base=ASSET_BASE,
    )


def test_a_draft_and_a_void_invoice_show_their_stamps() -> None:
    draft = client(FakeDocumentFlow(rent_invoice(status="DRAFT")), *READ_ALL).get(page_path())
    assert draft.status_code == 200 and "DRAFT · " in draft.text
    void = client(FakeDocumentFlow(rent_invoice(status="VOID")), *READ_ALL).get(page_path())
    assert void.status_code == 200 and "VOID · " in void.text
    assert 'class="pay' not in draft.text + void.text


def test_with_no_invoice_qr_saved_the_page_asks_to_pay_at_the_office() -> None:
    answer = client(FakeDocumentFlow(picture=None), *READ_ALL).get(page_path())
    assert '<section class="pay office">' in answer.text
    assert "data:image/png" not in answer.text


@pytest.mark.parametrize(
    ("capabilities", "name", "phone", "unit"),
    [
        (("invoices.read",), False, False, False),
        (("invoices.read", "leases.read"), True, False, True),
        (("invoices.read", "customers.read"), True, True, False),
        (READ_ALL, True, True, True),
    ],
)
def test_the_name_phone_and_unit_show_only_with_the_rights_the_app_needed(
    capabilities: tuple[str, ...], name: bool, phone: bool, unit: bool
) -> None:
    text = client(FakeDocumentFlow(), *capabilities).get(page_path()).text
    assert ("Sok Dara" in text) is name
    assert ("012 888 999" in text) is phone
    assert ("Unit 306" in text) is unit
    assert ("Building B" in text) is unit


def test_an_invoice_the_person_may_not_read_is_not_found() -> None:
    flow = FakeDocumentFlow()
    assert client(flow, "customers.read").get(page_path()).status_code == 404
    assert client(flow, *READ_ALL).get(page_path(uuid4())).status_code == 404
    assert client(flow).get(page_path()).status_code == 401
    assert client(flow, *READ_ALL).get(page_path() + "?part=x").status_code == 400
    assert client(flow, "customers.read").get(page_path() + ".pdf").status_code == 404
    flow.down = True
    assert client(flow, *READ_ALL).get(page_path()).status_code == 503
    assert client(flow, *READ_ALL).get(page_path() + ".pdf").status_code == 503


def test_print_invoice_gets_the_pdf_of_the_same_page() -> None:
    made: list[str] = []
    answer = client(FakeDocumentFlow(), *READ_ALL, pdfs=made).get(page_path() + ".pdf")
    assert answer.status_code == 200
    assert answer.headers["content-type"] == "application/pdf"
    assert answer.headers["content-disposition"] == 'inline; filename="INV260015.pdf"'
    assert answer.headers["cache-control"] == "private, no-store"
    assert answer.content == b"%PDF-1.7 made"
    # The PDF maker reads the fonts and the logo from this package's folder.
    assert made == [
        invoice_html(
            rent_invoice(),
            customer_name="Sok Dara",
            customer_phone="012 888 999",
            unit="Unit 306",
            qr=GeneralQr(qr_only(PICTURE)),
            building=BUILDING,
        )
    ]
    draft = client(FakeDocumentFlow(rent_invoice(status="DRAFT")), *READ_ALL).get(
        page_path() + ".pdf"
    )
    assert draft.headers["content-disposition"] == 'inline; filename="invoice-draft.pdf"'


def test_the_fonts_and_the_logo_are_served_to_people_signed_in_only() -> None:
    flow = FakeDocumentFlow()
    signed_in = client(flow, "invoices.read")
    font = signed_in.get(f"{ASSET_BASE}/Montserrat-Variable.ttf")
    assert font.status_code == 200 and font.headers["content-type"] == "font/ttf"
    logo = signed_in.get(f"{ASSET_BASE}/CHETANA_Logo_Horizontal_FullColor.svg")
    assert logo.status_code == 200 and logo.headers["content-type"] == "image/svg+xml"
    assert logo.headers["x-content-type-options"] == "nosniff"
    for name in ("invoice.css", "OFL-montserrat.txt", "..%2Finvoice_pdf.py", "nothing.ttf"):
        assert signed_in.get(f"{ASSET_BASE}/{name}").status_code == 404
    assert client(flow).get(f"{ASSET_BASE}/Montserrat-Variable.ttf").status_code == 401
