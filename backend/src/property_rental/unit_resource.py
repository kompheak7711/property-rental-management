"""Unit records, errors and the flow the Unit routes use, and the size and features in JSON."""

from __future__ import annotations

from dataclasses import dataclass, field
from datetime import datetime
from decimal import Decimal
from typing import Protocol
from uuid import UUID

from property_rental.unit import Unit, UnitStatus


class UnitResourceNotFound(LookupError):
    """Raised when a Unit is absent from the requested Property scope."""


class UnitResourceUnavailable(RuntimeError):
    """Raised when Unit persistence cannot be reached."""


class UnitResourceInvalid(ValueError):
    """Raised when Unit source data violates the approved contract."""


class UnitSetupItemInUse(RuntimeError):
    """Raised when a list item that a Unit uses would be removed (DL-075 answer 10)."""


class UnitInUseForRenting(RuntimeError):
    """Raised when a Unit in use for renting would be set not for rent (V1.1 rework part 1)."""


class UnitVersionConflict(RuntimeError):
    """Raised when a Unit update does not target the current version."""

    def __init__(self, current_version: int) -> None:
        super().__init__("the Unit version precondition was not met")
        self.current_version = current_version


@dataclass(frozen=True, slots=True)
class UnitTimelineEvent:
    """A secret-free immutable event summary for one Unit."""

    event_id: UUID
    occurred_at: datetime
    actor_id: UUID
    action: str
    entity_type: str
    reason: str
    previous_state: object | None
    resulting_state: object | None
    correlation_id: UUID
    outcome: str


@dataclass(frozen=True, slots=True)
class UnitDetails:
    """DL-078 answer 1: the details a Unit form saves besides its Floor, Type and status."""

    size_square_metres: Decimal | None = None
    bedrooms: int | None = None
    bathrooms: int | None = None
    view_item_id: UUID | None = None
    kitchen_item_id: UUID | None = None
    notes: str | None = None
    room_feature_ids: tuple[UUID, ...] = ()

    @classmethod
    def of(cls, unit: Unit) -> UnitDetails:
        return cls(
            unit.size_square_metres,
            unit.bedrooms,
            unit.bathrooms,
            unit.view_item_id,
            unit.kitchen_item_id,
            unit.notes,
            unit.room_feature_ids,
        )


@dataclass(frozen=True, slots=True)
class UnitSetupItem:
    """One item of a Unit setup list (DL-075 answer 10)."""

    item_id: UUID
    property_id: UUID
    list_kind: str
    code: str
    name_en: str
    name_km: str | None
    sort_order: int
    removed: bool
    version: int
    in_use: bool = False
    # V1.1 (DL-115 (I)): the Feature type of a Unit feature; no other item has one.
    feature_type_item_id: UUID | None = None
    # DL-253: the default monthly price of a Unit Type or Parking Type (None: no type price).
    default_monthly_rent_usd_cents: int | None = None


@dataclass(frozen=True, slots=True)
class UnitSetupLists:
    items: tuple[UnitSetupItem, ...] = field(default_factory=tuple)


@dataclass(frozen=True, slots=True)
class UnitPage:
    """One stable keyset page of Units."""

    items: tuple[Unit, ...]
    next_cursor: str | None


@dataclass(frozen=True, slots=True)
class UnitTimelinePage:
    """One stable keyset page of Unit events."""

    items: tuple[UnitTimelineEvent, ...]
    next_cursor: str | None


class UnitResourceFlow(Protocol):
    """Application operations required by Unit routes."""

    def list(
        self,
        property_id: UUID,
        *,
        unit_status: UnitStatus | None,
        attention: bool | None,
        limit: int,
        cursor: str | None,
        for_rent: bool | None = None,
    ) -> UnitPage: ...

    def get(self, unit_id: UUID) -> Unit: ...

    def create(
        self,
        property_id: UUID,
        *,
        unit_number: str,
        floor_item_id: UUID,
        unit_type: str,
        unit_status: UnitStatus,
        details: UnitDetails,
        actor_id: str,
    ) -> Unit: ...

    def patch(
        self,
        unit_id: UUID,
        *,
        floor_item_id: UUID | None,
        unit_type: str,
        unit_status: UnitStatus,
        details: UnitDetails,
        expected_version: int,
        actor_id: str,
        reason: str | None = None,
    ) -> Unit: ...

    def set_rent_terms(
        self,
        unit_id: UUID,
        *,
        default_monthly_rent_usd_cents: int | None,
        required_service_ids: tuple[UUID, ...],
        expected_version: int,
        actor_id: str,
        rent_from_type: bool = False,
    ) -> Unit: ...

    def set_features(
        self,
        unit_id: UUID,
        *,
        features: tuple[tuple[UUID, int], ...],
        expected_version: int,
        actor_id: str,
    ) -> Unit: ...

    def set_for_rent(
        self,
        unit_id: UUID,
        *,
        for_rent: bool,
        expected_version: int,
        actor_id: str,
    ) -> Unit: ...

    def timeline(
        self,
        unit_id: UUID,
        *,
        limit: int,
        cursor: str | None,
    ) -> UnitTimelinePage: ...

    def setup_lists(self, property_id: UUID, *, include_removed: bool) -> UnitSetupLists: ...

    def create_setup_item(
        self,
        property_id: UUID,
        *,
        list_kind: str,
        name_en: str,
        name_km: str | None,
        sort_order: int,
        actor_id: str,
        feature_type_item_id: UUID | None = None,
    ) -> UnitSetupItem: ...

    def get_setup_item(self, item_id: UUID) -> UnitSetupItem: ...

    def update_setup_item(
        self,
        item_id: UUID,
        *,
        name_en: str,
        name_km: str | None,
        sort_order: int,
        expected_version: int,
        actor_id: str,
        feature_type_item_id: UUID | None = None,
    ) -> UnitSetupItem: ...

    def remove_setup_item(
        self, item_id: UUID, *, expected_version: int, actor_id: str
    ) -> UnitSetupItem: ...


class UnavailableUnitResourceFlow:
    """Fail closed until Unit persistence is configured."""

    def _unavailable(self) -> None:
        raise UnitResourceUnavailable("Unit persistence is unavailable")

    def list(
        self,
        property_id: UUID,
        *,
        unit_status: UnitStatus | None,
        attention: bool | None,
        limit: int,
        cursor: str | None,
        for_rent: bool | None = None,
    ) -> UnitPage:
        del property_id, unit_status, attention, limit, cursor, for_rent
        self._unavailable()
        raise AssertionError

    def get(self, unit_id: UUID) -> Unit:
        del unit_id
        self._unavailable()
        raise AssertionError

    def create(
        self,
        property_id: UUID,
        *,
        unit_number: str,
        floor_item_id: UUID,
        unit_type: str,
        unit_status: UnitStatus,
        details: UnitDetails,
        actor_id: str,
    ) -> Unit:
        del property_id, unit_number, floor_item_id, unit_type, unit_status, details, actor_id
        self._unavailable()
        raise AssertionError

    def patch(
        self,
        unit_id: UUID,
        *,
        floor_item_id: UUID | None,
        unit_type: str,
        unit_status: UnitStatus,
        details: UnitDetails,
        expected_version: int,
        actor_id: str,
        reason: str | None = None,
    ) -> Unit:
        del unit_id, floor_item_id, unit_type, unit_status, details, expected_version, actor_id
        del reason
        self._unavailable()
        raise AssertionError

    def set_rent_terms(
        self,
        unit_id: UUID,
        *,
        default_monthly_rent_usd_cents: int | None,
        required_service_ids: tuple[UUID, ...],
        expected_version: int,
        actor_id: str,
        rent_from_type: bool = False,
    ) -> Unit:
        del unit_id, default_monthly_rent_usd_cents, required_service_ids, expected_version
        del actor_id, rent_from_type
        self._unavailable()
        raise AssertionError

    def set_features(
        self,
        unit_id: UUID,
        *,
        features: tuple[tuple[UUID, int], ...],
        expected_version: int,
        actor_id: str,
    ) -> Unit:
        del unit_id, features, expected_version, actor_id
        self._unavailable()
        raise AssertionError

    def set_for_rent(
        self,
        unit_id: UUID,
        *,
        for_rent: bool,
        expected_version: int,
        actor_id: str,
    ) -> Unit:
        del unit_id, for_rent, expected_version, actor_id
        self._unavailable()
        raise AssertionError

    def timeline(
        self,
        unit_id: UUID,
        *,
        limit: int,
        cursor: str | None,
    ) -> UnitTimelinePage:
        del unit_id, limit, cursor
        self._unavailable()
        raise AssertionError

    def setup_lists(self, property_id: UUID, *, include_removed: bool) -> UnitSetupLists:
        del property_id, include_removed
        self._unavailable()
        raise AssertionError

    def create_setup_item(
        self,
        property_id: UUID,
        *,
        list_kind: str,
        name_en: str,
        name_km: str | None,
        sort_order: int,
        actor_id: str,
        feature_type_item_id: UUID | None = None,
    ) -> UnitSetupItem:
        del property_id, list_kind, name_en, name_km, sort_order, actor_id, feature_type_item_id
        self._unavailable()
        raise AssertionError

    def get_setup_item(self, item_id: UUID) -> UnitSetupItem:
        del item_id
        self._unavailable()
        raise AssertionError

    def update_setup_item(
        self,
        item_id: UUID,
        *,
        name_en: str,
        name_km: str | None,
        sort_order: int,
        expected_version: int,
        actor_id: str,
        feature_type_item_id: UUID | None = None,
    ) -> UnitSetupItem:
        del item_id, name_en, name_km, sort_order, expected_version, actor_id
        del feature_type_item_id
        self._unavailable()
        raise AssertionError

    def remove_setup_item(
        self, item_id: UUID, *, expected_version: int, actor_id: str
    ) -> UnitSetupItem:
        del item_id, expected_version, actor_id
        self._unavailable()
        raise AssertionError


def _size_json(value: Decimal | None) -> str | None:
    return None if value is None else f"{value:.2f}"


def _features_json(unit: Unit) -> list[dict[str, object]]:
    return [{"item_id": str(item), "count": count} for item, count in unit.features]
