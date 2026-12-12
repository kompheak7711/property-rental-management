"""Authenticated Customer resources with minimized lists and preserved history."""

from __future__ import annotations

import hashlib
import hmac
import json
import re
from collections import OrderedDict, deque
from collections.abc import Callable
from dataclasses import asdict
from datetime import UTC, date, datetime
from threading import Lock
from time import monotonic
from typing import Annotated, Final, Literal, Protocol, cast
from uuid import UUID

from fastapi import APIRouter, Header, HTTPException, Query, Request, Response, status
from fastapi.responses import JSONResponse
from pydantic import BaseModel, ConfigDict, Field, StrictBool, field_validator

from property_rental.auth_api import CSRF_COOKIE_NAME
from property_rental.business_time import property_business_date
from property_rental.customer import (
    EARLIEST_DATE_OF_BIRTH,
    ID_DOCUMENT_NUMBER_MAX_LENGTH,
    NATIONALITY_MAX_LENGTH,
    UNCHANGED,
    Customer,
    CustomerIdNumberInUse,
    CustomerReuseRequired,
    CustomerVersionConflict,
    canonical_email,
    id_document_match_key,
    normalize_optional,
)
from property_rental.customer_resource import (
    CUSTOMER_SEARCH_MAX_KEYS,
    CUSTOMER_SEARCH_MAX_REQUESTS,
    CUSTOMER_SEARCH_WINDOW_SECONDS,
    CustomerCommandIdentityConflict,
    CustomerHistoryPage,
    CustomerIdempotencyKeyReused,
    CustomerRecord,
    CustomerResourceFlow,
    CustomerResourceInvalid,
    CustomerResourceNotFound,
    CustomerResourceUnavailable,
)
from property_rental.customer_resource_store import (
    PostgresCustomerResourceFlow,
    PostgresCustomerSearchRateGuard,
)
from property_rental.identity import (
    ActorResolver,
    AuthenticatedActor,
    AuthorizationRequirement,
    is_authorized,
)
from property_rental.settings import Settings

CUSTOMER_READ_CAPABILITY: Final = "customers.read"


CUSTOMER_MANAGE_CAPABILITY: Final = "customers.manage"


AUDIT_VIEW_CAPABILITY: Final = "audit.view"


DEFAULT_PAGE_SIZE: Final = 50


MAX_PAGE_SIZE: Final = 100


DEFAULT_DEPOSIT_PAGE_SIZE: Final = 50


CUSTOMER_COMMAND_ACTIONS: Final = frozenset({"create", "update", "deactivate"})


POSTGRES_INTEGER_MAX: Final = 2_147_483_647


class CustomerSearchRateGuard(Protocol):
    def allow(self, *, actor_id: str, source: str, property_id: UUID) -> bool: ...


class SlidingWindowCustomerSearchRateGuard:
    """Bound Customer list/search pressure per actor, source, and Property."""

    def __init__(
        self,
        *,
        maximum: int = CUSTOMER_SEARCH_MAX_REQUESTS,
        maximum_keys: int = CUSTOMER_SEARCH_MAX_KEYS,
        window_seconds: float = CUSTOMER_SEARCH_WINDOW_SECONDS,
        clock: Callable[[], float] = monotonic,
    ) -> None:
        self._maximum = maximum
        self._maximum_keys = maximum_keys
        self._window_seconds = window_seconds
        self._clock = clock
        self._attempts: OrderedDict[tuple[str, str, UUID], deque[float]] = OrderedDict()
        self._lock = Lock()

    def allow(self, *, actor_id: str, source: str, property_id: UUID) -> bool:
        now = self._clock()
        key = (actor_id, source, property_id)
        with self._lock:
            cutoff = now - self._window_seconds
            attempts = self._attempts.get(key)
            if attempts is None:
                if len(self._attempts) >= self._maximum_keys:
                    expired = [
                        candidate
                        for candidate, timestamps in self._attempts.items()
                        if not timestamps or timestamps[-1] <= cutoff
                    ]
                    for candidate in expired:
                        del self._attempts[candidate]
                if len(self._attempts) >= self._maximum_keys:
                    return False
                attempts = deque()
                self._attempts[key] = attempts
            else:
                self._attempts.move_to_end(key)
            while attempts and attempts[0] <= cutoff:
                attempts.popleft()
            if len(attempts) >= self._maximum:
                return False
            attempts.append(now)
            return True


class CustomerReuseConflict(Exception):
    """Expose only minimized plausible matches for an explicit reuse decision."""

    def __init__(self, candidates: tuple[Customer, ...]) -> None:
        super().__init__("Customer reuse decision is required")
        self.candidates = candidates


class CustomerIdNumberConflict(Exception):
    """Another Customer has the same ID number (DL-071 answer 11)."""

    def __init__(self, existing: Customer | None) -> None:
        super().__init__("Customer ID number is already used")
        self.existing = existing


def customer_id_number_conflict_response(
    request: Request,
    exc: CustomerIdNumberConflict,
) -> JSONResponse:
    """Name only the existing Customer (id and name), never the number itself."""
    request_id = request.state.request_id
    return JSONResponse(
        status_code=status.HTTP_409_CONFLICT,
        content={
            "error": {
                "code": "CUSTOMER_ID_NUMBER_IN_USE",
                "message": (
                    "Another Customer already has this ID number or passport number. "
                    "Use the existing Customer."
                ),
                "fields": ["id_document_number"],
                "rule_ids": ["BR-CUST-002"],
                "current_version": None,
                "existing_customer": (
                    None
                    if exc.existing is None
                    else {
                        "customer_id": str(exc.existing.customer_id),
                        "legal_name": exc.existing.legal_name,
                    }
                ),
            },
            "meta": {"request_id": request_id},
        },
        headers={"X-Request-ID": request_id, "Cache-Control": "private, no-store"},
    )


def customer_idempotency_key_reused_response(request: Request) -> JSONResponse:
    """Return the dedicated API-016 error without exposing stored command input."""
    request_id = request.state.request_id
    return JSONResponse(
        status_code=status.HTTP_409_CONFLICT,
        content={
            "error": {
                "code": "IDEMPOTENCY_KEY_REUSED",
                "message": "The idempotency key was already used for different input.",
                "fields": [],
                "rule_ids": ["API-016"],
                "current_version": None,
            },
            "meta": {"request_id": request_id},
        },
        headers={"X-Request-ID": request_id},
    )


def customer_reuse_conflict_response(
    request: Request,
    exc: CustomerReuseConflict,
) -> JSONResponse:
    """Return a canonical minimized conflict without leaking match source fields."""
    request_id = request.state.request_id
    return JSONResponse(
        status_code=status.HTTP_409_CONFLICT,
        content={
            "error": {
                "code": "CUSTOMER_REUSE_REQUIRED",
                "message": " ".join(
                    (
                        "Review the possible existing Customer before",
                        "creating a distinct identity.",
                    )
                ),
                "fields": ["email_address", "phone_number"],
                "rule_ids": ["BR-CUST-002"],
                "current_version": None,
                "reuse_candidates": [
                    {
                        "customer_id": str(candidate.customer_id),
                        "legal_name": candidate.legal_name,
                    }
                    for candidate in exc.candidates
                ],
            },
            "meta": {"request_id": request_id},
        },
        headers={"X-Request-ID": request_id},
    )


def _command_digest(
    *,
    action: str,
    property_id: UUID,
    customer_id: UUID,
    payload: dict[str, object],
) -> str:
    serialized = json.dumps(
        {
            "action": action,
            "property_id": str(property_id),
            "customer_id": str(customer_id),
            "payload": payload,
        },
        sort_keys=True,
        separators=(",", ":"),
        ensure_ascii=False,
    )
    return hashlib.sha256(serialized.encode("utf-8")).hexdigest()


def _normalize_required_command_text(value: object) -> object:
    """Normalize string input before Pydantic applies the canonical length bound."""
    return value.strip() if isinstance(value, str) else value


def _normalize_optional_command_text(value: object) -> object:
    """Normalize optional string input before Pydantic applies its length bound."""
    return normalize_optional(value) if isinstance(value, str) else value


CustomerGender = Literal["FEMALE", "MALE"]


def _require_date_text(value: object) -> object:
    """A date of birth is sent as yyyy-mm-dd text only (not a number or a date and time)."""
    if value is not None and (
        not isinstance(value, str) or re.fullmatch(r"\d{4}-\d{2}-\d{2}", value) is None
    ):
        raise ValueError("date_of_birth must be a yyyy-mm-dd date")
    return value


def _validate_date_of_birth(value: date | None) -> date | None:
    """DL-078 answer 3: an optional date of birth, from 01/01/1900 up to today in Phnom Penh."""
    if value is None:
        return None
    if value < EARLIEST_DATE_OF_BIRTH:
        raise ValueError("date_of_birth must not be before 01/01/1900")
    if value > property_business_date(datetime.now(UTC)):
        raise ValueError("date_of_birth must not be after today")
    return value


class CustomerCreate(BaseModel):
    model_config = ConfigDict(extra="forbid")

    customer_id: UUID
    legal_name: str = Field(min_length=1, max_length=255)
    phone_number: str | None = Field(default=None, max_length=100)
    email_address: str | None = Field(default=None, max_length=320)
    contact_address: str | None = Field(default=None, max_length=1000)
    memo: str | None = Field(default=None, max_length=5000)
    confirmed_distinct: StrictBool = False
    id_document_number: str = Field(min_length=1, max_length=ID_DOCUMENT_NUMBER_MAX_LENGTH)
    date_of_birth: date | None = None
    gender: CustomerGender | None = None
    nationality: str | None = Field(default=None, max_length=NATIONALITY_MAX_LENGTH)

    @field_validator("legal_name", "id_document_number", mode="before")
    @classmethod
    def normalize_legal_name(cls, value: object) -> object:
        del cls
        return _normalize_required_command_text(value)

    @field_validator("id_document_number")
    @classmethod
    def validate_id_document_number(cls, value: str) -> str:
        del cls
        _validate_customer_text(value)
        return _validate_id_document_number(value)

    @field_validator(
        "phone_number", "email_address", "contact_address", "memo", "nationality", mode="before"
    )
    @classmethod
    def normalize_optional_text(cls, value: object) -> object:
        del cls
        return _normalize_optional_command_text(value)

    @field_validator(
        "legal_name", "phone_number", "email_address", "contact_address", "memo", "nationality"
    )
    @classmethod
    def reject_incompatible_text(cls, value: str | None) -> str | None:
        del cls
        _validate_customer_text(value)
        return value

    @field_validator("date_of_birth", mode="before")
    @classmethod
    def require_date_text(cls, value: object) -> object:
        del cls
        return _require_date_text(value)

    @field_validator("date_of_birth")
    @classmethod
    def validate_date_of_birth(cls, value: date | None) -> date | None:
        del cls
        return _validate_date_of_birth(value)

    @field_validator("phone_number")
    @classmethod
    def validate_phone(cls, value: str | None) -> str | None:
        del cls
        normalized = normalize_optional(value)
        if normalized is not None and (
            not any(character in "0123456789" for character in normalized)
            or any(character not in "0123456789+-.() " for character in normalized)
        ):
            raise ValueError("phone_number must use supported ASCII phone characters")
        return value

    @field_validator("email_address")
    @classmethod
    def validate_email(cls, value: str | None) -> str | None:
        del cls
        return _validate_email_address(value)


class CustomerPatch(BaseModel):
    model_config = ConfigDict(extra="forbid")

    legal_name: str | None = Field(default=None, min_length=1, max_length=255)
    phone_number: str | None = Field(default=None, max_length=100)
    email_address: str | None = Field(default=None, max_length=320)
    contact_address: str | None = Field(default=None, max_length=1000)
    memo: str | None = Field(default=None, max_length=5000)
    confirmed_distinct: StrictBool = False
    deactivate: StrictBool = False
    deactivation_reason: str | None = Field(default=None, max_length=1000)
    id_document_number: str | None = Field(
        default=None, min_length=1, max_length=ID_DOCUMENT_NUMBER_MAX_LENGTH
    )
    date_of_birth: date | None = None
    gender: CustomerGender | None = None
    nationality: str | None = Field(default=None, max_length=NATIONALITY_MAX_LENGTH)

    @field_validator("legal_name", "id_document_number", mode="before")
    @classmethod
    def normalize_legal_name(cls, value: object) -> object:
        del cls
        return _normalize_required_command_text(value)

    @field_validator("id_document_number")
    @classmethod
    def validate_id_document_number(cls, value: str | None) -> str | None:
        """A recorded ID number may be corrected; it is never cleared (null is refused)."""
        del cls
        if value is None:
            raise ValueError("id_document_number cannot be removed")
        _validate_customer_text(value)
        return _validate_id_document_number(value)

    @field_validator(
        "phone_number",
        "email_address",
        "contact_address",
        "memo",
        "deactivation_reason",
        "nationality",
        mode="before",
    )
    @classmethod
    def normalize_optional_text(cls, value: object) -> object:
        del cls
        return _normalize_optional_command_text(value)

    @field_validator(
        "legal_name",
        "phone_number",
        "email_address",
        "contact_address",
        "memo",
        "deactivation_reason",
        "nationality",
    )
    @classmethod
    def reject_incompatible_text(cls, value: str | None) -> str | None:
        del cls
        _validate_customer_text(value)
        return value

    @field_validator("email_address")
    @classmethod
    def validate_email(cls, value: str | None) -> str | None:
        del cls
        return _validate_email_address(value)

    @field_validator("date_of_birth", mode="before")
    @classmethod
    def require_date_text(cls, value: object) -> object:
        del cls
        return _require_date_text(value)

    @field_validator("date_of_birth")
    @classmethod
    def validate_date_of_birth(cls, value: date | None) -> date | None:
        del cls
        return _validate_date_of_birth(value)


def _validate_id_document_number(value: str) -> str:
    """The ID number must hold at least one letter or digit (DL-071 answer 11)."""
    if id_document_match_key(value) is None:
        raise ValueError("id_document_number must hold a letter or a digit")
    return value


def _validate_customer_text(value: str | None) -> None:
    """Reject text that cannot be represented as scalar UTF-8 application data."""
    if value is None:
        return
    if "\x00" in value:
        raise ValueError("Customer text must not contain NUL characters")
    if any(0xD800 <= ord(character) <= 0xDFFF for character in value):
        raise ValueError("Customer text must contain only Unicode scalar values")


def _validate_email_address(value: str | None) -> str | None:
    """Reject malformed contact addresses without normalizing stored source data."""
    normalized = normalize_optional(value)
    if normalized is None:
        return value
    if normalized.count("@") != 1 or re.search(r"\s", normalized):
        raise ValueError("email_address must be a structurally valid address")
    local, domain = normalized.rsplit("@", 1)
    if not normalized.isascii():
        raise ValueError("email_address must use ASCII or an ASCII IDN form")
    if (
        not local
        or len(local) > 64
        or local.startswith(".")
        or local.endswith(".")
        or ".." in local
        or re.fullmatch(r"[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]+", local) is None
        or not domain
        or domain.startswith(".")
        or domain.endswith(".")
        or ".." in domain
    ):
        raise ValueError("email_address must be a structurally valid address")
    try:
        ascii_domain = domain.encode("idna").decode("ascii")
    except UnicodeError as exc:
        raise ValueError("email_address must use a valid domain") from exc
    if len(ascii_domain) > 255 or any(
        not label
        or len(label) > 63
        or label.startswith("-")
        or label.endswith("-")
        or re.fullmatch(r"[A-Za-z0-9-]+", label) is None
        for label in ascii_domain.split(".")
    ):
        raise ValueError("email_address must use a valid domain")
    return canonical_email(value)


def _require_actor(request: Request, resolver: ActorResolver) -> AuthenticatedActor:
    actor = resolver(request)
    if actor is None:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED)
    return actor


def _can_manage(actor: AuthenticatedActor, property_id: UUID) -> bool:
    return is_authorized(
        actor,
        AuthorizationRequirement(
            capability=CUSTOMER_MANAGE_CAPABILITY,
            property_id=str(property_id),
        ),
    )


def _can_read(actor: AuthenticatedActor, property_id: UUID) -> bool:
    return is_authorized(
        actor,
        AuthorizationRequirement(
            capability=CUSTOMER_READ_CAPABILITY,
            property_id=str(property_id),
        ),
    ) or _can_manage(actor, property_id)


def _can_view_audit(actor: AuthenticatedActor, property_id: UUID) -> bool:
    return is_authorized(
        actor,
        AuthorizationRequirement(
            capability=AUDIT_VIEW_CAPABILITY,
            property_id=str(property_id),
        ),
    )


def _require_reader(actor: AuthenticatedActor, property_id: UUID) -> None:
    if not _can_read(actor, property_id):
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN)


def _require_manager(actor: AuthenticatedActor, property_id: UUID) -> None:
    if not _can_manage(actor, property_id):
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN)


def _require_browser_mutation(request: Request, settings: Settings) -> None:
    if not settings.browser_origin_allowed(request.headers.get("origin")):
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN)
    cookie_token = request.cookies.get(CSRF_COOKIE_NAME)
    header_token = request.headers.get("X-CSRF-Token")
    if (
        cookie_token is None
        or header_token is None
        or not hmac.compare_digest(cookie_token, header_token)
    ):
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN)


def _requested_version(value: str | None, current: int) -> int:
    if value is None:
        raise HTTPException(status_code=status.HTTP_412_PRECONDITION_FAILED)
    candidate = value.strip()
    if candidate.startswith("W/"):
        raise CustomerVersionConflict(current)
    if len(candidate) >= 2 and candidate[0] == candidate[-1] == '"':
        candidate = candidate[1:-1]
    try:
        parsed = int(candidate)
    except ValueError as exc:
        raise CustomerVersionConflict(current) from exc
    if not 1 <= parsed <= POSTGRES_INTEGER_MAX:
        raise CustomerVersionConflict(current)
    return parsed


def _canonical_create_payload(command: CustomerCreate) -> dict[str, object]:
    """Hash the same normalized source values that CustomerService persists."""
    return {
        "legal_name": command.legal_name.strip(),
        "phone_number": normalize_optional(command.phone_number),
        "email_address": normalize_optional(command.email_address),
        "contact_address": normalize_optional(command.contact_address),
        "memo": normalize_optional(command.memo),
        "confirmed_distinct": command.confirmed_distinct,
        "id_document_number": command.id_document_number.strip(),
        # The optional details join the digest only when given, so a request without them
        # keeps the digest it had before V1-058.
        **_canonical_details(command, set(command.model_fields_set)),
    }


def _canonical_details(
    command: CustomerCreate | CustomerPatch, given: set[str]
) -> dict[str, object]:
    details: dict[str, object] = {}
    if "date_of_birth" in given and command.date_of_birth is not None:
        details["date_of_birth"] = command.date_of_birth.isoformat()
    elif "date_of_birth" in given and isinstance(command, CustomerPatch):
        details["date_of_birth"] = None
    for field_name in ("gender", "nationality"):
        value = normalize_optional(cast(str | None, getattr(command, field_name)))
        if field_name in given and (value is not None or isinstance(command, CustomerPatch)):
            details[field_name] = value
    return details


def _canonical_update_payload(
    patch: CustomerPatch,
    *,
    expected_version: int,
) -> dict[str, object]:
    """Hash only normalized submitted fields, independent of later Customer state."""
    payload: dict[str, object] = {
        "expected_version": expected_version,
        "confirmed_distinct": patch.confirmed_distinct,
    }
    for field_name in (
        "legal_name",
        "phone_number",
        "email_address",
        "contact_address",
        "memo",
        "id_document_number",
    ):
        if field_name not in patch.model_fields_set:
            continue
        value = getattr(patch, field_name)
        payload[field_name] = (
            (value or "").strip()
            if field_name == "legal_name"
            else normalize_optional(cast(str | None, value))
        )
    payload.update(_canonical_details(patch, set(patch.model_fields_set)))
    return payload


def _required_idempotency_key(value: str | None) -> UUID:
    if value is None:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST)
    try:
        parsed = UUID(value)
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST) from exc
    if parsed.int == 0:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST)
    return parsed


def _minimal(record: CustomerRecord) -> dict[str, object]:
    # V1-058 R2: the Customers list shows the phone (DESIGN.md "Customers (round 2)", recorded
    # by DL-074); email, address and the ID number still need the Customer page (SEC-041).
    return {
        "customer_id": str(record.customer.customer_id),
        "legal_name": record.customer.legal_name,
        "phone_number": record.customer.phone_number,
        "active": record.active,
        "relationship_indicators": [],
    }


def _detail(
    record: CustomerRecord,
    *,
    can_manage: bool,
    can_view_audit: bool,
    audit_history_available: bool,
    history: CustomerHistoryPage,
) -> dict[str, object]:
    customer = record.customer
    return {
        "customer_id": str(customer.customer_id),
        "legal_name": customer.legal_name,
        "phone_number": customer.phone_number,
        "email_address": customer.email_address,
        "contact_address": customer.contact_address,
        "memo": customer.memo,
        "id_document_number": customer.id_document_number,
        "date_of_birth": (
            None if customer.date_of_birth is None else customer.date_of_birth.isoformat()
        ),
        "gender": customer.gender,
        "nationality": customer.nationality,
        "version": customer.version,
        "active": record.active,
        "deactivated_at": (
            None if record.deactivated_at is None else record.deactivated_at.isoformat()
        ),
        "deactivation_reason": record.deactivation_reason,
        "relationships": {
            "reservations": [],
            "primary_tenant_leases": [],
            "signer_leases": [],
            "occupancies": [],
            "invoices": [],
            "payments": [],
            "customer_credit": [],
            "refunds": [],
        },
        "audit_history": [
            {
                **asdict(event),
                "event_id": str(event.event_id),
                "occurred_at": event.occurred_at.isoformat(),
                "actor_id": str(event.actor_id),
                "correlation_id": str(event.correlation_id),
            }
            for event in history.items
        ],
        "audit_history_next_cursor": history.next_cursor,
        "can_manage": can_manage,
        "can_deactivate": can_manage and record.active,
        "can_view_audit": can_view_audit,
        "audit_history_available": audit_history_available,
    }


def create_customer_router(
    resolver: ActorResolver,
    flow: CustomerResourceFlow,
    settings: Settings,
    search_rate_guard: CustomerSearchRateGuard | None = None,
) -> APIRouter:
    """Create the approved Customer collection, detail, and summary routes."""
    router = APIRouter(prefix="/api/v1", tags=["customers"])
    effective_search_rate_guard = search_rate_guard or (
        PostgresCustomerSearchRateGuard(flow._database_url)
        if isinstance(flow, PostgresCustomerResourceFlow)
        else SlidingWindowCustomerSearchRateGuard()
    )

    def protect_customer_response(response: Response) -> None:
        """Prevent browser or intermediary reuse of confidential Customer data."""
        response.headers["Cache-Control"] = "private, no-store"
        response.headers["Vary"] = "Cookie"

    def get_record(customer_id: UUID) -> CustomerRecord:
        try:
            return flow.get(customer_id)
        except CustomerResourceNotFound as exc:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND) from exc
        except CustomerResourceUnavailable as exc:
            raise HTTPException(status_code=status.HTTP_503_SERVICE_UNAVAILABLE) from exc

    def mutation_history(
        actor: AuthenticatedActor,
        record: CustomerRecord,
        action: str,
        idempotency_key: UUID,
    ) -> tuple[CustomerHistoryPage, bool]:
        """Keep command replay bodies stable; detail reads expose current audit history."""
        del actor, record, action, idempotency_key
        return CustomerHistoryPage((), None), False

    @router.get("/properties/{property_id}/customers")
    def list_customers(
        property_id: UUID,
        request: Request,
        response: Response,
        query: Annotated[str | None, Query(max_length=255)] = None,
        active: bool | None = None,
        limit: Annotated[int, Query(ge=1, le=MAX_PAGE_SIZE)] = DEFAULT_PAGE_SIZE,
        cursor: Annotated[str | None, Query(max_length=512)] = None,
    ) -> dict[str, object]:
        actor = _require_actor(request, resolver)
        _require_reader(actor, property_id)
        unknown_filters = set(request.query_params).difference(
            {"active", "cursor", "limit", "query"}
        )
        if unknown_filters:
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST)
        if query is not None:
            try:
                _validate_customer_text(query)
            except ValueError as exc:
                raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_CONTENT) from exc
        try:
            allowed = effective_search_rate_guard.allow(
                actor_id=actor.actor_id,
                source=request.client.host if request.client is not None else "unavailable",
                property_id=property_id,
            )
        except CustomerResourceUnavailable as exc:
            raise HTTPException(status_code=status.HTTP_503_SERVICE_UNAVAILABLE) from exc
        if not allowed:
            raise HTTPException(status_code=status.HTTP_429_TOO_MANY_REQUESTS)
        try:
            page = flow.list(
                property_id,
                query=query,
                active=active,
                limit=limit,
                cursor=cursor,
            )
        except CustomerResourceNotFound as exc:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND) from exc
        except CustomerResourceInvalid as exc:
            raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_CONTENT) from exc
        except CustomerResourceUnavailable as exc:
            raise HTTPException(status_code=status.HTTP_503_SERVICE_UNAVAILABLE) from exc
        protect_customer_response(response)
        return {
            "data": [_minimal(record) for record in page.items],
            "page": {"next_cursor": page.next_cursor, "limit": limit},
            "meta": {
                "request_id": request.state.request_id,
                "can_manage": _can_manage(actor, property_id),
            },
        }

    @router.post("/properties/{property_id}/customers", status_code=status.HTTP_201_CREATED)
    def create_customer(
        property_id: UUID,
        command: CustomerCreate,
        request: Request,
        response: Response,
        idempotency_key_header: Annotated[str | None, Header(alias="Idempotency-Key")] = None,
    ) -> dict[str, object]:
        actor = _require_actor(request, resolver)
        _require_manager(actor, property_id)
        _require_browser_mutation(request, settings)
        idempotency_key = _required_idempotency_key(idempotency_key_header)
        try:
            record = flow.create(
                property_id,
                customer_id=command.customer_id,
                legal_name=command.legal_name,
                phone_number=command.phone_number,
                email_address=command.email_address,
                contact_address=command.contact_address,
                memo=command.memo,
                confirmed_distinct=command.confirmed_distinct,
                id_document_number=command.id_document_number,
                date_of_birth=command.date_of_birth,
                gender=command.gender,
                nationality=command.nationality,
                actor_id=actor.actor_id,
                idempotency_key=idempotency_key,
                request_digest=_command_digest(
                    action="create",
                    property_id=property_id,
                    customer_id=command.customer_id,
                    payload=_canonical_create_payload(command),
                ),
            )
        except CustomerReuseRequired as exc:
            raise CustomerReuseConflict(exc.candidates) from exc
        except CustomerIdNumberInUse as exc:
            raise CustomerIdNumberConflict(exc.existing) from exc
        except CustomerIdempotencyKeyReused:
            raise
        except CustomerCommandIdentityConflict as exc:
            raise HTTPException(status_code=status.HTTP_409_CONFLICT) from exc
        except CustomerResourceNotFound as exc:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND) from exc
        except CustomerResourceInvalid as exc:
            raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_CONTENT) from exc
        except CustomerResourceUnavailable as exc:
            raise HTTPException(status_code=status.HTTP_503_SERVICE_UNAVAILABLE) from exc
        response.headers["ETag"] = f'"{record.customer.version}"'
        response.headers["Location"] = f"/api/v1/customers/{record.customer.customer_id}"
        protect_customer_response(response)
        history, history_available = mutation_history(actor, record, "create", idempotency_key)
        return {
            "data": _detail(
                record,
                can_manage=True,
                can_view_audit=_can_view_audit(actor, property_id),
                audit_history_available=history_available,
                history=history,
            ),
            "meta": {"request_id": request.state.request_id},
        }

    @router.get("/properties/{property_id}/customers/{customer_id}/command-status")
    def customer_command_status(
        property_id: UUID,
        customer_id: UUID,
        request: Request,
        response: Response,
        action: Annotated[str | None, Query(pattern="^(create|update|deactivate)$")] = None,
        idempotency_key: Annotated[UUID | None, Query(alias="idempotency_key")] = None,
    ) -> dict[str, object]:
        """Authoritatively reconcile a client-generated Customer creation identity."""
        actor = _require_actor(request, resolver)
        _require_manager(actor, property_id)
        if action is None or idempotency_key is None:
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST)
        if set(request.query_params).difference({"action", "idempotency_key"}):
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST)
        try:
            # Verify that the authorized Property still exists even when the
            # client-generated Customer identity was never committed.
            flow.list(property_id, query=None, active=None, limit=1, cursor=None)
        except CustomerResourceNotFound as exc:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND) from exc
        except CustomerResourceUnavailable as exc:
            raise HTTPException(status_code=status.HTTP_503_SERVICE_UNAVAILABLE) from exc
        try:
            command_status = flow.command_status(
                property_id=property_id,
                customer_id=customer_id,
                action=action,
                idempotency_key=idempotency_key,
                actor_id=actor.actor_id,
            )
        except CustomerIdempotencyKeyReused:
            raise
        except CustomerCommandIdentityConflict as exc:
            raise HTTPException(status_code=status.HTTP_409_CONFLICT) from exc
        except CustomerResourceUnavailable as exc:
            raise HTTPException(status_code=status.HTTP_503_SERVICE_UNAVAILABLE) from exc
        customer = None
        if command_status.record is not None:
            customer = _detail(
                command_status.record,
                can_manage=True,
                can_view_audit=False,
                audit_history_available=False,
                history=CustomerHistoryPage((), None),
            )
        protect_customer_response(response)
        return {
            "data": {
                "recorded": command_status.recorded,
                "expired": command_status.expired,
                "customer": customer,
            },
            "meta": {"request_id": request.state.request_id},
        }

    @router.get("/customers/{customer_id}")
    def get_customer(
        customer_id: UUID,
        request: Request,
        response: Response,
        history_cursor: Annotated[str | None, Query(max_length=512)] = None,
        history_limit: Annotated[int, Query(ge=1, le=MAX_PAGE_SIZE)] = DEFAULT_PAGE_SIZE,
    ) -> dict[str, object]:
        actor = _require_actor(request, resolver)
        unknown_filters = set(request.query_params).difference({"history_cursor", "history_limit"})
        if unknown_filters:
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST)
        record = get_record(customer_id)
        if not _can_read(actor, record.property_id):
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND)
        can_view_audit = _can_view_audit(actor, record.property_id)
        history = CustomerHistoryPage((), None)
        if can_view_audit:
            try:
                record, history = flow.detail(
                    customer_id,
                    limit=history_limit,
                    cursor=history_cursor,
                )
            except CustomerResourceNotFound as exc:
                raise HTTPException(status_code=status.HTTP_404_NOT_FOUND) from exc
            except CustomerResourceInvalid as exc:
                raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_CONTENT) from exc
            except CustomerResourceUnavailable as exc:
                raise HTTPException(status_code=status.HTTP_503_SERVICE_UNAVAILABLE) from exc
        response.headers["ETag"] = f'"{record.customer.version}"'
        protect_customer_response(response)
        return {
            "data": _detail(
                record,
                can_manage=_can_manage(actor, record.property_id),
                can_view_audit=can_view_audit,
                audit_history_available=can_view_audit,
                history=history,
            ),
            "meta": {"request_id": request.state.request_id},
        }

    @router.patch("/customers/{customer_id}")
    def patch_customer(
        customer_id: UUID,
        patch: CustomerPatch,
        request: Request,
        response: Response,
        if_match: str | None = Header(default=None, alias="If-Match"),
        idempotency_key_header: Annotated[str | None, Header(alias="Idempotency-Key")] = None,
    ) -> dict[str, object]:
        actor = _require_actor(request, resolver)
        current = get_record(customer_id)
        if not _can_manage(actor, current.property_id):
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND)
        _require_browser_mutation(request, settings)
        idempotency_key = _required_idempotency_key(idempotency_key_header)
        expected = _requested_version(if_match, current.customer.version)
        source_fields = {
            "legal_name",
            "phone_number",
            "email_address",
            "contact_address",
            "memo",
            "id_document_number",
            "date_of_birth",
            "gender",
            "nationality",
        }
        changed_source_fields = source_fields.intersection(patch.model_fields_set)
        try:
            if patch.deactivate:
                if changed_source_fields or patch.deactivation_reason is None:
                    raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_CONTENT)
                record = flow.deactivate(
                    customer_id,
                    reason=patch.deactivation_reason,
                    expected_version=expected,
                    actor_id=actor.actor_id,
                    idempotency_key=idempotency_key,
                    request_digest=_command_digest(
                        action="deactivate",
                        property_id=current.property_id,
                        customer_id=customer_id,
                        payload={
                            "expected_version": expected,
                            "reason": patch.deactivation_reason.strip(),
                        },
                    ),
                )
            else:
                if not changed_source_fields or "deactivation_reason" in patch.model_fields_set:
                    raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_CONTENT)
                legal_name = (
                    current.customer.legal_name
                    if "legal_name" not in patch.model_fields_set
                    else (patch.legal_name or "").strip()
                )
                phone_number = (
                    current.customer.phone_number
                    if "phone_number" not in patch.model_fields_set
                    else normalize_optional(patch.phone_number)
                )
                email_address = (
                    current.customer.email_address
                    if "email_address" not in patch.model_fields_set
                    else normalize_optional(patch.email_address)
                )
                contact_address = (
                    current.customer.contact_address
                    if "contact_address" not in patch.model_fields_set
                    else normalize_optional(patch.contact_address)
                )
                memo = (
                    current.customer.memo
                    if "memo" not in patch.model_fields_set
                    else normalize_optional(patch.memo)
                )
                record = flow.update(
                    customer_id,
                    legal_name=legal_name,
                    phone_number=phone_number,
                    email_address=email_address,
                    contact_address=contact_address,
                    memo=memo,
                    confirmed_distinct=patch.confirmed_distinct,
                    id_document_number=(
                        patch.id_document_number
                        if "id_document_number" in patch.model_fields_set
                        else None
                    ),
                    date_of_birth=(
                        patch.date_of_birth
                        if "date_of_birth" in patch.model_fields_set
                        else UNCHANGED
                    ),
                    gender=patch.gender if "gender" in patch.model_fields_set else UNCHANGED,
                    nationality=(
                        patch.nationality if "nationality" in patch.model_fields_set else UNCHANGED
                    ),
                    expected_version=expected,
                    actor_id=actor.actor_id,
                    idempotency_key=idempotency_key,
                    request_digest=_command_digest(
                        action="update",
                        property_id=current.property_id,
                        customer_id=customer_id,
                        payload=_canonical_update_payload(
                            patch,
                            expected_version=expected,
                        ),
                    ),
                )
        except CustomerReuseRequired as exc:
            raise CustomerReuseConflict(exc.candidates) from exc
        except CustomerIdNumberInUse as exc:
            raise CustomerIdNumberConflict(exc.existing) from exc
        except CustomerIdempotencyKeyReused:
            raise
        except CustomerCommandIdentityConflict as exc:
            raise HTTPException(status_code=status.HTTP_409_CONFLICT) from exc
        except CustomerResourceNotFound as exc:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND) from exc
        except CustomerResourceInvalid as exc:
            raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_CONTENT) from exc
        except CustomerResourceUnavailable as exc:
            raise HTTPException(status_code=status.HTTP_503_SERVICE_UNAVAILABLE) from exc
        response.headers["ETag"] = f'"{record.customer.version}"'
        protect_customer_response(response)
        history, history_available = mutation_history(
            actor,
            record,
            "deactivate" if patch.deactivate else "update",
            idempotency_key,
        )
        return {
            "data": _detail(
                record,
                can_manage=True,
                can_view_audit=_can_view_audit(actor, current.property_id),
                audit_history_available=history_available,
                history=history,
            ),
            "meta": {"request_id": request.state.request_id},
        }

    @router.get("/customers/{customer_id}/financial-summary")
    def customer_financial_summary(
        customer_id: UUID,
        request: Request,
        response: Response,
        deposit_limit: Annotated[int, Query(ge=1, le=MAX_PAGE_SIZE)] = DEFAULT_DEPOSIT_PAGE_SIZE,
        deposit_cursor: Annotated[str | None, Query(max_length=512)] = None,
    ) -> dict[str, object]:
        actor = _require_actor(request, resolver)
        if set(request.query_params) - {"deposit_limit", "deposit_cursor"}:
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST)
        record = get_record(customer_id)
        if not _can_read(actor, record.property_id):
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND)
        try:
            summary = flow.financial_summary(
                customer_id,
                deposit_limit=deposit_limit,
                deposit_cursor=deposit_cursor,
            )
        except CustomerResourceNotFound as exc:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND) from exc
        except CustomerResourceInvalid as exc:
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST) from exc
        except CustomerResourceUnavailable as exc:
            raise HTTPException(status_code=status.HTTP_503_SERVICE_UNAVAILABLE) from exc
        protect_customer_response(response)
        return {"data": summary, "meta": {"request_id": request.state.request_id}}

    return router


def _minimal_record(customer: Customer) -> dict[str, object]:
    return {
        "customer_id": str(customer.customer_id),
        "legal_name": customer.legal_name,
    }
