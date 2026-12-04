"""Authenticated, Property-scoped Unit API and immutable Unit timeline."""

from __future__ import annotations

from dataclasses import asdict, replace
from decimal import Decimal
from typing import Annotated, Final, Literal
from uuid import UUID

from fastapi import APIRouter, Header, HTTPException, Query, Request, Response, status
from pydantic import BaseModel, ConfigDict, Field, field_validator

from property_rental.access_control import SETTINGS_MANAGE_CAPABILITY, UNITS_READ_CAPABILITY
from property_rental.browser_security import require_browser_mutation
from property_rental.identity import (
    ActorResolver,
    AuthenticatedActor,
    AuthorizationRequirement,
    is_authorized,
)
from property_rental.settings import Settings
from property_rental.unit import (
    HELD_UNIT_STATUSES,
    UNIT_MAX_FEATURE_COUNT,
    UNIT_MAX_FEATURES,
    UNIT_MAX_ROOMS,
    UNIT_NOTES_MAX_LENGTH,
    UNIT_SETUP_CODE,
    Unit,
    UnitStatus,
)
from property_rental.unit_resource import (
    UnitDetails,
    UnitInUseForRenting,
    UnitResourceFlow,
    UnitResourceInvalid,
    UnitResourceNotFound,
    UnitResourceUnavailable,
    UnitSetupItem,
    UnitSetupItemInUse,
    UnitVersionConflict,
    _features_json,
    _size_json,
)

UNIT_MANAGE_CAPABILITY: Final = "property.manage"


# DL-075 answer 10 and DL-074 answer 2: the Owner or a user ticked for Settings access.
UNIT_SETUP_MANAGE_CAPABILITY: Final = SETTINGS_MANAGE_CAPABILITY


UnitSetupListKind = Literal[
    "FLOOR",
    "UNIT_TYPE",
    "VIEW",
    "KITCHEN",
    "ROOM_FEATURE",
    "FEATURE_TYPE",
    "UNIT_FEATURE",
    "ITEM_TYPE",
    "PARKING_TYPE",
]


UNIT_SETUP_LIST_KINDS: Final[tuple[UnitSetupListKind, ...]] = (
    "FLOOR",
    "UNIT_TYPE",
    "VIEW",
    "KITCHEN",
    "ROOM_FEATURE",
    # V1.1 (DL-115 (I)): Unit features with their Feature types, and the inventory Item types.
    "FEATURE_TYPE",
    "UNIT_FEATURE",
    "ITEM_TYPE",
    # DL-253: the Parking Types of parking spaces.
    "PARKING_TYPE",
)


MAX_ROOM_FEATURES: Final = 50


DEFAULT_PAGE_SIZE: Final = 50


MAX_PAGE_SIZE: Final = 100


UnitSize = Annotated[Decimal, Field(gt=0, le=10000, max_digits=7, decimal_places=2)]


UnitRooms = Annotated[int, Field(ge=0, le=UNIT_MAX_ROOMS, strict=True)]


UnitNotes = Annotated[str, Field(min_length=1, max_length=UNIT_NOTES_MAX_LENGTH)]


UnitTypeCode = Annotated[str, Field(min_length=1, max_length=40)]


def _unit_type_code(value: str | None) -> str | None:
    if value is not None and UNIT_SETUP_CODE.fullmatch(value) is None:
        raise ValueError("unit_type must be a code of the Unit Types list")
    return value


def _condition(value: UnitStatus | None) -> UnitStatus | None:
    # C2 (DL-241): staff set only the condition; who holds the Unit comes from its records.
    if value in HELD_UNIT_STATUSES:
        raise ValueError("status must be VACANT, CLEANING, UNDER_MAINTENANCE or OUT_OF_SERVICE")
    return value


def _normalized_notes(value: object) -> object:
    if isinstance(value, str):
        value = value.strip()
        return value or None
    return value


def _distinct_features(value: list[UUID] | None) -> list[UUID] | None:
    if value is not None and len(set(value)) != len(value):
        raise ValueError("room_feature_ids must not repeat")
    return value


class UnitCreate(BaseModel):
    """DL-078 answer 1: the Floor and Unit Type come from the Unit setup lists."""

    model_config = ConfigDict(extra="forbid")

    unit_number: str = Field(min_length=1, max_length=100)
    floor_item_id: UUID
    unit_type: UnitTypeCode
    status: UnitStatus = UnitStatus.VACANT
    size_square_metres: UnitSize | None = None
    bedrooms: UnitRooms | None = None
    bathrooms: UnitRooms | None = None
    view_item_id: UUID | None = None
    kitchen_item_id: UUID | None = None
    notes: UnitNotes | None = None
    room_feature_ids: list[UUID] = Field(default_factory=list, max_length=MAX_ROOM_FEATURES)

    @field_validator("unit_type")
    @classmethod
    def check_type(cls, value: str | None) -> str | None:
        del cls
        return _unit_type_code(value)

    @field_validator("status")
    @classmethod
    def check_status(cls, value: UnitStatus | None) -> UnitStatus | None:
        del cls
        return _condition(value)

    @field_validator("notes", mode="before")
    @classmethod
    def trim_notes(cls, value: object) -> object:
        del cls
        return _normalized_notes(value)

    @field_validator("room_feature_ids")
    @classmethod
    def check_features(cls, value: list[UUID] | None) -> list[UUID] | None:
        del cls
        return _distinct_features(value)


class UnitRentTermsSource(BaseModel):
    """V1-061 (DL-110): the Unit's default Rent (integer cents, or null for none) and the
    Services every new Lease draft of the Unit must hold."""

    model_config = ConfigDict(extra="forbid", strict=True)

    default_monthly_rent_usd_cents: int | None = Field(ge=1, le=100_000_000)
    required_service_ids: list[UUID] = Field(max_length=20)
    # DL-253: the Unit uses the price of its Unit Type or Parking Type and moves with it.
    uses_type_price: bool = False

    @field_validator("required_service_ids", mode="before")
    @classmethod
    def ids_from_text(cls, value: object) -> object:
        del cls
        if isinstance(value, list):
            return [UUID(item) if isinstance(item, str) else item for item in value]
        return value


class UnitPatch(BaseModel):
    """The Unit number cannot change (owner, 2026-10-24); a detail sent as null is cleared."""

    model_config = ConfigDict(extra="forbid")

    unit_number: str | None = Field(default=None, min_length=1, max_length=100)
    floor_item_id: UUID | None = None
    unit_type: UnitTypeCode | None = None
    status: UnitStatus | None = None
    size_square_metres: UnitSize | None = None
    bedrooms: UnitRooms | None = None
    bathrooms: UnitRooms | None = None
    view_item_id: UUID | None = None
    kitchen_item_id: UUID | None = None
    notes: UnitNotes | None = None
    room_feature_ids: list[UUID] | None = Field(default=None, max_length=MAX_ROOM_FEATURES)
    # V1-058 R2: the reason given in Change status; it is written to the Unit's History.
    reason: str | None = Field(default=None, min_length=1, max_length=500)

    @field_validator("unit_type")
    @classmethod
    def check_type(cls, value: str | None) -> str | None:
        del cls
        return _unit_type_code(value)

    @field_validator("status")
    @classmethod
    def check_status(cls, value: UnitStatus | None) -> UnitStatus | None:
        del cls
        return _condition(value)

    @field_validator("notes", mode="before")
    @classmethod
    def trim_notes(cls, value: object) -> object:
        del cls
        return _normalized_notes(value)

    @field_validator("reason", mode="before")
    @classmethod
    def trim_reason(cls, value: object) -> object:
        del cls
        return value.strip() if isinstance(value, str) else value

    @field_validator("room_feature_ids")
    @classmethod
    def check_features(cls, value: list[UUID] | None) -> list[UUID] | None:
        del cls
        return _distinct_features(value)


# Fields a patch may not send as null: the Unit must keep them.
UNIT_REQUIRED_PATCH_FIELDS: Final = frozenset(
    {"unit_number", "floor_item_id", "unit_type", "status", "room_feature_ids"}
)


class UnitFeatureCount(BaseModel):
    """V1.1 (DL-115 (I)): one Unit feature of a Unit and how many it has."""

    model_config = ConfigDict(extra="forbid")

    item_id: UUID
    count: int = Field(ge=1, le=UNIT_MAX_FEATURE_COUNT, strict=True)


class UnitFeaturesSource(BaseModel):
    """V1.1 (DL-115 (I)): the whole set of a Unit's features; a feature left out is removed."""

    model_config = ConfigDict(extra="forbid")

    features: list[UnitFeatureCount] = Field(max_length=UNIT_MAX_FEATURES)


class UnitForRentSource(BaseModel):
    """V1.1 rework part 1: For rent Yes or No."""

    model_config = ConfigDict(extra="forbid")

    for_rent: bool = Field(strict=True)


class UnitSetupItemCreate(BaseModel):
    model_config = ConfigDict(extra="forbid")

    list_kind: UnitSetupListKind
    name_en: str = Field(min_length=1, max_length=100)
    name_km: str | None = Field(default=None, max_length=100)
    sort_order: int = Field(default=0, ge=0, le=10000, strict=True)
    # V1.1 (DL-115 (I)): a Unit feature names its Feature type; no other item has one.
    feature_type_item_id: UUID | None = None

    @field_validator("name_en", "name_km", mode="before")
    @classmethod
    def trim_names(cls, value: object) -> object:
        del cls
        return value.strip() if isinstance(value, str) else value


class UnitSetupItemPatch(BaseModel):
    model_config = ConfigDict(extra="forbid")

    name_en: str | None = Field(default=None, min_length=1, max_length=100)
    name_km: str | None = Field(default=None, max_length=100)
    sort_order: int | None = Field(default=None, ge=0, le=10000, strict=True)
    feature_type_item_id: UUID | None = None

    @field_validator("name_en", "name_km", mode="before")
    @classmethod
    def trim_names(cls, value: object) -> object:
        del cls
        return value.strip() if isinstance(value, str) else value


def _require_actor(request: Request, resolver: ActorResolver) -> AuthenticatedActor:
    actor = resolver(request)
    if actor is None:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED)
    return actor


def _can_manage(actor: AuthenticatedActor, property_id: UUID) -> bool:
    return is_authorized(
        actor,
        AuthorizationRequirement(
            capability=UNIT_MANAGE_CAPABILITY,
            property_id=str(property_id),
        ),
    )


def _require_manager(actor: AuthenticatedActor, property_id: UUID) -> None:
    if not _can_manage(actor, property_id):
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN)


def _require_reader(actor: AuthenticatedActor, property_id: UUID | None) -> None:
    """Login sub-slice L5 (owner answer (a) to Q-2026-10-21-160): `units.read` for the Property.
    Without a Property (a Unit not read yet), any `units.read` grant, so a person without it
    learns nothing about which Units exist."""
    if property_id is not None:
        allowed = is_authorized(
            actor,
            AuthorizationRequirement(
                capability=UNITS_READ_CAPABILITY, property_id=str(property_id)
            ),
        )
    else:
        allowed = any(
            grant.capability == UNITS_READ_CAPABILITY for grant in actor.capability_grants
        )
    if not allowed:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN)


def _expected_version(value: str | None, current: int) -> int:
    if value is None:
        raise UnitVersionConflict(current)
    candidate = value.strip()
    if candidate.startswith("W/"):
        raise UnitVersionConflict(current)
    if len(candidate) >= 2 and candidate[0] == candidate[-1] == '"':
        candidate = candidate[1:-1]
    try:
        parsed = int(candidate)
    except ValueError as exc:
        raise UnitVersionConflict(current) from exc
    if parsed != current:
        raise UnitVersionConflict(current)
    return parsed


def _alerts(unit: Unit) -> list[str]:
    return (
        [unit.status.value]
        if unit.status
        in {UnitStatus.UNDER_MAINTENANCE, UnitStatus.CLEANING, UnitStatus.OUT_OF_SERVICE}
        else []
    )


def _setup_body(item: UnitSetupItem) -> dict[str, object]:
    return {
        "item_id": str(item.item_id),
        "list_kind": item.list_kind,
        "code": item.code,
        "name_en": item.name_en,
        "name_km": item.name_km,
        "sort_order": item.sort_order,
        "removed": item.removed,
        "in_use": item.in_use,
        "version": item.version,
        "feature_type_item_id": (
            None if item.feature_type_item_id is None else str(item.feature_type_item_id)
        ),
        "default_monthly_rent_usd_cents": item.default_monthly_rent_usd_cents,
    }


def _can_manage_setup(actor: AuthenticatedActor, property_id: UUID) -> bool:
    return is_authorized(
        actor,
        AuthorizationRequirement(
            capability=UNIT_SETUP_MANAGE_CAPABILITY, property_id=str(property_id)
        ),
    )


def _body(unit: Unit) -> dict[str, object]:
    return {
        "unit_id": str(unit.unit_id),
        "property_id": str(unit.property_id),
        "building_id": None if unit.building_id is None else str(unit.building_id),
        "unit_number": unit.unit_number,
        "floor": unit.floor,
        "unit_type": unit.unit_type,
        # C2 (DL-241): who holds the Unit today, else its condition; the condition staff set; and
        # the start of a Signed Lease that starts later.
        "status": unit.shown_status.value,
        "condition": unit.status.value,
        "lease_starts_on": (
            None if unit.lease_starts_on is None else unit.lease_starts_on.isoformat()
        ),
        "version": unit.version,
        "floor_item_id": None if unit.floor_item_id is None else str(unit.floor_item_id),
        "size_square_metres": _size_json(unit.size_square_metres),
        "bedrooms": unit.bedrooms,
        "bathrooms": unit.bathrooms,
        "view_item_id": None if unit.view_item_id is None else str(unit.view_item_id),
        "kitchen_item_id": None if unit.kitchen_item_id is None else str(unit.kitchen_item_id),
        "notes": unit.notes,
        "room_feature_ids": [str(item) for item in unit.room_feature_ids],
        "default_monthly_rent_usd_cents": unit.default_monthly_rent_usd_cents,
        "required_service_ids": [str(item) for item in unit.required_service_ids],
        "features": _features_json(unit),
        "for_rent": unit.for_rent,
        "unit_kind": unit.unit_kind,
        "parking_capacity": unit.parking_capacity,
        "kept_for_short_stay_guests": unit.kept_for_short_stay_guests,
        "rent_from_type": unit.rent_from_type,
        "current_reservation": None,
        "current_lease": None,
        "current_occupancy": None,
        "active_meter_summary": None,
        "operational_alerts": _alerts(unit),
    }


def create_unit_router(
    resolver: ActorResolver, flow: UnitResourceFlow, settings: Settings
) -> APIRouter:
    """Create Unit collection, detail, mutation, and timeline routes."""
    router = APIRouter(tags=["units"])

    def get_unit_or_http(unit_id: UUID) -> Unit:
        try:
            return flow.get(unit_id)
        except UnitResourceNotFound as exc:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND) from exc
        except UnitResourceUnavailable as exc:
            raise HTTPException(status_code=status.HTTP_503_SERVICE_UNAVAILABLE) from exc

    @router.get("/properties/{property_id}/units")
    def list_units(
        property_id: UUID,
        request: Request,
        unit_status: Annotated[UnitStatus | None, Query(alias="status")] = None,
        attention: bool | None = None,
        limit: Annotated[int, Query(ge=1, le=MAX_PAGE_SIZE)] = DEFAULT_PAGE_SIZE,
        cursor: str | None = None,
        for_rent: bool | None = None,
    ) -> dict[str, object]:
        actor = _require_actor(request, resolver)
        _require_reader(actor, property_id)
        try:
            page = flow.list(
                property_id,
                unit_status=unit_status,
                attention=attention,
                limit=limit,
                cursor=cursor,
                for_rent=for_rent,
            )
        except UnitResourceInvalid as exc:
            raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_CONTENT) from exc
        except UnitResourceUnavailable as exc:
            raise HTTPException(status_code=status.HTTP_503_SERVICE_UNAVAILABLE) from exc
        return {
            "data": {
                "items": [_body(unit) for unit in page.items],
                "next_cursor": page.next_cursor,
                "can_manage": _can_manage(actor, property_id),
            },
            "meta": {"request_id": request.state.request_id},
        }

    @router.post("/properties/{property_id}/units", status_code=status.HTTP_201_CREATED)
    def create_unit(
        property_id: UUID,
        command: UnitCreate,
        request: Request,
        response: Response,
    ) -> dict[str, object]:
        actor = _require_actor(request, resolver)
        _require_manager(actor, property_id)
        require_browser_mutation(request, settings)
        try:
            unit = flow.create(
                property_id,
                unit_number=command.unit_number,
                floor_item_id=command.floor_item_id,
                unit_type=command.unit_type,
                unit_status=command.status,
                details=UnitDetails(
                    command.size_square_metres,
                    command.bedrooms,
                    command.bathrooms,
                    command.view_item_id,
                    command.kitchen_item_id,
                    command.notes,
                    tuple(command.room_feature_ids),
                ),
                actor_id=actor.actor_id,
            )
        except UnitResourceInvalid as exc:
            raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_CONTENT) from exc
        except UnitResourceUnavailable as exc:
            raise HTTPException(status_code=status.HTTP_503_SERVICE_UNAVAILABLE) from exc
        response.headers["ETag"] = f'"{unit.version}"'
        return {"data": _body(unit), "meta": {"request_id": request.state.request_id}}

    @router.get("/units/{unit_id}")
    def get_unit(unit_id: UUID, request: Request, response: Response) -> dict[str, object]:
        actor = _require_actor(request, resolver)
        _require_reader(actor, None)
        unit = get_unit_or_http(unit_id)
        _require_reader(actor, unit.property_id)
        response.headers["ETag"] = f'"{unit.version}"'
        body = _body(unit)
        body["can_manage"] = _can_manage(actor, unit.property_id)
        return {"data": body, "meta": {"request_id": request.state.request_id}}

    @router.patch("/units/{unit_id}")
    def patch_unit(
        unit_id: UUID,
        patch: UnitPatch,
        request: Request,
        response: Response,
        if_match: str | None = Header(default=None, alias="If-Match"),
    ) -> dict[str, object]:
        actor = _require_actor(request, resolver)
        current = get_unit_or_http(unit_id)
        _require_manager(actor, current.property_id)
        require_browser_mutation(request, settings)
        if not patch.model_fields_set:
            raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_CONTENT)
        given = patch.model_fields_set
        if any(getattr(patch, name) is None for name in given & UNIT_REQUIRED_PATCH_FIELDS):
            raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_CONTENT)
        if "reason" in given and "status" not in given:
            # A reason belongs to Change status; alone it would be lost (V1-058 R2).
            raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_CONTENT)
        if "unit_number" in given and (patch.unit_number or "").strip() != current.unit_number:
            # The owner's 2026-10-24 answer: the Unit number cannot change after creation.
            raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_CONTENT)
        expected = _expected_version(if_match, current.version)
        kept = UnitDetails.of(current)

        # A detail left out keeps its value; a detail sent as null is cleared.
        details = replace(
            kept,
            **{
                name: getattr(patch, name)
                for name in given
                & {
                    "size_square_metres",
                    "bedrooms",
                    "bathrooms",
                    "view_item_id",
                    "kitchen_item_id",
                    "notes",
                }
            },
        )
        if patch.room_feature_ids is not None:
            details = replace(details, room_feature_ids=tuple(patch.room_feature_ids))
        try:
            unit = flow.patch(
                unit_id,
                floor_item_id=patch.floor_item_id or current.floor_item_id,
                unit_type=patch.unit_type or current.unit_type,
                unit_status=patch.status or current.status,
                details=details,
                expected_version=expected,
                actor_id=actor.actor_id,
                reason=patch.reason,
            )
        except UnitResourceNotFound as exc:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND) from exc
        except UnitResourceInvalid as exc:
            raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_CONTENT) from exc
        except UnitResourceUnavailable as exc:
            raise HTTPException(status_code=status.HTTP_503_SERVICE_UNAVAILABLE) from exc
        response.headers["ETag"] = f'"{unit.version}"'
        return {"data": _body(unit), "meta": {"request_id": request.state.request_id}}

    @router.put("/units/{unit_id}/rent-terms")
    def put_unit_rent_terms(
        unit_id: UUID,
        source: UnitRentTermsSource,
        request: Request,
        response: Response,
        if_match: str | None = Header(default=None, alias="If-Match"),
    ) -> dict[str, object]:
        """V1-061 (DL-110): a Manager or the Owner sets the default Rent and required Services."""
        actor = _require_actor(request, resolver)
        current = get_unit_or_http(unit_id)
        _require_manager(actor, current.property_id)
        require_browser_mutation(request, settings)
        if len(set(source.required_service_ids)) != len(source.required_service_ids):
            raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_CONTENT)
        expected = _expected_version(if_match, current.version)
        try:
            unit = flow.set_rent_terms(
                unit_id,
                default_monthly_rent_usd_cents=source.default_monthly_rent_usd_cents,
                required_service_ids=tuple(source.required_service_ids),
                expected_version=expected,
                actor_id=actor.actor_id,
                rent_from_type=source.uses_type_price,
            )
        except UnitResourceNotFound as exc:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND) from exc
        except UnitResourceInvalid as exc:
            raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_CONTENT) from exc
        except UnitResourceUnavailable as exc:
            raise HTTPException(status_code=status.HTTP_503_SERVICE_UNAVAILABLE) from exc
        response.headers["ETag"] = f'"{unit.version}"'
        return {"data": _body(unit), "meta": {"request_id": request.state.request_id}}

    @router.put("/units/{unit_id}/features")
    def put_unit_features(
        unit_id: UUID,
        source: UnitFeaturesSource,
        request: Request,
        response: Response,
        if_match: str | None = Header(default=None, alias="If-Match"),
    ) -> dict[str, object]:
        """V1.1 (DL-115 (I)): a Manager or the Owner sets the Unit's features and their counts."""
        actor = _require_actor(request, resolver)
        current = get_unit_or_http(unit_id)
        _require_manager(actor, current.property_id)
        require_browser_mutation(request, settings)
        items = [feature.item_id for feature in source.features]
        if len(set(items)) != len(items):
            raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_CONTENT)
        expected = _expected_version(if_match, current.version)
        try:
            unit = flow.set_features(
                unit_id,
                features=tuple((feature.item_id, feature.count) for feature in source.features),
                expected_version=expected,
                actor_id=actor.actor_id,
            )
        except UnitResourceNotFound as exc:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND) from exc
        except UnitResourceInvalid as exc:
            raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_CONTENT) from exc
        except UnitResourceUnavailable as exc:
            raise HTTPException(status_code=status.HTTP_503_SERVICE_UNAVAILABLE) from exc
        response.headers["ETag"] = f'"{unit.version}"'
        return {"data": _body(unit), "meta": {"request_id": request.state.request_id}}

    @router.put("/units/{unit_id}/for-rent")
    def put_unit_for_rent(
        unit_id: UUID,
        source: UnitForRentSource,
        request: Request,
        response: Response,
        if_match: str | None = Header(default=None, alias="If-Match"),
    ) -> dict[str, object]:
        """V1.1 rework part 1: a Manager or the Owner sets For rent Yes or No."""
        actor = _require_actor(request, resolver)
        current = get_unit_or_http(unit_id)
        _require_manager(actor, current.property_id)
        require_browser_mutation(request, settings)
        expected = _expected_version(if_match, current.version)
        try:
            unit = flow.set_for_rent(
                unit_id,
                for_rent=source.for_rent,
                expected_version=expected,
                actor_id=actor.actor_id,
            )
        except UnitResourceNotFound as exc:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND) from exc
        except UnitInUseForRenting as exc:
            raise HTTPException(status_code=status.HTTP_409_CONFLICT) from exc
        except UnitResourceInvalid as exc:
            raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_CONTENT) from exc
        except UnitResourceUnavailable as exc:
            raise HTTPException(status_code=status.HTTP_503_SERVICE_UNAVAILABLE) from exc
        response.headers["ETag"] = f'"{unit.version}"'
        return {"data": _body(unit), "meta": {"request_id": request.state.request_id}}

    @router.get("/units/{unit_id}/timeline")
    def unit_timeline(
        unit_id: UUID,
        request: Request,
        limit: Annotated[int, Query(ge=1, le=MAX_PAGE_SIZE)] = DEFAULT_PAGE_SIZE,
        cursor: str | None = None,
    ) -> dict[str, object]:
        actor = _require_actor(request, resolver)
        _require_reader(actor, None)
        _require_reader(actor, get_unit_or_http(unit_id).property_id)
        try:
            page = flow.timeline(unit_id, limit=limit, cursor=cursor)
        except UnitResourceNotFound as exc:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND) from exc
        except UnitResourceInvalid as exc:
            raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_CONTENT) from exc
        except UnitResourceUnavailable as exc:
            raise HTTPException(status_code=status.HTTP_503_SERVICE_UNAVAILABLE) from exc
        return {
            "data": {
                "items": [
                    {
                        **asdict(event),
                        "event_id": str(event.event_id),
                        "occurred_at": event.occurred_at.isoformat(),
                        "actor_id": str(event.actor_id),
                        "correlation_id": str(event.correlation_id),
                    }
                    for event in page.items
                ],
                "next_cursor": page.next_cursor,
            },
            "meta": {"request_id": request.state.request_id},
        }

    @router.get("/properties/{property_id}/unit-setup")
    def unit_setup_lists(
        property_id: UUID,
        request: Request,
        include_removed: bool = False,
    ) -> dict[str, object]:
        """DL-075 answer 10: the lists New Unit and Update Unit pick from."""
        actor = _require_actor(request, resolver)
        can_manage_setup = _can_manage_setup(actor, property_id)
        if not can_manage_setup:
            _require_reader(actor, property_id)
        try:
            lists = flow.setup_lists(
                property_id, include_removed=include_removed and can_manage_setup
            )
        except UnitResourceUnavailable as exc:
            raise HTTPException(status_code=status.HTTP_503_SERVICE_UNAVAILABLE) from exc
        return {
            "data": {
                "lists": {
                    kind: [_setup_body(item) for item in lists.items if item.list_kind == kind]
                    for kind in UNIT_SETUP_LIST_KINDS
                },
                "can_manage": can_manage_setup,
            },
            "meta": {"request_id": request.state.request_id},
        }

    @router.post("/properties/{property_id}/unit-setup/items", status_code=status.HTTP_201_CREATED)
    def create_unit_setup_item(
        property_id: UUID,
        command: UnitSetupItemCreate,
        request: Request,
        response: Response,
    ) -> dict[str, object]:
        actor = _require_actor(request, resolver)
        if not _can_manage_setup(actor, property_id):
            raise HTTPException(status_code=status.HTTP_403_FORBIDDEN)
        require_browser_mutation(request, settings)
        try:
            item = flow.create_setup_item(
                property_id,
                list_kind=command.list_kind,
                name_en=command.name_en,
                name_km=command.name_km or None,
                sort_order=command.sort_order,
                actor_id=actor.actor_id,
                feature_type_item_id=command.feature_type_item_id,
            )
        except UnitResourceInvalid as exc:
            raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_CONTENT) from exc
        except UnitResourceUnavailable as exc:
            raise HTTPException(status_code=status.HTTP_503_SERVICE_UNAVAILABLE) from exc
        response.headers["ETag"] = f'"{item.version}"'
        return {"data": _setup_body(item), "meta": {"request_id": request.state.request_id}}

    def setup_item_for_change(request: Request, item_id: UUID) -> tuple[str, UnitSetupItem]:
        actor = _require_actor(request, resolver)
        try:
            current = flow.get_setup_item(item_id)
        except UnitResourceNotFound as exc:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND) from exc
        except UnitResourceUnavailable as exc:
            raise HTTPException(status_code=status.HTTP_503_SERVICE_UNAVAILABLE) from exc
        if not _can_manage_setup(actor, current.property_id):
            raise HTTPException(status_code=status.HTTP_403_FORBIDDEN)
        require_browser_mutation(request, settings)
        return actor.actor_id, current

    @router.patch("/unit-setup/items/{item_id}")
    def update_unit_setup_item(
        item_id: UUID,
        patch: UnitSetupItemPatch,
        request: Request,
        response: Response,
        if_match: str | None = Header(default=None, alias="If-Match"),
    ) -> dict[str, object]:
        actor_id, current = setup_item_for_change(request, item_id)
        given = patch.model_fields_set
        if not given or any(
            getattr(patch, name) is None for name in given & {"name_en", "sort_order"}
        ):
            raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_CONTENT)
        expected = _expected_version(if_match, current.version)
        try:
            item = flow.update_setup_item(
                item_id,
                name_en=patch.name_en if patch.name_en is not None else current.name_en,
                name_km=(patch.name_km or None) if "name_km" in given else current.name_km,
                sort_order=(
                    patch.sort_order if patch.sort_order is not None else current.sort_order
                ),
                expected_version=expected,
                actor_id=actor_id,
                feature_type_item_id=(
                    patch.feature_type_item_id
                    if "feature_type_item_id" in given
                    else current.feature_type_item_id
                ),
            )
        except UnitResourceInvalid as exc:
            raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_CONTENT) from exc
        except UnitResourceUnavailable as exc:
            raise HTTPException(status_code=status.HTTP_503_SERVICE_UNAVAILABLE) from exc
        response.headers["ETag"] = f'"{item.version}"'
        return {"data": _setup_body(item), "meta": {"request_id": request.state.request_id}}

    @router.post("/unit-setup/items/{item_id}/remove")
    def remove_unit_setup_item(
        item_id: UUID,
        request: Request,
        response: Response,
        if_match: str | None = Header(default=None, alias="If-Match"),
    ) -> dict[str, object]:
        """An item used by a Unit cannot be removed (DL-075 answer 10)."""
        actor_id, current = setup_item_for_change(request, item_id)
        expected = _expected_version(if_match, current.version)
        try:
            item = flow.remove_setup_item(item_id, expected_version=expected, actor_id=actor_id)
        except UnitSetupItemInUse as exc:
            raise HTTPException(status_code=status.HTTP_409_CONFLICT) from exc
        except UnitResourceInvalid as exc:
            raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_CONTENT) from exc
        except UnitResourceUnavailable as exc:
            raise HTTPException(status_code=status.HTTP_503_SERVICE_UNAVAILABLE) from exc
        response.headers["ETag"] = f'"{item.version}"'
        return {"data": _setup_body(item), "meta": {"request_id": request.state.request_id}}

    return router
