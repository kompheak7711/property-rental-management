"""Accountant AI step 2: the bill photos and Read the bill for the Expense forms (DL-281).

Owner (Accountant AI thread, phases 1 to 5 agreed 24 Nov 2026): on the Expense report, Bring the
bill, Record expense and supplier bill forms the person adds a photo of the bill (a JPG, PNG, WebP
or PDF of up to 15 MB, kept as one JPEG of at most 1600 pixels a side without the camera's
details) and may tap Read the bill. The office job reads it with Claude; the form asks for the
reading every 2 seconds and fills the fields the AI read. The photo goes with the form when it is
sent (step 3) and is never deleted after that.

Routes (signed in; every change also needs the browser mutation checks):

- `GET  /api/v1/properties/{id}/ledger/bill-reading-state`: Read the bill is on, and the month's
  limit is used (`expenses.request` or `expenses.record`).
- `POST /api/v1/properties/{id}/ledger/bill-photos`: upload a bill photo (the sender).
- `GET  /api/v1/properties/{id}/ledger/bill-photos/{photo}`: the JPEG, for its sender and those
  who see the ledger or approve, record or check expenses.
- `POST /api/v1/properties/{id}/ledger/bill-readings`: Read the bill (the same photo again gives
  the same reading, never a second cost).
- `GET  /api/v1/properties/{id}/ledger/bill-readings/{reading}`: the reading, for the person who
  asked.
- `GET  /api/v1/properties/{id}/ledger/repeated-bills`: the records a bill repeats (the same
  supplier and amount within the repeat days, or the same bill number), for the form's warning.
- `GET  /api/v1/properties/{id}/ledger/bills?request_id=...|expense_id=...`: a record's photos,
  "No bill" reason and repeats, and what the AI read from its photo (`ai_read`), for the approver.

The database checks every right again; this module only turns its answers into HTTP.
"""

from __future__ import annotations

import base64
import binascii
import json
from collections.abc import Callable
from datetime import date
from typing import Annotated, Any, Final, Literal, Protocol, TypeVar, cast
from uuid import UUID

import psycopg
from fastapi import APIRouter, HTTPException, Query, Request, Response, status
from pydantic import BaseModel, ConfigDict, StringConstraints

from property_rental.api_refusals import Refusal, RefusedRequest
from property_rental.bill_photo import to_bill_jpeg
from property_rental.browser_security import require_browser_mutation
from property_rental.front_desk_photo import FrontDeskPhotoError
from property_rental.identity import (
    ActorResolver,
    AuthenticatedActor,
    AuthorizationRequirement,
    is_authorized,
)
from property_rental.settings import Settings

_T = TypeVar("_T")

EXPENSES_REQUEST: Final = "expenses.request"
EXPENSES_RECORD: Final = "expenses.record"

# What the screen says for each refused photo or reading (a fixed code; never the file's content).
PROBLEMS: Final = {
    "file_unreadable": "The file could not be read",
    "file_type_not_allowed": "Use a JPG, PNG, WebP or PDF file",
    "file_type_mismatch": "The file is not the kind of file it says",
    "file_empty": "The file is empty",
    "file_too_large": "The file is larger than 15 MB",
    "picture_too_large": "The photo has too many pixels",
    "picture_unreadable": "The photo could not be read",
    "picture_too_small": "The photo is smaller than 100 pixels a side",
    "picture_too_thin": "The photo is too long and thin",
    "pdf_no_page": "The PDF has no page",
    "TOO_MANY": "Too many bills wait; send or close a form first",
    "OUT_OF_RANGE": "The photo does not fit",
    "PHOTO_NOT_FOUND": "The photo was not found, or it is already with a record",
}


class BillNotFound(LookupError):
    """The Property, photo, reading or record is not there (or not for this person)."""


class BillRefused(PermissionError):
    """The database refused the person's right."""


class BillInvalid(ValueError):
    """The values are refused; `code` is a fixed code for the screen."""

    def __init__(self, code: str, message: str = "") -> None:
        super().__init__(message or code)
        self.code = code


class BillUnavailable(RuntimeError):
    """Persistence is unavailable."""


class _Body(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)


class BillPhotoUpload(_Body):
    media_type: Literal["image/jpeg", "image/png", "image/webp", "application/pdf"]
    content_base64: Annotated[str, StringConstraints(min_length=4, max_length=21_000_000)]


class BillReadingAsk(BaseModel):
    # Not strict: the photo id comes as text in the JSON.
    model_config = ConfigDict(extra="forbid")

    photo_id: UUID
    form: Literal["URGENT_REPORT", "BRING_BILL", "RECORD_EXPENSE", "SUPPLIER_BILL"]


class BillFlow(Protocol):
    def state(self, property_id: UUID, actor_id: str) -> dict[str, Any]: ...

    def add_photo(
        self, property_id: UUID, actor_id: str, picture: tuple[bytes, int, int]
    ) -> dict[str, Any]: ...

    def photo(self, property_id: UUID, actor_id: str, photo_id: UUID) -> bytes: ...

    def ask_reading(
        self, property_id: UUID, actor_id: str, photo_id: UUID, form: str
    ) -> dict[str, Any]: ...

    def reading(self, property_id: UUID, actor_id: str, reading_id: UUID) -> dict[str, Any]: ...

    def repeated(
        self, property_id: UUID, actor_id: str, search: dict[str, Any]
    ) -> list[dict[str, Any]]: ...

    def bill_of(
        self, property_id: UUID, actor_id: str, request_id: UUID | None, expense_id: UUID | None
    ) -> dict[str, Any]: ...


class UnavailableBillFlow:
    def _down(self, *_: object, **__: object) -> Any:
        raise BillUnavailable

    state = add_photo = photo = ask_reading = reading = repeated = bill_of = _down


def _problem(exc: psycopg.Error) -> Exception:
    state = exc.sqlstate or ""
    if state == "42501":
        return BillRefused()
    if state == "P0002":
        return BillNotFound()
    if state == "22023":
        hint = exc.diag.message_hint or ""
        return BillInvalid(hint if hint in PROBLEMS else "INVALID", exc.diag.message_primary or "")
    if state in ("23514", "22P02", "23502", "23503"):
        return BillInvalid("INVALID")
    return BillUnavailable()


class PostgresBillFlow:
    """Calls the functions of migrations 20270911_468 and 20270912_469 with the signed-in
    person; each checks the right again."""

    def __init__(self, database_url: str) -> None:
        self._database_url = database_url

    def _one(self, statement: str, values: tuple[object, ...]) -> Any:
        try:
            with psycopg.connect(self._database_url) as connection:
                row = connection.execute(statement, values).fetchone()
        except psycopg.Error as exc:
            raise _problem(exc) from exc
        return None if row is None else row[0]

    def state(self, property_id: UUID, actor_id: str) -> dict[str, Any]:
        found = self._one("SELECT app.gl_bill_reading_state(%s, %s)", (property_id, actor_id))
        return cast(dict[str, Any], found)

    def add_photo(
        self, property_id: UUID, actor_id: str, picture: tuple[bytes, int, int]
    ) -> dict[str, Any]:
        jpeg, width, height = picture
        found = self._one(
            "SELECT app.gl_add_bill_photo(%s, %s, %s, %s, %s)",
            (property_id, actor_id, jpeg, width, height),
        )
        return cast(dict[str, Any], found)

    def photo(self, property_id: UUID, actor_id: str, photo_id: UUID) -> bytes:
        found = self._one("SELECT app.gl_bill_photo(%s, %s, %s)", (property_id, actor_id, photo_id))
        if not isinstance(found, bytes | memoryview):
            raise BillNotFound
        return bytes(found)

    def ask_reading(
        self, property_id: UUID, actor_id: str, photo_id: UUID, form: str
    ) -> dict[str, Any]:
        found = self._one(
            "SELECT app.gl_request_bill_reading(%s, %s, %s, %s)",
            (property_id, actor_id, photo_id, form),
        )
        return cast(dict[str, Any], found)

    def reading(self, property_id: UUID, actor_id: str, reading_id: UUID) -> dict[str, Any]:
        found = self._one(
            "SELECT app.gl_bill_reading(%s, %s, %s)", (property_id, actor_id, reading_id)
        )
        return cast(dict[str, Any], found)

    def repeated(
        self, property_id: UUID, actor_id: str, search: dict[str, Any]
    ) -> list[dict[str, Any]]:
        found = self._one(
            "SELECT app.gl_repeated_bills(%s, %s, %s, %s, %s, %s, %s, %s, %s, %s)",
            (
                property_id,
                actor_id,
                search.get("supplier_id"),
                search["currency"],
                search.get("amount_cents"),
                search.get("riel_amount"),
                search["spent_on"],
                search.get("bill_number"),
                search.get("skip_request"),
                search.get("skip_expense"),
            ),
        )
        return cast(list[dict[str, Any]], found) if isinstance(found, list) else []

    def bill_of(
        self, property_id: UUID, actor_id: str, request_id: UUID | None, expense_id: UUID | None
    ) -> dict[str, Any]:
        # The bill and, for the approver, what the AI read from its photo (null when nothing).
        found = self._one(
            "SELECT app.gl_bill_of(%s, %s, %s, %s) || jsonb_build_object('ai_read', "
            "app.gl_bill_ai_read(%s, %s, %s, %s))",
            (property_id, actor_id, request_id, expense_id) * 2,
        )
        return cast(dict[str, Any], found)


def _refused(code: str, message: str = "") -> RefusedRequest:
    """A refused photo or reading, coded BILL_<CODE> for the screen."""
    return RefusedRequest(
        Refusal(
            status.HTTP_422_UNPROCESSABLE_CONTENT,
            "BILL_" + code.upper(),
            PROBLEMS.get(code) or message or "These values are refused",
        )
    )


def create_bill_router(resolver: ActorResolver, flow: BillFlow, settings: Settings) -> APIRouter:
    """The bill photos and Read the bill for the Expense forms (DL-281)."""
    router = APIRouter(prefix="/api/v1/properties/{property_id}/ledger", tags=["ledger"])

    def signed_in(request: Request) -> AuthenticatedActor:
        actor = resolver(request)
        if actor is None:
            raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED)
        return actor

    def sender(request: Request, property_id: UUID) -> AuthenticatedActor:
        actor = signed_in(request)
        if not any(
            is_authorized(actor, AuthorizationRequirement(capability, str(property_id)))
            for capability in (EXPENSES_REQUEST, EXPENSES_RECORD)
        ):
            raise HTTPException(status_code=status.HTTP_403_FORBIDDEN)
        return actor

    def meta(request: Request) -> dict[str, object]:
        return {"request_id": request.state.request_id}

    def run(call: Callable[[], _T]) -> _T:
        try:
            return call()
        except BillNotFound as exc:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND) from exc
        except BillRefused as exc:
            raise HTTPException(status_code=status.HTTP_403_FORBIDDEN) from exc
        except BillInvalid as exc:
            raise _refused(exc.code, str(exc)) from exc
        except BillUnavailable as exc:
            raise HTTPException(status_code=status.HTTP_503_SERVICE_UNAVAILABLE) from exc

    @router.get("/bill-reading-state")
    def read_state(property_id: UUID, request: Request, response: Response) -> dict[str, object]:
        actor = sender(request, property_id)
        response.headers["Cache-Control"] = "private, no-store"
        found = run(lambda: flow.state(property_id, actor.actor_id))
        return {"data": found, "meta": meta(request)}

    @router.post("/bill-photos", status_code=status.HTTP_201_CREATED)
    def add_photo(
        property_id: UUID, upload: BillPhotoUpload, request: Request
    ) -> dict[str, object]:
        actor = sender(request, property_id)
        require_browser_mutation(request, settings)
        try:
            content = base64.b64decode(upload.content_base64, validate=True)
        except (binascii.Error, ValueError) as exc:
            raise _refused("file_unreadable") from exc
        try:
            picture = to_bill_jpeg(content, upload.media_type)
        except FrontDeskPhotoError as exc:
            raise _refused(str(exc)) from exc
        added = run(lambda: flow.add_photo(property_id, actor.actor_id, picture))
        return {"data": added, "meta": meta(request)}

    @router.get("/bill-photos/{photo_id}")
    def read_photo(property_id: UUID, photo_id: UUID, request: Request) -> Response:
        actor = signed_in(request)
        found = run(lambda: flow.photo(property_id, actor.actor_id, photo_id))
        return Response(
            content=found, media_type="image/jpeg", headers={"Cache-Control": "private, no-store"}
        )

    @router.post("/bill-readings", status_code=status.HTTP_201_CREATED)
    def ask_reading(property_id: UUID, ask: BillReadingAsk, request: Request) -> dict[str, object]:
        actor = sender(request, property_id)
        require_browser_mutation(request, settings)
        found = run(lambda: flow.ask_reading(property_id, actor.actor_id, ask.photo_id, ask.form))
        return {"data": found, "meta": meta(request)}

    @router.get("/bill-readings/{reading_id}")
    def read_reading(
        property_id: UUID, reading_id: UUID, request: Request, response: Response
    ) -> dict[str, object]:
        actor = sender(request, property_id)
        response.headers["Cache-Control"] = "private, no-store"
        found = run(lambda: flow.reading(property_id, actor.actor_id, reading_id))
        return {"data": found, "meta": meta(request)}

    @router.get("/repeated-bills")
    def read_repeated(
        property_id: UUID,
        request: Request,
        response: Response,
        currency: Annotated[Literal["USD", "KHR"], Query()],
        spent_on: Annotated[date, Query()],
        supplier_id: Annotated[UUID | None, Query()] = None,
        amount_cents: Annotated[int | None, Query(ge=1, le=10**13)] = None,
        riel_amount: Annotated[int | None, Query(ge=1, le=10**15)] = None,
        bill_number: Annotated[str | None, Query(max_length=80)] = None,
        skip_request: Annotated[UUID | None, Query()] = None,
        skip_expense: Annotated[UUID | None, Query()] = None,
    ) -> dict[str, object]:
        actor = sender(request, property_id)
        response.headers["Cache-Control"] = "private, no-store"
        search = {
            "supplier_id": supplier_id,
            "currency": currency,
            "amount_cents": amount_cents,
            "riel_amount": riel_amount,
            "spent_on": spent_on,
            "bill_number": bill_number,
            "skip_request": skip_request,
            "skip_expense": skip_expense,
        }
        rows = run(lambda: flow.repeated(property_id, actor.actor_id, search))
        return {"data": rows, "meta": {**meta(request), "count": len(rows)}}

    @router.get("/bills")
    def read_bill(
        property_id: UUID,
        request: Request,
        response: Response,
        request_id: Annotated[UUID | None, Query()] = None,
        expense_id: Annotated[UUID | None, Query()] = None,
    ) -> dict[str, object]:
        actor = signed_in(request)
        if (request_id is None) == (expense_id is None):
            raise _refused("INVALID", "Name one Expense request or one expense")
        response.headers["Cache-Control"] = "private, no-store"
        found = run(lambda: flow.bill_of(property_id, actor.actor_id, request_id, expense_id))
        return {"data": json.loads(json.dumps(found, default=str)), "meta": meta(request)}

    return router
