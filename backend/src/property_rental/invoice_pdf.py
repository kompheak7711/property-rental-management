"""The Invoice as an A4 PDF (ABA QR plan, owner 11 Nov 2026): the owner-approved Invoice sample of
the Brand kit (05_Templates/invoice-template.html, approved 12 and 17 Oct 2026), made on the
office computer so the Tenant bot can send it.

The page is the template's own markup and styles; only the sample label is left out. The QR box
holds the business's own ABA QR code from Settings (DL-270, owner 23 Nov 2026) with the
template's words "enter the amount and write the Invoice number"; with no QR saved it has no
picture and asks the tenant to pay at the office, as the app's printed Invoice does (DL-295).
Before DL-270 it held the PayWay QR of this Invoice, with the amount already inside, and said
"scan" instead; since DL-295 no PayWay Invoice QR is made (that code goes in plan item C1).
U9 (DL-302): the same page is the Invoice on the Invoices screen (``for_sending`` False), which
also shows a Draft or Void Invoice with its stamp and a paid Invoice without a pay box; the app
has no Invoice page of its own any more.
WeasyPrint draws the page because it joins
Khmer letters (reportlab does not). Nothing here reads the database: the caller passes the
Invoice resource (``app.invoice_resource_snapshot``) and the Customer, Unit and QR.
"""

from __future__ import annotations

import base64
import html
from collections.abc import Mapping, Sequence
from dataclasses import dataclass
from datetime import date
from pathlib import Path
from typing import Any, Final

ASSETS: Final = Path(__file__).with_name("invoice_pdf_assets")
TIMES: Final = "\u00d7"  # the template's multiplication sign
MINUS: Final = "\u2212"  # the template's minus sign before "Paid so far"

# The template's styles (invoice-template.html), with the font files of this package. The grey
# page around the sheet and the "SAMPLE" label are for the sample file only.
STYLE: Final = (ASSETS / "invoice.css").read_text(encoding="utf-8")

# Khmer before each line, by what the line bills (frontend InvoiceDocument.tsx, same words).
KHMER_CATEGORY: Final = {
    "RENT": "ថ្លៃឈ្នួល",
    "SERVICE_CHARGES": "ថ្លៃសេវា",
    "MISCELLANEOUS_CHARGES": "ថ្លៃផ្សេងៗ",
    "DAMAGE_CHARGES": "ថ្លៃខូចខាត",
}


class InvoicePdfError(ValueError):
    """The Invoice cannot be made into a PDF to send (a draft, a void, or nothing to pay)."""


@dataclass(frozen=True)
class GeneralQr:
    """DL-270: the business's own ABA QR code from Settings (a PNG). It has no amount and no
    end date, so the page asks the tenant to enter the amount and the Invoice number."""

    png: bytes


@dataclass(frozen=True)
class InvoiceQr:
    """The PayWay QR of this Invoice: its picture (PNG), the amount inside it and its last day."""

    png: bytes
    amount_cents: int
    valid_until: date


def usd(cents: int) -> str:
    """$1,234.50, the way the template writes dollars."""
    sign = "-" if cents < 0 else ""
    whole, part = divmod(abs(cents), 100)
    return f"{sign}${whole:,}.{part:02d}"


def day_text(value: str | date | None) -> str:
    """dd/mm/yyyy (owner 12 Oct 2026)."""
    if value is None or value == "":
        return "—"
    day = value if isinstance(value, date) else date.fromisoformat(str(value)[:10])
    return day.strftime("%d/%m/%Y")


def _cents(value: Any) -> int:
    """A money object of the resource ({"amount": "12.50"} or {"minor_units": 1250}) in cents."""
    if isinstance(value, Mapping):
        minor = value.get("minor_units")
        if isinstance(minor, int) and not isinstance(minor, bool):
            return minor
        if isinstance(minor, str) and minor.lstrip("-").isdigit():
            return int(minor)
        value = value.get("amount")
    if isinstance(value, bool) or value is None:
        return 0
    if isinstance(value, int):
        return value
    text = str(value).strip()
    negative = text.startswith("-")
    whole, _, part = text.lstrip("-").partition(".")
    cents = int(whole or "0") * 100 + int((part + "00")[:2])
    return -cents if negative else cents


def _text(value: Any) -> str | None:
    return value if isinstance(value, str) and value.strip() != "" else None


def _number(value: Any) -> str | None:
    if isinstance(value, bool):
        return None
    if isinstance(value, int | float):
        return str(value)
    return value.strip() if isinstance(value, str) and value.strip() != "" else None


def _period(value: Any) -> str | None:
    if not isinstance(value, Mapping):
        return None
    start, end = _text(value.get("start")), _text(value.get("end"))
    return None if start is None or end is None else f"{day_text(start)} - {day_text(end)}"


def _khmer(line: Mapping[str, Any], short_stay: Any, invoice_type: Any = None) -> str:
    if short_stay == "SHORT_STAY":
        return "ថ្លៃស្នាក់នៅ"
    if short_stay == "SHORT_STAY_DAMAGE":
        return "ថ្លៃខូចខាត"
    # DL-221: an Invoice from a Quotation sells Products.
    if invoice_type == "PRODUCTS":
        return "ផលិតផល"
    # L1 (DL-233): the late-payment charge is an Invoice of the type Late-payment.
    if invoice_type == "LATE_PAYMENT":
        return "ថ្លៃពិន័យបង់យឺត"
    evidence = line.get("calculation_evidence") or {}
    if line.get("category") == "UTILITIES":
        kind = evidence.get("utility_type")
        return {"WATER": "ថ្លៃទឹក", "ELECTRICITY": "ថ្លៃភ្លើង"}.get(str(kind), "ថ្លៃទឹកភ្លើង")
    return KHMER_CATEGORY.get(str(line.get("category")), "ថ្លៃផ្សេងៗ")


def _detail(line: Mapping[str, Any]) -> str | None:
    evidence = line.get("calculation_evidence") or {}
    if line.get("category") == "UTILITIES":
        quantity, rate = (
            _number(evidence.get("consumption_quantity")),
            _number(evidence.get("rate_usd_per_unit")),
        )
        if quantity is None or rate is None:
            return None
        unit = "m³" if evidence.get("utility_type") == "WATER" else "kWh"
        try:
            quantity = f"{float(quantity):,.10g}"
        except ValueError:
            return None
        return f"{quantity} {unit} {TIMES} ${rate}"
    if line.get("category") == "MISCELLANEOUS_CHARGES":
        quantity, price = evidence.get("quantity"), evidence.get("unit_price_usd_cents")
        if isinstance(quantity, int) and isinstance(price, int):
            if not isinstance(quantity, bool) and not isinstance(price, bool):
                return f"{quantity:,} {TIMES} {usd(price)}"
    return None


def _initial_rent(lines: Sequence[Mapping[str, Any]]) -> bool:
    return any(
        line.get("category") == "RENT"
        and (line.get("calculation_evidence") or {}).get("billing_kind") == "INITIAL"
        for line in lines
    )


def _label(kh: str, en: str) -> str:
    return f'<span class="lbl"><span class="kh">{kh}</span><span class="en">{en}</span></span>'


def amount_to_pay(invoice: Mapping[str, Any]) -> int:
    """What is still to pay on an issued Invoice, in cents (0 for drafts and voids)."""
    if invoice.get("status") in ("DRAFT", "VOID"):
        return 0
    return max(0, _cents(invoice.get("outstanding_balance")))


def invoice_html(
    invoice: Mapping[str, Any],
    *,
    customer_name: str | None,
    customer_phone: str | None,
    unit: str | None,
    qr: InvoiceQr | GeneralQr | None,
    building: Mapping[str, Any] | None = None,
    for_sending: bool = True,
    asset_base: str | None = None,
) -> str:
    """The page as HTML: the approved template filled with this Invoice. ``qr`` is None when no
    Invoice QR is saved in Settings (U0, owner 30 Nov 2026): the pay box then has no picture and
    asks the tenant to pay at the office.

    ``for_sending`` (the Tenant bot's PDF) takes only an issued Invoice with something to pay.
    Without it (the Invoices screen, U9) a Draft has its stamp and no number or Invoice date yet,
    a Void Invoice has its stamp and nothing to pay, and neither, nor a paid Invoice, has a pay
    box. For an Invoice to pay both pages are the same. ``asset_base`` is the address of the
    fonts and the logo (this package's folder when not given)."""
    status = invoice.get("status")
    draft, void = status == "DRAFT", status == "VOID"
    # What is still to pay: nothing on a Void Invoice (amount_to_pay for an issued one).
    owed = 0 if void else max(0, _cents(invoice.get("outstanding_balance")))
    if for_sending:
        if draft or void:
            raise InvoicePdfError("invoice_not_issued")
        if owed <= 0:
            raise InvoicePdfError("invoice_nothing_to_pay")
        if isinstance(qr, InvoiceQr) and qr.amount_cents != owed:
            raise InvoicePdfError("qr_amount_not_balance")
    e = html.escape
    number = "—" if draft else e(str(invoice.get("invoice_number") or "—"))
    lines = sorted(invoice.get("lines") or [], key=lambda line: int(line.get("sequence") or 0))
    period = _period(invoice.get("billing_period")) or next(
        (found for found in (_period(line.get("period")) for line in lines) if found), None
    )
    total = _cents(invoice.get("adjusted_total"))
    # "Paid so far" as the Invoice page shows it (invoicesData paidOf).
    paid = max(0, min(total, _cents(invoice.get("active_application_total"))))
    rows = []
    for line in lines:
        detail = _detail(line)
        rows.append(
            '<tr><td><div class="cat"><span class="kh">'
            f"{_khmer(line, invoice.get('short_stay'), invoice.get('invoice_type'))}</span>"
            f"{e(str(line.get('description') or ''))}"
            "</div>"
            + (f'<div class="det">{e(detail)}</div>' if detail else "")
            + f'</td><td class="r">{usd(_cents(line.get("adjusted_amount")))}</td></tr>'
        )
    paid_row = (
        f'<div class="row">{_label("បានបង់រួច", "Paid so far")}'
        f'<span class="n">{MINUS} {usd(paid)}</span></div>'
        if paid > 0
        else ""
    )
    # The approved late-payment note: recurring Rent only, never the Initial Rent (BR-RENT-009).
    note = (
        '<p class="note"><span class="kh">ប្រសិនបើមិនបង់ទាន់ថ្ងៃកំណត់ អាចមានការគិតថ្លៃបង់យឺត ១០% '
        "នៃសមតុល្យមិនទាន់បង់។</span>If this Invoice is not paid by the Due Date, a late-payment "
        "charge of 10% of the unpaid balance may be added.</p>"
        if invoice.get("category") == "RENT" and not _initial_rent(lines)
        else ""
    )
    amount = usd(owed)
    if draft or void or owed <= 0:
        pay_box = ""
    elif qr is None:
        pay_box = f'<section class="pay office"><div><p>{_office_words()}</p></div></section>'
    else:
        qr_src = "data:image/png;base64," + base64.b64encode(qr.png).decode("ascii")
        pay_words = (
            _scan_words(amount, number, day_text(qr.valid_until))
            if isinstance(qr, InvoiceQr)
            else _enter_words(amount, number)
        )
        pay_box = (
            f'<section class="pay"><img src="{qr_src}" alt="ABA KHQR code for {number}">'
            f"<div><p>{pay_words}</p></div></section>"
        )
    phone = f"<small>Phone {e(customer_phone)}</small>" if customer_phone else ""
    period_html = f"<small>{e(period)}</small>" if period else ""
    # A Unit number may be kept as "U203" or as "Unit 203": the page says "Unit" once.
    unit_name = unit.strip().removeprefix("Unit ").strip() if unit else ""
    unit_html = f"Unit {e(unit_name)}" if unit_name else ""
    base = asset_base if asset_base is not None else ASSETS.as_uri()
    style = STYLE.replace("FONT_DIR", base)
    building_html = building_lines(building)
    stamp = (
        '<div aria-hidden="true" class="stamp">DRAFT · <span class="kh">សេចក្តីព្រាង</span></div>'
        if draft
        else '<div aria-hidden="true" class="stamp">VOID · <span class="kh">មោឃៈ</span></div>'
        if void
        else ""
    )
    return (
        '<!doctype html><html lang="en"><head><meta charset="utf-8">'
        f"<title>{number}</title><style>{style}</style></head><body>"
        f'<article class="doc a4" lang="en">{stamp}'
        '<div class="top"><div><img class="logo" src="'
        f'{base}/CHETANA_Logo_Horizontal_FullColor.svg" alt="CHETANA">'
        f'<div class="biz"><b>CHETANA Residence</b>{building_html}</div></div>'
        '<div class="title"><span class="kh">វិក្កយបត្រ</span><span class="en">Invoice</span>'
        '<table class="meta">'
        f'<tr><td>{_label("លេខវិក្កយបត្រ", "Invoice No.")}</td><td class="dd">{number}</td></tr>'
        f"<tr><td>{_label('កាលបរិច្ឆេទ', 'Invoice date')}</td>"
        f'<td class="dd">{"—" if draft else day_text(invoice.get("invoice_date"))}</td></tr>'
        f"<tr><td>{_label('ថ្ងៃកំណត់បង់', 'Due date')}</td>"
        f'<td class="dd">{day_text(invoice.get("due_date"))}</td></tr>'
        "</table></div></div><hr>"
        f'<div class="parties"><div><div class="v">{e(customer_name or "—")}{phone}</div></div>'
        f'<div><div class="v">{unit_html}{period_html}</div></div></div>'
        f"<table><thead><tr><th>{_label('ការពិពណ៌នា', 'Description')}</th>"
        f'<th class="r">{_label("ចំនួនទឹកប្រាក់", "Amount (USD)")}</th></tr></thead>'
        f"<tbody>{''.join(rows)}</tbody></table>"
        f'<div class="sum"><div class="row">{_label("សរុប", "Total")}'
        f'<span class="n">{usd(total)}</span>'
        f"</div>{paid_row}"
        f'<div class="due">{_label("សមតុល្យត្រូវបង់", "Balance due")}<span class="n">{amount}</span>'
        f"</div></div>{note}"
        '<div class="push"></div>'
        f"{pay_box}"
        f'<div class="foot"><span>{number} · Page 1 of 1</span>'
        '<span class="tag">Live with intention.</span></div>'
        "</article></body></html>"
    )


def _scan_words(amount: str, number: str, until: str) -> str:
    """The words beside a PayWay QR of this Invoice (DL-180): the amount is in the code."""
    # The Khmer of the scan words waits for the native check like the other new texts.
    return (
        f'<span class="kh">សូមស្កេនឃ្យូអកូដនេះដើម្បីបង់ប្រាក់។ ទឹកប្រាក់ <b>{amount}</b> '
        f'សម្រាប់ <span class="ref">{number}</span> មាននៅក្នុងឃ្យូអកូដរួចហើយ។</span>'
        f"Scan this QR code to pay. The amount <b>{amount}</b> for "
        f'<span class="ref">{number}</span> '
        "is already in the QR code."
        f'<span class="until"><span class="kh">ឃ្យូអកូដនេះប្រើបានដល់ថ្ងៃ {until}</span>'
        f"This QR code works until {until}.</span>"
    )


def _enter_words(amount: str, number: str) -> str:
    """The words beside the business's own QR (DL-270): the owner-approved words of the Invoice
    template (12 Oct 2026), the same as the app's printed Invoice."""
    return (
        '<span class="kh">សូមបង់ប្រាក់តាមរយៈ ឃ្យូអកូដ នៅលើវិក្កយបត្រ។ បញ្ចូលទឹកប្រាក់ '
        f'<b>{amount}</b> និងសរសេរលេខ <span class="ref">{number}</span> '
        "នៅក្នុងកំណត់សម្គាល់។</span>"
        f"Pay via QR Code on invoice. Enter <b>{amount}</b> and write "
        f'<span class="ref">{number}</span> in the payment note.'
    )


def _office_words() -> str:
    """U0 (owner 30 Nov 2026): the words of the pay box when no Invoice QR is saved in Settings,
    the Tenant bot's words for the same case (tenant.helper_pay_office), the same as the app's
    printed Invoice."""
    return '<span class="kh">សូមបង់ប្រាក់នៅការិយាល័យ។</span>Please pay at the office.'


def building_lines(building: Mapping[str, Any] | None) -> str:
    """DL-250 step 5: under the business name, the name and address of the Unit's building (only
    sent when the business has two or more buildings), with its Khmer name between them, as the
    app's printed Invoice showed it (U9, DL-303)."""
    if not building:
        return ""
    name = _text(building.get("name"))
    name_km = _text(building.get("name_km"))
    address = _text(building.get("address"))
    return (
        (f'<span class="bld">{html.escape(name)}</span>' if name else "")
        + (f'<span class="bld kh" lang="km">{html.escape(name_km)}</span>' if name_km else "")
        + (f'<span class="bld">{html.escape(address)}</span>' if address else "")
    )


def invoice_pdf(
    invoice: Mapping[str, Any],
    *,
    customer_name: str | None,
    customer_phone: str | None,
    unit: str | None,
    qr: InvoiceQr | GeneralQr | None,
    building: Mapping[str, Any] | None = None,
) -> bytes:
    """The A4 PDF of the Invoice (one page)."""
    return page_pdf(
        invoice_html(
            invoice,
            customer_name=customer_name,
            customer_phone=customer_phone,
            unit=unit,
            qr=qr,
            building=building,
        )
    )


def page_pdf(page: str) -> bytes:
    """A page of ``invoice_html`` (its fonts and logo in this package's folder) as a PDF."""
    # Imported here: it loads Pango, which only the PDF maker needs.
    from weasyprint import HTML  # type: ignore[import-untyped]

    document = HTML(string=page, base_url=ASSETS.as_uri()).write_pdf()
    if not isinstance(document, bytes):  # pragma: no cover - write_pdf without a target
        raise InvoicePdfError("pdf_not_made")
    return document
