"""Accountant AI step 4: the Books check page (DL-282).

Owner (Accountant AI thread, phases 1 to 5 agreed 24 Nov 2026): Office > Ledger > Books check
lists what waits in the books in 3 groups ("Fix before month close", "Please check", "For your
information"). The app finds each line itself; the AI only writes the reason of an unusual amount
at night. A person may mark a "Please check" or "For your information" line "Checked, it is fine"
with a note; the note is kept for good.

Routes (signed in, right `accountant_ai.books_check`; the change also needs the browser mutation
checks):

- `GET  /api/v1/properties/{id}/ledger/books-check/lines`: the lines, the last night run and the
  latest checked notes.
- `POST /api/v1/properties/{id}/ledger/books-check/lines/checked`: "Checked, it is fine" with a
  note (the same request id gives the same answer).

The older `GET .../ledger/books-check` (the Books reconciliation report) is a different page.
The database checks every right again; this module only turns its answers into HTTP.
"""

from __future__ import annotations

import json
from collections.abc import Callable
from typing import Annotated, Any, Final, Protocol, TypeVar, cast
from uuid import UUID

import psycopg
from fastapi import APIRouter, HTTPException, Request, Response, status
from pydantic import BaseModel, ConfigDict, StringConstraints

from property_rental.api_refusals import Refusal, RefusedRequest
from property_rental.browser_security import require_browser_mutation
from property_rental.identity import (
    ActorResolver,
    AuthenticatedActor,
    AuthorizationRequirement,
    is_authorized,
)
from property_rental.settings import Settings

_T = TypeVar("_T")

BOOKS_CHECK: Final = "accountant_ai.books_check"

# What the screen says for each refused mark (a fixed code).
PROBLEMS: Final = {
    "NOTE_NEEDED": "Write a short note, so others know why it is fine",
    "LINE_GONE": "This line is not on the Books check now",
    "FIX_FIRST": "A line to fix before month close cannot be marked as checked",
    "ALREADY_CHECKED": "This line is checked already",
}


class BooksCheckNotFound(LookupError):
    """The Property is not there."""


class BooksCheckRefused(PermissionError):
    """The database refused the person's right."""


class BooksCheckInvalid(ValueError):
    """The values are refused; `code` is a fixed code for the screen."""

    def __init__(self, code: str, message: str = "") -> None:
        super().__init__(message or code)
        self.code = code


class BooksCheckConflict(RuntimeError):
    """The line is checked already."""


class BooksCheckUnavailable(RuntimeError):
    """Persistence is unavailable."""


class CheckedLine(BaseModel):
    # Not strict: the request id comes as text in the JSON.
    model_config = ConfigDict(extra="forbid")

    line_key: Annotated[str, StringConstraints(min_length=1, max_length=200)]
    note: Annotated[str, StringConstraints(max_length=500)]
    request_id: UUID


class BooksCheckFlow(Protocol):
    def lines(self, property_id: UUID, actor_id: str) -> dict[str, Any]: ...

    def mark(
        self, property_id: UUID, actor_id: str, line_key: str, note: str, request_id: UUID
    ) -> dict[str, Any]: ...


class UnavailableBooksCheckFlow:
    def _down(self, *_: object, **__: object) -> Any:
        raise BooksCheckUnavailable

    lines = mark = _down


def _problem(exc: psycopg.Error) -> Exception:
    state = exc.sqlstate or ""
    hint = exc.diag.message_hint or ""
    if state == "42501":
        return BooksCheckRefused()
    if state == "P0002":
        return BooksCheckNotFound()
    if state == "23505" and hint == "ALREADY_CHECKED":
        return BooksCheckConflict()
    if state == "22023":
        return BooksCheckInvalid(
            hint if hint in PROBLEMS else "INVALID", exc.diag.message_primary or ""
        )
    if state in ("23514", "22P02", "23502", "23503"):
        return BooksCheckInvalid("INVALID")
    return BooksCheckUnavailable()


class PostgresBooksCheckFlow:
    """Calls the functions of migration 20270913_470 with the signed-in person; each checks the
    right again."""

    def __init__(self, database_url: str) -> None:
        self._database_url = database_url

    def _one(self, statement: str, values: tuple[object, ...]) -> Any:
        try:
            with psycopg.connect(self._database_url) as connection:
                row = connection.execute(statement, values).fetchone()
        except psycopg.Error as exc:
            raise _problem(exc) from exc
        return None if row is None else row[0]

    def lines(self, property_id: UUID, actor_id: str) -> dict[str, Any]:
        found = self._one("SELECT app.gl_books_check_lines(%s, %s)", (property_id, actor_id))
        return cast(dict[str, Any], found)

    def mark(
        self, property_id: UUID, actor_id: str, line_key: str, note: str, request_id: UUID
    ) -> dict[str, Any]:
        found = self._one(
            "SELECT app.gl_books_check_mark(%s, %s, %s, %s, %s)",
            (property_id, actor_id, line_key, note, request_id),
        )
        return cast(dict[str, Any], found)


def _refused(code: str, message: str = "") -> RefusedRequest:
    """A refused mark, coded BOOKS_CHECK_<CODE> for the screen."""
    return RefusedRequest(
        Refusal(
            status.HTTP_422_UNPROCESSABLE_CONTENT,
            "BOOKS_CHECK_" + code.upper(),
            PROBLEMS.get(code) or message or "These values are refused",
        )
    )


def create_books_check_router(
    resolver: ActorResolver, flow: BooksCheckFlow, settings: Settings
) -> APIRouter:
    """The Books check page (DL-282)."""
    router = APIRouter(
        prefix="/api/v1/properties/{property_id}/ledger/books-check/lines", tags=["ledger"]
    )

    def checker(request: Request, property_id: UUID) -> AuthenticatedActor:
        actor = resolver(request)
        if actor is None:
            raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED)
        if not is_authorized(actor, AuthorizationRequirement(BOOKS_CHECK, str(property_id))):
            raise HTTPException(status_code=status.HTTP_403_FORBIDDEN)
        return actor

    def meta(request: Request) -> dict[str, object]:
        return {"request_id": request.state.request_id}

    def run(call: Callable[[], _T]) -> _T:
        try:
            return call()
        except BooksCheckNotFound as exc:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND) from exc
        except BooksCheckRefused as exc:
            raise HTTPException(status_code=status.HTTP_403_FORBIDDEN) from exc
        except BooksCheckConflict as exc:
            raise RefusedRequest(
                Refusal(
                    status.HTTP_409_CONFLICT,
                    "BOOKS_CHECK_ALREADY_CHECKED",
                    PROBLEMS["ALREADY_CHECKED"],
                )
            ) from exc
        except BooksCheckInvalid as exc:
            raise _refused(exc.code, str(exc)) from exc
        except BooksCheckUnavailable as exc:
            raise HTTPException(status_code=status.HTTP_503_SERVICE_UNAVAILABLE) from exc

    @router.get("")
    def read_lines(property_id: UUID, request: Request, response: Response) -> dict[str, object]:
        actor = checker(request, property_id)
        response.headers["Cache-Control"] = "private, no-store"
        found = run(lambda: flow.lines(property_id, actor.actor_id))
        return {"data": json.loads(json.dumps(found, default=str)), "meta": meta(request)}

    @router.post("/checked", status_code=status.HTTP_201_CREATED)
    def mark_checked(
        property_id: UUID, checked: CheckedLine, request: Request
    ) -> dict[str, object]:
        actor = checker(request, property_id)
        require_browser_mutation(request, settings)
        if not checked.note.strip():
            raise _refused("NOTE_NEEDED")
        found = run(
            lambda: flow.mark(
                property_id,
                actor.actor_id,
                checked.line_key,
                checked.note.strip(),
                checked.request_id,
            )
        )
        return {"data": json.loads(json.dumps(found, default=str)), "meta": meta(request)}

    return router
