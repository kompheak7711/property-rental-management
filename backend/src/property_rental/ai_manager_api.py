"""AI Manager step 3: the Owner's settings card and "AI Manager history" (DL-263).

Owner (AI staff thread, phases 1 to 4 agreed 21 Nov 2026): only the Owner (right
`ai_manager.manage`) sees and changes the AI Manager settings and reads every saved message. A
change needs a reason and the current version (If-Match) and is audited by the database
(migration `20270823_449`). The month's AI cost is the sum of the saved messages, in
micro-dollars; it is shown as exact USD text.

AI Manager upgrade step 1 (DL-288, migration `20270916_473`): the card's "Manager's Telegram"
line. The Owner picks the Manager's app user (an active user, not the Owner, who holds "AI
office") and types the Manager's Telegram account; clearing both stops the Manager's chat.

AI Manager upgrade step 6 (DL-291): the card's "Day review and needs attention" lines: the day
review time (18:00), the urgent repair warning time and the "needs attention" numbers, saved by
`app.set_ai_manager_review` (migration `20270916_473`) with the version and a reason.
"""

from __future__ import annotations

import re
from collections.abc import Callable
from datetime import datetime, time
from typing import Annotated, Any, Final, Protocol, TypeVar, cast
from uuid import UUID

import psycopg
from fastapi import APIRouter, Header, HTTPException, Query, Request, Response, status
from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

from property_rental.access_control import AI_MANAGER_CAPABILITY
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
_TIME = re.compile(r"^([01]\d|2[0-3]):[0-5]\d$")


class AiManagerNotFound(LookupError):
    """The Property is not there."""


class AiManagerUnavailable(RuntimeError):
    """The database cannot be reached."""


class AiManagerInvalid(ValueError):
    """A value breaks the approved rules; `code` is the database hint."""

    def __init__(self, code: str) -> None:
        super().__init__(code)
        self.code = code


class AiManagerVersionConflict(UnitVersionConflict):
    """The settings changed since they were read (HTTP 412)."""


class AiManagerFlow(Protocol):
    def settings(self, property_id: UUID) -> dict[str, Any]: ...

    def save(
        self,
        property_id: UUID,
        actor_id: str,
        expected_version: int,
        values: AiManagerSettingsChange,
    ) -> dict[str, Any]: ...

    def month_cost(self, property_id: UUID) -> int: ...

    def history(
        self, property_id: UUID, limit: int, before: datetime | None
    ) -> list[dict[str, Any]]: ...

    def manager_choices(self, property_id: UUID) -> list[dict[str, Any]]: ...

    def save_manager(
        self,
        property_id: UUID,
        actor_id: str,
        expected_version: int,
        values: AiManagerManagerChange,
    ) -> dict[str, Any]: ...

    def save_review(
        self,
        property_id: UUID,
        actor_id: str,
        expected_version: int,
        values: AiManagerReviewChange,
    ) -> dict[str, Any]: ...


class UnavailableAiManagerFlow:
    """Used when the app has no database."""

    def _fail(self) -> AiManagerUnavailable:
        return AiManagerUnavailable("AI Manager persistence is not configured")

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
        self, property_id: UUID, limit: int, before: datetime | None
    ) -> list[dict[str, Any]]:
        del property_id, limit, before
        raise self._fail()

    def manager_choices(self, property_id: UUID) -> list[dict[str, Any]]:
        del property_id
        raise self._fail()

    def save_manager(self, property_id: UUID, *_: object) -> dict[str, Any]:
        del property_id
        raise self._fail()

    def save_review(self, property_id: UUID, *_: object) -> dict[str, Any]:
        del property_id
        raise self._fail()


class AiManagerSettingsChange(BaseModel):
    """The settings card, all fields given (the card always sends the whole card)."""

    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)

    enabled: bool
    owner_telegram_user_id: int | None = Field(default=None, ge=1, le=9_999_999_999_999)
    report_time: str
    big_payment_usd_cents: int = Field(ge=1, le=100_000_000)
    quiet_from: str
    quiet_until: str
    monthly_limit_usd_cents: int = Field(ge=0, le=100_000)
    reason: str = Field(min_length=1, max_length=REASON_MAX_LENGTH)

    @field_validator("report_time", "quiet_from", "quiet_until")
    @classmethod
    def _clock(cls, value: str) -> str:
        if not _TIME.fullmatch(value):
            raise ValueError("a time is HH:MM")
        return value

    @model_validator(mode="after")
    def _account_when_on(self) -> AiManagerSettingsChange:
        # Turning the AI Manager on needs the Owner's Telegram account (OWNER_ACCOUNT_NEEDED).
        if self.enabled and self.owner_telegram_user_id is None:
            raise ValueError("turning on needs the Owner's Telegram account")
        return self


class AiManagerManagerChange(BaseModel):
    """The "Manager's Telegram" line: the app user and the account together, or neither."""

    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)

    manager_actor_id: UUID | None = None
    manager_telegram_user_id: int | None = Field(default=None, ge=1, le=9_999_999_999_999)
    reason: str = Field(min_length=1, max_length=REASON_MAX_LENGTH)

    @model_validator(mode="after")
    def _both_or_neither(self) -> AiManagerManagerChange:
        if (self.manager_actor_id is None) != (self.manager_telegram_user_id is None):
            raise ValueError("pick the Manager's app user and type the Telegram account")
        return self


class AiManagerReviewChange(BaseModel):
    """DL-291: the day review time and the "needs attention" numbers (the ranges of 473)."""

    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)

    day_review_time: str
    urgent_repair_minutes: int = Field(ge=15, le=1440)
    repair_urgent_days: int = Field(ge=1, le=30)
    repair_normal_days: int = Field(ge=1, le=60)
    repeat_problem_count: int = Field(ge=2, le=20)
    repeat_problem_days: int = Field(ge=7, le=365)
    meter_late_days: int = Field(ge=1, le=15)
    late_count_per_week: int = Field(ge=1, le=7)
    expense_wait_days: int = Field(ge=1, le=30)
    reason: str = Field(min_length=1, max_length=REASON_MAX_LENGTH)

    @field_validator("day_review_time")
    @classmethod
    def _clock(cls, value: str) -> str:
        if not _TIME.fullmatch(value):
            raise ValueError("a time is HH:MM")
        return value


REVIEW_KEYS: Final = (
    "day_review_time",
    "urgent_repair_minutes",
    "repair_urgent_days",
    "repair_normal_days",
    "repeat_problem_count",
    "repeat_problem_days",
    "meter_late_days",
    "late_count_per_week",
    "expense_wait_days",
)
# The 473 defaults, for a card read before the review lines were ever saved.
REVIEW_DEFAULTS: Final[dict[str, object]] = {
    "day_review_time": "18:00",
    "urgent_repair_minutes": 60,
    "repair_urgent_days": 1,
    "repair_normal_days": 3,
    "repeat_problem_count": 3,
    "repeat_problem_days": 30,
    "meter_late_days": 1,
    "late_count_per_week": 2,
    "expense_wait_days": 2,
}


def _clock(value: str) -> time:
    hours, minutes = value.split(":")
    return time(int(hours), int(minutes))


def _raise(exc: psycopg.Error) -> None:
    hint = str(getattr(exc.diag, "message_hint", "") or "")
    if exc.sqlstate == "40001":
        raise AiManagerVersionConflict(-1) from exc
    if exc.sqlstate == "P0002":
        raise AiManagerNotFound("Property") from exc
    if exc.sqlstate == "22023":
        raise AiManagerInvalid(hint or "OUT_OF_RANGE") from exc
    raise AiManagerUnavailable("AI Manager persistence failed") from exc


class PostgresAiManagerFlow:
    """Reads and saves through the definer functions of migration `20270823_449`."""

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
            raise AiManagerUnavailable("AI Manager answer is empty")
        return row[0]

    def settings(self, property_id: UUID) -> dict[str, Any]:
        found = self._one("SELECT app.ai_manager_settings(%s)", (property_id,))
        if found is None:
            raise AiManagerNotFound("Property")
        return cast(dict[str, Any], found)

    def save(
        self,
        property_id: UUID,
        actor_id: str,
        expected_version: int,
        values: AiManagerSettingsChange,
    ) -> dict[str, Any]:
        return cast(
            dict[str, Any],
            self._one(
                "SELECT app.set_ai_manager_settings(%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s)",
                (
                    property_id,
                    actor_id,
                    expected_version,
                    values.enabled,
                    values.owner_telegram_user_id,
                    _clock(values.report_time),
                    values.big_payment_usd_cents,
                    _clock(values.quiet_from),
                    _clock(values.quiet_until),
                    values.monthly_limit_usd_cents,
                    values.reason,
                ),
            ),
        )

    def month_cost(self, property_id: UUID) -> int:
        return int(self._one("SELECT app.ai_manager_month_cost(%s, NULL)", (property_id,)))

    def history(
        self, property_id: UUID, limit: int, before: datetime | None
    ) -> list[dict[str, Any]]:
        return cast(
            list[dict[str, Any]],
            self._one("SELECT app.ai_manager_history(%s, %s, %s)", (property_id, limit, before)),
        )

    def manager_choices(self, property_id: UUID) -> list[dict[str, Any]]:
        return cast(
            list[dict[str, Any]],
            self._one("SELECT app.ai_manager_manager_choices(%s)", (property_id,)),
        )

    def save_review(
        self,
        property_id: UUID,
        actor_id: str,
        expected_version: int,
        values: AiManagerReviewChange,
    ) -> dict[str, Any]:
        return cast(
            dict[str, Any],
            self._one(
                "SELECT app.set_ai_manager_review(%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, "
                "%s)",
                (
                    property_id,
                    actor_id,
                    expected_version,
                    _clock(values.day_review_time),
                    values.urgent_repair_minutes,
                    values.repair_urgent_days,
                    values.repair_normal_days,
                    values.repeat_problem_count,
                    values.repeat_problem_days,
                    values.meter_late_days,
                    values.late_count_per_week,
                    values.expense_wait_days,
                    values.reason,
                ),
            ),
        )

    def save_manager(
        self,
        property_id: UUID,
        actor_id: str,
        expected_version: int,
        values: AiManagerManagerChange,
    ) -> dict[str, Any]:
        return cast(
            dict[str, Any],
            self._one(
                "SELECT app.set_ai_manager_manager(%s, %s, %s, %s, %s, %s)",
                (
                    property_id,
                    actor_id,
                    expected_version,
                    values.manager_actor_id,
                    values.manager_telegram_user_id,
                    values.reason,
                ),
            ),
        )


def usd_from_micro(micro: int) -> str:
    """Exact USD text from micro-dollars, to the cent, rounded up: 34000 -> "$0.04"."""
    cents = -(-micro // 10_000)
    whole, part = divmod(cents, 100)
    return f"${whole:,}.{part:02d}"


def _expected_version(value: str | None, current: int) -> int:
    candidate = (value or "").strip()
    if len(candidate) >= 2 and candidate[0] == candidate[-1] == '"':
        candidate = candidate[1:-1]
    if not candidate.isdigit() or int(candidate) != current:
        raise AiManagerVersionConflict(current)
    return current


def _card(
    settings: dict[str, Any], cost_micro: int, choices: list[dict[str, Any]]
) -> dict[str, object]:
    limit = int(settings["monthly_limit_usd_cents"])
    used = 0 if limit == 0 else min(999, (cost_micro * 100) // (limit * 10_000))
    return {
        "enabled": bool(settings["enabled"]),
        "owner_telegram_user_id": settings["owner_telegram_user_id"],
        "report_time": settings["report_time"],
        "big_payment_usd_cents": settings["big_payment_usd_cents"],
        "quiet_from": settings["quiet_from"],
        "quiet_until": settings["quiet_until"],
        "monthly_limit_usd_cents": limit,
        "version": int(settings["version"]),
        "month_cost_micro_usd": cost_micro,
        "month_cost": usd_from_micro(cost_micro),
        "month_used_percent": used,
        # DL-288: the "Manager's Telegram" line.
        "manager_actor_id": settings.get("manager_actor_id"),
        "manager_name": settings.get("manager_name"),
        "manager_telegram_user_id": settings.get("manager_telegram_user_id"),
        "manager_language": settings.get("manager_language"),
        "manager_choices": [
            {"actor_id": str(choice["actor_id"]), "name": str(choice["name"])} for choice in choices
        ],
        # DL-291: the "Day review and needs attention" lines.
        **{key: settings.get(key, REVIEW_DEFAULTS[key]) for key in REVIEW_KEYS},
    }


def create_ai_manager_router(
    resolver: ActorResolver, flow: AiManagerFlow, settings: Settings
) -> APIRouter:
    """Owner-only: the AI Manager settings card and the AI Manager history page."""
    router = APIRouter(tags=["ai-manager"])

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
        except AiManagerNotFound as exc:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND) from exc
        except AiManagerInvalid as exc:
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_CONTENT, detail=exc.code
            ) from exc
        except AiManagerUnavailable as exc:
            raise HTTPException(status_code=status.HTTP_503_SERVICE_UNAVAILABLE) from exc

    @router.get("/properties/{property_id}/ai-manager")
    def read_settings(property_id: UUID, request: Request, response: Response) -> dict[str, object]:
        owner(request, property_id)
        found = run(lambda: flow.settings(property_id))
        cost = run(lambda: flow.month_cost(property_id))
        choices = run(lambda: flow.manager_choices(property_id))
        response.headers["ETag"] = f'"{found["version"]}"'
        return {"data": _card(found, cost, choices), "meta": meta(request)}

    @router.put("/properties/{property_id}/ai-manager")
    def save_settings(
        property_id: UUID,
        change: AiManagerSettingsChange,
        request: Request,
        response: Response,
        if_match: str | None = Header(default=None, alias="If-Match"),
    ) -> dict[str, object]:
        actor = owner(request, property_id)
        require_browser_mutation(request, settings)
        current = run(lambda: flow.settings(property_id))
        expected = _expected_version(if_match, int(current["version"]))
        try:
            saved = run(lambda: flow.save(property_id, actor.actor_id, expected, change))
        except AiManagerVersionConflict as exc:
            latest = run(lambda: flow.settings(property_id))
            raise AiManagerVersionConflict(int(latest["version"])) from exc
        cost = run(lambda: flow.month_cost(property_id))
        choices = run(lambda: flow.manager_choices(property_id))
        response.headers["ETag"] = f'"{saved["version"]}"'
        return {"data": _card(saved, cost, choices), "meta": meta(request)}

    @router.put("/properties/{property_id}/ai-manager/manager")
    def save_manager(
        property_id: UUID,
        change: AiManagerManagerChange,
        request: Request,
        response: Response,
        if_match: str | None = Header(default=None, alias="If-Match"),
    ) -> dict[str, object]:
        """DL-288: the Owner sets or clears the Manager in the AI Manager bot."""
        actor = owner(request, property_id)
        require_browser_mutation(request, settings)
        current = run(lambda: flow.settings(property_id))
        expected = _expected_version(if_match, int(current["version"]))
        try:
            saved = run(lambda: flow.save_manager(property_id, actor.actor_id, expected, change))
        except AiManagerVersionConflict as exc:
            latest = run(lambda: flow.settings(property_id))
            raise AiManagerVersionConflict(int(latest["version"])) from exc
        cost = run(lambda: flow.month_cost(property_id))
        choices = run(lambda: flow.manager_choices(property_id))
        response.headers["ETag"] = f'"{saved["version"]}"'
        return {"data": _card(saved, cost, choices), "meta": meta(request)}

    @router.put("/properties/{property_id}/ai-manager/review")
    def save_review(
        property_id: UUID,
        change: AiManagerReviewChange,
        request: Request,
        response: Response,
        if_match: str | None = Header(default=None, alias="If-Match"),
    ) -> dict[str, object]:
        """DL-291: the Owner sets the day review time and the "needs attention" numbers."""
        actor = owner(request, property_id)
        require_browser_mutation(request, settings)
        current = run(lambda: flow.settings(property_id))
        expected = _expected_version(if_match, int(current["version"]))
        try:
            saved = run(lambda: flow.save_review(property_id, actor.actor_id, expected, change))
        except AiManagerVersionConflict as exc:
            latest = run(lambda: flow.settings(property_id))
            raise AiManagerVersionConflict(int(latest["version"])) from exc
        cost = run(lambda: flow.month_cost(property_id))
        choices = run(lambda: flow.manager_choices(property_id))
        response.headers["ETag"] = f'"{saved["version"]}"'
        return {"data": _card(saved, cost, choices), "meta": meta(request)}

    @router.get("/properties/{property_id}/ai-manager/history")
    def read_history(
        property_id: UUID,
        request: Request,
        limit: Annotated[int, Query(ge=1, le=HISTORY_PAGE_MAX)] = 50,
        before: Annotated[datetime | None, Query()] = None,
    ) -> dict[str, object]:
        owner(request, property_id)
        if before is not None and before.tzinfo is None:
            raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_CONTENT)
        items = run(lambda: flow.history(property_id, limit, before))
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
