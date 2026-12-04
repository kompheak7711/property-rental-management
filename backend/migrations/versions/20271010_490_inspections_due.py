"""Inspections redesign: what is due, and the move-in photos beside a move-out (DL-340).

Owner 04/12/2026 ("Full redesign (A + B)"): the Inspections page opens on the work to do, like the
top inspection apps (HappyCo, MaintainX, SnapInspect): staff see the move-in and move-out Joint
Inspections that are due and start one from the page.

- ``app.property_inspections_read`` also returns ``leases``: the Property's Leases that are signed,
  or ended in the last 30 days, with the start date, the move-out date (the end date, or the
  termination date of a terminated Lease), whether it renews or is renewed, and the live move-in
  and move-out Joint Inspections. The page works out what is due from it: from 7 days before to
  7 days after the date. Parking-space agreements are left out.
- ``app.joint_inspection_json`` gives each line its ``move_in_photos``: the photos of the same
  line in the move-in inspection, found the same way as the move-in result.

Read only: no table changes and nothing is written; no right changes. Forward-only.

Revision ID: 20271010_490
Revises: 20271004_484
"""

from collections.abc import Sequence

from alembic import op

revision: str = "20271010_490"
down_revision: str | Sequence[str] | None = "20271004_484"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    """Replace the two reads; their rights and grants stay as they are."""
    op.execute(
        """
        CREATE OR REPLACE FUNCTION app.property_inspections_read(p_property uuid, p_actor uuid)
        RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER
        SET search_path = pg_catalog SET timezone = 'UTC' AS $$
        DECLARE
            v_day date := app.require_product_right(p_actor, 'units.read', p_property);
            v_move_outs jsonb;
            v_checks jsonb;
            v_leases jsonb;
        BEGIN
            SELECT COALESCE(jsonb_agg(row_data ORDER BY sort_date DESC, sort_at DESC, sort_id), '[]')
            INTO v_move_outs
            FROM (
                SELECT inspection.inspection_date AS sort_date,
                       inspection.completed_at AS sort_at,
                       inspection.id AS sort_id,
                       jsonb_build_object(
                           'inspection_id', inspection.id,
                           'lease_id', lease.id,
                           'lease_number', number.lease_number,
                           'unit_id', unit.id,
                           'unit_number', unit.unit_number,
                           'tenant_name', customer.legal_name,
                           'inspection_date', inspection.inspection_date,
                           'findings', (
                               SELECT count(*) FROM app.inspection_damage_findings AS finding
                               WHERE finding.inspection_id = inspection.id
                           )
                       ) AS row_data
                FROM app.move_out_inspections AS inspection
                JOIN app.leases AS lease ON lease.id = inspection.lease_id
                JOIN app.units AS unit ON unit.id = lease.unit_id
                LEFT JOIN app.lease_numbers AS number ON number.lease_id = lease.id
                LEFT JOIN app.customers AS customer ON customer.id = lease.primary_tenant_id
                WHERE inspection.property_id = p_property
                  AND NOT EXISTS (
                      SELECT 1 FROM app.move_out_inspections AS later
                      WHERE later.supersedes_inspection_id = inspection.id
                  )
                ORDER BY inspection.inspection_date DESC, inspection.completed_at DESC,
                         inspection.id
                LIMIT 200
            ) AS page;

            SELECT COALESCE(jsonb_agg(row_data ORDER BY sort_date DESC, sort_at DESC, sort_id), '[]')
            INTO v_checks
            FROM (
                SELECT unit_check.check_date AS sort_date,
                       unit_check.created_at AS sort_at,
                       unit_check.id AS sort_id,
                       jsonb_build_object(
                           'check_id', unit_check.id,
                           'unit_id', unit.id,
                           'unit_number', unit.unit_number,
                           'check_date', unit_check.check_date,
                           'kind', unit_check.kind,
                           'findings', unit_check.findings,
                           'checked_by_en', employee.name_en,
                           'checked_by_km', employee.name_km,
                           'reports', COALESCE((
                               SELECT jsonb_agg(jsonb_build_object(
                                   'report_id', report.id,
                                   'report_number', report.report_number
                               ) ORDER BY report.report_number)
                               FROM app.staff_unit_check_findings AS finding
                               JOIN app.problem_reports AS report ON report.id = finding.report_id
                               WHERE finding.check_id = unit_check.id
                           ), '[]')
                       ) AS row_data
                FROM app.staff_unit_checks AS unit_check
                JOIN app.units AS unit ON unit.id = unit_check.unit_id
                JOIN app.employees AS employee ON employee.id = unit_check.employee_id
                WHERE unit_check.property_id = p_property
                ORDER BY unit_check.check_date DESC, unit_check.created_at DESC, unit_check.id
                LIMIT 200
            ) AS page;

            -- DL-340: the Leases that start or end around today, so the page can list the
            -- move-in and move-out Joint Inspections that are due and start one from the list.
            SELECT COALESCE(jsonb_agg(row_data ORDER BY sort_unit, sort_start, sort_id), '[]')
            INTO v_leases
            FROM (
                SELECT unit.unit_number AS sort_unit,
                       lease.start_date AS sort_start,
                       lease.id AS sort_id,
                       jsonb_build_object(
                           'lease_id', lease.id,
                           'lease_number', number.lease_number,
                           'status', lease.status,
                           'unit_id', unit.id,
                           'unit_number', unit.unit_number,
                           'tenant_name', btrim(customer.legal_name),
                           'start_date', lease.start_date,
                           'move_out_date', CASE WHEN lease.status = 'TERMINATED'
                               THEN lease.actual_termination_date ELSE lease.end_date END,
                           'renewal', lease.predecessor_lease_id IS NOT NULL,
                           'renewed', EXISTS (
                               SELECT 1 FROM app.leases AS renewal
                               WHERE renewal.predecessor_lease_id = lease.id
                                 AND renewal.status IN ('DRAFTED', 'SIGNED')),
                           'move_in', (
                               SELECT jsonb_build_object('inspection_id', joint.id,
                                   'inspection_number', joint.inspection_number, 'status', joint.status)
                               FROM app.joint_inspections AS joint
                               WHERE joint.lease_id = lease.id AND joint.kind = 'MOVE_IN'
                                 AND joint.status IN ('DRAFT', 'DONE')
                               ORDER BY joint.created_at DESC LIMIT 1),
                           'move_out', (
                               SELECT jsonb_build_object('inspection_id', joint.id,
                                   'inspection_number', joint.inspection_number, 'status', joint.status)
                               FROM app.joint_inspections AS joint
                               WHERE joint.lease_id = lease.id AND joint.kind = 'MOVE_OUT'
                                 AND joint.status IN ('DRAFT', 'DONE')
                               ORDER BY joint.created_at DESC LIMIT 1)
                       ) AS row_data
                FROM app.leases AS lease
                JOIN app.units AS unit ON unit.id = lease.unit_id
                LEFT JOIN app.lease_numbers AS number ON number.lease_id = lease.id
                LEFT JOIN app.customers AS customer ON customer.id = lease.primary_tenant_id
                WHERE unit.property_id = p_property
                  AND NOT lease.on_parking_space
                  AND (lease.status = 'SIGNED' AND lease.end_date >= v_day - 30
                       OR lease.status = 'TERMINATED' AND lease.actual_termination_date >= v_day - 30)
                ORDER BY unit.unit_number, lease.start_date, lease.id
                LIMIT 500
            ) AS page;

            RETURN jsonb_build_object(
                'as_of', v_day,
                'move_outs', v_move_outs,
                'unit_checks', v_checks,
                'leases', v_leases
            );
        END $$;
        """
    )
    op.execute(
        """
    CREATE OR REPLACE FUNCTION app.joint_inspection_json(p_id uuid) RETURNS jsonb
    LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
        SELECT jsonb_build_object(
            'inspection_id', inspection.id,
            'inspection_number', inspection.inspection_number,
            'kind', inspection.kind,
            'status', inspection.status,
            'version', inspection.version,
            'inspection_date', inspection.inspection_date,
            'lease_id', inspection.lease_id,
            'lease_number', number.lease_number,
            'lease_status', lease.status,
            'unit_id', inspection.unit_id,
            'unit_number', unit.unit_number,
            'customer_id', inspection.customer_id,
            'tenant_name', inspection.tenant_name,
            'move_in_id', inspection.move_in_id,
            'move_in_number', move_in.inspection_number,
            'replaces', CASE WHEN old.id IS NULL THEN NULL ELSE jsonb_build_object(
                'inspection_id', old.id, 'inspection_number', old.inspection_number) END,
            'replace_reason', inspection.replace_reason,
            'replaced_by', CASE WHEN newer.id IS NULL THEN NULL ELSE jsonb_build_object(
                'inspection_id', newer.id, 'inspection_number', newer.inspection_number) END,
            'keys', jsonb_build_object('door_keys', inspection.door_keys,
                'key_cards', inspection.key_cards, 'mailbox_keys', inspection.mailbox_keys,
                'other_keys', inspection.other_keys, 'other_keys_note', inspection.other_keys_note),
            'move_in_keys', CASE WHEN move_in.id IS NULL THEN NULL ELSE jsonb_build_object(
                'door_keys', move_in.door_keys, 'key_cards', move_in.key_cards,
                'mailbox_keys', move_in.mailbox_keys, 'other_keys', move_in.other_keys) END,
            'started_by', starter.display_name,
            'created_at', inspection.created_at,
            'done_at', inspection.done_at,
            'done_by', finisher.display_name,
            'lines', COALESCE((SELECT jsonb_agg(jsonb_build_object(
                    'line_id', line.id, 'ordinal', line.ordinal, 'line_kind', line.line_kind,
                    'place_item_id', line.place_item_id, 'place_number', line.place_number,
                    'group_en', line.group_en, 'group_km', line.group_km,
                    'item_name', line.item_name, 'item_name_km', line.item_name_km,
                    'item_type_name', line.item_type_name, 'item_type_name_km', line.item_type_name_km,
                    'quantity', line.quantity, 'result', line.result, 'note', line.note,
                    'tenant_caused', line.tenant_caused, 'pet_caused', line.pet_caused,
                    'move_in_result', line.move_in_result, 'move_in_note', line.move_in_note,
                    'problem_report', CASE WHEN report.id IS NULL THEN NULL ELSE jsonb_build_object(
                        'report_id', report.id, 'report_number', report.report_number) END,
                    'finding_id', line.finding_id,
                    'photos', COALESCE((SELECT jsonb_agg(jsonb_build_object('file_id', file.id,
                            'media_type', file.media_type) ORDER BY file.created_at)
                        FROM app.joint_inspection_files AS file
                        WHERE file.line_id = line.id AND file.removed_at IS NULL), '[]'::jsonb),
                    -- DL-340: the move-in photos of the same line, for a side-by-side look.
                    'move_in_photos', COALESCE((SELECT jsonb_agg(jsonb_build_object('file_id', file.id,
                            'media_type', file.media_type) ORDER BY file.created_at)
                        FROM app.joint_inspection_lines AS earlier
                        JOIN app.joint_inspection_files AS file
                          ON file.line_id = earlier.id AND file.removed_at IS NULL
                        WHERE inspection.move_in_id IS NOT NULL
                          AND earlier.inspection_id = inspection.move_in_id
                          AND earlier.line_kind = line.line_kind
                          AND earlier.group_en = line.group_en
                          AND lower(COALESCE(earlier.item_name, '')) = lower(COALESCE(line.item_name, ''))
                          AND COALESCE(earlier.item_type_name, '') = COALESCE(line.item_type_name, '')),
                        '[]'::jsonb))
                    ORDER BY line.ordinal)
                FROM app.joint_inspection_lines AS line
                LEFT JOIN app.problem_reports AS report ON report.id = line.problem_report_id
                WHERE line.inspection_id = inspection.id), '[]'::jsonb),
            'meters', COALESCE((SELECT jsonb_agg(jsonb_build_object(
                    'utility_type', meter.utility_type, 'serial_number', meter.serial_number,
                    'measurement_unit_code', meter.measurement_unit_code,
                    'reading', meter.reading::text,
                    'utilities_reading', (SELECT reading.reading_value::text FROM app.utility_readings AS reading
                        WHERE reading.meter_id = meter.meter_id
                          AND reading.reading_date = inspection.inspection_date),
                    'move_in_reading', (SELECT earlier.reading::text FROM app.joint_inspection_meters AS earlier
                        WHERE earlier.inspection_id = inspection.move_in_id
                          AND earlier.utility_type = meter.utility_type),
                    'photo', (SELECT jsonb_build_object('file_id', file.id, 'media_type', file.media_type)
                        FROM app.joint_inspection_files AS file
                        WHERE file.inspection_id = inspection.id AND file.role = meter.utility_type
                          AND file.removed_at IS NULL))
                    ORDER BY meter.utility_type)
                FROM app.joint_inspection_meters AS meter
                WHERE meter.inspection_id = inspection.id), '[]'::jsonb),
            'signatures', jsonb_build_object(
                'tenant', (SELECT jsonb_build_object('file_id', file.id, 'signed_at', file.created_at)
                    FROM app.joint_inspection_files AS file WHERE file.inspection_id = inspection.id
                      AND file.role = 'TENANT_SIGNATURE' AND file.removed_at IS NULL),
                'staff', (SELECT jsonb_build_object('file_id', file.id, 'signed_at', file.created_at,
                        'name', signer.display_name)
                    FROM app.joint_inspection_files AS file
                    LEFT JOIN app.user_accounts AS signer ON signer.actor_id = file.created_by
                    WHERE file.inspection_id = inspection.id
                      AND file.role = 'STAFF_SIGNATURE' AND file.removed_at IS NULL)),
            'move_out_inspection_id', inspection.move_out_inspection_id)
        FROM app.joint_inspections AS inspection
        JOIN app.leases AS lease ON lease.id = inspection.lease_id
        JOIN app.units AS unit ON unit.id = inspection.unit_id
        LEFT JOIN app.lease_numbers AS number ON number.lease_id = inspection.lease_id
        LEFT JOIN app.joint_inspections AS move_in ON move_in.id = inspection.move_in_id
        LEFT JOIN app.joint_inspections AS old ON old.id = inspection.replaces_id
        LEFT JOIN app.joint_inspections AS newer ON newer.id = inspection.replaced_by_id
        LEFT JOIN app.user_accounts AS starter ON starter.actor_id = inspection.created_by
        LEFT JOIN app.user_accounts AS finisher ON finisher.actor_id = inspection.done_by
        WHERE inspection.id = p_id
    $$;
        """
    )


def downgrade() -> None:
    raise NotImplementedError("20271010_490 inspections due read is forward-only")
