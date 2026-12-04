"""Accountant AI step 6: the Owner's settings tab and "Accountant AI history" (DL-281).

Owner (Accountant AI thread, phases 1 to 5 agreed 24 Nov 2026, mock-up phase 4):
- Settings, Accountant AI tab (right `accountant_ai.manage`, the Owner only): on or off, the
  monthly AI cost limit with the cost used this month, and a reason. A change needs the current
  version (If-Match) and is audited by the database (migration `20270910_467`).
- Administration, Accountant AI history (right `accountant_ai.manage`, the Owner only): every
  bill reading, night check and month note of the last 12 months, newest first, with a filter
  by job (migration `20270915_472`). Read only.
"""

from __future__ import annotations

from collections.abc import Callable
from datetime import datetime
from typing import Annotated, Any, Final, Literal, Protocol, TypeVar, cast
from uuid import UUID

import psycopg
from fastapi import APIRouter, Header, HTTPException, Query, Request, Response, status
from pydantic import BaseModel, ConfigDict, Field

from property_rental.access_control import ACCOUNTANT_AI_MANAGE_CAPABILITY
from property_rental.ai_manager_api import usd_from_micro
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

REASON_MAX_LENGTH: Final = 500
HISTORY_PAGE_MAX: Final = 200
Job = Literal["READ_BILL", "BOOKS_CHECK", "MONTH_NOTE"]
_T = TypeVar("_T")


class AccountantAiNotFound(LookupError):
    """The Property is not there."""


class AccountantAiUnavailable(RuntimeError):
    """The database cannot be reached."""


class AccountantAiInvalid(ValueError):
    """A value breaks the approved rules; `code` is the database hint."""

    def __init__(self, code: str) -> None:
        super().__init__(code)
        self.code = code


class AccountantAiVersionConflict(UnitVersionConflict):
    """The settings changed since they were read (HTTP 412)."""


class AccountantAiSettingsChange(BaseModel):
    """The settings tab, all fields given (the tab always sends the whole tab)."""

    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)

    enabled: bool
    monthly_limit_usd_cents: int = Field(ge=0, le=100_000)
    reason: str = Field(min_length=1, max_length=REASON_MAX_LENGTH)


class AccountantAiFlow(Protocol):
    def settings(self, property_id: UUID) -> dict[str, Any]: ...

    def save(
        self,
        property_id: UUID,
        actor_id: str,
        expected_version: int,
        values: AccountantAiSettingsChange,
    ) -> dict[str, Any]: ...

    def month_cost(self, property_id: UUID) -> int: ...

    def history(
        self, property_id: UUID, job: Job | None, limit: int, before: datetime | None
    ) -> list[dict[str, Any]]: ...


class UnavailableAccountantAiFlow:
    """Used when the app has no database."""

    def _fail(self) -> AccountantAiUnavailable:
        return AccountantAiUnavailable("Accountant AI persistence is not configured")

    def settings(self, property_id: UUID) -> dict[str, Any]:
        del property_id
        raise self._fail()

    def save(self, property_id: UUID, *_: object) -> dict[str, Any]:
        del property_id
        raise self._fail()

    def month_cost(self, property_id: UUID) -> int:
        del property_id
        raise self._fail()

    def history(
        self, property_id: UUID, job: Job | None, limit: int, before: datetime | None
    ) -> list[dict[str, Any]]:
        del property_id, job, limit, before
        raise self._fail()


def _raise(exc: psycopg.Error) -> None:
    hint = str(getattr(exc.diag, "message_hint", "") or "")
    if exc.sqlstate == "40001":
        raise AccountantAiVersionConflict(-1) from exc
    if exc.sqlstate == "P0002":
        raise AccountantAiNotFound("Property") from exc
    if exc.sqlstate == "22023":
        raise AccountantAiInvalid(hint or "OUT_OF_RANGE") from exc
    raise AccountantAiUnavailable("Accountant AI persistence failed") from exc


class PostgresAccountantAiFlow:
    """Reads and saves through the definer functions of migrations 467, 469 to 472."""

    def __init__(self, database_url: str) -> None:
        self._database_url = database_url

    def _one(self, statement: str, values: tuple[object, ...]) -> Any:
        try:
            with psycopg.connect(self._database_url, connect_timeout=3) as connection:
                row = connection.execute(statement, values).fetchone()
        except psycopg.Error as exc:
            _raise(exc)
            raise  # pragma: no cover - _raise always raises
        if row is None:
            raise AccountantAiUnavailable("Accountant AI answer is empty")
        return row[0]

    def settings(self, property_id: UUID) -> dict[str, Any]:
        found = self._one("SELECT app.accountant_ai_settings(%s)", (property_id,))
        if found is None:
            raise AccountantAiNotFound("Property")
        return cast(dict[str, Any], found)

    def save(
        self,
        property_id: UUID,
        actor_id: str,
        expected_version: int,
        values: AccountantAiSettingsChange,
    ) -> dict[str, Any]:
        return cast(
            dict[str, Any],
            self._one(
                "SELECT app.set_accountant_ai_settings(%s, %s, %s, %s, %s, %s)",
                (
                    property_id,
                    actor_id,
                    expected_version,
                    values.enabled,
                    values.monthly_limit_usd_cents,
                    values.reason,
                ),
            ),
        )

    def month_cost(self, property_id: UUID) -> int:
        return int(self._one("SELECT app.accountant_ai_month_cost(%s, NULL)", (property_id,)))

    def history(
        self, property_id: UUID, job: Job | None, limit: int, before: datetime | None
    ) -> list[dict[str, Any]]:
        return cast(
            list[dict[str, Any]],
            self._one(
                "SELECT app.accountant_ai_history(%s, %s, %s, %s)",
                (property_id, job, limit, before),
            ),
        )


def _expected_version(value: str | None, current: int) -> int:
    candidate = (value or "").strip()
    if len(candidate) >= 2 and candidate[0] == candidate[-1] == '"':
        candidate = candidate[1:-1]
    if not candidate.isdigit() or int(candidate) != current:
        raise AccountantAiVersionConflict(current)
    return current


def _card(settings: dict[str, Any], cost_micro: int) -> dict[str, object]:
    limit = int(settings["monthly_limit_usd_cents"])
    used = 0 if limit == 0 else min(999, (cost_micro * 100) // (limit * 10_000))
    return {
        "enabled": bool(settings["enabled"]),
        "monthly_limit_usd_cents": limit,
        "version": int(settings["version"]),
        "month_cost_micro_usd": cost_micro,
        "month_cost": usd_from_micro(cost_micro),
        "month_used_percent": used,
    }


def create_accountant_ai_settings_router(
    resolver: ActorResolver, flow: AccountantAiFlow, settings: Settings
) -> APIRouter:
    """The Accountant AI settings tab and the Accountant AI history (both the Owner only)."""
    router = APIRouter(tags=["accountant-ai"])
    base = "/properties/{property_id}/accountant-ai"

    def allowed(request: Request, property_id: UUID) -> AuthenticatedActor:
        actor = resolver(request)
        if actor is None:
            raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED)
        requirement = AuthorizationRequirement(ACCOUNTANT_AI_MANAGE_CAPABILITY, str(property_id))
        if not is_authorized(actor, requirement):
            raise HTTPException(status_code=status.HTTP_403_FORBIDDEN)
        return actor

    def meta(request: Request) -> dict[str, object]:
        return {"request_id": request.state.request_id}

    def run(call: Callable[[], _T]) -> _T:
        try:
            return call()
        except AccountantAiNotFound as exc:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND) from exc
        except AccountantAiInvalid as exc:
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_CONTENT, detail=exc.code
            ) from exc
        except AccountantAiUnavailable as exc:
            raise HTTPException(status_code=status.HTTP_503_SERVICE_UNAVAILABLE) from exc

    @router.get(base)
    def read_settings(property_id: UUID, request: Request, response: Response) -> dict[str, object]:
        allowed(request, property_id)
        found = run(lambda: flow.settings(property_id))
        cost = run(lambda: flow.month_cost(property_id))
        response.headers["ETag"] = f'"{found["version"]}"'
        return {"data": _card(found, cost), "meta": meta(request)}

    @router.put(base)
    def save_settings(
        property_id: UUID,
        change: AccountantAiSettingsChange,
        request: Request,
        response: Response,
        if_match: Annotated[str | None, Header(alias="If-Match")] = None,
    ) -> dict[str, object]:
        actor = allowed(request, property_id)
        require_browser_mutation(request, settings)
        current = run(lambda: flow.settings(property_id))
        expected = _expected_version(if_match, int(current["version"]))
        try:
            saved = run(lambda: flow.save(property_id, actor.actor_id, expected, change))
        except AccountantAiVersionConflict as exc:
            latest = run(lambda: flow.settings(property_id))
            raise AccountantAiVersionConflict(int(latest["version"])) from exc
        cost = run(lambda: flow.month_cost(property_id))
        response.headers["ETag"] = f'"{saved["version"]}"'
        return {"data": _card(saved, cost), "meta": meta(request)}

    @router.get(base + "/history")
    def read_history(
        property_id: UUID,
        request: Request,
        response: Response,
        job: Annotated[Job | None, Query()] = None,
        limit: Annotated[int, Query(ge=1, le=HISTORY_PAGE_MAX)] = 50,
        before: Annotated[datetime | None, Query()] = None,
    ) -> dict[str, object]:
        allowed(request, property_id)
        if before is not None and before.tzinfo is None:
            raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_CONTENT)
        items = run(lambda: flow.history(property_id, job, limit, before))
        response.headers["Cache-Control"] = "private, no-store"
        page = [
            {**item, "cost": usd_from_micro(int(item.get("cost_micro_usd") or 0))} for item in items
        ]
        return {
            "data": {
                "items": page,
                "next_before": page[-1]["occurred_at"] if len(page) == limit else None,
            },
            "meta": meta(request),
        }

    return router
