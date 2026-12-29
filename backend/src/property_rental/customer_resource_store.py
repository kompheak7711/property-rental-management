"""Bounded Postgres Customer queries and history-preserving commands behind the Customer routes,
and the Customer-search budget shared by every API worker."""

from __future__ import annotations

import base64
import hashlib
import json
from datetime import UTC, date, datetime
from typing import Final, cast
from uuid import UUID

import psycopg

from property_rental.customer import (
    CUSTOMER_CONNECT_TIMEOUT_SECONDS,
    CUSTOMER_LOCK_TIMEOUT_MS,
    UNCHANGED,
    CustomerCommandContext,
    CustomerIdentityAlreadyExistsError,
    CustomerIdNumberInUse,
    CustomerRepository,
    CustomerReuseRequired,
    CustomerService,
    CustomerVersionConflict,
    PostgresCustomerRepository,
    Unchanged,
    _customer_from_row,
    id_document_match_key,
)
from property_rental.customer_resource import (
    CUSTOMER_SEARCH_MAX_REQUESTS,
    CUSTOMER_SEARCH_WINDOW_SECONDS,
    CustomerCommandIdentityConflict,
    CustomerCommandStatus,
    CustomerHistoryEvent,
    CustomerHistoryPage,
    CustomerIdempotencyKeyReused,
    CustomerLifecycleConflict,
    CustomerPage,
    CustomerRecord,
    CustomerResourceInvalid,
    CustomerResourceNotFound,
    CustomerResourceUnavailable,
)

CUSTOMER_QUERY_TIMEOUT_MS: Final = 3_000


def _customer_command_parameter_error(
    exc: psycopg.errors.InvalidParameterValue,
) -> CustomerCommandIdentityConflict:
    """Classify the repository-owned SQL contract without exposing database diagnostics."""
    if "Customer command identity was reused for different input" in str(exc):
        return CustomerIdempotencyKeyReused("Customer idempotency key was reused")
    return CustomerCommandIdentityConflict("Customer command input was rejected")


class PostgresCustomerSearchRateGuard:
    """Enforce one shared Customer-search budget across all API workers."""

    def __init__(self, database_url: str) -> None:
        self._database_url = database_url

    def allow(self, *, actor_id: str, source: str, property_id: UUID) -> bool:
        key = hashlib.sha256(f"{actor_id}\0{source}\0{property_id}".encode()).hexdigest()
        try:
            with psycopg.connect(
                self._database_url, connect_timeout=CUSTOMER_CONNECT_TIMEOUT_SECONDS
            ) as connection:
                PostgresCustomerResourceFlow._bound_query(connection)
                row = connection.execute(
                    "SELECT app.consume_customer_search_rate(%s, %s, %s)",
                    (key, CUSTOMER_SEARCH_MAX_REQUESTS, CUSTOMER_SEARCH_WINDOW_SECONDS),
                ).fetchone()
        except psycopg.Error as exc:
            raise CustomerResourceUnavailable(
                "Customer search rate protection is unavailable"
            ) from exc
        return row is not None and bool(row[0])


def _encode_customer_cursor(customer_id: UUID) -> str:
    raw = json.dumps(str(customer_id), separators=(",", ":")).encode()
    return base64.urlsafe_b64encode(raw).decode().rstrip("=")


def _decode_customer_cursor(cursor: str | None) -> UUID | None:
    if cursor is None:
        return None
    try:
        raw = base64.urlsafe_b64decode(cursor + "=" * (-len(cursor) % 4))
        value = json.loads(raw)
        if not isinstance(value, str):
            raise ValueError
        return UUID(value)
    except (ValueError, TypeError, json.JSONDecodeError) as exc:
        raise CustomerResourceInvalid("cursor is invalid") from exc


def _encode_deposit_cursor(required_effective_date: date, deposit_id: UUID) -> str:
    raw = json.dumps(
        [required_effective_date.isoformat(), str(deposit_id)], separators=(",", ":")
    ).encode()
    return base64.urlsafe_b64encode(raw).decode().rstrip("=")


def _decode_deposit_cursor(cursor: str | None) -> tuple[date, UUID] | None:
    if cursor is None:
        return None
    try:
        raw = base64.urlsafe_b64decode(cursor + "=" * (-len(cursor) % 4))
        value = json.loads(raw)
        if not isinstance(value, list) or len(value) != 2:
            raise ValueError
        return date.fromisoformat(str(value[0])), UUID(str(value[1]))
    except (ValueError, TypeError, json.JSONDecodeError) as exc:
        raise CustomerResourceInvalid("Deposit cursor is invalid") from exc


def _encode_history_cursor(occurred_at: datetime, event_id: UUID) -> str:
    raw = json.dumps([occurred_at.isoformat(), str(event_id)], separators=(",", ":")).encode()
    return base64.urlsafe_b64encode(raw).decode().rstrip("=")


def _decode_history_cursor(cursor: str | None) -> tuple[datetime, UUID] | None:
    if cursor is None:
        return None
    try:
        raw = base64.urlsafe_b64decode(cursor + "=" * (-len(cursor) % 4))
        value = json.loads(raw)
        if not isinstance(value, list) or len(value) != 2:
            raise ValueError
        occurred_at = datetime.fromisoformat(str(value[0]))
        if occurred_at.utcoffset() is None:
            raise ValueError
        return occurred_at.astimezone(UTC), UUID(str(value[1]))
    except (ValueError, TypeError, json.JSONDecodeError) as exc:
        raise CustomerResourceInvalid("history cursor is invalid") from exc


def _record(row: tuple[object, ...]) -> CustomerRecord:
    """Map a Customer row; the ID number, when read, is the eleventh column and the
    details (date of birth, gender, nationality, DL-078 answer 3) the next three."""
    identity = tuple(row[10:14]) if len(row) > 10 else (None,)
    return CustomerRecord(
        customer=_customer_from_row((*row[:7], *identity)),
        property_id=UUID(str(row[9])),
        deactivated_at=cast(datetime | None, row[7]),
        deactivation_reason=None if row[8] is None else str(row[8]),
    )


def _archived_lifecycle(
    action: str, resulting_state: dict[str, object]
) -> tuple[datetime | None, str | None]:
    if action in {"create", "update"}:
        return None, None
    if action != "deactivate":
        raise CustomerResourceUnavailable("Customer command audit evidence is unavailable")
    raw_deactivated_at = resulting_state.get("deactivated_at")
    raw_reason = resulting_state.get("deactivation_reason")
    if not isinstance(raw_deactivated_at, str) or not isinstance(raw_reason, str):
        raise CustomerResourceUnavailable("Customer command audit evidence is unavailable")
    try:
        deactivated_at = datetime.fromisoformat(raw_deactivated_at)
    except ValueError as exc:
        raise CustomerResourceUnavailable("Customer command audit evidence is unavailable") from exc
    if deactivated_at.utcoffset() is None or not raw_reason.strip():
        raise CustomerResourceUnavailable("Customer command audit evidence is unavailable")
    return deactivated_at, raw_reason


def _history_event(row: tuple[object, ...]) -> CustomerHistoryEvent:
    return CustomerHistoryEvent(
        event_id=UUID(str(row[0])),
        occurred_at=cast(datetime, row[1]),
        actor_id=UUID(str(row[2])),
        action=str(row[3]),
        reason=str(row[4]),
        previous_state=row[5],
        resulting_state=row[6],
        correlation_id=UUID(str(row[7])),
        outcome=str(row[8]),
    )


class PostgresCustomerResourceFlow:
    """Bounded Customer queries and history-preserving commands."""

    _columns: Final = (
        "customer.id, customer.legal_name, customer.phone_number, "
        "customer.email_address, customer.contact_address, customer.memo, "
        "customer.version, customer.deactivated_at, customer.deactivation_reason, "
        "property.id, customer.id_document_number, customer.date_of_birth, "
        "customer.gender, customer.nationality"
    )
    # The list shows the phone; email, address, memo and ID number stay on the Customer page.
    _list_columns: Final = (
        "customer.id, left(customer.legal_name, 255), customer.phone_number, NULL::text, "
        "NULL::text, NULL::text, customer.version, customer.deactivated_at, "
        "NULL::text, property.id"
    )

    def __init__(self, database_url: str) -> None:
        self._database_url = database_url

    @staticmethod
    def _bound_query(connection: psycopg.Connection[tuple[object, ...]]) -> None:
        connection.execute(
            "SELECT pg_catalog.set_config('lock_timeout', %s, true)",
            (str(CUSTOMER_LOCK_TIMEOUT_MS),),
        )
        connection.execute(
            "SELECT pg_catalog.set_config('statement_timeout', %s, true)",
            (str(CUSTOMER_QUERY_TIMEOUT_MS),),
        )

    def _repository(
        self,
        actor_id: str,
        command: CustomerCommandContext | None = None,
    ) -> CustomerRepository:
        return PostgresCustomerRepository(self._database_url, UUID(actor_id), command)

    def _command_context(
        self,
        *,
        property_id: UUID,
        action: str,
        idempotency_key: UUID,
        request_digest: str,
    ) -> CustomerCommandContext:
        return CustomerCommandContext(property_id, action, idempotency_key, request_digest)

    def list(
        self,
        property_id: UUID,
        *,
        query: str | None,
        active: bool | None,
        limit: int,
        cursor: str | None,
    ) -> CustomerPage:
        decoded = _decode_customer_cursor(cursor)
        clauses = ["property.id = %s"]
        parameters: list[object] = [property_id]
        if query is not None:
            normalized = query.strip()
            if not normalized or "\x00" in normalized:
                raise CustomerResourceInvalid("query must not be blank")
            clauses.append(
                "(left(lower(customer.legal_name), 255) "
                "LIKE lower(%s) ESCAPE E'\\\\' "
                "OR left(lower(customer.email_address), 320) "
                "LIKE lower(%s) ESCAPE E'\\\\' "
                "OR left(regexp_replace(customer.phone_number, '[^0-9]', '', 'g'), 100) "
                "LIKE %s ESCAPE E'\\\\' "
                # DL-078 answer 4: the whole ID or passport number finds its Customer; the
                # list never shows the number (SEC-041). A part of a number finds nothing.
                "OR (%s <> '' "
                "AND app.customer_id_document_match_key(customer.id_document_number) = %s))"
            )
            escaped = normalized.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")
            phone_key = "".join(character for character in normalized if character in "0123456789")
            id_key = id_document_match_key(normalized) or ""
            parameters.extend(
                (f"{escaped}%", f"{escaped}%", f"{phone_key or escaped}%", id_key, id_key)
            )
        if active is not None:
            clauses.append(
                "customer.deactivated_at IS NULL"
                if active
                else "customer.deactivated_at IS NOT NULL"
            )
        if decoded is not None:
            clauses.append("customer.id > %s")
            parameters.append(decoded)
        parameters.append(limit + 1)
        sql = (
            f"SELECT {self._list_columns} FROM app.customers AS customer "
            "CROSS JOIN app.properties AS property WHERE "
            + " AND ".join(clauses)
            + " ORDER BY customer.id LIMIT %s"
        )
        try:
            with psycopg.connect(
                self._database_url, connect_timeout=CUSTOMER_CONNECT_TIMEOUT_SECONDS
            ) as connection:
                self._bound_query(connection)
                rows = connection.execute(sql, tuple(parameters)).fetchall()
                property_exists = connection.execute(
                    "SELECT 1 FROM app.properties WHERE id = %s", (property_id,)
                ).fetchone()
        except psycopg.Error as exc:
            raise CustomerResourceUnavailable("Customer persistence is unavailable") from exc
        if property_exists is None:
            raise CustomerResourceNotFound("Property was not found")
        records = tuple(_record(row) for row in rows[:limit])
        next_cursor = None
        if len(rows) > limit and records:
            last = records[-1].customer
            next_cursor = _encode_customer_cursor(last.customer_id)
        return CustomerPage(records, next_cursor)

    def get(self, customer_id: UUID) -> CustomerRecord:
        try:
            with psycopg.connect(
                self._database_url, connect_timeout=CUSTOMER_CONNECT_TIMEOUT_SECONDS
            ) as connection:
                self._bound_query(connection)
                row = connection.execute(
                    f"SELECT {self._columns} FROM app.customers AS customer "
                    "CROSS JOIN app.properties AS property WHERE customer.id = %s",
                    (customer_id,),
                ).fetchone()
        except psycopg.Error as exc:
            raise CustomerResourceUnavailable("Customer persistence is unavailable") from exc
        if row is None:
            raise CustomerResourceNotFound("Customer was not found")
        return _record(row)

    def detail(
        self,
        customer_id: UUID,
        *,
        limit: int,
        cursor: str | None,
    ) -> tuple[CustomerRecord, CustomerHistoryPage]:
        """Read current Customer source data and history from one database snapshot."""
        decoded = _decode_history_cursor(cursor)
        try:
            with psycopg.connect(
                self._database_url, connect_timeout=CUSTOMER_CONNECT_TIMEOUT_SECONDS
            ) as connection:
                connection.execute("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY")
                self._bound_query(connection)
                row = connection.execute(
                    f"SELECT {self._columns} FROM app.customers AS customer "
                    "CROSS JOIN app.properties AS property WHERE customer.id = %s",
                    (customer_id,),
                ).fetchone()
                if row is None:
                    raise CustomerResourceNotFound("Customer was not found")
                record = _record(row)
                history = self._history_page(
                    connection,
                    customer_id,
                    property_id=record.property_id,
                    limit=limit,
                    decoded_cursor=decoded,
                )
        except CustomerResourceNotFound:
            raise
        except psycopg.Error as exc:
            raise CustomerResourceUnavailable("Customer persistence is unavailable") from exc
        return record, history

    def create(
        self,
        property_id: UUID,
        *,
        customer_id: UUID,
        legal_name: str,
        phone_number: str | None,
        email_address: str | None,
        contact_address: str | None,
        memo: str | None,
        confirmed_distinct: bool,
        actor_id: str,
        idempotency_key: UUID,
        request_digest: str,
        id_document_number: str | None = None,
        date_of_birth: date | None = None,
        gender: str | None = None,
        nationality: str | None = None,
    ) -> CustomerRecord:
        replay = self.command_status(
            property_id=property_id,
            customer_id=customer_id,
            action="create",
            idempotency_key=idempotency_key,
            actor_id=actor_id,
            request_digest=request_digest,
        )
        if replay.recorded:
            if replay.record is None:
                raise CustomerCommandIdentityConflict("Customer command result is invalid")
            return replay.record
        try:
            with psycopg.connect(
                self._database_url, connect_timeout=CUSTOMER_CONNECT_TIMEOUT_SECONDS
            ) as connection:
                self._bound_query(connection)
                exists = connection.execute(
                    "SELECT 1 FROM app.properties WHERE id = %s", (property_id,)
                ).fetchone()
            if exists is None:
                raise CustomerResourceNotFound("Property was not found")
            try:
                created = CustomerService(
                    self._repository(
                        actor_id,
                        self._command_context(
                            property_id=property_id,
                            action="create",
                            idempotency_key=idempotency_key,
                            request_digest=request_digest,
                        ),
                    )
                ).create(
                    customer_id,
                    legal_name=legal_name,
                    phone_number=phone_number,
                    email_address=email_address,
                    contact_address=contact_address,
                    memo=memo,
                    confirmed_distinct=confirmed_distinct,
                    id_document_number=id_document_number,
                    date_of_birth=date_of_birth,
                    gender=gender,
                    nationality=nationality,
                )
            except CustomerIdentityAlreadyExistsError:
                raise CustomerCommandIdentityConflict(
                    "Customer command identity was already used"
                ) from None
            return CustomerRecord(created, property_id)
        except (CustomerResourceNotFound, CustomerReuseRequired, CustomerIdNumberInUse):
            raise
        except psycopg.errors.InvalidParameterValue as exc:
            raise _customer_command_parameter_error(exc) from exc
        except ValueError as exc:
            raise CustomerResourceInvalid("Customer source fields are invalid") from exc
        except psycopg.Error as exc:
            raise CustomerResourceUnavailable("Customer persistence is unavailable") from exc

    def update(
        self,
        customer_id: UUID,
        *,
        legal_name: str,
        phone_number: str | None,
        email_address: str | None,
        contact_address: str | None,
        memo: str | None,
        confirmed_distinct: bool,
        expected_version: int,
        actor_id: str,
        idempotency_key: UUID,
        request_digest: str,
        id_document_number: str | None = None,
        date_of_birth: date | Unchanged | None = UNCHANGED,
        gender: str | Unchanged | None = UNCHANGED,
        nationality: str | Unchanged | None = UNCHANGED,
    ) -> CustomerRecord:
        initial = self.get(customer_id)
        replay = self.command_status(
            property_id=initial.property_id,
            customer_id=customer_id,
            action="update",
            idempotency_key=idempotency_key,
            actor_id=actor_id,
            request_digest=request_digest,
        )
        if replay.recorded:
            if replay.record is None:
                raise CustomerCommandIdentityConflict("Customer command result is invalid")
            return replay.record
        current = self.get(customer_id)
        if current.customer.version != expected_version:
            # An equivalent concurrent retry may have observed no command before
            # the first transaction committed. The version and command record are
            # committed atomically, so recheck the exact identity before returning
            # a stale-version conflict.
            replay = self.command_status(
                property_id=current.property_id,
                customer_id=customer_id,
                action="update",
                idempotency_key=idempotency_key,
                actor_id=actor_id,
                request_digest=request_digest,
            )
            if replay.recorded:
                if replay.record is None:
                    raise CustomerCommandIdentityConflict("Customer command result is invalid")
                return replay.record
            raise CustomerVersionConflict(current.customer.version)
        if not current.active:
            raise CustomerLifecycleConflict(current.customer.version)
        try:
            updated = CustomerService(
                self._repository(
                    actor_id,
                    self._command_context(
                        property_id=current.property_id,
                        action="update",
                        idempotency_key=idempotency_key,
                        request_digest=request_digest,
                    ),
                )
            ).update(
                current.customer,
                legal_name=legal_name,
                phone_number=phone_number,
                email_address=email_address,
                contact_address=contact_address,
                memo=memo,
                confirmed_distinct=confirmed_distinct,
                id_document_number=id_document_number,
                date_of_birth=date_of_birth,
                gender=gender,
                nationality=nationality,
            )
            return CustomerRecord(
                updated,
                current.property_id,
                current.deactivated_at,
                current.deactivation_reason,
            )
        except (CustomerReuseRequired, CustomerIdNumberInUse):
            raise
        except psycopg.errors.InvalidParameterValue as exc:
            raise _customer_command_parameter_error(exc) from exc
        except ValueError as exc:
            raise CustomerResourceInvalid("Customer source fields are invalid") from exc
        except psycopg.Error as exc:
            raise CustomerResourceUnavailable("Customer persistence is unavailable") from exc

    def deactivate(
        self,
        customer_id: UUID,
        *,
        reason: str,
        expected_version: int,
        actor_id: str,
        idempotency_key: UUID,
        request_digest: str,
    ) -> CustomerRecord:
        normalized = reason.strip()
        if not normalized:
            raise CustomerResourceInvalid("deactivation reason is required")
        current_record = self.get(customer_id)
        replay = self.command_status(
            property_id=current_record.property_id,
            customer_id=customer_id,
            action="deactivate",
            idempotency_key=idempotency_key,
            actor_id=actor_id,
            request_digest=request_digest,
        )
        if replay.recorded:
            if replay.record is None:
                raise CustomerCommandIdentityConflict("Customer command result is invalid")
            return replay.record
        if not current_record.active:
            raise CustomerLifecycleConflict(current_record.customer.version)
        try:
            with psycopg.connect(
                self._database_url, connect_timeout=CUSTOMER_CONNECT_TIMEOUT_SECONDS
            ) as connection:
                self._bound_query(connection)
                row = connection.execute(
                    "SELECT * FROM app.execute_customer_deactivate(%s, %s, %s, %s, %s, %s, %s)",
                    (
                        current_record.property_id,
                        idempotency_key,
                        request_digest,
                        customer_id,
                        normalized,
                        expected_version,
                        UUID(actor_id),
                    ),
                ).fetchone()
                if row is None:
                    current = connection.execute(
                        "SELECT version FROM app.customers WHERE id = %s", (customer_id,)
                    ).fetchone()
                    if current is None:
                        raise CustomerResourceNotFound("Customer was not found")
                    raise CustomerVersionConflict(int(str(current[0])))
            return CustomerRecord(
                _customer_from_row(row[:7]),
                current_record.property_id,
                deactivated_at=cast(datetime, row[7]),
                deactivation_reason=str(row[8]),
            )
        except (CustomerLifecycleConflict, CustomerResourceNotFound, CustomerVersionConflict):
            raise
        except psycopg.errors.InvalidParameterValue as exc:
            raise _customer_command_parameter_error(exc) from exc
        except psycopg.errors.CheckViolation as exc:
            fresh = self.get(customer_id)
            if not fresh.active:
                raise CustomerLifecycleConflict(fresh.customer.version) from exc
            raise CustomerResourceInvalid("deactivation reason is invalid") from exc
        except psycopg.Error as exc:
            raise CustomerResourceUnavailable("Customer persistence is unavailable") from exc

    def command_status(
        self,
        *,
        property_id: UUID,
        customer_id: UUID,
        action: str,
        idempotency_key: UUID,
        actor_id: str,
        request_digest: str | None = None,
    ) -> CustomerCommandStatus:
        try:
            with psycopg.connect(
                self._database_url, connect_timeout=CUSTOMER_CONNECT_TIMEOUT_SECONDS
            ) as connection:
                self._bound_query(connection)
                row = connection.execute(
                    "SELECT * FROM app.get_customer_command(%s, %s, %s, %s, %s, %s)",
                    (
                        UUID(actor_id),
                        property_id,
                        action,
                        idempotency_key,
                        customer_id,
                        request_digest,
                    ),
                ).fetchone()
                tombstone = None
                if row is None:
                    tombstone = connection.execute(
                        """
                        SELECT tombstone.customer_id, tombstone.event_id,
                               tombstone.request_digest, audit.resulting_state,
                               customer.legal_name, customer.phone_number,
                               customer.email_address, customer.contact_address,
                               customer.memo, customer.version,
                               customer.deactivated_at, customer.deactivation_reason
                        FROM app.customer_command_tombstones AS tombstone
                        JOIN app.audit_events AS audit
                          ON audit.id = tombstone.event_id
                         AND audit.actor_id = tombstone.actor_id
                         AND audit.property_id = tombstone.property_id
                         AND audit.customer_id = tombstone.customer_id
                         AND audit.outcome = 'SUCCEEDED'
                        JOIN app.customers AS customer
                          ON customer.id = tombstone.customer_id
                        WHERE tombstone.actor_id = %s
                          AND tombstone.property_id = %s
                          AND tombstone.action = %s
                          AND tombstone.idempotency_key = %s
                        """,
                        (UUID(actor_id), property_id, action, idempotency_key),
                    ).fetchone()
                    if tombstone is not None and (
                        UUID(str(tombstone[0])) != customer_id
                        or (request_digest is not None and str(tombstone[2]) != request_digest)
                    ):
                        raise CustomerIdempotencyKeyReused("Customer idempotency key was reused")
                    if tombstone is not None:
                        state = tombstone[3]
                        if not isinstance(state, dict):
                            raise CustomerResourceUnavailable(
                                "Customer command audit evidence is unavailable"
                            )

                        def archived_or_current(key: str, current_index: int) -> object:
                            return state[key] if key in state else tombstone[current_index]

                        deactivated_at, deactivation_reason = _archived_lifecycle(action, state)
                        row = (
                            tombstone[0],
                            archived_or_current("legal_name", 4),
                            archived_or_current("phone_number", 5),
                            archived_or_current("email_address", 6),
                            archived_or_current("contact_address", 7),
                            archived_or_current("memo", 8),
                            archived_or_current("version", 9),
                            deactivated_at,
                            deactivation_reason,
                            property_id,
                            tombstone[1],
                        )
        except psycopg.errors.InvalidParameterValue as exc:
            raise _customer_command_parameter_error(exc) from exc
        except psycopg.Error as exc:
            raise CustomerResourceUnavailable("Customer command status is unavailable") from exc
        return CustomerCommandStatus(
            row is not None,
            None if row is None else self._with_current_identity(_record(row[:10])),
            None if row is None else UUID(str(row[10])),
            tombstone is not None,
        )

    def _with_current_identity(self, record: CustomerRecord) -> CustomerRecord:
        """A replayed command shows the Customer's current ID number (V1-059 part B) and
        current details (V1-058 R2)."""
        try:
            with psycopg.connect(
                self._database_url, connect_timeout=CUSTOMER_CONNECT_TIMEOUT_SECONDS
            ) as connection:
                self._bound_query(connection)
                row = connection.execute(
                    "SELECT id_document_number, date_of_birth, gender, nationality "
                    "FROM app.customers WHERE id = %s",
                    (record.customer.customer_id,),
                ).fetchone()
        except psycopg.Error as exc:
            raise CustomerResourceUnavailable("Customer command status is unavailable") from exc
        if row is None:
            return record
        customer = record.customer
        return CustomerRecord(
            _customer_from_row(
                (
                    customer.customer_id,
                    customer.legal_name,
                    customer.phone_number,
                    customer.email_address,
                    customer.contact_address,
                    customer.memo,
                    customer.version,
                    customer.id_document_number if row[0] is None else row[0],
                    *row[1:4],
                )
            ),
            record.property_id,
            record.deactivated_at,
            record.deactivation_reason,
        )

    def command_history(
        self,
        *,
        property_id: UUID,
        customer_id: UUID,
        event_id: UUID,
    ) -> CustomerHistoryPage:
        try:
            with psycopg.connect(
                self._database_url, connect_timeout=CUSTOMER_CONNECT_TIMEOUT_SECONDS
            ) as connection:
                self._bound_query(connection)
                row = connection.execute(
                    """
                    SELECT id, occurred_at, actor_id, action, reason, previous_state,
                           resulting_state, correlation_id, outcome
                    FROM app.audit_events
                    WHERE id = %s AND property_id = %s AND customer_id = %s
                    """,
                    (event_id, property_id, customer_id),
                ).fetchone()
        except psycopg.Error as exc:
            raise CustomerResourceUnavailable("Customer command history is unavailable") from exc
        if row is None:
            return CustomerHistoryPage((), None)
        return CustomerHistoryPage((_history_event(row),), None)

    def history(
        self,
        customer_id: UUID,
        *,
        property_id: UUID,
        limit: int,
        cursor: str | None,
    ) -> CustomerHistoryPage:
        decoded = _decode_history_cursor(cursor)
        try:
            with psycopg.connect(
                self._database_url, connect_timeout=CUSTOMER_CONNECT_TIMEOUT_SECONDS
            ) as connection:
                self._bound_query(connection)
                return self._history_page(
                    connection,
                    customer_id,
                    property_id=property_id,
                    limit=limit,
                    decoded_cursor=decoded,
                )
        except psycopg.Error as exc:
            raise CustomerResourceUnavailable("Customer history is unavailable") from exc

    @staticmethod
    def _history_page(
        connection: psycopg.Connection[tuple[object, ...]],
        customer_id: UUID,
        *,
        property_id: UUID,
        limit: int,
        decoded_cursor: tuple[datetime, UUID] | None,
    ) -> CustomerHistoryPage:
        parameters: list[object] = [property_id, customer_id]
        cursor_clause = ""
        if decoded_cursor is not None:
            cursor_clause = "AND (occurred_at, id) < (%s, %s)"
            parameters.extend(decoded_cursor)
        parameters.append(limit + 1)
        rows = connection.execute(
            f"""
            SELECT id, occurred_at, actor_id, action, reason, previous_state,
                   resulting_state, correlation_id, outcome
            FROM app.audit_events
            WHERE property_id = %s AND customer_id = %s
            {cursor_clause}
            ORDER BY occurred_at DESC, id DESC
            LIMIT %s
            """,
            tuple(parameters),
        ).fetchall()
        events = tuple(_history_event(row) for row in rows[:limit])
        next_cursor = None
        if len(rows) > limit and events:
            last = events[-1]
            next_cursor = _encode_history_cursor(last.occurred_at, last.event_id)
        return CustomerHistoryPage(events, next_cursor)

    def financial_summary(
        self,
        customer_id: UUID,
        *,
        deposit_limit: int,
        deposit_cursor: str | None,
    ) -> dict[str, object]:
        current = self.get(customer_id)
        decoded_cursor = _decode_deposit_cursor(deposit_cursor)
        try:
            with psycopg.connect(
                self._database_url, connect_timeout=CUSTOMER_CONNECT_TIMEOUT_SECONDS
            ) as connection:
                connection.execute("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY")
                self._bound_query(connection)
                totals = connection.execute(
                    "SELECT count(*),"
                    "COALESCE(sum((snapshot.value->>'required_usd_cents')::bigint),0),"
                    "COALESCE(sum((snapshot.value->>'received_usd_cents')::bigint),0),"
                    "COALESCE(sum((snapshot.value->>'held_refundable_usd_cents')::bigint),0),"
                    "COALESCE(sum((snapshot.value->>'outstanding_required_usd_cents')::bigint),0) "
                    "FROM app.deposits AS deposit "
                    "LEFT JOIN app.reservations AS reservation "
                    "ON reservation.id=deposit.reservation_id "
                    "LEFT JOIN app.leases AS lease ON lease.id=deposit.lease_id "
                    "JOIN app.units AS unit "
                    "ON unit.id=COALESCE(reservation.unit_id,lease.unit_id) "
                    "CROSS JOIN LATERAL (SELECT app.deposit_snapshot(deposit.id) AS value) "
                    "AS snapshot "
                    "WHERE deposit.customer_id=%s AND unit.property_id=%s",
                    (customer_id, current.property_id),
                ).fetchone()
                if totals is None:
                    raise CustomerResourceUnavailable(
                        "Customer Deposit aggregate evidence is unavailable"
                    )
                cursor_clause = ""
                parameters: list[object] = [customer_id, current.property_id]
                if decoded_cursor is not None:
                    cursor_clause = "AND (deposit.required_effective_date,deposit.id)<(%s,%s) "
                    parameters.extend(decoded_cursor)
                parameters.append(deposit_limit + 1)
                rows = connection.execute(
                    "SELECT app.deposit_resource_snapshot(deposit.id) "
                    ",deposit.required_effective_date,deposit.id "
                    "FROM app.deposits AS deposit "
                    "LEFT JOIN app.reservations AS reservation "
                    "ON reservation.id=deposit.reservation_id "
                    "LEFT JOIN app.leases AS lease ON lease.id=deposit.lease_id "
                    "JOIN app.units AS unit "
                    "ON unit.id=COALESCE(reservation.unit_id,lease.unit_id) "
                    "WHERE deposit.customer_id=%s "
                    "AND unit.property_id=%s "
                    + cursor_clause
                    + "ORDER BY deposit.required_effective_date DESC,deposit.id DESC LIMIT %s",
                    tuple(parameters),
                ).fetchall()
        except psycopg.Error as exc:
            raise CustomerResourceUnavailable(
                "Customer Deposit liabilities are unavailable"
            ) from exc
        liabilities: list[dict[str, object]] = []
        for row in rows[:deposit_limit]:
            snapshot = row[0]
            if not isinstance(snapshot, dict):
                raise CustomerResourceUnavailable(
                    "Customer Deposit liability evidence is unavailable"
                )
            liabilities.append(
                {
                    "deposit_id": snapshot["deposit_id"],
                    "deposit_type": snapshot["deposit_type"],
                    "reservation_id": snapshot.get("reservation_id"),
                    "lease_id": snapshot.get("lease_id"),
                    "pet_approval_id": snapshot.get("pet_approval_id"),
                    "required_usd_cents": snapshot["required_usd_cents"],
                    "received_usd_cents": snapshot["received_usd_cents"],
                    "held_refundable_usd_cents": snapshot["held_refundable_usd_cents"],
                    "outstanding_required_usd_cents": snapshot["outstanding_required_usd_cents"],
                }
            )
        next_cursor = None
        if len(rows) > deposit_limit and liabilities:
            last = rows[deposit_limit - 1]
            next_cursor = _encode_deposit_cursor(cast(date, last[1]), UUID(str(last[2])))
        return {
            "source_status": "PARTIALLY_AVAILABLE",
            "source_availability": {
                "deposits": "AVAILABLE",
                "invoices": "UNAVAILABLE_NOT_IMPLEMENTED",
                "late_charges": "UNAVAILABLE_NOT_IMPLEMENTED",
                "payments": "UNAVAILABLE_NOT_IMPLEMENTED",
                "customer_credit": "UNAVAILABLE_NOT_IMPLEMENTED",
            },
            "currency_summaries": [],
            "deposit_liabilities": liabilities,
            "deposit_liabilities_page": {
                "next_cursor": next_cursor,
                "limit": deposit_limit,
            },
            "deposit_aggregate": {
                "count": int(str(totals[0])),
                "required_usd_cents": int(str(totals[1])),
                "received_usd_cents": int(str(totals[2])),
                "held_refundable_usd_cents": int(str(totals[3])),
                "outstanding_required_usd_cents": int(str(totals[4])),
            },
            "customer_credit_is_separate_from_deposit": True,
        }
