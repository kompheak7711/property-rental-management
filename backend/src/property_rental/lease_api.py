"""Authorized Lease, signer, Occupancy, and move-in HTTP resources."""

from __future__ import annotations

from dataclasses import asdict
from datetime import date
from typing import Annotated, Final
from uuid import UUID

from fastapi import APIRouter, Header, HTTPException, Query, Request, Response, status
from pydantic import BaseModel, ConfigDict, Field, field_validator

from property_rental.access_control import RENT_BELOW_DEFAULT_CAPABILITY
from property_rental.api_refusals import (
    LEASE_END_DATE_NOT_MONTH_END,
    LEASE_REQUIRED_SERVICE_MISSING,
    LEASE_UNIT_BOOKED,
    OCCUPANT_LAST_SIGNER,
    OCCUPANT_MOVE_OUT_DATE,
    OCCUPANT_NOT_LIVING_THERE,
    OCCUPANT_PRIMARY_TENANT,
    OCCUPANT_SIGNERS_MUST_AGREE,
    RENT_BELOW_UNIT_DEFAULT,
    Refusal,
    RefusedRequest,
)
from property_rental.browser_security import require_browser_mutation
from property_rental.identity import (
    ActorResolver,
    AuthenticatedActor,
    AuthorizationRequirement,
    is_authorized,
)
from property_rental.invoice import INVOICE_READ_CAPABILITY
from property_rental.lease import (
    LEASE_DRAFT_CAPABILITY,
    LEASE_SIGN_CAPABILITY,
    LEASE_SIGNER_MANAGE_CAPABILITY,
    LEASE_TERMINATE_CAPABILITY,
    LeaseAddSignerCommand,
    LeaseAuthorizationError,
    LeaseCancelCommand,
    LeaseCommandConflictError,
    LeaseCommandInvalidError,
    LeaseDraftCommand,
    LeaseDraftSigner,
    LeaseEndDateNotMonthEndError,
    LeaseNotFoundError,
    LeasePetTerm,
    LeaseRecordSignatureCommand,
    LeaseRequiredServiceMissingError,
    LeaseServiceTerm,
    LeaseStatus,
    LeaseTerminateCommand,
    LeaseUnitBookedError,
    LeaseUpdateDraftCommand,
    LeaseVersionConflictError,
)
from property_rental.lease_enforcement import NONPAYMENT_READ
from property_rental.lease_resource import (
    DEFAULT_PAGE_SIZE,
    MAX_PAGE_SIZE,
    NO_RESTRICTED_EVENTS,
    LeasePeriodFilter,
    LeaseResource,
    LeaseResourceFlow,
    LeaseResourceInvalid,
    LeaseResourceNotFound,
    LeaseTimelineVisibility,
)
from property_rental.lease_termination import TerminationBasis, TerminationContext
from property_rental.move_in import (
    AddLeaseOccupantCommand,
    CompleteMoveInCommand,
    MoveInAuthorizationError,
    MoveInConflictError,
    MoveInInvalidError,
    MoveInNotFoundError,
    MoveInOccupant,
    MoveInVersionConflictError,
    OccupantMoveOutCommand,
    OccupantMoveOutRefusedError,
    RecordLeaseMoveInCommand,
)
from property_rental.settings import Settings

LEASE_READ_CAPABILITY: Final = "leases.read"


MOVE_IN_CAPABILITY: Final = "reservations.complete"


# V1-061 (DL-111): each database reason for refusing one occupant's move-out, by its refusal.
OCCUPANT_MOVE_OUT_REFUSALS: Final[dict[str, Refusal]] = {
    "PRIMARY_TENANT": OCCUPANT_PRIMARY_TENANT,
    "LAST_SIGNER": OCCUPANT_LAST_SIGNER,
    "SIGNERS_AGREE": OCCUPANT_SIGNERS_MUST_AGREE,
    "DATE": OCCUPANT_MOVE_OUT_DATE,
    "NOT_LIVING_THERE": OCCUPANT_NOT_LIVING_THERE,
}


def _granted_properties(actor: AuthenticatedActor, capability: str) -> tuple[UUID, ...]:
    properties: set[UUID] = set()
    for grant in actor.capability_grants:
        if grant.capability != capability:
            continue
        for value in grant.property_ids:
            try:
                parsed = UUID(value)
            except (ValueError, TypeError, AttributeError):
                continue
            if parsed.int and str(parsed) == value:
                properties.add(parsed)
    return tuple(sorted(properties))


def timeline_visibility(actor: AuthenticatedActor) -> LeaseTimelineVisibility:
    invoice_properties = _granted_properties(actor, INVOICE_READ_CAPABILITY)
    nonpayment_properties = _granted_properties(actor, NONPAYMENT_READ)
    if not invoice_properties and not nonpayment_properties:
        return NO_RESTRICTED_EVENTS
    try:
        actor_id = UUID(actor.actor_id)
    except (ValueError, TypeError, AttributeError):
        return NO_RESTRICTED_EVENTS
    return LeaseTimelineVisibility(actor_id, invoice_properties, nonpayment_properties)


class LeaseDraftSignerSource(BaseModel):
    model_config = ConfigDict(extra="forbid")

    signer_id: UUID
    customer_id: UUID


class LeaseServiceTermSource(BaseModel):
    model_config = ConfigDict(extra="forbid")

    term_id: UUID
    property_service_id: UUID
    applicable_from: date
    applicable_through: date | None = None
    service_approval_period_id: UUID
    terms_reference: Annotated[str, Field(min_length=1, max_length=500)]


class LeasePetTermSource(BaseModel):
    model_config = ConfigDict(extra="forbid")

    approval_id: UUID
    approved_date: date
    deposit_required_by_signed_terms: bool
    pet_description: Annotated[str | None, Field(max_length=500)] = None


class LeaseDraftSource(BaseModel):
    model_config = ConfigDict(extra="forbid")

    lease_id: UUID
    unit_id: UUID
    primary_tenant_id: UUID
    primary_signer_id: UUID
    start_date: date | None = None
    end_date: date | None = None
    monthly_rent_usd_cents: Annotated[int | None, Field(gt=0)] = None
    predecessor_lease_id: UUID | None = None
    additional_signers: Annotated[list[LeaseDraftSignerSource], Field(max_length=19)]
    planned_occupant_customer_ids: Annotated[list[UUID], Field(max_length=20)]
    service_terms: Annotated[list[LeaseServiceTermSource], Field(max_length=20)]
    pet_term: LeasePetTermSource | None
    security_deposit_id: UUID | None
    event_id: UUID
    reason: Annotated[str, Field(min_length=1, max_length=500)]


class LeaseDraftUpdateSource(BaseModel):
    model_config = ConfigDict(extra="forbid")

    event_id: UUID
    start_date: date | None = None
    end_date: date | None = None
    monthly_rent_usd_cents: Annotated[int | None, Field(gt=0)] = None
    reason: Annotated[str, Field(min_length=1, max_length=500)]


class LeaseSignerSource(BaseModel):
    model_config = ConfigDict(extra="forbid")

    signer_id: UUID
    customer_id: UUID
    event_id: UUID
    reason: Annotated[str, Field(min_length=1, max_length=500)]


# Q-2026-10-14-110: no signing time in a request; the database's own time is recorded,
# and a body that still sends one is refused (extra="forbid").
class LeaseSignatureSource(BaseModel):
    model_config = ConfigDict(extra="forbid")

    event_id: UUID
    reason: Annotated[str, Field(min_length=1, max_length=500)]


class LeaseRenewSource(BaseModel):
    model_config = ConfigDict(extra="forbid")

    lease_id: UUID
    primary_signer_id: UUID
    event_id: UUID
    start_date: date
    end_date: date
    monthly_rent_usd_cents: Annotated[int, Field(gt=0)]
    reason: Annotated[str, Field(min_length=1, max_length=500)]


class TerminationContextSource(BaseModel):
    """Explicit signed-Lease authority; the database verifies every basis rule."""

    model_config = ConfigDict(extra="forbid")

    basis: TerminationBasis
    signed_lease_provision: Annotated[str, Field(min_length=1, max_length=2000)]
    approved_grounds: Annotated[str, Field(min_length=1, max_length=2000)]
    management_authorization_reference: Annotated[str, Field(min_length=1, max_length=500)]
    evidence_reference: Annotated[str, Field(min_length=1, max_length=500)]
    notice_required: bool
    notice_id: UUID | None = None
    notice_period_ends_on: date | None = None
    notice_exception_reason: Annotated[str, Field(min_length=1, max_length=2000)] | None = None
    warning_ids: Annotated[list[UUID], Field(max_length=100)] = Field(default_factory=list)

    @field_validator("basis")
    @classmethod
    def _not_unpaid_initial(cls, value: TerminationBasis) -> TerminationBasis:
        # C1 (DL-240): Sign Lease receives the first money, so no Lease can be ended for it.
        if value is TerminationBasis.UNPAID_INITIAL_OBLIGATION:
            raise ValueError("A Lease is no longer ended for unpaid Initial Rent or Deposit")
        return value

    def to_context(self) -> TerminationContext:
        return TerminationContext(
            basis=self.basis,
            signed_lease_provision=self.signed_lease_provision,
            approved_grounds=self.approved_grounds,
            management_authorization_reference=self.management_authorization_reference,
            evidence_reference=self.evidence_reference,
            notice_required=self.notice_required,
            notice_id=self.notice_id,
            notice_period_ends_on=self.notice_period_ends_on,
            notice_exception_reason=self.notice_exception_reason,
            warning_ids=tuple(self.warning_ids),
        )


class LeaseTerminateSource(BaseModel):
    model_config = ConfigDict(extra="forbid")

    event_id: UUID
    actual_termination_date: date
    governing_event_reference: Annotated[str, Field(min_length=1, max_length=255)]
    reason: Annotated[str, Field(min_length=1, max_length=500)]
    context: TerminationContextSource | None = None


class MoveInOccupantSource(BaseModel):
    model_config = ConfigDict(extra="forbid")

    occupancy_id: UUID
    customer_id: UUID


class MoveInCommandSource(BaseModel):
    model_config = ConfigDict(extra="forbid")

    event_id: UUID
    expected_lease_version: Annotated[int, Field(gt=0)]
    expected_unit_version: Annotated[int, Field(gt=0)]
    actual_move_in_date: date
    occupants: Annotated[list[MoveInOccupantSource], Field(min_length=1, max_length=20)]
    reason: Annotated[str, Field(min_length=1, max_length=500)]


class LeaseCancelSource(BaseModel):
    model_config = ConfigDict(extra="forbid")

    event_id: UUID
    reason: Annotated[str, Field(min_length=1, max_length=500)]


class LeaseMoveInSource(BaseModel):
    """Move-in of a Lease whose signing already completed its Reservation (DL-066)."""

    model_config = ConfigDict(extra="forbid")

    event_id: UUID
    actual_move_in_date: date
    occupants: Annotated[list[MoveInOccupantSource], Field(min_length=1, max_length=20)]
    reason: Annotated[str, Field(min_length=1, max_length=500)]


class LeaseOccupantSource(BaseModel):
    """V1-060 B6 (DL-102): Add occupant. Before the move-in, no Occupancy and no date."""

    model_config = ConfigDict(extra="forbid")

    event_id: UUID
    customer_id: UUID
    occupancy_id: UUID | None = None
    move_in_date: date | None = None
    reason: Annotated[str, Field(min_length=1, max_length=500)]


class OccupantMoveOutSource(BaseModel):
    """V1-061 (DL-111): Move out one occupant; a Joint Signer names the Signers who agreed."""

    model_config = ConfigDict(extra="forbid")

    event_id: UUID
    move_out_date: date
    agreed_signer_customer_ids: Annotated[list[UUID], Field(max_length=100)] = []
    reason: Annotated[str, Field(min_length=1, max_length=500)]


class MoveInSource(MoveInCommandSource):
    lease_id: UUID


class OccupancyCreateSource(MoveInCommandSource):
    reservation_id: UUID


def _require_actor(request: Request, resolver: ActorResolver) -> AuthenticatedActor:
    actor = resolver(request)
    if actor is None:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED)
    return actor


def _can(actor: AuthenticatedActor, property_id: UUID, capability: str) -> bool:
    return is_authorized(
        actor,
        AuthorizationRequirement(capability=capability, property_id=str(property_id)),
    )


def _require(actor: AuthenticatedActor, property_id: UUID, capability: str) -> None:
    if not _can(actor, property_id, capability):
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND)


def _version(value: str | None) -> int:
    if value is None or not value.startswith('"') or not value.endswith('"'):
        raise HTTPException(status_code=status.HTTP_428_PRECONDITION_REQUIRED)
    try:
        parsed = int(value[1:-1])
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST) from exc
    if parsed < 1:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST)
    return parsed


def _reject_unknown_query(request: Request, allowed: frozenset[str]) -> None:
    unknown = sorted(set(request.query_params) - allowed)
    if unknown:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Unsupported query parameter.",
        )


def _body(resource: LeaseResource, actor: AuthenticatedActor) -> dict[str, object]:
    result = asdict(resource)
    result.update(
        {
            "lease_id": str(resource.lease_id),
            "property_id": str(resource.property_id),
            "unit_id": str(resource.unit_id),
            "primary_tenant_id": str(resource.primary_tenant_id),
            "predecessor_lease_id": (
                None
                if resource.predecessor_lease_id is None
                else str(resource.predecessor_lease_id)
            ),
            "can_edit": resource.status is LeaseStatus.DRAFTED
            and _can(actor, resource.property_id, LEASE_DRAFT_CAPABILITY),
            "can_manage_signers": resource.status is LeaseStatus.DRAFTED
            and _can(actor, resource.property_id, LEASE_SIGNER_MANAGE_CAPABILITY),
            "can_sign": resource.status is LeaseStatus.DRAFTED
            and _can(actor, resource.property_id, LEASE_SIGN_CAPABILITY),
            "can_terminate": resource.status is LeaseStatus.SIGNED
            and _can(actor, resource.property_id, LEASE_TERMINATE_CAPABILITY),
            "can_move_in": resource.status is LeaseStatus.SIGNED
            and _can(actor, resource.property_id, MOVE_IN_CAPABILITY),
            "can_renew": resource.status in (LeaseStatus.SIGNED, LeaseStatus.TERMINATED)
            and _can(actor, resource.property_id, LEASE_DRAFT_CAPABILITY),
        }
    )
    return result


def _check_rent(
    flow: LeaseResourceFlow,
    actor: AuthenticatedActor,
    property_id: UUID,
    unit_id: UUID,
    rent: int | None,
    security_deposit_id: UUID | None,
) -> None:
    """V1-061 (owner 2026-10-29, DL-110): a Rent below the Unit's default Rent needs a Manager or
    the Owner; the reason of the command says why."""
    if rent is None or _can(actor, property_id, RENT_BELOW_DEFAULT_CAPABILITY):
        return
    floor = flow.rent_floor(unit_id, security_deposit_id)
    if floor is not None and rent < floor:
        raise RefusedRequest(RENT_BELOW_UNIT_DEFAULT)


def _translate(exc: Exception) -> HTTPException | RefusedRequest:
    if isinstance(exc, (HTTPException, RefusedRequest)):
        return exc
    if isinstance(exc, LeaseEndDateNotMonthEndError):
        return RefusedRequest(LEASE_END_DATE_NOT_MONTH_END)
    if isinstance(exc, LeaseRequiredServiceMissingError):
        return RefusedRequest(LEASE_REQUIRED_SERVICE_MISSING)
    if isinstance(exc, LeaseUnitBookedError):
        return RefusedRequest(LEASE_UNIT_BOOKED)
    if isinstance(exc, OccupantMoveOutRefusedError):
        return RefusedRequest(OCCUPANT_MOVE_OUT_REFUSALS[exc.reason])
    if isinstance(exc, (LeaseResourceNotFound, LeaseNotFoundError, MoveInNotFoundError)):
        return HTTPException(status_code=status.HTTP_404_NOT_FOUND)
    if isinstance(exc, (LeaseVersionConflictError, MoveInVersionConflictError)):
        return HTTPException(status_code=status.HTTP_412_PRECONDITION_FAILED)
    if isinstance(exc, (LeaseCommandConflictError, MoveInConflictError)):
        return HTTPException(status_code=status.HTTP_409_CONFLICT)
    if isinstance(
        exc,
        (LeaseCommandInvalidError, MoveInInvalidError, LeaseResourceInvalid, ValueError),
    ):
        return HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_CONTENT)
    if isinstance(exc, (LeaseAuthorizationError, MoveInAuthorizationError)):
        return HTTPException(status_code=status.HTTP_403_FORBIDDEN)
    return HTTPException(status_code=status.HTTP_503_SERVICE_UNAVAILABLE)


def create_lease_router(
    resolver: ActorResolver,
    flow: LeaseResourceFlow,
    settings: Settings,
) -> APIRouter:
    """Create API-035 through API-038 and the coordinated move-in route."""
    router = APIRouter(prefix="/api/v1", tags=["leases"])

    @router.get("/properties/{property_id}/leases")
    def list_leases(
        property_id: UUID,
        request: Request,
        response: Response,
        lease_status: Annotated[LeaseStatus | None, Query(alias="status")] = None,
        unit_id: Annotated[UUID | None, Query()] = None,
        customer_id: Annotated[UUID | None, Query()] = None,
        starts_on_or_after: Annotated[date | None, Query()] = None,
        ends_on_or_before: Annotated[date | None, Query()] = None,
        period: Annotated[LeasePeriodFilter | None, Query()] = None,
        as_of: Annotated[date | None, Query()] = None,
        approaching_days: Annotated[int, Query(ge=1, le=365)] = 30,
        limit: Annotated[int, Query(ge=1, le=MAX_PAGE_SIZE)] = DEFAULT_PAGE_SIZE,
        cursor: Annotated[str | None, Query(max_length=512)] = None,
    ) -> dict[str, object]:
        _reject_unknown_query(
            request,
            frozenset(
                {
                    "status",
                    "unit_id",
                    "customer_id",
                    "starts_on_or_after",
                    "ends_on_or_before",
                    "period",
                    "as_of",
                    "approaching_days",
                    "limit",
                    "cursor",
                }
            ),
        )
        actor = _require_actor(request, resolver)
        _require(actor, property_id, LEASE_READ_CAPABILITY)
        try:
            page = flow.list(
                property_id,
                lease_status=lease_status,
                unit_id=unit_id,
                customer_id=customer_id,
                starts_on_or_after=starts_on_or_after,
                ends_on_or_before=ends_on_or_before,
                period=period,
                as_of=as_of,
                approaching_days=approaching_days,
                limit=limit,
                cursor=cursor,
            )
        except Exception as exc:
            raise _translate(exc) from exc
        response.headers["Cache-Control"] = "private, no-store"
        return {
            "data": [_body(item, actor) for item in page.items],
            "page": {"next_cursor": page.next_cursor, "limit": limit},
            "meta": {
                "request_id": request.state.request_id,
                "can_create": _can(actor, property_id, LEASE_DRAFT_CAPABILITY),
            },
        }

    @router.post("/properties/{property_id}/leases", status_code=status.HTTP_201_CREATED)
    def create_lease(
        property_id: UUID,
        source: LeaseDraftSource,
        request: Request,
        response: Response,
        idempotency_key: Annotated[UUID, Header(alias="Idempotency-Key")],
    ) -> dict[str, object]:
        actor = _require_actor(request, resolver)
        _require(actor, property_id, LEASE_DRAFT_CAPABILITY)
        require_browser_mutation(request, settings)
        try:
            _check_rent(
                flow,
                actor,
                property_id,
                source.unit_id,
                source.monthly_rent_usd_cents,
                source.security_deposit_id,
            )
            resource = flow.draft(
                property_id,
                LeaseDraftCommand(
                    idempotency_key=idempotency_key,
                    event_id=source.event_id,
                    lease_id=source.lease_id,
                    unit_id=source.unit_id,
                    primary_tenant_id=source.primary_tenant_id,
                    primary_signer_id=source.primary_signer_id,
                    start_date=source.start_date,
                    end_date=source.end_date,
                    monthly_rent_usd_cents=source.monthly_rent_usd_cents,
                    predecessor_lease_id=source.predecessor_lease_id,
                    reason=source.reason,
                    authorization_reference=LEASE_DRAFT_CAPABILITY,
                    additional_signers=tuple(
                        LeaseDraftSigner(value.signer_id, value.customer_id)
                        for value in source.additional_signers
                    ),
                    planned_occupant_customer_ids=tuple(source.planned_occupant_customer_ids),
                    service_terms=tuple(
                        LeaseServiceTerm(
                            term_id=value.term_id,
                            property_service_id=value.property_service_id,
                            applicable_from=value.applicable_from,
                            applicable_through=value.applicable_through,
                            service_approval_period_id=value.service_approval_period_id,
                            terms_reference=value.terms_reference,
                        )
                        for value in source.service_terms
                    ),
                    pet_term=(
                        None
                        if source.pet_term is None
                        else LeasePetTerm(
                            approval_id=source.pet_term.approval_id,
                            approved_date=source.pet_term.approved_date,
                            deposit_required_by_signed_terms=(
                                source.pet_term.deposit_required_by_signed_terms
                            ),
                            pet_description=source.pet_term.pet_description,
                        )
                    ),
                    security_deposit_id=source.security_deposit_id,
                ),
                actor=actor,
            )
        except Exception as exc:
            raise _translate(exc) from exc
        response.headers["ETag"] = f'"{resource.version}"'
        response.headers["Location"] = f"/api/v1/leases/{resource.lease_id}"
        return {"data": _body(resource, actor), "meta": {"request_id": request.state.request_id}}

    @router.get("/leases/{lease_id}")
    def get_lease(lease_id: UUID, request: Request, response: Response) -> dict[str, object]:
        actor = _require_actor(request, resolver)
        try:
            resource = flow.get(lease_id, visibility=timeline_visibility(actor))
            _require(actor, resource.property_id, LEASE_READ_CAPABILITY)
        except Exception as exc:
            raise _translate(exc) from exc
        response.headers["Cache-Control"] = "private, no-store"
        response.headers["ETag"] = f'"{resource.version}"'
        return {"data": _body(resource, actor), "meta": {"request_id": request.state.request_id}}

    @router.patch("/leases/{lease_id}")
    def update_lease(
        lease_id: UUID,
        source: LeaseDraftUpdateSource,
        request: Request,
        response: Response,
        idempotency_key: Annotated[UUID, Header(alias="Idempotency-Key")],
        if_match: Annotated[str | None, Header(alias="If-Match")] = None,
    ) -> dict[str, object]:
        actor = _require_actor(request, resolver)
        try:
            current = flow.get(lease_id)
            _require(actor, current.property_id, LEASE_DRAFT_CAPABILITY)
            require_browser_mutation(request, settings)
            if (
                "monthly_rent_usd_cents" in source.model_fields_set
                and source.monthly_rent_usd_cents != current.monthly_rent_usd_cents
            ):
                _check_rent(
                    flow,
                    actor,
                    current.property_id,
                    current.unit_id,
                    source.monthly_rent_usd_cents,
                    current.security_deposit_id,
                )
            resource = flow.update_draft(
                LeaseUpdateDraftCommand(
                    idempotency_key=idempotency_key,
                    event_id=source.event_id,
                    lease_id=lease_id,
                    expected_version=_version(if_match),
                    start_date=(
                        source.start_date
                        if "start_date" in source.model_fields_set
                        else current.start_date
                    ),
                    end_date=(
                        source.end_date
                        if "end_date" in source.model_fields_set
                        else current.end_date
                    ),
                    monthly_rent_usd_cents=(
                        source.monthly_rent_usd_cents
                        if "monthly_rent_usd_cents" in source.model_fields_set
                        else current.monthly_rent_usd_cents
                    ),
                    reason=source.reason,
                    authorization_reference=LEASE_DRAFT_CAPABILITY,
                ),
                actor=actor,
            )
        except Exception as exc:
            raise _translate(exc) from exc
        response.headers["ETag"] = f'"{resource.version}"'
        return {"data": _body(resource, actor), "meta": {"request_id": request.state.request_id}}

    @router.get("/leases/{lease_id}/signers")
    def list_signers(lease_id: UUID, request: Request) -> dict[str, object]:
        _reject_unknown_query(request, frozenset())
        actor = _require_actor(request, resolver)
        try:
            resource = flow.get(lease_id)
            _require(actor, resource.property_id, LEASE_READ_CAPABILITY)
        except Exception as exc:
            raise _translate(exc) from exc
        return {
            "data": [asdict(item) for item in resource.signers],
            "page": {"next_cursor": None, "limit": 20},
            "meta": {"request_id": request.state.request_id},
        }

    @router.post("/leases/{lease_id}/signers", status_code=status.HTTP_201_CREATED)
    def add_signer(
        lease_id: UUID,
        source: LeaseSignerSource,
        request: Request,
        response: Response,
        idempotency_key: Annotated[UUID, Header(alias="Idempotency-Key")],
        if_match: Annotated[str | None, Header(alias="If-Match")] = None,
    ) -> dict[str, object]:
        actor = _require_actor(request, resolver)
        try:
            current = flow.get(lease_id)
            _require(actor, current.property_id, LEASE_SIGNER_MANAGE_CAPABILITY)
            require_browser_mutation(request, settings)
            if len(current.signers) >= 20:
                raise LeaseResourceInvalid("a Lease may have at most twenty Signers")
            resource = flow.add_signer(
                LeaseAddSignerCommand(
                    idempotency_key=idempotency_key,
                    event_id=source.event_id,
                    lease_id=lease_id,
                    signer_id=source.signer_id,
                    customer_id=source.customer_id,
                    expected_version=_version(if_match),
                    reason=source.reason,
                    authorization_reference=LEASE_SIGNER_MANAGE_CAPABILITY,
                ),
                actor=actor,
            )
        except Exception as exc:
            raise _translate(exc) from exc
        response.headers["ETag"] = f'"{resource.version}"'
        response.headers["Location"] = f"/api/v1/lease-signers/{source.signer_id}"
        return {"data": _body(resource, actor), "meta": {"request_id": request.state.request_id}}

    @router.patch("/lease-signers/{signer_id}")
    def record_signature(
        signer_id: UUID,
        source: LeaseSignatureSource,
        request: Request,
        response: Response,
        lease_id: Annotated[UUID, Query()],
        idempotency_key: Annotated[UUID, Header(alias="Idempotency-Key")],
        if_match: Annotated[str | None, Header(alias="If-Match")] = None,
    ) -> dict[str, object]:
        actor = _require_actor(request, resolver)
        try:
            current = flow.get(lease_id)
            _require(actor, current.property_id, LEASE_SIGN_CAPABILITY)
            require_browser_mutation(request, settings)
            resource = flow.record_signature(
                LeaseRecordSignatureCommand(
                    idempotency_key=idempotency_key,
                    event_id=source.event_id,
                    lease_id=lease_id,
                    signer_id=signer_id,
                    expected_version=_version(if_match),
                    signed_at=None,
                    reason=source.reason,
                    authorization_reference=LEASE_SIGN_CAPABILITY,
                ),
                actor=actor,
            )
        except Exception as exc:
            raise _translate(exc) from exc
        response.headers["ETag"] = f'"{resource.version}"'
        return {"data": _body(resource, actor), "meta": {"request_id": request.state.request_id}}

    @router.get("/leases/{lease_id}/occupancies")
    def list_occupancies(lease_id: UUID, request: Request) -> dict[str, object]:
        _reject_unknown_query(request, frozenset())
        actor = _require_actor(request, resolver)
        try:
            resource = flow.get(lease_id)
            _require(actor, resource.property_id, LEASE_READ_CAPABILITY)
        except Exception as exc:
            raise _translate(exc) from exc
        return {
            "data": [asdict(item) for item in resource.occupancies],
            "page": {"next_cursor": None, "limit": 20},
            "meta": {"request_id": request.state.request_id},
        }

    @router.get("/leases/{lease_id}/timeline")
    def list_timeline(
        lease_id: UUID,
        request: Request,
        limit: Annotated[int, Query(ge=1, le=MAX_PAGE_SIZE)] = DEFAULT_PAGE_SIZE,
        cursor: Annotated[str | None, Query(max_length=512)] = None,
    ) -> dict[str, object]:
        _reject_unknown_query(request, frozenset({"limit", "cursor"}))
        actor = _require_actor(request, resolver)
        try:
            resource = flow.get(lease_id)
            _require(actor, resource.property_id, LEASE_READ_CAPABILITY)
            page = flow.timeline(
                lease_id, limit=limit, cursor=cursor, visibility=timeline_visibility(actor)
            )
        except Exception as exc:
            raise _translate(exc) from exc
        return {
            "data": [asdict(item) for item in page.items],
            "page": {"next_cursor": page.next_cursor, "limit": limit},
            "meta": {"request_id": request.state.request_id},
        }

    @router.post("/leases/{lease_id}/occupancies", status_code=status.HTTP_201_CREATED)
    def create_coordinated_occupancy(
        lease_id: UUID,
        source: OccupancyCreateSource,
        request: Request,
        response: Response,
        idempotency_key: Annotated[UUID, Header(alias="Idempotency-Key")],
        if_match: Annotated[str | None, Header(alias="If-Match")] = None,
    ) -> dict[str, object]:
        actor = _require_actor(request, resolver)
        try:
            lease = flow.get(lease_id)
            _require(actor, lease.property_id, MOVE_IN_CAPABILITY)
            require_browser_mutation(request, settings)
            snapshot = flow.complete_move_in(
                lease.property_id,
                CompleteMoveInCommand(
                    idempotency_key=idempotency_key,
                    event_id=source.event_id,
                    reservation_id=source.reservation_id,
                    lease_id=lease_id,
                    expected_reservation_version=_version(if_match),
                    expected_lease_version=source.expected_lease_version,
                    expected_unit_version=source.expected_unit_version,
                    actual_move_in_date=source.actual_move_in_date,
                    occupants=tuple(
                        MoveInOccupant(value.occupancy_id, value.customer_id)
                        for value in source.occupants
                    ),
                    reason=source.reason,
                    authorization_reference=MOVE_IN_CAPABILITY,
                ),
                actor=actor,
            )
        except Exception as exc:
            raise _translate(exc) from exc
        response.headers["Location"] = f"/api/v1/leases/{lease_id}/occupancies"
        return {"data": asdict(snapshot), "meta": {"request_id": request.state.request_id}}

    @router.post("/occupancies/{occupancy_id}/end")
    def reject_move_out_boundary(occupancy_id: UUID, request: Request) -> None:
        del occupancy_id
        _require_actor(request, resolver)
        require_browser_mutation(request, settings)
        raise HTTPException(status_code=status.HTTP_409_CONFLICT)

    @router.post("/leases/{lease_id}/occupancies/{occupancy_id}/move-out")
    def move_out_lease_occupant(
        lease_id: UUID,
        occupancy_id: UUID,
        source: OccupantMoveOutSource,
        request: Request,
        response: Response,
        idempotency_key: Annotated[UUID, Header(alias="Idempotency-Key")],
        if_match: Annotated[str | None, Header(alias="If-Match")] = None,
    ) -> dict[str, object]:
        """V1-061 (owner 2026-10-29, DL-111): one person moves out on their own day; never the
        Primary Tenant, a Joint Signer only with every other Signer agreeing, and never the last
        Signer living there."""
        actor = _require_actor(request, resolver)
        try:
            current = flow.get(lease_id)
            _require(actor, current.property_id, MOVE_IN_CAPABILITY)
            require_browser_mutation(request, settings)
            if len(set(source.agreed_signer_customer_ids)) != len(
                source.agreed_signer_customer_ids
            ):
                raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_CONTENT)
            resource = flow.move_out_occupant(
                current.property_id,
                OccupantMoveOutCommand(
                    idempotency_key=idempotency_key,
                    event_id=source.event_id,
                    lease_id=lease_id,
                    expected_lease_version=_version(if_match),
                    occupancy_id=occupancy_id,
                    move_out_date=source.move_out_date,
                    agreed_signer_customer_ids=tuple(source.agreed_signer_customer_ids),
                    reason=source.reason,
                    authorization_reference=MOVE_IN_CAPABILITY,
                ),
                actor=actor,
            )
        except Exception as exc:
            raise _translate(exc) from exc
        response.headers["ETag"] = f'"{resource.version}"'
        return {"data": _body(resource, actor), "meta": {"request_id": request.state.request_id}}

    # V1-061: the plain `POST /leases/{lease_id}/sign` signed a Lease with no money and is
    # removed; Sign Lease with payment (DL-108, lease_signing_api) is the only way to sign.

    @router.post("/leases/{lease_id}/renew", status_code=status.HTTP_201_CREATED)
    def renew_lease(
        lease_id: UUID,
        source: LeaseRenewSource,
        request: Request,
        response: Response,
        idempotency_key: Annotated[UUID, Header(alias="Idempotency-Key")],
    ) -> dict[str, object]:
        actor = _require_actor(request, resolver)
        try:
            current = flow.get(lease_id)
            _require(actor, current.property_id, LEASE_DRAFT_CAPABILITY)
            require_browser_mutation(request, settings)
            _check_rent(
                flow,
                actor,
                current.property_id,
                current.unit_id,
                source.monthly_rent_usd_cents,
                None,
            )
            resource = flow.draft(
                current.property_id,
                LeaseDraftCommand(
                    idempotency_key=idempotency_key,
                    event_id=source.event_id,
                    lease_id=source.lease_id,
                    unit_id=current.unit_id,
                    primary_tenant_id=current.primary_tenant_id,
                    primary_signer_id=source.primary_signer_id,
                    start_date=source.start_date,
                    end_date=source.end_date,
                    monthly_rent_usd_cents=source.monthly_rent_usd_cents,
                    predecessor_lease_id=lease_id,
                    reason=source.reason,
                    authorization_reference=LEASE_DRAFT_CAPABILITY,
                ),
                actor=actor,
            )
        except Exception as exc:
            raise _translate(exc) from exc
        response.headers["ETag"] = f'"{resource.version}"'
        response.headers["Location"] = f"/api/v1/leases/{resource.lease_id}"
        return {"data": _body(resource, actor), "meta": {"request_id": request.state.request_id}}

    @router.post("/leases/{lease_id}/cancel")
    def cancel_lease(
        lease_id: UUID,
        source: LeaseCancelSource,
        request: Request,
        response: Response,
        idempotency_key: Annotated[UUID, Header(alias="Idempotency-Key")],
        if_match: Annotated[str | None, Header(alias="If-Match")] = None,
    ) -> dict[str, object]:
        """V1-058: cancel a draft Lease (BR-LEASE-004); a signed Lease is never cancelled."""
        actor = _require_actor(request, resolver)
        try:
            current = flow.get(lease_id)
            _require(actor, current.property_id, LEASE_DRAFT_CAPABILITY)
            require_browser_mutation(request, settings)
            resource = flow.cancel(
                LeaseCancelCommand(
                    idempotency_key=idempotency_key,
                    event_id=source.event_id,
                    lease_id=lease_id,
                    expected_version=_version(if_match),
                    reason=source.reason,
                    authorization_reference=LEASE_DRAFT_CAPABILITY,
                ),
                actor=actor,
            )
        except Exception as exc:
            raise _translate(exc) from exc
        response.headers["ETag"] = f'"{resource.version}"'
        return {"data": _body(resource, actor), "meta": {"request_id": request.state.request_id}}

    @router.post("/leases/{lease_id}/move-in")
    def record_lease_move_in(
        lease_id: UUID,
        source: LeaseMoveInSource,
        request: Request,
        response: Response,
        idempotency_key: Annotated[UUID, Header(alias="Idempotency-Key")],
        if_match: Annotated[str | None, Header(alias="If-Match")] = None,
    ) -> dict[str, object]:
        """V1-058: the physical move-in of a signed Lease starts its Occupancies (DL-066)."""
        actor = _require_actor(request, resolver)
        try:
            current = flow.get(lease_id)
            _require(actor, current.property_id, MOVE_IN_CAPABILITY)
            require_browser_mutation(request, settings)
            resource = flow.record_move_in(
                current.property_id,
                RecordLeaseMoveInCommand(
                    idempotency_key=idempotency_key,
                    event_id=source.event_id,
                    lease_id=lease_id,
                    expected_lease_version=_version(if_match),
                    actual_move_in_date=source.actual_move_in_date,
                    occupants=tuple(
                        MoveInOccupant(value.occupancy_id, value.customer_id)
                        for value in source.occupants
                    ),
                    reason=source.reason,
                    authorization_reference=MOVE_IN_CAPABILITY,
                ),
                actor=actor,
            )
        except Exception as exc:
            raise _translate(exc) from exc
        response.headers["ETag"] = f'"{resource.version}"'
        return {"data": _body(resource, actor), "meta": {"request_id": request.state.request_id}}

    @router.post("/leases/{lease_id}/occupants")
    def add_lease_occupant(
        lease_id: UUID,
        source: LeaseOccupantSource,
        request: Request,
        response: Response,
        idempotency_key: Annotated[UUID, Header(alias="Idempotency-Key")],
        if_match: Annotated[str | None, Header(alias="If-Match")] = None,
    ) -> dict[str, object]:
        """V1-060 B6 (DL-102): Add occupant on a draft or a running Lease (BR-OCC-004)."""
        actor = _require_actor(request, resolver)
        try:
            current = flow.get(lease_id)
            _require(actor, current.property_id, MOVE_IN_CAPABILITY)
            require_browser_mutation(request, settings)
            resource = flow.add_occupant(
                current.property_id,
                AddLeaseOccupantCommand(
                    idempotency_key=idempotency_key,
                    event_id=source.event_id,
                    lease_id=lease_id,
                    expected_lease_version=_version(if_match),
                    customer_id=source.customer_id,
                    occupancy_id=source.occupancy_id,
                    move_in_date=source.move_in_date,
                    reason=source.reason,
                    authorization_reference=MOVE_IN_CAPABILITY,
                ),
                actor=actor,
            )
        except Exception as exc:
            raise _translate(exc) from exc
        response.headers["ETag"] = f'"{resource.version}"'
        return {"data": _body(resource, actor), "meta": {"request_id": request.state.request_id}}

    @router.post("/leases/{lease_id}/terminate")
    def terminate_lease(
        lease_id: UUID,
        source: LeaseTerminateSource,
        request: Request,
        response: Response,
        idempotency_key: Annotated[UUID, Header(alias="Idempotency-Key")],
        if_match: Annotated[str | None, Header(alias="If-Match")] = None,
    ) -> dict[str, object]:
        actor = _require_actor(request, resolver)
        try:
            current = flow.get(lease_id)
            _require(actor, current.property_id, LEASE_TERMINATE_CAPABILITY)
            require_browser_mutation(request, settings)
            resource = flow.terminate(
                LeaseTerminateCommand(
                    idempotency_key=idempotency_key,
                    event_id=source.event_id,
                    lease_id=lease_id,
                    expected_version=_version(if_match),
                    actual_termination_date=source.actual_termination_date,
                    # The database's own time at the command (Q-2026-10-14-112).
                    occurred_at=None,
                    governing_event_reference=source.governing_event_reference,
                    reason=source.reason,
                    authorization_reference=LEASE_TERMINATE_CAPABILITY,
                    context=source.context.to_context() if source.context is not None else None,
                ),
                actor=actor,
            )
        except Exception as exc:
            raise _translate(exc) from exc
        response.headers["ETag"] = f'"{resource.version}"'
        return {"data": _body(resource, actor), "meta": {"request_id": request.state.request_id}}

    @router.post("/reservations/{reservation_id}/complete-move-in")
    def complete_move_in(
        reservation_id: UUID,
        source: MoveInSource,
        request: Request,
        idempotency_key: Annotated[UUID, Header(alias="Idempotency-Key")],
        if_match: Annotated[str | None, Header(alias="If-Match")] = None,
    ) -> dict[str, object]:
        actor = _require_actor(request, resolver)
        try:
            lease = flow.get(source.lease_id)
            _require(actor, lease.property_id, MOVE_IN_CAPABILITY)
            require_browser_mutation(request, settings)
            snapshot = flow.complete_move_in(
                lease.property_id,
                CompleteMoveInCommand(
                    idempotency_key=idempotency_key,
                    event_id=source.event_id,
                    reservation_id=reservation_id,
                    lease_id=source.lease_id,
                    expected_reservation_version=_version(if_match),
                    expected_lease_version=source.expected_lease_version,
                    expected_unit_version=source.expected_unit_version,
                    actual_move_in_date=source.actual_move_in_date,
                    occupants=tuple(
                        MoveInOccupant(value.occupancy_id, value.customer_id)
                        for value in source.occupants
                    ),
                    reason=source.reason,
                    authorization_reference=MOVE_IN_CAPABILITY,
                ),
                actor=actor,
            )
        except Exception as exc:
            raise _translate(exc) from exc
        return {"data": asdict(snapshot), "meta": {"request_id": request.state.request_id}}

    return router
