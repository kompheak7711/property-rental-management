"""Lease, signer, Occupancy and timeline records, errors and the flow the Lease routes use."""

from __future__ import annotations

from dataclasses import dataclass
from datetime import date, datetime
from typing import Final, Literal, Protocol
from uuid import UUID

from property_rental.identity import AuthenticatedActor
from property_rental.lease import (
    LeaseAddSignerCommand,
    LeaseCancelCommand,
    LeaseDraftCommand,
    LeaseRecordSignatureCommand,
    LeaseStatus,
    LeaseTerminateCommand,
    LeaseUpdateDraftCommand,
)
from property_rental.move_in import (
    AddLeaseOccupantCommand,
    CompleteMoveInCommand,
    MoveInSnapshot,
    OccupantMoveOutCommand,
    RecordLeaseMoveInCommand,
)

DEFAULT_PAGE_SIZE: Final = 50


MAX_PAGE_SIZE: Final = 100


LeasePeriodFilter = Literal["current", "future", "historical", "approaching_end"]


class LeaseResourceNotFound(LookupError):
    """Lease is absent or outside the requested Property scope."""


class LeaseResourceUnavailable(RuntimeError):
    """Lease persistence is unavailable."""


class LeaseResourceInvalid(ValueError):
    """Lease query input or cursor is invalid."""


@dataclass(frozen=True, slots=True)
class LeaseSignerResource:
    signer_id: UUID
    customer_id: UUID
    customer_name: str
    is_primary_tenant: bool
    signed_at: datetime | None
    added_at: datetime


@dataclass(frozen=True, slots=True)
class OccupancyResource:
    occupancy_id: UUID
    customer_id: UUID
    customer_name: str
    move_in_date: date
    move_out_date: date | None
    version: int


@dataclass(frozen=True, slots=True)
class PlannedOccupantResource:
    """A person who moves in with the Lease (the draft's list and Add occupant, DL-102)."""

    customer_id: UUID
    customer_name: str


@dataclass(frozen=True, slots=True)
class LeaseTimelineEvent:
    event_id: UUID
    event_kind: str
    occurred_at: datetime
    reason: str
    actor_id: UUID
    source_reference: str | None
    source_href: str | None
    # UI v81 (owner 08/11/2026): History names the person of every step. The account name of
    # the person who recorded it, and for a Signer step the Customer it was about.
    actor_name: str | None = None
    subject_name: str | None = None


@dataclass(frozen=True, slots=True)
class LeaseTimelineVisibility:
    """Properties where the actor may already see restricted Lease timeline events.

    Initial Rent Due Date overrides need ``invoices.read`` and Rent-nonpayment events need
    ``rent_nonpayment.read``. The application decides the capabilities; the database checks
    the active actor and keeps only the Lease's own Property from each list.
    """

    actor_id: UUID | None = None
    invoice_property_ids: tuple[UUID, ...] = ()
    nonpayment_property_ids: tuple[UUID, ...] = ()

    @property
    def restricted(self) -> bool:
        return self.actor_id is not None and bool(
            self.invoice_property_ids or self.nonpayment_property_ids
        )


NO_RESTRICTED_EVENTS: Final = LeaseTimelineVisibility()


@dataclass(frozen=True, slots=True)
class LeaseServiceTermResource:
    term_id: UUID
    property_service_id: UUID
    service_name: str
    applicable_from: date
    applicable_through: date | None
    service_approval_period_id: UUID
    terms_reference: str


@dataclass(frozen=True, slots=True)
class LeaseResource:
    lease_id: UUID
    property_id: UUID
    unit_id: UUID
    unit_number: str
    primary_tenant_id: UUID
    primary_tenant_name: str
    status: LeaseStatus
    start_date: date | None
    end_date: date | None
    monthly_rent_usd_cents: int | None
    predecessor_lease_id: UUID | None
    signed_at: datetime | None
    terminated_at: datetime | None
    actual_termination_date: date | None
    version: int
    created_at: datetime
    pet_deposit_required: bool
    pet_description: str | None
    security_deposit_id: UUID | None = None
    planned_occupant_customer_ids: tuple[UUID, ...] = ()
    planned_occupants: tuple[PlannedOccupantResource, ...] = ()
    service_terms: tuple[LeaseServiceTermResource, ...] = ()
    signers: tuple[LeaseSignerResource, ...] = ()
    occupancies: tuple[OccupancyResource, ...] = ()
    timeline: tuple[LeaseTimelineEvent, ...] = ()
    timeline_next_cursor: str | None = None
    # UI v81 (owner 08/11/2026, migration 20270712_363): Unit + "L" + running number.
    lease_number: str | None = None


@dataclass(frozen=True, slots=True)
class LeasePage:
    items: tuple[LeaseResource, ...]
    next_cursor: str | None


@dataclass(frozen=True, slots=True)
class LeaseTimelinePage:
    items: tuple[LeaseTimelineEvent, ...]
    next_cursor: str | None


class LeaseResourceFlow(Protocol):
    def list(
        self,
        property_id: UUID,
        *,
        lease_status: LeaseStatus | None,
        unit_id: UUID | None,
        customer_id: UUID | None,
        starts_on_or_after: date | None,
        ends_on_or_before: date | None,
        period: LeasePeriodFilter | None,
        as_of: date | None,
        approaching_days: int,
        limit: int,
        cursor: str | None,
    ) -> LeasePage: ...

    def get(
        self, lease_id: UUID, *, visibility: LeaseTimelineVisibility = NO_RESTRICTED_EVENTS
    ) -> LeaseResource: ...

    def timeline(
        self,
        lease_id: UUID,
        *,
        limit: int,
        cursor: str | None,
        visibility: LeaseTimelineVisibility = NO_RESTRICTED_EVENTS,
    ) -> LeaseTimelinePage: ...

    def draft(
        self,
        property_id: UUID,
        command: LeaseDraftCommand,
        *,
        actor: AuthenticatedActor,
    ) -> LeaseResource: ...

    def update_draft(
        self, command: LeaseUpdateDraftCommand, *, actor: AuthenticatedActor
    ) -> LeaseResource: ...

    def rent_floor(self, unit_id: UUID, security_deposit_id: UUID | None) -> int | None:
        """The lowest Rent a draft may have without `rent.below_default` (DL-110), or None."""
        ...

    def add_signer(
        self, command: LeaseAddSignerCommand, *, actor: AuthenticatedActor
    ) -> LeaseResource: ...

    def record_signature(
        self, command: LeaseRecordSignatureCommand, *, actor: AuthenticatedActor
    ) -> LeaseResource: ...

    def terminate(
        self, command: LeaseTerminateCommand, *, actor: AuthenticatedActor
    ) -> LeaseResource: ...

    def complete_move_in(
        self,
        property_id: UUID,
        command: CompleteMoveInCommand,
        *,
        actor: AuthenticatedActor,
    ) -> MoveInSnapshot: ...

    def cancel(
        self, command: LeaseCancelCommand, *, actor: AuthenticatedActor
    ) -> LeaseResource: ...

    def record_move_in(
        self,
        property_id: UUID,
        command: RecordLeaseMoveInCommand,
        *,
        actor: AuthenticatedActor,
    ) -> LeaseResource: ...

    def add_occupant(
        self,
        property_id: UUID,
        command: AddLeaseOccupantCommand,
        *,
        actor: AuthenticatedActor,
    ) -> LeaseResource: ...

    def move_out_occupant(
        self,
        property_id: UUID,
        command: OccupantMoveOutCommand,
        *,
        actor: AuthenticatedActor,
    ) -> LeaseResource: ...


class UnavailableLeaseResourceFlow:
    def _raise(self) -> None:
        raise LeaseResourceUnavailable

    def list(
        self,
        property_id: UUID,
        *,
        lease_status: LeaseStatus | None,
        unit_id: UUID | None,
        customer_id: UUID | None,
        starts_on_or_after: date | None,
        ends_on_or_before: date | None,
        period: LeasePeriodFilter | None,
        as_of: date | None,
        approaching_days: int,
        limit: int,
        cursor: str | None,
    ) -> LeasePage:
        del (
            property_id,
            lease_status,
            unit_id,
            customer_id,
            starts_on_or_after,
            ends_on_or_before,
            period,
            as_of,
            approaching_days,
            limit,
            cursor,
        )
        self._raise()
        raise AssertionError

    def get(
        self, lease_id: UUID, *, visibility: LeaseTimelineVisibility = NO_RESTRICTED_EVENTS
    ) -> LeaseResource:
        del lease_id, visibility
        self._raise()
        raise AssertionError

    def rent_floor(self, unit_id: UUID, security_deposit_id: UUID | None) -> int | None:
        del unit_id, security_deposit_id
        self._raise()
        raise AssertionError

    def timeline(
        self,
        lease_id: UUID,
        *,
        limit: int,
        cursor: str | None,
        visibility: LeaseTimelineVisibility = NO_RESTRICTED_EVENTS,
    ) -> LeaseTimelinePage:
        del lease_id, limit, cursor, visibility
        self._raise()
        raise AssertionError

    def draft(
        self,
        property_id: UUID,
        command: LeaseDraftCommand,
        *,
        actor: AuthenticatedActor,
    ) -> LeaseResource:
        del property_id, command, actor
        self._raise()
        raise AssertionError

    def update_draft(
        self, command: LeaseUpdateDraftCommand, *, actor: AuthenticatedActor
    ) -> LeaseResource:
        del command, actor
        self._raise()
        raise AssertionError

    def add_signer(
        self, command: LeaseAddSignerCommand, *, actor: AuthenticatedActor
    ) -> LeaseResource:
        del command, actor
        self._raise()
        raise AssertionError

    def record_signature(
        self, command: LeaseRecordSignatureCommand, *, actor: AuthenticatedActor
    ) -> LeaseResource:
        del command, actor
        self._raise()
        raise AssertionError

    def terminate(
        self, command: LeaseTerminateCommand, *, actor: AuthenticatedActor
    ) -> LeaseResource:
        del command, actor
        self._raise()
        raise AssertionError

    def complete_move_in(
        self,
        property_id: UUID,
        command: CompleteMoveInCommand,
        *,
        actor: AuthenticatedActor,
    ) -> MoveInSnapshot:
        del property_id, command, actor
        self._raise()
        raise AssertionError

    def cancel(self, command: LeaseCancelCommand, *, actor: AuthenticatedActor) -> LeaseResource:
        del command, actor
        self._raise()
        raise AssertionError

    def record_move_in(
        self,
        property_id: UUID,
        command: RecordLeaseMoveInCommand,
        *,
        actor: AuthenticatedActor,
    ) -> LeaseResource:
        del property_id, command, actor
        self._raise()
        raise AssertionError

    def add_occupant(
        self,
        property_id: UUID,
        command: AddLeaseOccupantCommand,
        *,
        actor: AuthenticatedActor,
    ) -> LeaseResource:
        del property_id, command, actor
        self._raise()
        raise AssertionError

    def move_out_occupant(
        self,
        property_id: UUID,
        command: OccupantMoveOutCommand,
        *,
        actor: AuthenticatedActor,
    ) -> LeaseResource:
        del property_id, command, actor
        self._raise()
        raise AssertionError
