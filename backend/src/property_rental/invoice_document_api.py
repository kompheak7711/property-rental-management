"""The Invoice page for the Invoices screen (U9, DL-302; owner 29 Nov and 2 Dec 2026).

There is one Invoice page: the owner's approved template filled by ``invoice_pdf.invoice_html``.
The Tenant bot sends it as a PDF; the Invoices screen shows the same page in a frame where no
script runs, and Print Invoice opens its PDF. The page reads its Customer, Unit and building from
``app.invoice_document_source``, the same source as the Tenant bot's PDF, and the Invoice QR
saved in Settings (only the QR code cut out of it, DL-271).

The page shows the Customer's name and the Unit only to people with Lease or Customer read
rights, and the phone only with Customer read rights, as the app's own printed Invoice did.
"""

from __future__ import annotations

from collections.abc import Callable
from pathlib import Path
from typing import Any, Final, Protocol
from uuid import UUID

import psycopg
from fastapi import APIRouter, HTTPException, Request, Response, status
from fastapi.responses import FileResponse, HTMLResponse

from property_rental.customer_api import CUSTOMER_READ_CAPABILITY
from property_rental.identity import (
    ActorResolver,
    AuthenticatedActor,
    AuthorizationRequirement,
    is_authorized,
)
from property_rental.invoice import INVOICE_READ_CAPABILITY
from property_rental.invoice_pdf import ASSETS, GeneralQr, invoice_html
from property_rental.invoice_qr_picture import qr_only
from property_rental.lease_api import LEASE_READ_CAPABILITY

# Where the page's fonts and logo are served (the PDF maker reads them from ASSETS instead).
ASSET_BASE: Final = "/api/v1/invoice-document/assets"
ASSET_TYPES: Final = {
    "Montserrat-Variable.ttf": "font/ttf",
    "Siemreap-Khmer-Regular.ttf": "font/ttf",
    "SpectralSC-Medium.ttf": "font/ttf",
    "CHETANA_Logo_Horizontal_FullColor.svg": "image/svg+xml",
}
# The page runs no script and loads nothing but its own fonts and logo; only the app may frame it.
PAGE_POLICY: Final = (
    "default-src 'none'; style-src 'unsafe-inline'; font-src 'self'; img-src 'self' data:; "
    "base-uri 'none'; form-action 'none'; frame-ancestors 'self'"
)
NO_STORE: Final = "private, no-store"

# A page of invoice_html made into a PDF (invoice_pdf.page_pdf); tests replace it.
PagePdf = Callable[[str], bytes]


class InvoiceDocumentUnavailable(Exception):
    """The database could not be read."""


class InvoiceDocumentFlow(Protocol):
    def source(self, invoice_id: UUID) -> dict[str, Any] | None:
        """The Invoice with its Customer, Unit and building, or None for an unknown Invoice."""
        ...

    def invoice_qr(self, property_id: UUID) -> bytes | None:
        """The Invoice QR saved in Settings (the whole picture), or None."""
        ...


class PostgresInvoiceDocumentFlow:
    def __init__(self, database_url: str) -> None:
        self._url = database_url

    def __repr__(self) -> str:
        return "PostgresInvoiceDocumentFlow()"

    def _one(self, query: str, value: UUID) -> Any:
        try:
            with psycopg.connect(self._url, autocommit=True) as connection:
                row = connection.execute(query, (value,)).fetchone()
        except psycopg.Error as error:
            raise InvoiceDocumentUnavailable from error
        return None if row is None else row[0]

    def source(self, invoice_id: UUID) -> dict[str, Any] | None:
        found = self._one("SELECT app.invoice_document_source(%s)", invoice_id)
        return found if isinstance(found, dict) else None

    def invoice_qr(self, property_id: UUID) -> bytes | None:
        found = self._one("SELECT app.invoice_qr_picture(%s)", property_id)
        return None if found is None else bytes(found)


class UnavailableInvoiceDocumentFlow:
    def __repr__(self) -> str:
        return "UnavailableInvoiceDocumentFlow()"

    def source(self, invoice_id: UUID) -> dict[str, Any] | None:
        raise InvoiceDocumentUnavailable

    def invoice_qr(self, property_id: UUID) -> bytes | None:
        raise InvoiceDocumentUnavailable


def _may(actor: AuthenticatedActor, property_id: UUID, capability: str) -> bool:
    return is_authorized(
        actor, AuthorizationRequirement(capability=capability, property_id=str(property_id))
    )


def create_invoice_document_router(
    actor_resolver: ActorResolver, flow: InvoiceDocumentFlow, make_pdf: PagePdf
) -> APIRouter:
    router = APIRouter(prefix="/api/v1", tags=["invoices"])

    def signed_in(request: Request) -> AuthenticatedActor:
        actor = actor_resolver(request)
        if actor is None:
            raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED)
        return actor

    def page(invoice_id: UUID, request: Request, *, asset_base: str | None) -> tuple[str, str]:
        """The filled page and its file name; 404 for an Invoice the person may not read."""
        if request.query_params:
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST)
        actor = signed_in(request)
        try:
            source = flow.source(invoice_id)
            property_id = None if source is None else UUID(str(source["property_id"]))
            if property_id is None or not _may(actor, property_id, INVOICE_READ_CAPABILITY):
                raise HTTPException(status_code=status.HTTP_404_NOT_FOUND)
            picture = flow.invoice_qr(property_id)
        except InvoiceDocumentUnavailable as error:
            raise HTTPException(status_code=status.HTTP_503_SERVICE_UNAVAILABLE) from error
        assert source is not None
        customers = _may(actor, property_id, CUSTOMER_READ_CAPABILITY)
        leases = _may(actor, property_id, LEASE_READ_CAPABILITY)
        invoice = source["invoice"]
        filled = invoice_html(
            invoice,
            customer_name=source.get("customer_name") if customers or leases else None,
            customer_phone=source.get("customer_phone") if customers else None,
            unit=source.get("unit") if leases else None,
            qr=None if picture is None else GeneralQr(qr_only(picture)),
            building=source.get("building") if leases else None,
            for_sending=False,
            asset_base=asset_base,
        )
        number = invoice.get("invoice_number")
        named = invoice.get("status") != "DRAFT" and isinstance(number, str) and number.isalnum()
        return filled, f"{number}.pdf" if named else "invoice-draft.pdf"

    @router.get("/invoices/{invoice_id}/document", response_class=HTMLResponse)
    def invoice_document(invoice_id: UUID, request: Request) -> HTMLResponse:
        """The Invoice page, for the Invoices screen's frame."""
        filled, _ = page(invoice_id, request, asset_base=ASSET_BASE)
        return HTMLResponse(
            filled,
            headers={
                "Content-Security-Policy": PAGE_POLICY,
                "Cache-Control": NO_STORE,
                "X-Content-Type-Options": "nosniff",
            },
        )

    @router.get("/invoices/{invoice_id}/document.pdf")
    def invoice_document_pdf(invoice_id: UUID, request: Request) -> Response:
        """The same page as a PDF, for Print Invoice."""
        filled, file_name = page(invoice_id, request, asset_base=None)
        return Response(
            make_pdf(filled),
            media_type="application/pdf",
            headers={
                "Content-Disposition": f'inline; filename="{file_name}"',
                "Cache-Control": NO_STORE,
                "X-Content-Type-Options": "nosniff",
            },
        )

    @router.get("/invoice-document/assets/{name}")
    def invoice_document_asset(name: str, request: Request) -> FileResponse:
        """The page's fonts and logo, to people signed in."""
        signed_in(request)
        media_type = ASSET_TYPES.get(name)
        if media_type is None:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND)
        return FileResponse(
            Path(ASSETS) / name,
            media_type=media_type,
            headers={
                "Cache-Control": "private, max-age=86400",
                "X-Content-Type-Options": "nosniff",
            },
        )

    return router
