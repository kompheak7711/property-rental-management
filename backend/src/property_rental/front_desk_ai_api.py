"""Front desk AI step 6: the Owner's settings tab, the photos, the history and the drafts (DL-280).

Owner (Front desk AI thread, phases 1 to 5 agreed 24 Nov 2026):
- Settings, Front desk AI tab (right `front_desk_ai.manage`, the Owner only): on or off, the
  monthly AI cost limit with the cost used this month, the answers per person per day, the days
  the AI remembers, the months chats are kept, the office days shared with the Tenant helper,
  and the photos of each Unit type. Each change needs a reason and is audited by the database;
  the settings and the office days also need the current version (If-Match).
- Administration, Front desk AI history (right `front_desk_ai.history`, the Owner and the
  Manager): every saved question and reply, newest first, with the cost; a filter by language.
- Contact office (right `telegram.contact`): the front desk discards the AI's draft reply.
"""

from __future__ import annotations

import base64
import binascii
from collections.abc import Callable
from datetime import datetime, time
from typing import Annotated, Any, Final, Literal, Protocol, TypeVar, cast
from uuid import UUID

import psycopg
from fastapi import APIRouter, Header, HTTPException, Query, Request, Response, status
from pydantic import BaseModel, ConfigDict, Field, StringConstraints

from property_rental.access_control import (
    FRONT_DESK_AI_HISTORY_CAPABILITY,
    FRONT_DESK_AI_MANAGE_CAPABILITY,
)
from property_rental.ai_manager_api import usd_from_micro
from property_rental.api_refusals import Refusal, RefusedRequest
from property_rental.browser_security import require_browser_mutation
from property_rental.front_desk_photo import FrontDeskPhotoError, to_jpeg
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
TELEGRAM_CONTACT_CAPABILITY: Final = "telegram.contact"
# What the screen says for each refused photo (a fixed code; never the file's content).
PHOTO_PROBLEMS: Final = {
    "file_unreadable": "The file could not be read",
    "file_type_not_allowed": "Use a JPG, PNG or WebP photo",
    "file_type_mismatch": "The file is not the kind of photo it says",
    "file_empty": "The file is empty",
    "file_too_large": "The photo is larger than 15 MB",
    "picture_too_large": "The photo has too many pixels",
    "picture_unreadable": "The photo could not be read",
    "picture_too_small": "The photo is smaller than 100 pixels a side",
    "picture_too_thin": "The photo is too long and thin",
    "TOO_MANY": "A Unit type has at most 5 photos",
    "SAME_PHOTO": "This photo is already shown for the type",
    "OUT_OF_RANGE": "The photo does not fit",
}
_T = TypeVar("_T")

Reason = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=500)]


class FrontDeskNotFound(LookupError):
    """The Property, Unit type, photo or draft is not there."""


class FrontDeskUnavailable(RuntimeError):
    """The database cannot be reached."""


class FrontDeskInvalid(ValueError):
    """A value breaks the approved rules; `code` is the database hint."""

    def __init__(self, code: str) -> None:
        super().__init__(code)
        self.code = code


class FrontDeskVersionConflict(UnitVersionConflict):
    """The settings or office days changed since they were read (HTTP 412)."""


class _Body(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)


class FrontDeskSettingsChange(_Body):
    """The settings tab, all fields given (the tab always sends the whole card)."""

    enabled: bool
    monthly_limit_usd_cents: int = Field(ge=0, le=100_000)
    daily_answers_per_person: int = Field(ge=1, le=200)
    memory_days: int = Field(ge=1, le=30)
    keep_months: int = Field(ge=1, le=60)
    reason: Reason


class OfficeDaysChange(_Body):
    """The office days and hours shared by the Front desk AI and the Tenant helper."""

    open_weekdays: list[Annotated[int, Field(ge=1, le=7)]] = Field(min_length=1, max_length=7)
    morning_opens: time
    morning_closes: time
    afternoon_opens: time
    afternoon_closes: time
    reason: Reason


class PhotoUpload(_Body):
    unit_type: Annotated[str, StringConstraints(pattern=r"^[A-Z0-9][A-Z0-9_]{0,39}$")]
    media_type: Literal["image/jpeg", "image/png", "image/webp"]
    content_base64: Annotated[str, StringConstraints(min_length=4, max_length=21_000_000)]
    reason: Reason


class ReasonOnly(_Body):
    reason: Reason


class FrontDeskFlow(Protocol):
    def settings(self, property_id: UUID) -> dict[str, Any]: ...

    def save(
        self, property_id: UUID, actor_id: str, expected: int, values: FrontDeskSettingsChange
    ) -> dict[str, Any]: ...

    def month_cost(self, property_id: UUID) -> int: ...

    def office_days(self, property_id: UUID) -> dict[str, Any]: ...

    def save_office_days(
        self, property_id: UUID, actor_id: str, expected: int, values: OfficeDaysChange
    ) -> dict[str, Any]: ...

    def photos(self, property_id: UUID) -> list[dict[str, Any]]: ...

    def photo(self, property_id: UUID, photo_id: UUID) -> bytes | None: ...

    def add_photo(
        self,
        property_id: UUID,
        actor_id: str,
        unit_type: str,
        picture: tuple[bytes, int, int],
        reason: str,
    ) -> dict[str, Any]: ...

    def remove_photo(
        self, property_id: UUID, actor_id: str, photo_id: UUID, reason: str
    ) -> dict[str, Any]: ...

    def history(
        self, property_id: UUID, language: str | None, limit: int, before: datetime | None
    ) -> list[dict[str, Any]]: ...

    def discard_draft(
        self, property_id: UUID, actor_id: str, message_id: UUID, reason: str
    ) -> dict[str, Any]: ...


class UnavailableFrontDeskFlow:
    """Used when the app has no database: every call answers 503."""

    def __getattr__(self, name: str) -> Callable[..., Any]:
        def fail(*_: object, **__: object) -> Any:
            raise FrontDeskUnavailable("Front desk AI persistence is not configured")

        return fail


def _raise(exc: psycopg.Error) -> None:
    hint = str(getattr(exc.diag, "message_hint", "") or "")
    if exc.sqlstate == "40001":
        raise FrontDeskVersionConflict(-1) from exc
    if exc.sqlstate == "P0002":
        raise FrontDeskNotFound("Front desk AI") from exc
    if exc.sqlstate in {"22023", "22007", "22008"}:
        raise FrontDeskInvalid(hint or "OUT_OF_RANGE") from exc
    if exc.sqlstate == "42501":
        raise FrontDeskNotFound("Front desk AI") from exc
    raise FrontDeskUnavailable("Front desk AI persistence failed") from exc


class PostgresFrontDeskFlow:
    """Reads and saves through the definer functions of migrations 461, 464 and 465."""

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
            raise FrontDeskUnavailable("Front desk AI answer is empty")
        return row[0]

    def settings(self, property_id: UUID) -> dict[str, Any]:
        found = self._one("SELECT app.front_desk_ai_settings(%s)", (property_id,))
        if found is None:
            raise FrontDeskNotFound("Property")
        return cast(dict[str, Any], found)

    def save(
        self, property_id: UUID, actor_id: str, expected: int, values: FrontDeskSettingsChange
    ) -> dict[str, Any]:
        return cast(
            dict[str, Any],
            self._one(
                "SELECT app.set_front_desk_ai_settings(%s, %s, %s, %s, %s, %s, %s, %s, %s)",
                (
                    property_id,
                    actor_id,
                    expected,
                    values.enabled,
                    values.monthly_limit_usd_cents,
                    values.daily_answers_per_person,
                    values.memory_days,
                    values.keep_months,
                    values.reason,
                ),
            ),
        )

    def month_cost(self, property_id: UUID) -> int:
        return int(self._one("SELECT app.front_desk_ai_month_cost(%s, NULL)", (property_id,)))

    def office_days(self, property_id: UUID) -> dict[str, Any]:
        found = self._one("SELECT app.office_days(%s)", (property_id,))
        if found is None:
            raise FrontDeskNotFound("Property")
        return cast(dict[str, Any], found)

    def save_office_days(
        self, property_id: UUID, actor_id: str, expected: int, values: OfficeDaysChange
    ) -> dict[str, Any]:
        return cast(
            dict[str, Any],
            self._one(
                "SELECT app.set_office_days(%s, %s, %s, %s::smallint[], %s, %s, %s, %s, %s)",
                (
                    property_id,
                    actor_id,
                    expected,
                    values.open_weekdays,
                    values.morning_opens,
                    values.morning_closes,
                    values.afternoon_opens,
                    values.afternoon_closes,
                    values.reason,
                ),
            ),
        )

    def photos(self, property_id: UUID) -> list[dict[str, Any]]:
        return cast(
            list[dict[str, Any]],
            self._one("SELECT app.front_desk_ai_photo_list(%s)", (property_id,)),
        )

    def photo(self, property_id: UUID, photo_id: UUID) -> bytes | None:
        found = self._one("SELECT app.front_desk_ai_photo(%s, %s)", (property_id, photo_id))
        return None if found is None else bytes(found)

    def add_photo(
        self,
        property_id: UUID,
        actor_id: str,
        unit_type: str,
        picture: tuple[bytes, int, int],
        reason: str,
    ) -> dict[str, Any]:
        jpeg, width, height = picture
        return cast(
            dict[str, Any],
            self._one(
                "SELECT app.add_front_desk_ai_photo(%s, %s, %s, %s, %s, %s, %s)",
                (property_id, actor_id, unit_type, jpeg, width, height, reason),
            ),
        )

    def remove_photo(
        self, property_id: UUID, actor_id: str, photo_id: UUID, reason: str
    ) -> dict[str, Any]:
        return cast(
            dict[str, Any],
            self._one(
                "SELECT app.remove_front_desk_ai_photo(%s, %s, %s, %s)",
                (property_id, actor_id, photo_id, reason),
            ),
        )

    def history(
        self, property_id: UUID, language: str | None, limit: int, before: datetime | None
    ) -> list[dict[str, Any]]:
        return cast(
            list[dict[str, Any]],
            self._one(
                "SELECT app.front_desk_ai_history(%s, %s, %s, %s)",
                (property_id, language, limit, before),
            ),
        )

    def discard_draft(
        self, property_id: UUID, actor_id: str, message_id: UUID, reason: str
    ) -> dict[str, Any]:
        return cast(
            dict[str, Any],
            self._one(
                "SELECT app.front_desk_ai_discard_draft(%s, %s, %s, %s)",
                (property_id, actor_id, message_id, reason),
            ),
        )


def _photo_refused(code: str) -> RefusedRequest:
    """A refused photo, coded FRONT_DESK_PHOTO_<CODE> for the screen."""
    return RefusedRequest(
        Refusal(
            status.HTTP_422_UNPROCESSABLE_CONTENT,
            "FRONT_DESK_PHOTO_" + code.upper(),
            PHOTO_PROBLEMS.get(code, "The photo is invalid"),
        )
    )


def _expected_version(value: str | None, current: int) -> int:
    candidate = (value or "").strip()
    if len(candidate) >= 2 and candidate[0] == candidate[-1] == '"':
        candidate = candidate[1:-1]
    if not candidate.isdigit() or int(candidate) != current:
        raise FrontDeskVersionConflict(current)
    return current


def _card(settings: dict[str, Any], cost_micro: int) -> dict[str, object]:
    limit = int(settings["monthly_limit_usd_cents"])
    used = 0 if limit == 0 else min(999, (cost_micro * 100) // (limit * 10_000))
    return {
        "enabled": bool(settings["enabled"]),
        "monthly_limit_usd_cents": limit,
        "daily_answers_per_person": int(settings["daily_answers_per_person"]),
        "memory_days": int(settings["memory_days"]),
        "keep_months": int(settings["keep_months"]),
        "version": int(settings["version"]),
        "month_cost_micro_usd": cost_micro,
        "month_cost": usd_from_micro(cost_micro),
        "month_used_percent": used,
    }


def _days(found: dict[str, Any]) -> dict[str, object]:
    keys = ("morning_opens", "morning_closes", "afternoon_opens", "afternoon_closes")
    return {
        "open_weekdays": [int(day) for day in found["open_weekdays"]],
        **{key: str(found[key]) for key in keys},
        "version": int(found["version"]),
    }


def create_front_desk_ai_router(
    resolver: ActorResolver, flow: FrontDeskFlow, settings: Settings
) -> APIRouter:
    """The Front desk AI settings tab (Owner), its history (Owner, Manager) and the Contact
    office draft discard (front desk)."""
    router = APIRouter(tags=["front-desk-ai"])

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
        except FrontDeskNotFound as exc:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND) from exc
        except FrontDeskInvalid as exc:
            if exc.code in PHOTO_PROBLEMS:
                raise _photo_refused(exc.code) from exc
            raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_CONTENT) from exc
        except FrontDeskUnavailable as exc:
            raise HTTPException(status_code=status.HTTP_503_SERVICE_UNAVAILABLE) from exc

    base = "/properties/{property_id}/front-desk-ai"

    @router.get(base)
    def read_settings(property_id: UUID, request: Request, response: Response) -> dict[str, object]:
        allowed(request, property_id, FRONT_DESK_AI_MANAGE_CAPABILITY)
        found = run(lambda: flow.settings(property_id))
        cost = run(lambda: flow.month_cost(property_id))
        response.headers["ETag"] = f'"{found["version"]}"'
        return {"data": _card(found, cost), "meta": meta(request)}

    @router.put(base)
    def save_settings(
        property_id: UUID,
        change: FrontDeskSettingsChange,
        request: Request,
        response: Response,
        if_match: str | None = Header(default=None, alias="If-Match"),
    ) -> dict[str, object]:
        actor = allowed(request, property_id, FRONT_DESK_AI_MANAGE_CAPABILITY)
        require_browser_mutation(request, settings)
        current = run(lambda: flow.settings(property_id))
        expected = _expected_version(if_match, int(current["version"]))
        try:
            saved = run(lambda: flow.save(property_id, actor.actor_id, expected, change))
        except FrontDeskVersionConflict as exc:
            latest = run(lambda: flow.settings(property_id))
            raise FrontDeskVersionConflict(int(latest["version"])) from exc
        cost = run(lambda: flow.month_cost(property_id))
        response.headers["ETag"] = f'"{saved["version"]}"'
        return {"data": _card(saved, cost), "meta": meta(request)}

    @router.get(base + "/office-days")
    def read_office_days(
        property_id: UUID, request: Request, response: Response
    ) -> dict[str, object]:
        allowed(request, property_id, FRONT_DESK_AI_MANAGE_CAPABILITY)
        found = run(lambda: flow.office_days(property_id))
        response.headers["ETag"] = f'"{found["version"]}"'
        return {"data": _days(found), "meta": meta(request)}

    @router.put(base + "/office-days")
    def save_office_days(
        property_id: UUID,
        change: OfficeDaysChange,
        request: Request,
        response: Response,
        if_match: str | None = Header(default=None, alias="If-Match"),
    ) -> dict[str, object]:
        actor = allowed(request, property_id, FRONT_DESK_AI_MANAGE_CAPABILITY)
        require_browser_mutation(request, settings)
        current = run(lambda: flow.office_days(property_id))
        expected = _expected_version(if_match, int(current["version"]))
        try:
            saved = run(
                lambda: flow.save_office_days(property_id, actor.actor_id, expected, change)
            )
        except FrontDeskVersionConflict as exc:
            latest = run(lambda: flow.office_days(property_id))
            raise FrontDeskVersionConflict(int(latest["version"])) from exc
        response.headers["ETag"] = f'"{saved["version"]}"'
        return {"data": _days(saved), "meta": meta(request)}

    @router.get(base + "/photos")
    def read_photos(property_id: UUID, request: Request) -> dict[str, object]:
        allowed(request, property_id, FRONT_DESK_AI_MANAGE_CAPABILITY)
        return {"data": {"types": run(lambda: flow.photos(property_id))}, "meta": meta(request)}

    @router.get(base + "/photos/{photo_id}")
    def read_photo(property_id: UUID, photo_id: UUID, request: Request) -> Response:
        allowed(request, property_id, FRONT_DESK_AI_MANAGE_CAPABILITY)
        found = run(lambda: flow.photo(property_id, photo_id))
        if found is None:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND)
        return Response(
            content=found,
            media_type="image/jpeg",
            headers={"Cache-Control": "private, max-age=3600"},
        )

    @router.post(base + "/photos", status_code=status.HTTP_201_CREATED)
    def add_photo(property_id: UUID, upload: PhotoUpload, request: Request) -> dict[str, object]:
        actor = allowed(request, property_id, FRONT_DESK_AI_MANAGE_CAPABILITY)
        require_browser_mutation(request, settings)
        try:
            content = base64.b64decode(upload.content_base64, validate=True)
        except (binascii.Error, ValueError) as exc:
            raise _photo_refused("file_unreadable") from exc
        try:
            picture = to_jpeg(content, upload.media_type)
        except FrontDeskPhotoError as exc:
            raise _photo_refused(str(exc)) from exc
        added = run(
            lambda: flow.add_photo(
                property_id, actor.actor_id, upload.unit_type, picture, upload.reason
            )
        )
        return {"data": added, "meta": meta(request)}

    @router.post(base + "/photos/{photo_id}/remove")
    def remove_photo(
        property_id: UUID, photo_id: UUID, change: ReasonOnly, request: Request
    ) -> dict[str, object]:
        actor = allowed(request, property_id, FRONT_DESK_AI_MANAGE_CAPABILITY)
        require_browser_mutation(request, settings)
        removed = run(
            lambda: flow.remove_photo(property_id, actor.actor_id, photo_id, change.reason)
        )
        return {"data": removed, "meta": meta(request)}

    @router.get(base + "/history")
    def read_history(
        property_id: UUID,
        request: Request,
        language: Annotated[Literal["km", "en", "zh", "ko"] | None, Query()] = None,
        limit: Annotated[int, Query(ge=1, le=HISTORY_PAGE_MAX)] = 50,
        before: Annotated[datetime | None, Query()] = None,
    ) -> dict[str, object]:
        allowed(request, property_id, FRONT_DESK_AI_HISTORY_CAPABILITY)
        if before is not None and before.tzinfo is None:
            raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_CONTENT)
        items = run(lambda: flow.history(property_id, language, limit, before))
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

    @router.post(base + "/drafts/{message_id}/discard")
    def discard_draft(
        property_id: UUID, message_id: UUID, change: ReasonOnly, request: Request
    ) -> dict[str, object]:
        actor = allowed(request, property_id, TELEGRAM_CONTACT_CAPABILITY)
        require_browser_mutation(request, settings)
        done = run(
            lambda: flow.discard_draft(property_id, actor.actor_id, message_id, change.reason)
        )
        return {"data": done, "meta": meta(request)}

    return router
