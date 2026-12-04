"""Bounded Postgres Unit queries and version-checked commands behind the Unit routes."""

from __future__ import annotations

import base64
import json
from typing import Final
from uuid import UUID, uuid4

import psycopg
from psycopg.types.json import Jsonb

from property_rental.unit import Unit, UnitStatus, unit_from_row
from property_rental.unit_resource import (
    UnitDetails,
    UnitInUseForRenting,
    UnitPage,
    UnitResourceInvalid,
    UnitResourceNotFound,
    UnitResourceUnavailable,
    UnitSetupItem,
    UnitSetupItemInUse,
    UnitSetupLists,
    UnitTimelineEvent,
    UnitTimelinePage,
    UnitVersionConflict,
    _features_json,
    _size_json,
)


def _encode_unit_sort_cursor(values: tuple[str, str]) -> str:
    payload = json.dumps(values, separators=(",", ":")).encode()
    return base64.urlsafe_b64encode(payload).decode().rstrip("=")


def _decode_unit_sort_cursor(value: str | None) -> tuple[str, UUID] | None:
    if value is None:
        return None
    try:
        raw = base64.urlsafe_b64decode(value + "=" * (-len(value) % 4))
        decoded = json.loads(raw)
        if not isinstance(decoded, list) or len(decoded) != 2:
            raise ValueError
        return str(decoded[0]), UUID(str(decoded[1]))
    except (ValueError, TypeError, json.JSONDecodeError) as exc:
        raise UnitResourceInvalid("cursor is invalid") from exc


def _unit(row: tuple[object, ...]) -> Unit:
    return unit_from_row(row)


def _setup_item(row: tuple[object, ...]) -> UnitSetupItem:
    return UnitSetupItem(
        item_id=UUID(str(row[0])),
        property_id=UUID(str(row[1])),
        list_kind=str(row[2]),
        code=str(row[3]),
        name_en=str(row[4]),
        name_km=None if row[5] is None else str(row[5]),
        sort_order=int(str(row[6])),
        removed=row[7] is not None,
        version=int(str(row[8])),
        feature_type_item_id=None if len(row) <= 9 or row[9] is None else UUID(str(row[9])),
        in_use=bool(row[10]) if len(row) > 10 else False,
        default_monthly_rent_usd_cents=(
            None if len(row) <= 11 or row[11] is None else int(str(row[11]))
        ),
    )


# V1-061 (DL-110): a Unit read with its default Rent and required Services; V1.1 (DL-115 (I)):
# and its Unit features.
UNIT_COLUMNS: Final = (
    "detail.*, terms.default_monthly_rent_usd_cents, terms.required_service_ids, "
    "app.unit_feature_counts(detail.id) AS features, "
    # V1.1 rework part 1 (owner 2026-11-02): For rent.
    "(SELECT for_unit.for_rent FROM app.units AS for_unit WHERE for_unit.id = detail.id) "
    "AS for_rent, "
    # C2 (DL-241): who holds the Unit today, and the start of a later Signed Lease.
    "app.unit_held_by(detail.id, app.unit_today(detail.id)) AS held_by, "
    "app.unit_lease_from(detail.id, app.unit_today(detail.id)) AS lease_starts_on, "
    # DL-250: the building the Unit is in.
    "(SELECT in_building.building_id FROM app.units AS in_building "
    "WHERE in_building.id = detail.id) AS building_id, "
    # DL-253: room or parking space, its places and Kept for guests, and Use the type price.
    "(SELECT jsonb_build_object('unit_kind', kind.unit_kind, "
    "'parking_capacity', kind.parking_capacity, "
    "'kept_for_short_stay_guests', kind.kept_for_short_stay_guests, "
    "'rent_from_type', kind.rent_from_type) FROM app.units AS kind "
    "WHERE kind.id = detail.id) AS parking"
)


UNIT_SELECT: Final = (
    f"SELECT {UNIT_COLUMNS} FROM app.unit_with_details(%s) AS detail "
    "CROSS JOIN LATERAL app.unit_rent_terms(detail.id) AS terms"
)


class PostgresUnitResourceFlow:
    """Versioned Unit commands and bounded queries over PostgreSQL."""

    _setup_columns: Final = (
        "item.id, item.property_id, item.list_kind, item.code, item.name_en, item.name_km, "
        "item.sort_order, item.removed_at, item.version, item.feature_type_item_id"
    )

    def __init__(self, database_url: str) -> None:
        self._database_url = database_url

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
        decoded = _decode_unit_sort_cursor(cursor)
        # DL-253: the Units list holds rooms; parking spaces are on the Parking page.
        clauses = ["unit.property_id = %s", "unit.unit_kind = 'HOME'"]
        parameters: list[object] = [property_id]
        if unit_status is not None:
            # C2 (DL-241): the word people see, worked out for today.
            clauses.append("app.unit_status_on(unit.id, app.unit_today(unit.id)) = %s")
            parameters.append(unit_status.value)
        if for_rent is not None:
            clauses.append("unit.for_rent = %s")
            parameters.append(for_rent)
        if attention is not None:
            expression = "unit.status IN ('UNDER_MAINTENANCE', 'CLEANING', 'OUT_OF_SERVICE')"
            clauses.append(expression if attention else f"NOT ({expression})")
        if decoded is not None:
            clauses.append("(unit.unit_number, unit.id) > (%s, %s)")
            parameters.extend(decoded)
        parameters.append(limit + 1)
        query = (
            f"SELECT {UNIT_COLUMNS} FROM app.units AS unit "
            "CROSS JOIN LATERAL app.unit_with_details(unit.id) AS detail "
            "CROSS JOIN LATERAL app.unit_rent_terms(unit.id) AS terms WHERE "
            + " AND ".join(clauses)
            + " ORDER BY unit.unit_number, unit.id LIMIT %s"
        )
        try:
            with psycopg.connect(self._database_url) as connection:
                rows = connection.execute(query, tuple(parameters)).fetchall()
        except psycopg.Error as exc:
            raise UnitResourceUnavailable("Unit persistence is unavailable") from exc
        units = tuple(_unit(row) for row in rows[:limit])
        next_cursor = None
        if len(rows) > limit and units:
            last = units[-1]
            next_cursor = _encode_unit_sort_cursor((last.unit_number, str(last.unit_id)))
        return UnitPage(units, next_cursor)

    def get(self, unit_id: UUID) -> Unit:
        try:
            with psycopg.connect(self._database_url) as connection:
                row = connection.execute(UNIT_SELECT, (unit_id,)).fetchone()
        except psycopg.Error as exc:
            raise UnitResourceUnavailable("Unit persistence is unavailable") from exc
        if row is None:
            raise UnitResourceNotFound("Unit was not found")
        return _unit(row)

    @staticmethod
    def _state(unit: Unit) -> dict[str, object]:
        return {
            "unit_id": str(unit.unit_id),
            "property_id": str(unit.property_id),
            "unit_number": unit.unit_number,
            "floor": unit.floor,
            "unit_type": unit.unit_type,
            "status": unit.status.value,
            "version": unit.version,
            "floor_item_id": None if unit.floor_item_id is None else str(unit.floor_item_id),
            "size_square_metres": _size_json(unit.size_square_metres),
            "bedrooms": unit.bedrooms,
            "bathrooms": unit.bathrooms,
            "view_item_id": None if unit.view_item_id is None else str(unit.view_item_id),
            "kitchen_item_id": (
                None if unit.kitchen_item_id is None else str(unit.kitchen_item_id)
            ),
            "notes": unit.notes,
            "room_feature_ids": [str(item) for item in unit.room_feature_ids],
            "default_monthly_rent_usd_cents": unit.default_monthly_rent_usd_cents,
            "required_service_ids": [str(item) for item in unit.required_service_ids],
            "features": _features_json(unit),
            "for_rent": unit.for_rent,
        }

    @staticmethod
    def _audit(
        connection: psycopg.Connection[tuple[object, ...]],
        *,
        unit: Unit,
        actor_id: str,
        action: str,
        previous_state: dict[str, object] | None,
        reason: str | None = None,
    ) -> None:
        event_id = uuid4()
        connection.execute(
            """
            INSERT INTO app.audit_events (
                id, occurred_at, business_date, actor_id, action, entity_type,
                entity_id, reason, property_id, previous_state, resulting_state,
                correlation_id, source, outcome, unit_id
            ) VALUES (
                %s, statement_timestamp(),
                timezone('Asia/Phnom_Penh', statement_timestamp())::date,
                %s, %s, 'unit', %s, %s, %s, %s, %s, %s, 'API', 'SUCCEEDED', %s
            )
            """,
            (
                event_id,
                UUID(actor_id),
                action,
                unit.unit_id,
                reason or "Unit source data changed through the authorized Unit API",
                unit.property_id,
                None if previous_state is None else Jsonb(previous_state),
                Jsonb(PostgresUnitResourceFlow._state(unit)),
                event_id,
                unit.unit_id,
            ),
        )

    @staticmethod
    def _details_parameters(details: UnitDetails) -> tuple[object, ...]:
        return (
            details.size_square_metres,
            details.bedrooms,
            details.bathrooms,
            details.view_item_id,
            details.kitchen_item_id,
            details.notes,
            list(details.room_feature_ids),
        )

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
        unit_id = uuid4()
        try:
            with psycopg.connect(self._database_url) as connection:
                row = connection.execute(
                    "SELECT * FROM app.create_unit("
                    "%s, %s, %s, %s, %s, %s, %s, %s, %s::smallint, %s::smallint, %s, %s, %s, "
                    "%s::uuid[])",
                    (
                        unit_id,
                        property_id,
                        unit_number.strip(),
                        floor_item_id,
                        unit_type,
                        unit_status.value,
                        UUID(actor_id),
                        *self._details_parameters(details),
                    ),
                ).fetchone()
                if row is None:
                    raise UnitResourceUnavailable("Unit creation returned no result")
                created = _unit(row)
                full = connection.execute(UNIT_SELECT, (unit_id,)).fetchone()
                if full is not None:
                    created = _unit(full)
                self._audit(
                    connection,
                    unit=created,
                    actor_id=actor_id,
                    action="unit.created",
                    previous_state=None,
                )
            return created
        except (
            ValueError,
            psycopg.errors.CheckViolation,
            psycopg.errors.InvalidParameterValue,
            psycopg.errors.ForeignKeyViolation,
        ) as exc:
            raise UnitResourceInvalid("Unit source fields are invalid") from exc
        except psycopg.errors.UniqueViolation as exc:
            raise UnitResourceInvalid("Unit identity or number already exists") from exc
        except psycopg.Error as exc:
            raise UnitResourceUnavailable("Unit persistence is unavailable") from exc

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
        """V1-061 (DL-110): set the Unit's default Rent and required Services, kept in History."""
        try:
            with psycopg.connect(self._database_url) as connection:
                current_row = connection.execute(UNIT_SELECT, (unit_id,)).fetchone()
                if current_row is None:
                    raise UnitResourceNotFound("Unit was not found")
                current = _unit(current_row)
                if current.version != expected_version:
                    raise UnitVersionConflict(current.version)
                version = connection.execute(
                    # DL-253: with Use the type price, the Unit takes its type's price.
                    "SELECT app.set_unit_rent_terms_with_type(%s, %s, %s, %s::uuid[], %s, %s)",
                    (
                        unit_id,
                        expected_version,
                        default_monthly_rent_usd_cents,
                        list(required_service_ids),
                        rent_from_type,
                        UUID(actor_id),
                    ),
                ).fetchone()
                if version is None or version[0] is None:
                    latest = connection.execute(
                        "SELECT version FROM app.units WHERE id = %s", (unit_id,)
                    ).fetchone()
                    if latest is None:
                        raise UnitResourceNotFound("Unit was not found")
                    raise UnitVersionConflict(int(str(latest[0])))
                row = connection.execute(UNIT_SELECT, (unit_id,)).fetchone()
                if row is None:
                    raise UnitResourceNotFound("Unit was not found")
                updated = _unit(row)
                self._audit(
                    connection,
                    unit=updated,
                    actor_id=actor_id,
                    action="unit.rent_terms_changed",
                    previous_state=self._state(current),
                )
            return updated
        except (UnitResourceNotFound, UnitVersionConflict):
            raise
        except (
            ValueError,
            psycopg.errors.CheckViolation,
            psycopg.errors.InvalidParameterValue,
            psycopg.errors.ForeignKeyViolation,
        ) as exc:
            raise UnitResourceInvalid("Unit Rent terms are invalid") from exc
        except psycopg.Error as exc:
            raise UnitResourceUnavailable("Unit persistence is unavailable") from exc

    def set_features(
        self,
        unit_id: UUID,
        *,
        features: tuple[tuple[UUID, int], ...],
        expected_version: int,
        actor_id: str,
    ) -> Unit:
        """V1.1 (DL-115 (I)): set how many of each Unit feature the Unit has, kept in History."""
        try:
            with psycopg.connect(self._database_url) as connection:
                current_row = connection.execute(UNIT_SELECT, (unit_id,)).fetchone()
                if current_row is None:
                    raise UnitResourceNotFound("Unit was not found")
                current = _unit(current_row)
                if current.version != expected_version:
                    raise UnitVersionConflict(current.version)
                version = connection.execute(
                    "SELECT app.set_unit_features(%s, %s, %s, %s)",
                    (
                        unit_id,
                        expected_version,
                        Jsonb([{"item_id": str(item), "count": count} for item, count in features]),
                        UUID(actor_id),
                    ),
                ).fetchone()
                if version is None or version[0] is None:
                    latest = connection.execute(
                        "SELECT version FROM app.units WHERE id = %s", (unit_id,)
                    ).fetchone()
                    if latest is None:
                        raise UnitResourceNotFound("Unit was not found")
                    raise UnitVersionConflict(int(str(latest[0])))
                row = connection.execute(UNIT_SELECT, (unit_id,)).fetchone()
                if row is None:
                    raise UnitResourceNotFound("Unit was not found")
                updated = _unit(row)
                self._audit(
                    connection,
                    unit=updated,
                    actor_id=actor_id,
                    action="unit.features_changed",
                    previous_state=self._state(current),
                )
            return updated
        except (UnitResourceNotFound, UnitVersionConflict):
            raise
        except (
            ValueError,
            psycopg.errors.CheckViolation,
            psycopg.errors.InvalidParameterValue,
            psycopg.errors.ForeignKeyViolation,
            # V1.1 part 4 (DL-121): a place that holds stock cannot be removed.
            psycopg.errors.ObjectNotInPrerequisiteState,
        ) as exc:
            raise UnitResourceInvalid("Unit features are invalid") from exc
        except psycopg.Error as exc:
            raise UnitResourceUnavailable("Unit persistence is unavailable") from exc

    def set_for_rent(
        self,
        unit_id: UUID,
        *,
        for_rent: bool,
        expected_version: int,
        actor_id: str,
    ) -> Unit:
        """V1.1 rework part 1 (owner 2026-11-02): set For rent, kept in History. A Unit in use
        for renting cannot be set not for rent."""
        try:
            with psycopg.connect(self._database_url) as connection:
                current_row = connection.execute(UNIT_SELECT, (unit_id,)).fetchone()
                if current_row is None:
                    raise UnitResourceNotFound("Unit was not found")
                current = _unit(current_row)
                if current.version != expected_version:
                    raise UnitVersionConflict(current.version)
                version = connection.execute(
                    "SELECT app.set_unit_for_rent(%s, %s, %s, %s)",
                    (unit_id, expected_version, for_rent, UUID(actor_id)),
                ).fetchone()
                if version is None or version[0] is None:
                    latest = connection.execute(
                        "SELECT version FROM app.units WHERE id = %s", (unit_id,)
                    ).fetchone()
                    if latest is None:
                        raise UnitResourceNotFound("Unit was not found")
                    raise UnitVersionConflict(int(str(latest[0])))
                if current.for_rent == for_rent:
                    return current
                row = connection.execute(UNIT_SELECT, (unit_id,)).fetchone()
                if row is None:
                    raise UnitResourceNotFound("Unit was not found")
                updated = _unit(row)
                self._audit(
                    connection,
                    unit=updated,
                    actor_id=actor_id,
                    action="unit.for_rent_changed",
                    previous_state=self._state(current),
                )
            return updated
        except (UnitResourceNotFound, UnitVersionConflict):
            raise
        except psycopg.errors.ObjectNotInPrerequisiteState as exc:
            raise UnitInUseForRenting("The Unit is in use for renting") from exc
        except (ValueError, psycopg.errors.InvalidParameterValue) as exc:
            raise UnitResourceInvalid("For rent is invalid") from exc
        except psycopg.Error as exc:
            raise UnitResourceUnavailable("Unit persistence is unavailable") from exc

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
        try:
            with psycopg.connect(self._database_url) as connection:
                current_row = connection.execute(UNIT_SELECT, (unit_id,)).fetchone()
                if current_row is None:
                    raise UnitResourceNotFound("Unit was not found")
                current = _unit(current_row)
                if current.version != expected_version:
                    raise UnitVersionConflict(current.version)
                row = connection.execute(
                    "SELECT * FROM app.update_unit("
                    "%s, %s, %s, %s, %s, %s, %s, %s::smallint, %s::smallint, %s, %s, %s, "
                    "%s::uuid[])",
                    (
                        unit_id,
                        floor_item_id,
                        unit_type,
                        unit_status.value,
                        expected_version,
                        UUID(actor_id),
                        *self._details_parameters(details),
                    ),
                ).fetchone()
                if row is None:
                    latest = connection.execute(
                        "SELECT version FROM app.units WHERE id = %s", (unit_id,)
                    ).fetchone()
                    if latest is None:
                        raise UnitResourceNotFound("Unit was not found")
                    raise UnitVersionConflict(int(str(latest[0])))
                updated = _unit(row)
                full = connection.execute(UNIT_SELECT, (unit_id,)).fetchone()
                if full is not None:
                    updated = _unit(full)
                # V1-058 R2: Change status keeps the person's reason in the Unit's History.
                status_changed = reason is not None and updated.status != current.status
                self._audit(
                    connection,
                    unit=updated,
                    actor_id=actor_id,
                    action="unit.status_changed" if status_changed else "unit.updated",
                    previous_state=self._state(current),
                    reason=reason if status_changed else None,
                )
            return updated
        except (UnitResourceNotFound, UnitVersionConflict):
            raise
        except (
            ValueError,
            psycopg.errors.CheckViolation,
            psycopg.errors.InvalidParameterValue,
            psycopg.errors.ForeignKeyViolation,
        ) as exc:
            raise UnitResourceInvalid("Unit source fields are invalid") from exc
        except psycopg.errors.UniqueViolation as exc:
            raise UnitResourceInvalid("Unit identity or number already exists") from exc
        except psycopg.Error as exc:
            raise UnitResourceUnavailable("Unit persistence is unavailable") from exc

    def setup_lists(self, property_id: UUID, *, include_removed: bool) -> UnitSetupLists:
        try:
            with psycopg.connect(self._database_url) as connection:
                rows = connection.execute(
                    f"SELECT {self._setup_columns}, app.unit_setup_item_in_use(item), "
                    "item.default_monthly_rent_usd_cents "
                    "FROM app.unit_setup_items AS item WHERE item.property_id = %s "
                    + ("" if include_removed else "AND item.removed_at IS NULL ")
                    + "ORDER BY item.list_kind, item.sort_order, item.name_en, item.id",
                    (property_id,),
                ).fetchall()
        except psycopg.Error as exc:
            raise UnitResourceUnavailable("Unit setup lists are unavailable") from exc
        return UnitSetupLists(tuple(_setup_item(row) for row in rows))

    def get_setup_item(self, item_id: UUID) -> UnitSetupItem:
        try:
            with psycopg.connect(self._database_url) as connection:
                row = connection.execute(
                    f"SELECT {self._setup_columns}, app.unit_setup_item_in_use(item), "
                    "item.default_monthly_rent_usd_cents "
                    "FROM app.unit_setup_items AS item WHERE item.id = %s",
                    (item_id,),
                ).fetchone()
        except psycopg.Error as exc:
            raise UnitResourceUnavailable("Unit setup lists are unavailable") from exc
        if row is None:
            raise UnitResourceNotFound("Unit setup item was not found")
        return _setup_item(row)

    def _setup_command(self, sql: str, parameters: tuple[object, ...]) -> UnitSetupItem | None:
        try:
            with psycopg.connect(self._database_url) as connection:
                row = connection.execute(sql, parameters).fetchone()
        except psycopg.errors.ObjectNotInPrerequisiteState as exc:
            raise UnitSetupItemInUse("A Unit uses this item") from exc
        except (
            psycopg.errors.CheckViolation,
            psycopg.errors.InvalidParameterValue,
            psycopg.errors.ForeignKeyViolation,
        ) as exc:
            raise UnitResourceInvalid("Unit setup item fields are invalid") from exc
        except psycopg.Error as exc:
            raise UnitResourceUnavailable("Unit setup lists are unavailable") from exc
        return None if row is None else _setup_item(row)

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
        created = self._setup_command(
            "SELECT * FROM app.create_unit_setup_item(%s, %s, %s, %s, %s, %s, %s, %s::uuid)",
            (
                uuid4(),
                property_id,
                list_kind,
                name_en,
                name_km,
                sort_order,
                UUID(actor_id),
                feature_type_item_id,
            ),
        )
        if created is None:
            raise UnitResourceUnavailable("Unit setup item creation returned no result")
        return created

    def _versioned(self, item_id: UUID, result: UnitSetupItem | None) -> UnitSetupItem:
        if result is not None:
            return result
        raise UnitVersionConflict(self.get_setup_item(item_id).version)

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
        return self._versioned(
            item_id,
            self._setup_command(
                "SELECT * FROM app.update_unit_setup_item(%s, %s, %s, %s, %s, %s, %s::uuid)",
                (
                    item_id,
                    name_en,
                    name_km,
                    sort_order,
                    expected_version,
                    UUID(actor_id),
                    feature_type_item_id,
                ),
            ),
        )

    def remove_setup_item(
        self, item_id: UUID, *, expected_version: int, actor_id: str
    ) -> UnitSetupItem:
        return self._versioned(
            item_id,
            self._setup_command(
                "SELECT * FROM app.remove_unit_setup_item(%s, %s, %s)",
                (item_id, expected_version, UUID(actor_id)),
            ),
        )

    def timeline(
        self,
        unit_id: UUID,
        *,
        limit: int,
        cursor: str | None,
    ) -> UnitTimelinePage:
        decoded = _decode_unit_sort_cursor(cursor)
        parameters: list[object] = [unit_id]
        cursor_clause = ""
        if decoded is not None:
            cursor_clause = "AND (occurred_at, id) < (%s::timestamptz, %s)"
            parameters.extend(decoded)
        parameters.append(limit + 1)
        try:
            with psycopg.connect(self._database_url) as connection:
                exists = connection.execute(
                    "SELECT 1 FROM app.units WHERE id = %s", (unit_id,)
                ).fetchone()
                if exists is None:
                    raise UnitResourceNotFound("Unit was not found")
                rows = connection.execute(
                    f"""
                    SELECT id, occurred_at, actor_id, action, entity_type, reason,
                           previous_state, resulting_state, correlation_id, outcome
                    FROM app.audit_events
                    WHERE unit_id = %s {cursor_clause}
                    ORDER BY occurred_at DESC, id DESC
                    LIMIT %s
                    """,
                    tuple(parameters),
                ).fetchall()
        except UnitResourceNotFound:
            raise
        except psycopg.Error as exc:
            raise UnitResourceUnavailable("Unit persistence is unavailable") from exc
        events = tuple(
            UnitTimelineEvent(
                event_id=UUID(str(row[0])),
                occurred_at=row[1],
                actor_id=UUID(str(row[2])),
                action=str(row[3]),
                entity_type=str(row[4]),
                reason=str(row[5]),
                previous_state=row[6],
                resulting_state=row[7],
                correlation_id=UUID(str(row[8])),
                outcome=str(row[9]),
            )
            for row in rows[:limit]
        )
        next_cursor = None
        if len(rows) > limit and events:
            last = events[-1]
            next_cursor = _encode_unit_sort_cursor(
                (last.occurred_at.isoformat(), str(last.event_id))
            )
        return UnitTimelinePage(events, next_cursor)
