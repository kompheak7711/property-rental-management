"""Customer records, errors and the flow the Customer routes use, and the Customer-search
budget."""

from __future__ import annotations

from dataclasses import dataclass
from datetime import date, datetime
from typing import Final, Protocol
from uuid import UUID

from property_rental.customer import UNCHANGED, Customer, Unchanged

CUSTOMER_SEARCH_WINDOW_SECONDS: Final = 1.0


CUSTOMER_SEARCH_MAX_REQUESTS: Final = 20


CUSTOMER_SEARCH_MAX_KEYS: Final = 10_000


class CustomerResourceNotFound(LookupError):
    """Raised when a Customer or its Property context does not exist."""


class CustomerResourceUnavailable(RuntimeError):
    """Raised when Customer persistence is unavailable."""


class CustomerResourceInvalid(ValueError):
    """Raised when a Customer command violates the bounded contract."""


class CustomerCommandIdentityConflict(RuntimeError):
    """Raised when a client command identity is reused for different input."""


class CustomerIdempotencyKeyReused(CustomerCommandIdentityConflict):
    """Raised only when one idempotency key is reused with different canonical input."""


class CustomerLifecycleConflict(RuntimeError):
    """Raised when a Customer lifecycle command targets an incompatible state."""

    def __init__(self, current_version: int) -> None:
        super().__init__("the Customer lifecycle state conflicts with the command")
        self.current_version = current_version


@dataclass(frozen=True, slots=True)
class CustomerRecord:
    customer: Customer
    property_id: UUID
    deactivated_at: datetime | None = None
    deactivation_reason: str | None = None

    @property
    def active(self) -> bool:
        return self.deactivated_at is None


@dataclass(frozen=True, slots=True)
class CustomerPage:
    items: tuple[CustomerRecord, ...]
    next_cursor: str | None


@dataclass(frozen=True, slots=True)
class CustomerHistoryEvent:
    event_id: UUID
    occurred_at: datetime
    actor_id: UUID
    action: str
    reason: str
    previous_state: object | None
    resulting_state: object | None
    correlation_id: UUID
    outcome: str


@dataclass(frozen=True, slots=True)
class CustomerHistoryPage:
    items: tuple[CustomerHistoryEvent, ...]
    next_cursor: str | None


@dataclass(frozen=True, slots=True)
class CustomerCommandStatus:
    recorded: bool
    record: CustomerRecord | None
    event_id: UUID | None = None
    expired: bool = False


class CustomerResourceFlow(Protocol):
    def list(
        self,
        property_id: UUID,
        *,
        query: str | None,
        active: bool | None,
        limit: int,
        cursor: str | None,
    ) -> CustomerPage: ...

    def get(self, customer_id: UUID) -> CustomerRecord: ...

    def detail(
        self,
        customer_id: UUID,
        *,
        limit: int,
        cursor: str | None,
    ) -> tuple[CustomerRecord, CustomerHistoryPage]: ...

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
    ) -> CustomerRecord: ...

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
    ) -> CustomerRecord: ...

    def deactivate(
        self,
        customer_id: UUID,
        *,
        reason: str,
        expected_version: int,
        actor_id: str,
        idempotency_key: UUID,
        request_digest: str,
    ) -> CustomerRecord: ...

    def command_status(
        self,
        *,
        property_id: UUID,
        customer_id: UUID,
        action: str,
        idempotency_key: UUID,
        actor_id: str,
        request_digest: str | None = None,
    ) -> CustomerCommandStatus: ...

    def command_history(
        self,
        *,
        property_id: UUID,
        customer_id: UUID,
        event_id: UUID,
    ) -> CustomerHistoryPage: ...

    def history(
        self,
        customer_id: UUID,
        *,
        property_id: UUID,
        limit: int,
        cursor: str | None,
    ) -> CustomerHistoryPage: ...

    def financial_summary(
        self,
        customer_id: UUID,
        *,
        deposit_limit: int,
        deposit_cursor: str | None,
    ) -> dict[str, object]: ...


class UnavailableCustomerResourceFlow:
    """Fail closed when Customer persistence is not configured."""

    def _fail(self) -> None:
        raise CustomerResourceUnavailable("Customer persistence is unavailable")

    def list(
        self,
        property_id: UUID,
        *,
        query: str | None,
        active: bool | None,
        limit: int,
        cursor: str | None,
    ) -> CustomerPage:
        del property_id, query, active, limit, cursor
        self._fail()
        raise AssertionError

    def get(self, customer_id: UUID) -> CustomerRecord:
        del customer_id
        self._fail()
        raise AssertionError

    def detail(
        self,
        customer_id: UUID,
        *,
        limit: int,
        cursor: str | None,
    ) -> tuple[CustomerRecord, CustomerHistoryPage]:
        del customer_id, limit, cursor
        self._fail()
        raise AssertionError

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
        del (
            property_id,
            customer_id,
            legal_name,
            phone_number,
            email_address,
            contact_address,
            memo,
            confirmed_distinct,
            actor_id,
            idempotency_key,
            request_digest,
            id_document_number,
            date_of_birth,
            gender,
            nationality,
        )
        self._fail()
        raise AssertionError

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
        del (
            customer_id,
            legal_name,
            phone_number,
            email_address,
            contact_address,
            memo,
            confirmed_distinct,
            expected_version,
            actor_id,
            idempotency_key,
            request_digest,
            id_document_number,
            date_of_birth,
            gender,
            nationality,
        )
        self._fail()
        raise AssertionError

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
        del customer_id, reason, expected_version, actor_id, idempotency_key, request_digest
        self._fail()
        raise AssertionError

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
        del property_id, customer_id, action, idempotency_key, actor_id, request_digest
        self._fail()
        raise AssertionError

    def command_history(
        self,
        *,
        property_id: UUID,
        customer_id: UUID,
        event_id: UUID,
    ) -> CustomerHistoryPage:
        del property_id, customer_id, event_id
        self._fail()
        raise AssertionError

    def history(
        self,
        customer_id: UUID,
        *,
        property_id: UUID,
        limit: int,
        cursor: str | None,
    ) -> CustomerHistoryPage:
        del customer_id, property_id, limit, cursor
        self._fail()
        raise AssertionError

    def financial_summary(
        self,
        customer_id: UUID,
        *,
        deposit_limit: int,
        deposit_cursor: str | None,
    ) -> dict[str, object]:
        del customer_id, deposit_limit, deposit_cursor
        self._fail()
        raise AssertionError
