"""The business's own ABA QR code for every Invoice in Settings (DL-270, owner 23 Nov 2026).

``/properties/{id}/invoice-qr``: when and by whom the QR in use was uploaded (``data`` is null
when none is saved). ``/properties/{id}/invoice-qr/picture``: GET the PNG (``?part=qr``: only the
QR code cut out of it, as every Invoice prints it, DL-271); PUT a JPG, PNG or PDF file as the
request body (its Content-Type) to upload a new QR; DELETE to remove it.
Reading needs ``property.read`` (every printed Invoice shows the QR); changing it is Settings
(``settings.manage``) from the browser with the CSRF token. The database keeps every upload and
removal (append-only, ``app.save_invoice_qr_picture``).
"""

from __future__ import annotations

from typing import Any, Literal, Protocol
from uuid import UUID, uuid4

import psycopg
from fastapi import APIRouter, HTTPException, Request, Response, status

from property_rental.access_control import PROPERTY_READ_CAPABILITY, SETTINGS_MANAGE_CAPABILITY
from property_rental.api_refusals import Refusal, RefusedRequest
from property_rental.browser_security import require_browser_mutation
from property_rental.identity import (
    ActorResolver,
    AuthenticatedActor,
    AuthorizationRequirement,
    is_authorized,
)
from property_rental.invoice_qr_picture import InvoiceQrPictureError, qr_only, to_png
from property_rental.settings import Settings

FILE_PROBLEMS = {
    "file_type_not_allowed": "Use a JPG, PNG or PDF file",
    "file_empty": "The file is empty",
    "file_too_large": "The file is larger than 10 MB",
    "file_not_its_type": "The file is not the type its name says",
    "file_unreadable": "The file cannot be read",
    "pdf_no_page": "The PDF has no page",
    "picture_blank": "The picture is empty",
    "picture_too_small": "The picture is too small for a QR code",
    "picture_too_large": "The picture is too large",
    "qr_not_found": "No QR code can be read in the file",
}


class InvoiceQrUnavailable(RuntimeError):
    """The database cannot be reached."""


class InvoiceQrForbidden(PermissionError):
    """The database refused the change (not a Settings person)."""


class InvoiceQrInvalid(ValueError):
    """The database refused the picture."""


class InvoiceQrFlow(Protocol):
    def details(self, property_id: UUID) -> dict[str, Any] | None:
        """When and by whom the QR in use was uploaded, or None."""
        ...

    def picture(self, property_id: UUID) -> bytes | None:
        """The PNG of the QR in use, or None."""
        ...

    def save(
        self,
        property_id: UUID,
        *,
        actor_id: str,
        picture: bytes | None,
        source_type: str | None,
    ) -> dict[str, Any] | None:
        """Save an upload (a PNG) or a removal (None); answers the details now in use."""
        ...


class UnavailableInvoiceQrFlow:
    def details(self, property_id: UUID) -> dict[str, Any] | None:
        raise InvoiceQrUnavailable

    def picture(self, property_id: UUID) -> bytes | None:
        raise InvoiceQrUnavailable

    def save(
        self,
        property_id: UUID,
        *,
        actor_id: str,
        picture: bytes | None,
        source_type: str | None,
    ) -> dict[str, Any] | None:
        raise InvoiceQrUnavailable


class PostgresInvoiceQrFlow:
    def __init__(self, database_url: str) -> None:
        self._url = database_url

    def __repr__(self) -> str:
        return "PostgresInvoiceQrFlow()"

    def _one(self, query: str, *values: object) -> Any:
        try:
            with psycopg.connect(self._url, autocommit=True) as connection:
                row = connection.execute(query, values).fetchone()
        except psycopg.errors.InsufficientPrivilege as error:
            raise InvoiceQrForbidden from error
        except psycopg.errors.InvalidParameterValue as error:
            raise InvoiceQrInvalid from error
        except psycopg.Error as error:
            raise InvoiceQrUnavailable from error
        return None if row is None else row[0]

    def details(self, property_id: UUID) -> dict[str, Any] | None:
        found = self._one("SELECT app.invoice_qr_picture_details(%s)", property_id)
        return found if isinstance(found, dict) else None

    def picture(self, property_id: UUID) -> bytes | None:
        found = self._one("SELECT app.invoice_qr_picture(%s)", property_id)
        return bytes(found) if found is not None else None

    def save(
        self,
        property_id: UUID,
        *,
        actor_id: str,
        picture: bytes | None,
        source_type: str | None,
    ) -> dict[str, Any] | None:
        try:
            actor = UUID(actor_id)
        except ValueError as error:
            raise InvoiceQrForbidden from error
        found = self._one(
            "SELECT app.save_invoice_qr_picture(%s, %s, %s, %s, %s, %s)",
            property_id,
            actor,
            uuid4(),
            picture,
            source_type,
            SETTINGS_MANAGE_CAPABILITY,
        )
        return found if isinstance(found, dict) else None


def _actor(request: Request, resolver: ActorResolver) -> AuthenticatedActor:
    actor = resolver(request)
    if actor is None:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED)
    return actor


def _require(actor: AuthenticatedActor, property_id: UUID, capability: str) -> None:
    if not is_authorized(
        actor, AuthorizationRequirement(capability=capability, property_id=str(property_id))
    ):
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN)


def _http(error: Exception) -> HTTPException:
    if isinstance(error, InvoiceQrForbidden):
        return HTTPException(status_code=status.HTTP_403_FORBIDDEN)
    if isinstance(error, InvoiceQrInvalid):
        return HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT, detail="The picture is invalid"
        )
    return HTTPException(status_code=status.HTTP_503_SERVICE_UNAVAILABLE)


def _details(found: dict[str, Any] | None) -> dict[str, Any] | None:
    if found is None:
        return None
    return {
        "id": str(found["id"]),
        "source_type": found["source_type"],
        "bytes": int(found["bytes"]),
        "saved_at": str(found["saved_at"]),
        "saved_by_name": found.get("saved_by_name"),
    }


REFUSED = (InvoiceQrUnavailable, InvoiceQrForbidden, InvoiceQrInvalid)


def create_invoice_qr_router(
    actor_resolver: ActorResolver, flow: InvoiceQrFlow, settings: Settings
) -> APIRouter:
    router = APIRouter(prefix="/properties", tags=["properties"])

    def body(request: Request, found: dict[str, Any] | None) -> dict[str, object]:
        return {"data": _details(found), "meta": {"request_id": request.state.request_id}}

    @router.get("/{property_id}/invoice-qr")
    def invoice_qr(property_id: UUID, request: Request) -> dict[str, object]:
        _require(_actor(request, actor_resolver), property_id, PROPERTY_READ_CAPABILITY)
        try:
            return body(request, flow.details(property_id))
        except REFUSED as error:
            raise _http(error) from error

    @router.get("/{property_id}/invoice-qr/picture")
    def invoice_qr_picture(
        property_id: UUID, request: Request, part: Literal["full", "qr"] = "full"
    ) -> Response:
        _require(_actor(request, actor_resolver), property_id, PROPERTY_READ_CAPABILITY)
        try:
            picture = flow.picture(property_id)
        except REFUSED as error:
            raise _http(error) from error
        if picture is None:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND)
        return Response(
            content=qr_only(picture) if part == "qr" else picture,
            media_type="image/png",
            headers={"Cache-Control": "private, no-cache", "X-Content-Type-Options": "nosniff"},
        )

    @router.put("/{property_id}/invoice-qr/picture")
    async def upload_invoice_qr(property_id: UUID, request: Request) -> dict[str, object]:
        actor = _actor(request, actor_resolver)
        _require(actor, property_id, SETTINGS_MANAGE_CAPABILITY)
        require_browser_mutation(request, settings)
        source_type = (request.headers.get("content-type") or "").split(";")[0].strip().lower()
        content = await request.body()
        try:
            picture = to_png(content, source_type)
        except InvoiceQrPictureError as error:
            code = str(error)
            raise RefusedRequest(
                Refusal(
                    status.HTTP_415_UNSUPPORTED_MEDIA_TYPE
                    if code == "file_type_not_allowed"
                    else status.HTTP_422_UNPROCESSABLE_CONTENT,
                    "INVOICE_QR_" + code.upper(),
                    FILE_PROBLEMS.get(code, "The file is invalid"),
                )
            ) from error
        try:
            found = flow.save(
                property_id, actor_id=actor.actor_id, picture=picture, source_type=source_type
            )
        except REFUSED as error:
            raise _http(error) from error
        return body(request, found)

    @router.delete("/{property_id}/invoice-qr/picture")
    def remove_invoice_qr(property_id: UUID, request: Request) -> dict[str, object]:
        actor = _actor(request, actor_resolver)
        _require(actor, property_id, SETTINGS_MANAGE_CAPABILITY)
        require_browser_mutation(request, settings)
        try:
            flow.save(property_id, actor_id=actor.actor_id, picture=None, source_type=None)
        except REFUSED as error:
            raise _http(error) from error
        return body(request, None)

    return router
