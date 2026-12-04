"""Tenant helper step 6: the Owner's settings tab and "Tenant helper history" (DL-274).

Owner (AI staff thread, phases 1 to 5 agreed 24 Nov 2026):
- Settings, Tenant helper tab (right `tenant_helper.manage`, the Owner only): on or off, the
  monthly AI cost limit with the cost used this month, the answers per tenant per day, and a
  reason. A change needs the current version (If-Match) and is audited by the database
  (migration `20270828_455`).
- Administration, Tenant helper history (right `tenant_helper.history`, the Owner and the
  Manager): every saved question and reply, newest first, with the cost, the filled Problem
  report and the hand-over marks (migration `20270901_459`), and a filter by Unit. Read only.
"""

from __future__ import annotations

from collections.abc import Callable
from datetime import datetime
from typing import Annotated, Any, Final, Protocol, TypeVar, cast
from uuid import UUID

import psycopg
from fastapi import APIRouter, Header, HTTPException, Query, Request, Response, status
from pydantic import BaseModel, ConfigDict, Field

from property_rental.access_control import (
    TENANT_HELPER_HISTORY_CAPABILITY,
    TENANT_HELPER_MANAGE_CAPABILITY,
)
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
_T = TypeVar("_T")


class TenantHelperNotFound(LookupError):
    """The Property is not there."""


class TenantHelperUnavailable(RuntimeError):
    """The database cannot be reached."""


class TenantHelperInvalid(ValueError):
    """A value breaks the approved rules; `code` is the database hint."""

    def __init__(self, code: str) -> None:
        super().__init__(code)
        self.code = code


class TenantHelperVersionConflict(UnitVersionConflict):
    """The settings changed since they were read (HTTP 412)."""


class TenantHelperSettingsChange(BaseModel):
    """The settings tab, all fields given (the tab always sends the whole tab)."""

    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)

    enabled: bool
    monthly_limit_usd_cents: int = Field(ge=0, le=100_000)
    daily_answers_per_tenant: int = Field(ge=1, le=200)
    reason: str = Field(min_length=1, max_length=REASON_MAX_LENGTH)


class TenantHelperFlow(Protocol):
    def settings(self, property_id: UUID) -> dict[str, Any]: ...

    def save(
        self,
        property_id: UUID,
        actor_id: str,
        expected_version: int,
        values: TenantHelperSettingsChange,
    ) -> dict[str, Any]: ...

    def month_cost(self, property_id: UUID) -> int: ...

    def history(
        self, property_id: UUID, unit_id: UUID | None, limit: int, before: datetime | None
    ) -> list[dict[str, Any]]: ...

    def units(self, property_id: UUID) -> list[dict[str, Any]]: ...


class UnavailableTenantHelperFlow:
    """Used when the app has no database."""

    def _fail(self) -> TenantHelperUnavailable:
        return TenantHelperUnavailable("Tenant helper persistence is not configured")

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
        self, property_id: UUID, unit_id: UUID | None, limit: int, before: datetime | None
    ) -> list[dict[str, Any]]:
        del property_id, unit_id, limit, before
        raise self._fail()

    def units(self, property_id: UUID) -> list[dict[str, Any]]:
        del property_id
        raise self._fail()


def _raise(exc: psycopg.Error) -> None:
    hint = str(getattr(exc.diag, "message_hint", "") or "")
    if exc.sqlstate == "40001":
        raise TenantHelperVersionConflict(-1) from exc
    if exc.sqlstate == "P0002":
        raise TenantHelperNotFound("Property") from exc
    if exc.sqlstate == "22023":
        raise TenantHelperInvalid(hint or "OUT_OF_RANGE") from exc
    raise TenantHelperUnavailable("Tenant helper persistence failed") from exc


class PostgresTenantHelperFlow:
    """Reads and saves through the definer functions of migrations 455 and 459."""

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
            raise TenantHelperUnavailable("Tenant helper answer is empty")
        return row[0]

    def settings(self, property_id: UUID) -> dict[str, Any]:
        found = self._one("SELECT app.tenant_helper_settings(%s)", (property_id,))
        if found is None:
            raise TenantHelperNotFound("Property")
        return cast(dict[str, Any], found)

    def save(
        self,
        property_id: UUID,
        actor_id: str,
        expected_version: int,
        values: TenantHelperSettingsChange,
    ) -> dict[str, Any]:
        return cast(
            dict[str, Any],
            self._one(
                "SELECT app.set_tenant_helper_settings(%s, %s, %s, %s, %s, %s, %s)",
                (
                    property_id,
                    actor_id,
                    expected_version,
                    values.enabled,
                    values.monthly_limit_usd_cents,
                    values.daily_answers_per_tenant,
                    values.reason,
                ),
            ),
        )

    def month_cost(self, property_id: UUID) -> int:
        return int(self._one("SELECT app.tenant_helper_month_cost(%s, NULL)", (property_id,)))

    def history(
        self, property_id: UUID, unit_id: UUID | None, limit: int, before: datetime | None
    ) -> list[dict[str, Any]]:
        return cast(
            list[dict[str, Any]],
            self._one(
                "SELECT app.tenant_helper_history(%s, %s, %s, %s)",
                (property_id, unit_id, limit, before),
            ),
        )

    def units(self, property_id: UUID) -> list[dict[str, Any]]:
        return cast(
            list[dict[str, Any]],
            self._one("SELECT app.tenant_helper_history_units(%s)", (property_id,)),
        )


def _expected_version(value: str | None, current: int) -> int:
    candidate = (value or "").strip()
    if len(candidate) >= 2 and candidate[0] == candidate[-1] == '"':
        candidate = candidate[1:-1]
    if not candidate.isdigit() or int(candidate) != current:
        raise TenantHelperVersionConflict(current)
    return current


def _card(settings: dict[str, Any], cost_micro: int) -> dict[str, object]:
    limit = int(settings["monthly_limit_usd_cents"])
    used = 0 if limit == 0 else min(999, (cost_micro * 100) // (limit * 10_000))
    return {
        "enabled": bool(settings["enabled"]),
        "monthly_limit_usd_cents": limit,
        "daily_answers_per_tenant": int(settings["daily_answers_per_tenant"]),
        "version": int(settings["version"]),
        "month_cost_micro_usd": cost_micro,
        "month_cost": usd_from_micro(cost_micro),
        "month_used_percent": used,
    }


def create_tenant_helper_router(
    resolver: ActorResolver, flow: TenantHelperFlow, settings: Settings
) -> APIRouter:
    """The Tenant helper settings tab (Owner) and the Tenant helper history (Owner, Manager)."""
    router = APIRouter(tags=["tenant-helper"])

    def allowed(request: Request, property_id: UUID, capability: str) -> AuthenticatedActor:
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
        except TenantHelperNotFound as exc:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND) from exc
        except TenantHelperInvalid as exc:
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_CONTENT, detail=exc.code
            ) from exc
        except TenantHelperUnavailable as exc:
            raise HTTPException(status_code=status.HTTP_503_SERVICE_UNAVAILABLE) from exc

    @router.get("/properties/{property_id}/tenant-helper")
    def read_settings(property_id: UUID, request: Request, response: Response) -> dict[str, object]:
        allowed(request, property_id, TENANT_HELPER_MANAGE_CAPABILITY)
        found = run(lambda: flow.settings(property_id))
        cost = run(lambda: flow.month_cost(property_id))
        response.headers["ETag"] = f'"{found["version"]}"'
        return {"data": _card(found, cost), "meta": meta(request)}

    @router.put("/properties/{property_id}/tenant-helper")
    def save_settings(
        property_id: UUID,
        change: TenantHelperSettingsChange,
        request: Request,
        response: Response,
        if_match: str | None = Header(default=None, alias="If-Match"),
    ) -> dict[str, object]:
        actor = allowed(request, property_id, TENANT_HELPER_MANAGE_CAPABILITY)
        require_browser_mutation(request, settings)
        current = run(lambda: flow.settings(property_id))
        expected = _expected_version(if_match, int(current["version"]))
        try:
            saved = run(lambda: flow.save(property_id, actor.actor_id, expected, change))
        except TenantHelperVersionConflict as exc:
            latest = run(lambda: flow.settings(property_id))
            raise TenantHelperVersionConflict(int(latest["version"])) from exc
        cost = run(lambda: flow.month_cost(property_id))
        response.headers["ETag"] = f'"{saved["version"]}"'
        return {"data": _card(saved, cost), "meta": meta(request)}

    @router.get("/properties/{property_id}/tenant-helper/history")
    def read_history(
        property_id: UUID,
        request: Request,
        unit_id: Annotated[UUID | None, Query()] = None,
        limit: Annotated[int, Query(ge=1, le=HISTORY_PAGE_MAX)] = 50,
        before: Annotated[datetime | None, Query()] = None,
    ) -> dict[str, object]:
        allowed(request, property_id, TENANT_HELPER_HISTORY_CAPABILITY)
        if before is not None and before.tzinfo is None:
            raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_CONTENT)
        items = run(lambda: flow.history(property_id, unit_id, limit, before))
        units = run(lambda: flow.units(property_id))
        page = [
            {**item, "cost": usd_from_micro(int(item.get("cost_micro_usd") or 0))} for item in items
        ]
        return {
            "data": {
                "items": page,
                "units": units,
                "next_before": page[-1]["occurred_at"] if len(page) == limit else None,
            },
            "meta": meta(request),
        }

    return router
