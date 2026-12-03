"""Bounded Postgres Lease queries and commands behind the Lease routes."""

from __future__ import annotations

import base64
import json
from dataclasses import replace
from datetime import date, datetime
from typing import Final, cast
from uuid import UUID

import psycopg

from property_rental.identity import AuthenticatedActor
from property_rental.lease import (
    LeaseAddSignerCommand,
    LeaseAuthorizationError,
    LeaseCancelCommand,
    LeaseDraftCommand,
    LeaseRecordSignatureCommand,
    LeaseStatus,
    LeaseTerminateCommand,
    LeaseUpdateDraftCommand,
    PostgresLeaseService,
)
from property_rental.lease_resource import (
    MAX_PAGE_SIZE,
    NO_RESTRICTED_EVENTS,
    LeasePage,
    LeasePeriodFilter,
    LeaseResource,
    LeaseResourceInvalid,
    LeaseResourceNotFound,
    LeaseResourceUnavailable,
    LeaseServiceTermResource,
    LeaseSignerResource,
    LeaseTimelineEvent,
    LeaseTimelinePage,
    LeaseTimelineVisibility,
    OccupancyResource,
    PlannedOccupantResource,
)
from property_rental.move_in import (
    AddLeaseOccupantCommand,
    CompleteMoveInCommand,
    MoveInInvalidError,
    MoveInSnapshot,
    OccupantMoveOutCommand,
    PostgresMoveInService,
    RecordLeaseMoveInCommand,
)


def _encode_lease_created_cursor(created_at: datetime, lease_id: UUID) -> str:
    raw = json.dumps([created_at.isoformat(), str(lease_id)]).encode()
    return base64.urlsafe_b64encode(raw).decode().rstrip("=")


def _decode_lease_created_cursor(value: str | None) -> tuple[datetime, UUID] | None:
    if value is None:
        return None
    try:
        raw = base64.urlsafe_b64decode(value + "=" * (-len(value) % 4))
        decoded = json.loads(raw)
        if not isinstance(decoded, list) or len(decoded) != 2:
            raise ValueError
        created_at = datetime.fromisoformat(str(decoded[0]))
        if created_at.tzinfo is None or created_at.utcoffset() is None:
            raise ValueError
        return created_at, UUID(str(decoded[1]))
    except (ValueError, TypeError, json.JSONDecodeError) as exc:
        raise LeaseResourceInvalid("cursor is invalid") from exc


class PostgresLeaseResourceFlow:
    """Bounded Lease queries over the published command services."""

    _select: Final = """
        SELECT lease.id, unit.property_id, lease.unit_id, unit.unit_number,
               lease.primary_tenant_id, customer.legal_name, lease.status,
               lease.start_date, lease.end_date, lease.monthly_rent_usd_cents,
               lease.predecessor_lease_id, lease.signed_at, lease.terminated_at,
               lease.actual_termination_date, lease.version, lease.created_at,
               COALESCE((
                   SELECT approval.deposit_required_by_signed_terms
                   FROM app.lease_pet_approvals AS approval
                   WHERE approval.lease_id = lease.id
                   ORDER BY approval.approved_date DESC, approval.id DESC LIMIT 1
               ), false),
               (
                   SELECT approval.pet_description
                   FROM app.lease_pet_approvals AS approval
                   WHERE approval.lease_id = lease.id
                   ORDER BY approval.approved_date DESC, approval.id DESC LIMIT 1
               ),
               (
                   SELECT number.lease_number FROM app.lease_numbers AS number
                   WHERE number.lease_id = lease.id
               )
        FROM app.leases AS lease
        JOIN app.units AS unit ON unit.id = lease.unit_id
        JOIN app.customers AS customer ON customer.id = lease.primary_tenant_id
    """
    _timeline_select: Final = """
        SELECT * FROM (
            SELECT event_id,action AS event_kind,occurred_at,reason,actor_id,
                   COALESCE(governing_event_reference,event_id::text) AS source_reference,
                   '/api/v1/leases/'||lease_id::text||'#timeline-'||event_id::text
                       AS source_href
            FROM app.lease_commands WHERE lease_id=%s
            UNION ALL
            SELECT id,'lease.move_in',occurred_at,reason,actor_id,reservation_id::text,
                   '/api/v1/leases/'||lease_id::text||'#timeline-'||id::text
            FROM app.move_in_events WHERE lease_id=%s
            UNION ALL
            -- V1-060 B6: the move-in of a Lease signed with its outcome record (DL-066).
            SELECT id,'lease.move_in',occurred_at,reason,actor_id,id::text,
                   '/api/v1/leases/'||lease_id::text||'#timeline-'||id::text
            FROM app.lease_move_ins WHERE lease_id=%s
            UNION ALL
            SELECT id,'lease.occupant_added',occurred_at,reason,actor_id,id::text,
                   '/api/v1/leases/'||lease_id::text||'#timeline-'||id::text
            FROM app.lease_occupant_additions WHERE lease_id=%s
            UNION ALL
            -- V1-061 (DL-111): one person moved out on their own day.
            SELECT id,'lease.occupant_moved_out',occurred_at,reason,actor_id,id::text,
                   '/api/v1/leases/'||lease_id::text||'#timeline-'||id::text
            FROM app.lease_occupant_move_outs WHERE lease_id=%s
            UNION ALL
            SELECT id,'lease.termination_notice',occurred_at,notice_text,actor_id,id::text,
                   '/api/v1/leases/'||lease_id::text||'#timeline-'||id::text
            FROM app.termination_notices WHERE lease_id=%s
            UNION ALL
            SELECT id,'lease.violation_warning',occurred_at,violation_description,actor_id,
                   id::text,'/api/v1/leases/'||lease_id::text||'#timeline-'||id::text
            FROM app.lease_violation_warnings WHERE lease_id=%s
            UNION ALL
            SELECT successor.id,'lease.renewal_successor',successor.created_at,
                   'Successor Lease drafted',successor.created_by,successor.id::text,
                   '/api/v1/leases/'||successor.id::text
            FROM app.leases AS successor WHERE successor.predecessor_lease_id=%s
            UNION ALL
            SELECT id,
                   CASE path WHEN 'NEVER_MOVED_IN' THEN 'lease.unpaid_initial_never_moved_in'
                             ELSE 'lease.unpaid_initial_moved_in_credit' END,
                   occurred_at,reason,actor_id,termination_event_id::text,
                   '/api/v1/leases/'||lease_id::text||'#timeline-'||id::text
            FROM app.unpaid_initial_termination_resolutions WHERE lease_id=%s
        ) AS event
        WHERE (%s::timestamptz IS NULL OR (occurred_at,event_id) > (%s,%s::uuid))
        ORDER BY occurred_at,event_id LIMIT %s
    """

    def __init__(self, database_url: str) -> None:
        self._database_url = database_url

    @staticmethod
    def _resource(row: tuple[object, ...]) -> LeaseResource:
        return LeaseResource(
            lease_id=UUID(str(row[0])),
            property_id=UUID(str(row[1])),
            unit_id=UUID(str(row[2])),
            unit_number=str(row[3]),
            primary_tenant_id=UUID(str(row[4])),
            primary_tenant_name=str(row[5]),
            status=LeaseStatus(str(row[6])),
            start_date=cast(date | None, row[7]),
            end_date=cast(date | None, row[8]),
            monthly_rent_usd_cents=None if row[9] is None else int(str(row[9])),
            predecessor_lease_id=None if row[10] is None else UUID(str(row[10])),
            signed_at=cast(datetime | None, row[11]),
            terminated_at=cast(datetime | None, row[12]),
            actual_termination_date=cast(date | None, row[13]),
            version=int(str(row[14])),
            created_at=cast(datetime, row[15]),
            pet_deposit_required=bool(row[16]),
            pet_description=None if row[17] is None else str(row[17]),
            lease_number=None if row[18] is None else str(row[18]),
        )

    def _fetch(self, query: str, parameters: tuple[object, ...]) -> list[tuple[object, ...]]:
        try:
            with psycopg.connect(self._database_url) as connection:
                return list(connection.execute(query, parameters).fetchall())
        except psycopg.Error as exc:
            raise LeaseResourceUnavailable from exc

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
        decoded = _decode_lease_created_cursor(cursor)
        clauses = ["unit.property_id = %s"]
        parameters: list[object] = [property_id]
        if lease_status is not None:
            clauses.append("lease.status = %s")
            parameters.append(lease_status.value)
        if unit_id is not None:
            clauses.append("lease.unit_id = %s")
            parameters.append(unit_id)
        if customer_id is not None:
            clauses.append("lease.primary_tenant_id = %s")
            parameters.append(customer_id)
        if starts_on_or_after is not None:
            clauses.append("lease.start_date >= %s")
            parameters.append(starts_on_or_after)
        if ends_on_or_before is not None:
            clauses.append("lease.end_date <= %s")
            parameters.append(ends_on_or_before)
        if period is not None:
            if as_of is None:
                raise LeaseResourceInvalid("as_of is required for a period filter")
            if period == "current":
                clauses.append(
                    "lease.status = 'SIGNED' AND lease.start_date <= %s AND lease.end_date >= %s"
                )
                parameters.extend((as_of, as_of))
            elif period == "future":
                clauses.append("lease.start_date > %s")
                parameters.append(as_of)
            elif period == "historical":
                clauses.append(
                    "(lease.end_date < %s OR lease.status IN ('CANCELLED','TERMINATED'))"
                )
                parameters.append(as_of)
            else:
                clauses.append(
                    "lease.status = 'SIGNED' AND lease.end_date BETWEEN %s AND (%s + %s)"
                )
                parameters.extend((as_of, as_of, approaching_days))
        if decoded is not None:
            clauses.append("(lease.created_at, lease.id) < (%s, %s)")
            parameters.extend(decoded)
        parameters.append(limit + 1)
        rows = self._fetch(
            self._select
            + " WHERE "
            + " AND ".join(clauses)
            + " ORDER BY lease.created_at DESC, lease.id DESC LIMIT %s",
            tuple(parameters),
        )
        resources = tuple(self._resource(row) for row in rows[:limit])
        next_cursor = None
        if len(rows) > limit and resources:
            last = resources[-1]
            next_cursor = _encode_lease_created_cursor(last.created_at, last.lease_id)
        return LeasePage(resources, next_cursor)

    @staticmethod
    def _timeline_resource(row: tuple[object, ...]) -> LeaseTimelineEvent:
        return LeaseTimelineEvent(
            event_id=UUID(str(row[0])),
            event_kind=str(row[1]),
            occurred_at=cast(datetime, row[2]),
            reason=str(row[3]),
            actor_id=UUID(str(row[4])),
            source_reference=None if row[5] is None else str(row[5]),
            source_href=None if row[6] is None else str(row[6]),
        )

    def _timeline_page(
        self,
        connection: psycopg.Connection[tuple[object, ...]],
        lease_id: UUID,
        *,
        limit: int,
        cursor: str | None,
        visibility: LeaseTimelineVisibility = NO_RESTRICTED_EVENTS,
    ) -> LeaseTimelinePage:
        decoded = _decode_lease_created_cursor(cursor)
        cursor_time = None if decoded is None else decoded[0]
        cursor_id = None if decoded is None else decoded[1]
        rows = connection.execute(
            self._timeline_select,
            (
                *(lease_id,) * 9,
                cursor_time,
                cursor_time,
                cursor_id,
                limit + 1,
            ),
        ).fetchall()
        if visibility.restricted:
            # Merge the bounded restricted read into the same (occurred_at, event_id)
            # order, so pages and cursors keep their meaning.
            restricted = connection.execute(
                "SELECT * FROM app.lease_timeline_restricted("
                "%s,%s,%s::uuid[],%s::uuid[],%s::timestamptz,%s::uuid,%s)",
                (
                    visibility.actor_id,
                    lease_id,
                    list(visibility.invoice_property_ids),
                    list(visibility.nonpayment_property_ids),
                    cursor_time,
                    cursor_id,
                    limit + 1,
                ),
            ).fetchall()
            rows = sorted(
                [*rows, *restricted],
                key=lambda row: (cast(datetime, row[2]), UUID(str(row[0]))),
            )[: limit + 1]
        items = self._named(
            connection, lease_id, tuple(self._timeline_resource(row) for row in rows[:limit])
        )
        next_cursor = None
        if len(rows) > limit and items:
            last = items[-1]
            next_cursor = _encode_lease_created_cursor(last.occurred_at, last.event_id)
        return LeaseTimelinePage(items, next_cursor)

    _SIGNER_OPERATIONS: Final = {
        "lease.signer.add": "ADDED",
        "lease.signer.sign": "SIGNED",
        "lease.signer.remove": "REMOVED",
    }

    def _named(
        self,
        connection: psycopg.Connection[tuple[object, ...]],
        lease_id: UUID,
        items: tuple[LeaseTimelineEvent, ...],
    ) -> tuple[LeaseTimelineEvent, ...]:
        """UI v81 (owner 08/11/2026): the name stored with each step. The account name of the
        person who recorded it; for a Signer step also the Customer, from the Signer history
        written in the same statement as the step."""
        if not items:
            return items
        actors = {
            UUID(str(row[0])): str(row[1])
            for row in connection.execute(
                "SELECT actor_id,display_name FROM app.user_accounts WHERE actor_id = ANY(%s)",
                (list({item.actor_id for item in items}),),
            ).fetchall()
        }
        signers: dict[tuple[str, datetime], str] = {}
        if any(item.event_kind in self._SIGNER_OPERATIONS for item in items):
            for row in connection.execute(
                "SELECT history.operation,history.occurred_at,customer.legal_name "
                "FROM app.lease_signer_history AS history "
                "JOIN app.customers AS customer ON customer.id=history.customer_id "
                "WHERE history.lease_id=%s",
                (lease_id,),
            ).fetchall():
                signers.setdefault((str(row[0]), cast(datetime, row[1])), str(row[2]))
        return tuple(
            replace(
                item,
                actor_name=actors.get(item.actor_id),
                subject_name=signers.get(
                    (self._SIGNER_OPERATIONS.get(item.event_kind, ""), item.occurred_at)
                ),
            )
            for item in items
        )

    def timeline(
        self,
        lease_id: UUID,
        *,
        limit: int,
        cursor: str | None,
        visibility: LeaseTimelineVisibility = NO_RESTRICTED_EVENTS,
    ) -> LeaseTimelinePage:
        try:
            with psycopg.connect(self._database_url) as connection:
                connection.execute("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY")
                return self._timeline_page(
                    connection, lease_id, limit=limit, cursor=cursor, visibility=visibility
                )
        except psycopg.Error as exc:
            raise LeaseResourceUnavailable from exc

    def rent_floor(self, unit_id: UUID, security_deposit_id: UUID | None) -> int | None:
        """The Unit's default Rent (DL-110); a draft from a Booking may keep the Booking's agreed
        Rent, which was agreed when the Booking was made."""
        try:
            with psycopg.connect(self._database_url) as connection:
                row = connection.execute(
                    "SELECT unit.default_monthly_rent_usd_cents, ("
                    "SELECT reservation.agreed_monthly_rent_usd_cents "
                    "FROM app.deposits AS deposit JOIN app.reservations AS reservation "
                    "ON reservation.id = deposit.reservation_id "
                    "WHERE deposit.id = %s AND reservation.unit_id = unit.id) "
                    "FROM app.units AS unit WHERE unit.id = %s",
                    (security_deposit_id, unit_id),
                ).fetchone()
        except psycopg.Error as exc:
            raise LeaseResourceUnavailable from exc
        if row is None or row[0] is None:
            return None
        floor = int(str(row[0]))
        if row[1] is not None:
            floor = min(floor, int(str(row[1])))
        return floor

    def get(
        self, lease_id: UUID, *, visibility: LeaseTimelineVisibility = NO_RESTRICTED_EVENTS
    ) -> LeaseResource:
        try:
            with psycopg.connect(self._database_url) as connection:
                connection.execute("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY")
                rows = connection.execute(
                    self._select + " WHERE lease.id = %s", (lease_id,)
                ).fetchall()
                if not rows:
                    raise LeaseResourceNotFound
                resource = self._resource(rows[0])
                signers = tuple(
                    LeaseSignerResource(
                        signer_id=UUID(str(row[0])),
                        customer_id=UUID(str(row[1])),
                        customer_name=str(row[2]),
                        is_primary_tenant=UUID(str(row[1])) == resource.primary_tenant_id,
                        signed_at=cast(datetime | None, row[3]),
                        added_at=cast(datetime, row[4]),
                    )
                    for row in connection.execute(
                        "SELECT signer.id,signer.customer_id,customer.legal_name,"
                        "signer.signed_at,signer.added_at FROM app.lease_signers AS signer "
                        "JOIN app.customers AS customer ON customer.id=signer.customer_id "
                        "WHERE signer.lease_id=%s ORDER BY signer.added_at,signer.id",
                        (lease_id,),
                    ).fetchall()
                )
                occupancies = tuple(
                    OccupancyResource(
                        occupancy_id=UUID(str(row[0])),
                        customer_id=UUID(str(row[1])),
                        customer_name=str(row[2]),
                        move_in_date=cast(date, row[3]),
                        move_out_date=cast(date | None, row[4]),
                        version=int(str(row[5])),
                    )
                    for row in connection.execute(
                        "SELECT occupancy.id,occupancy.customer_id,customer.legal_name,"
                        "occupancy.move_in_date,occupancy.move_out_date,occupancy.version "
                        "FROM app.occupancies AS occupancy JOIN app.customers AS customer "
                        "ON customer.id=occupancy.customer_id WHERE occupancy.lease_id=%s "
                        "ORDER BY occupancy.move_in_date,occupancy.id",
                        (lease_id,),
                    ).fetchall()
                )
                service_terms = tuple(
                    LeaseServiceTermResource(
                        term_id=UUID(str(row[0])),
                        property_service_id=UUID(str(row[1])),
                        service_name=str(row[2]),
                        applicable_from=cast(date, row[3]),
                        applicable_through=cast(date | None, row[4]),
                        service_approval_period_id=UUID(str(row[5])),
                        terms_reference=str(row[6]),
                    )
                    for row in connection.execute(
                        "SELECT term.id,term.property_service_id,service.display_name,"
                        "term.applicable_from,term.applicable_through,"
                        "term.service_approval_period_id,term.terms_reference "
                        "FROM app.lease_service_terms AS term "
                        "JOIN app.property_services AS service "
                        "ON service.id=term.property_service_id "
                        "WHERE term.lease_id=%s ORDER BY term.applicable_from,term.id",
                        (lease_id,),
                    ).fetchall()
                )
                draft_source = connection.execute(
                    "SELECT result_snapshot->'planned_occupant_customer_ids',"
                    "result_snapshot->>'security_deposit_id' "
                    "FROM app.lease_commands WHERE lease_id=%s AND action='lease.draft' "
                    "ORDER BY occurred_at,event_id LIMIT 1",
                    (lease_id,),
                ).fetchone()
                planned_occupants = (
                    ()
                    if draft_source is None or draft_source[0] is None
                    else tuple(UUID(str(value)) for value in cast(list[object], draft_source[0]))
                )
                # V1-060 B6 (DL-102): Add occupant before the move-in plans one more person. A
                # draft that planned nobody meant the Primary Tenant alone (Record move-in ticks
                # the tenant then), so the tenant stays first once someone is added.
                additions = connection.execute(
                    "SELECT customer_id FROM app.lease_occupant_additions "
                    "WHERE lease_id=%s AND occupancy_id IS NULL ORDER BY occurred_at,id",
                    (lease_id,),
                ).fetchall()
                if additions and not planned_occupants:
                    planned_occupants = (resource.primary_tenant_id,)
                for row in additions:
                    added = UUID(str(row[0]))
                    if added not in planned_occupants:
                        planned_occupants = (*planned_occupants, added)
                names = {
                    UUID(str(row[0])): str(row[1])
                    for row in connection.execute(
                        "SELECT id,legal_name FROM app.customers WHERE id = ANY(%s)",
                        (list(planned_occupants),),
                    ).fetchall()
                }
                planned_people = tuple(
                    PlannedOccupantResource(customer_id=value, customer_name=names[value])
                    for value in planned_occupants
                    if value in names
                )
                security_deposit_id = (
                    None
                    if draft_source is None or draft_source[1] is None
                    else UUID(str(draft_source[1]))
                )
                timeline_page = self._timeline_page(
                    connection, lease_id, limit=MAX_PAGE_SIZE, cursor=None, visibility=visibility
                )
        except psycopg.Error as exc:
            raise LeaseResourceUnavailable from exc
        return replace(
            resource,
            signers=signers,
            occupancies=occupancies,
            timeline=timeline_page.items,
            timeline_next_cursor=timeline_page.next_cursor,
            security_deposit_id=security_deposit_id,
            planned_occupant_customer_ids=planned_occupants,
            planned_occupants=planned_people,
            service_terms=service_terms,
        )

    @staticmethod
    def _actor_id(actor: AuthenticatedActor) -> UUID:
        try:
            return UUID(actor.actor_id)
        except ValueError as exc:
            raise LeaseAuthorizationError("Lease actor is invalid") from exc

    def _service(self, property_id: UUID, actor: AuthenticatedActor) -> PostgresLeaseService:
        return PostgresLeaseService(self._database_url, property_id, self._actor_id(actor))

    def draft(
        self,
        property_id: UUID,
        command: LeaseDraftCommand,
        *,
        actor: AuthenticatedActor,
    ) -> LeaseResource:
        self._service(property_id, actor).draft_with_terms(command, actor=actor)
        return self.get(command.lease_id)

    def update_draft(
        self, command: LeaseUpdateDraftCommand, *, actor: AuthenticatedActor
    ) -> LeaseResource:
        current = self.get(command.lease_id)
        self._service(current.property_id, actor).update_draft(command, actor=actor)
        return self.get(command.lease_id)

    def add_signer(
        self, command: LeaseAddSignerCommand, *, actor: AuthenticatedActor
    ) -> LeaseResource:
        current = self.get(command.lease_id)
        self._service(current.property_id, actor).add_signer(command, actor=actor)
        return self.get(command.lease_id)

    def record_signature(
        self, command: LeaseRecordSignatureCommand, *, actor: AuthenticatedActor
    ) -> LeaseResource:
        current = self.get(command.lease_id)
        self._service(current.property_id, actor).record_signature(command, actor=actor)
        return self.get(command.lease_id)

    def terminate(
        self, command: LeaseTerminateCommand, *, actor: AuthenticatedActor
    ) -> LeaseResource:
        current = self.get(command.lease_id)
        self._service(current.property_id, actor).terminate(command, actor=actor)
        return self.get(command.lease_id)

    def complete_move_in(
        self,
        property_id: UUID,
        command: CompleteMoveInCommand,
        *,
        actor: AuthenticatedActor,
    ) -> MoveInSnapshot:
        lease = self.get(command.lease_id)
        if lease.security_deposit_id is not None:
            try:
                with psycopg.connect(self._database_url) as connection:
                    deposit = connection.execute(
                        "SELECT id FROM app.deposits WHERE reservation_id=%s",
                        (command.reservation_id,),
                    ).fetchone()
            except psycopg.Error as exc:
                raise LeaseResourceUnavailable from exc
            if deposit is None or UUID(str(deposit[0])) != lease.security_deposit_id:
                raise MoveInInvalidError(
                    "Move-in Security Deposit does not match the approved Lease source"
                )
        service = PostgresMoveInService(self._database_url, property_id, self._actor_id(actor))
        return service.complete(command, actor=actor)

    def cancel(self, command: LeaseCancelCommand, *, actor: AuthenticatedActor) -> LeaseResource:
        current = self.get(command.lease_id)
        self._service(current.property_id, actor).cancel(command, actor=actor)
        return self.get(command.lease_id)

    def record_move_in(
        self,
        property_id: UUID,
        command: RecordLeaseMoveInCommand,
        *,
        actor: AuthenticatedActor,
    ) -> LeaseResource:
        service = PostgresMoveInService(self._database_url, property_id, self._actor_id(actor))
        service.record_lease_move_in(command, actor=actor)
        return self.get(command.lease_id)

    def add_occupant(
        self,
        property_id: UUID,
        command: AddLeaseOccupantCommand,
        *,
        actor: AuthenticatedActor,
    ) -> LeaseResource:
        service = PostgresMoveInService(self._database_url, property_id, self._actor_id(actor))
        service.add_lease_occupant(command, actor=actor)
        return self.get(command.lease_id)

    def move_out_occupant(
        self,
        property_id: UUID,
        command: OccupantMoveOutCommand,
        *,
        actor: AuthenticatedActor,
    ) -> LeaseResource:
        service = PostgresMoveInService(self._database_url, property_id, self._actor_id(actor))
        service.move_out_lease_occupant(command, actor=actor)
        return self.get(command.lease_id)
