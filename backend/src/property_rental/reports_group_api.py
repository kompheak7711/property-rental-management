"""All reports in one place, step 2: the Reports group card on Settings, AI staff (DL-293).

Owner (thread "Gather all bot reports in one place", phases 1 to 5 agreed 30 Nov 2026): the
Owner makes a private Telegram group with Topics, adds the AI Manager bot as an admin and types
/link there; the bot then posts each report in its topic. The card shows the linked group, who is
in it, the topics and the last post; the Owner may turn the group off or on, pick its language,
or forget it. Only the Owner (right `ai_manager.manage`) reads or changes it, with the current
version (If-Match); the database checks the right again and audits each change (migration
`20270930_480`).
"""

from __future__ import annotations

from collections.abc import Callable
from typing import Any, Final, Literal, Protocol, TypeVar, cast
from uuid import UUID

import psycopg
from fastapi import APIRouter, Header, HTTPException, Request, Response, status
from pydantic import BaseModel, ConfigDict

from property_rental.access_control import AI_MANAGER_CAPABILITY
from property_rental.api_refusals import Refusal, RefusedRequest
from property_rental.browser_security import require_browser_mutation
from property_rental.identity import (
    ActorResolver,
    AuthenticatedActor,
    AuthorizationRequirement,
    is_authorized,
)
from property_rental.settings import Settings
from property_rental.unit_resource import (
    UnitVersionConflict,
)

CARD_READ: Final = "SELECT app.reports_group_card(%s, %s)"
SAVE: Final = "SELECT app.set_reports_group(%s, %s, %s, %s, %s)"
FORGET: Final = "SELECT app.forget_reports_group(%s, %s, %s)"
NOT_LINKED: Final = Refusal(
    status.HTTP_409_CONFLICT,
    "REPORTS_GROUP_NOT_LINKED",
    "No Reports group is linked. Type /link in the group first.",
)
_T = TypeVar("_T")


class ReportsGroupNotFound(LookupError):
    """The Property is not there."""


class ReportsGroupUnavailable(RuntimeError):
    """The database cannot be reached."""


class ReportsGroupRefused(PermissionError):
    """The database refused the person (the rights changed since the sign-in)."""


class ReportsGroupInvalid(ValueError):
    """A value breaks the approved rules; `code` is the database hint."""

    def __init__(self, code: str) -> None:
        super().__init__(code)
        self.code = code


class ReportsGroupVersionConflict(UnitVersionConflict):
    """The group changed since the card was read (HTTP 412)."""


class ReportsGroupChange(BaseModel):
    """Turn the group off or on, and the language of the reports posted there."""

    model_config = ConfigDict(extra="forbid")

    enabled: bool
    language: Literal["en", "km"]


class ReportsGroupFlow(Protocol):
    def card(self, actor_id: str, property_id: UUID) -> dict[str, Any]: ...

    def save(
        self, actor_id: str, property_id: UUID, version: int, change: ReportsGroupChange
    ) -> dict[str, Any]: ...

    def forget(self, actor_id: str, property_id: UUID, version: int) -> dict[str, Any]: ...


class UnavailableReportsGroupFlow:
    """Used when the app has no database."""

    def _fail(self) -> ReportsGroupUnavailable:
        return ReportsGroupUnavailable("Reports group persistence is not configured")

    def card(self, *_: object) -> dict[str, Any]:
        raise self._fail()

    def save(self, *_: object) -> dict[str, Any]:
        raise self._fail()

    def forget(self, *_: object) -> dict[str, Any]:
        raise self._fail()


def _raise(exc: psycopg.Error) -> None:
    hint = str(getattr(exc.diag, "message_hint", "") or "")
    if exc.sqlstate == "42501":
        raise ReportsGroupRefused("refused") from exc
    if exc.sqlstate == "40001":
        raise ReportsGroupVersionConflict(-1) from exc
    if exc.sqlstate == "22023":
        if not hint:
            raise ReportsGroupNotFound("Property") from exc
        raise ReportsGroupInvalid(hint) from exc
    raise ReportsGroupUnavailable("Reports group persistence failed") from exc


class PostgresReportsGroupFlow:
    """Reads and saves through the Owner functions of migration `20270930_480`."""

    def __init__(self, database_url: str) -> None:
        self._database_url = database_url

    def _one(self, statement: str, values: tuple[object, ...]) -> dict[str, Any]:
        try:
            with psycopg.connect(self._database_url, connect_timeout=3) as connection:
                row = connection.execute(statement, values).fetchone()
        except psycopg.Error as exc:
            _raise(exc)
            raise  # pragma: no cover - _raise always raises
        if row is None or row[0] is None:
            raise ReportsGroupUnavailable("Reports group answer is empty")
        return cast(dict[str, Any], row[0])

    def card(self, actor_id: str, property_id: UUID) -> dict[str, Any]:
        return self._one(CARD_READ, (actor_id, property_id))

    def save(
        self, actor_id: str, property_id: UUID, version: int, change: ReportsGroupChange
    ) -> dict[str, Any]:
        return self._one(SAVE, (actor_id, property_id, change.enabled, change.language, version))

    def forget(self, actor_id: str, property_id: UUID, version: int) -> dict[str, Any]:
        return self._one(FORGET, (actor_id, property_id, version))


def _expected_version(value: str | None, current: int) -> int:
    candidate = (value or "").strip()
    if len(candidate) >= 2 and candidate[0] == candidate[-1] == '"':
        candidate = candidate[1:-1]
    if not candidate.isdigit() or int(candidate) != current:
        raise ReportsGroupVersionConflict(current)
    return current


def create_reports_group_router(
    resolver: ActorResolver, flow: ReportsGroupFlow, settings: Settings
) -> APIRouter:
    """Owner-only: the Reports group card, Turn off or on, the language and Forget."""
    router = APIRouter(tags=["reports-group"])

    def owner(request: Request, property_id: UUID) -> AuthenticatedActor:
        actor = resolver(request)
        if actor is None:
            raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED)
        if not is_authorized(
            actor, AuthorizationRequirement(AI_MANAGER_CAPABILITY, str(property_id))
        ):
            raise HTTPException(status_code=status.HTTP_403_FORBIDDEN)
        return actor

    def meta(request: Request) -> dict[str, object]:
        return {"request_id": request.state.request_id}

    def run(call: Callable[[], _T]) -> _T:
        try:
            return call()
        except ReportsGroupRefused as exc:
            raise HTTPException(status_code=status.HTTP_403_FORBIDDEN) from exc
        except ReportsGroupNotFound as exc:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND) from exc
        except ReportsGroupInvalid as exc:
            if exc.code == "NOT_LINKED":
                raise RefusedRequest(NOT_LINKED) from exc
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_CONTENT, detail=exc.code
            ) from exc
        except ReportsGroupUnavailable as exc:
            raise HTTPException(status_code=status.HTTP_503_SERVICE_UNAVAILABLE) from exc

    def change(
        request: Request,
        response: Response,
        property_id: UUID,
        if_match: str | None,
        act: Callable[[str, int], dict[str, Any]],
    ) -> dict[str, object]:
        actor = owner(request, property_id)
        require_browser_mutation(request, settings)
        current = run(lambda: flow.card(actor.actor_id, property_id))
        expected = _expected_version(if_match, int(current["version"]))
        try:
            saved = run(lambda: act(actor.actor_id, expected))
        except ReportsGroupVersionConflict as exc:
            latest = run(lambda: flow.card(actor.actor_id, property_id))
            raise ReportsGroupVersionConflict(int(latest["version"])) from exc
        response.headers["ETag"] = f'"{saved["version"]}"'
        return {"data": saved, "meta": meta(request)}

    @router.get("/properties/{property_id}/reports-group")
    def read_card(property_id: UUID, request: Request, response: Response) -> dict[str, object]:
        actor = owner(request, property_id)
        found = run(lambda: flow.card(actor.actor_id, property_id))
        response.headers["ETag"] = f'"{found["version"]}"'
        return {"data": found, "meta": meta(request)}

    @router.put("/properties/{property_id}/reports-group")
    def save_card(
        property_id: UUID,
        values: ReportsGroupChange,
        request: Request,
        response: Response,
        if_match: str | None = Header(default=None, alias="If-Match"),
    ) -> dict[str, object]:
        """Turn the group off or on, or change the language of its reports."""
        return change(
            request,
            response,
            property_id,
            if_match,
            lambda actor_id, version: flow.save(actor_id, property_id, version, values),
        )

    @router.post("/properties/{property_id}/reports-group/forget")
    def forget(
        property_id: UUID,
        request: Request,
        response: Response,
        if_match: str | None = Header(default=None, alias="If-Match"),
    ) -> dict[str, object]:
        """Forget the group: reports go to the private chats again; a new /link links again."""
        return change(
            request,
            response,
            property_id,
            if_match,
            lambda actor_id, version: flow.forget(actor_id, property_id, version),
        )

    return router
