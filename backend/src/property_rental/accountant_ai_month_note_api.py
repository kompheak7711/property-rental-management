"""Accountant AI step 5: the Month note on the Financial statements (DL-283).

Owner (Accountant AI thread, phases 1 to 5 agreed 24 Nov 2026): when a month is closed, the AI
writes a short note on it; the app works out every number and checks every number in the note.
The note shows on that month's Profit and loss, for the Owner and the people with the "Books
check" right. When no note is shown (a number did not match, the AI could not write it, or it was
off or at its limit), the Owner may tap "Write again".

Routes (signed in; the change also needs the browser mutation checks):

- `GET  /api/v1/properties/{id}/ledger/month-note?month=YYYY-MM-01` (`accountant_ai.books_check`):
  the month's newest note try; the words only when every number matched.
- `POST /api/v1/properties/{id}/ledger/month-note/again` (`accountant_ai.manage`, the Owner):
  write the note of a closed month again (the same request id gives the same answer).

The database checks every right again; this module only turns its answers into HTTP.
"""

from __future__ import annotations

import json
from collections.abc import Callable
from datetime import date
from typing import Annotated, Any, Final, Protocol, TypeVar, cast
from uuid import UUID

import psycopg
from fastapi import APIRouter, HTTPException, Query, Request, Response, status
from pydantic import BaseModel, ConfigDict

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
MANAGE: Final = "accountant_ai.manage"

# What the screen says for each refused "Write again" (a fixed code).
PROBLEMS: Final = {
    "NOT_CLOSED": "A month note is written after the month is closed",
    "AI_OFF": "The Accountant AI is off. Turn it on in Settings first",
    "LIMIT": "This month's AI limit is reached",
    "NOTE_SHOWN": "This month's note is shown already",
    "WRITING": "The AI is writing this month's note now",
    "TOO_MANY": "This month's note was tried 10 times. Please read the reports instead",
}


class MonthNoteNotFound(LookupError):
    """The Property is not there."""


class MonthNoteRefused(PermissionError):
    """The database refused the person's right."""


class MonthNoteInvalid(ValueError):
    """The values are refused; `code` is a fixed code for the screen."""

    def __init__(self, code: str, message: str = "") -> None:
        super().__init__(message or code)
        self.code = code


class MonthNoteUnavailable(RuntimeError):
    """Persistence is unavailable."""


class WriteAgain(BaseModel):
    # Not strict: the month and the request id come as text in the JSON.
    model_config = ConfigDict(extra="forbid")

    month: date
    request_id: UUID


class MonthNoteFlow(Protocol):
    def note(self, property_id: UUID, actor_id: str, month: date) -> dict[str, Any]: ...

    def again(
        self, property_id: UUID, actor_id: str, month: date, request_id: UUID
    ) -> dict[str, Any]: ...


class UnavailableMonthNoteFlow:
    def _down(self, *_: object, **__: object) -> Any:
        raise MonthNoteUnavailable

    note = again = _down


def _problem(exc: psycopg.Error) -> Exception:
    state = exc.sqlstate or ""
    hint = exc.diag.message_hint or ""
    if state == "42501":
        return MonthNoteRefused()
    if state == "P0002":
        return MonthNoteNotFound()
    if state == "22023":
        return MonthNoteInvalid(
            hint if hint in PROBLEMS else "INVALID", exc.diag.message_primary or ""
        )
    if state in ("23505", "23514", "22P02", "23502", "23503"):
        return MonthNoteInvalid("INVALID")
    return MonthNoteUnavailable()


class PostgresMonthNoteFlow:
    """Calls the functions of migration 20270914_471 with the signed-in person; each checks the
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

    def note(self, property_id: UUID, actor_id: str, month: date) -> dict[str, Any]:
        found = self._one("SELECT app.gl_month_note(%s, %s, %s)", (property_id, actor_id, month))
        return cast(dict[str, Any], found)

    def again(
        self, property_id: UUID, actor_id: str, month: date, request_id: UUID
    ) -> dict[str, Any]:
        found = self._one(
            "SELECT app.gl_month_note_again(%s, %s, %s, %s)",
            (property_id, actor_id, month, request_id),
        )
        return cast(dict[str, Any], found)


def _refused(code: str, message: str = "") -> RefusedRequest:
    """A refused "Write again", coded MONTH_NOTE_<CODE> for the screen."""
    return RefusedRequest(
        Refusal(
            status.HTTP_409_CONFLICT
            if code == "WRITING"
            else status.HTTP_422_UNPROCESSABLE_CONTENT,
            "MONTH_NOTE_" + code.upper(),
            PROBLEMS.get(code) or message or "These values are refused",
        )
    )


def create_month_note_router(
    resolver: ActorResolver, flow: MonthNoteFlow, settings: Settings
) -> APIRouter:
    """The Month note on the Financial statements (DL-283)."""
    router = APIRouter(prefix="/api/v1/properties/{property_id}/ledger/month-note", tags=["ledger"])

    def checker(request: Request, property_id: UUID, capability: str) -> AuthenticatedActor:
        actor = resolver(request)
        if actor is None:
            raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED)
        if not is_authorized(actor, AuthorizationRequirement(capability, str(property_id))):
            raise HTTPException(status_code=status.HTTP_403_FORBIDDEN)
        return actor

    def meta(request: Request) -> dict[str, object]:
        return {"request_id": request.state.request_id}

    def run(call: Callable[[], _T]) -> _T:
        try:
            return call()
        except MonthNoteNotFound as exc:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND) from exc
        except MonthNoteRefused as exc:
            raise HTTPException(status_code=status.HTTP_403_FORBIDDEN) from exc
        except MonthNoteInvalid as exc:
            raise _refused(exc.code, str(exc)) from exc
        except MonthNoteUnavailable as exc:
            raise HTTPException(status_code=status.HTTP_503_SERVICE_UNAVAILABLE) from exc

    @router.get("")
    def read_note(
        property_id: UUID,
        request: Request,
        response: Response,
        month: Annotated[date, Query()],
    ) -> dict[str, object]:
        actor = checker(request, property_id, BOOKS_CHECK)
        response.headers["Cache-Control"] = "private, no-store"
        found = run(lambda: flow.note(property_id, actor.actor_id, month.replace(day=1)))
        return {"data": json.loads(json.dumps(found, default=str)), "meta": meta(request)}

    @router.post("/again", status_code=status.HTTP_201_CREATED)
    def write_again(property_id: UUID, asked: WriteAgain, request: Request) -> dict[str, object]:
        actor = checker(request, property_id, MANAGE)
        require_browser_mutation(request, settings)
        found = run(
            lambda: flow.again(
                property_id, actor.actor_id, asked.month.replace(day=1), asked.request_id
            )
        )
        return {"data": json.loads(json.dumps(found, default=str)), "meta": meta(request)}

    return router
