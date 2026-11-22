# ruff: noqa: E501
"""AI Manager step 2: the read-only questions the AI may ask the app (DL-262).

Owner (AI staff thread, phase 5 agreed 21 Nov 2026): the AI Manager answers from 8 fixed
read-only questions; the AI never writes SQL and never sees phone numbers, ID card photos, bank
account numbers, notes, passwords or keys.

Most questions read the bounded report functions and the tables the runtime role may already
read (module `property_rental.ai_manager_tools`). Two things need a definer function:

1. `app.ai_manager_tool_scope(actor, property, allowed)`: checks the reader is an active person
   and the Property is one of theirs (the report check of `app.report_actor_property`), and
   gives the Property's time zone and today's date there.
2. `app.ai_manager_tool_staff_day(actor, property, allowed, day)`: the staff reports of one
   day, which the runtime role cannot read directly: the cleaning and technical daily checks
   sent and missing, the caretaker patrol rounds done, missed and still to come, the caretaker
   shift checks, and the housekeeping tasks. Names only (English name, else Khmer); never a
   phone number or a Telegram account.

Technical shape by Claude under the owner's 2026-10-23 22:30 rule. Additive, forward-only. The
runtime role may call both; nothing here writes.
"""

from collections.abc import Sequence

from alembic import op

revision: str = "20270824_450"
down_revision: str | None = "20270823_449"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

APP_FUNCTIONS = (
    "app.ai_manager_tool_scope(uuid,uuid,uuid[])",
    "app.ai_manager_tool_staff_day(uuid,uuid,uuid[],date)",
)

SQL = r"""
CREATE FUNCTION app.ai_manager_tool_scope(p_actor uuid, p_property uuid, p_allowed uuid[])
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
    DECLARE
        v_timezone text := app.report_actor_property(p_actor, p_property, p_allowed);
    BEGIN
        RETURN jsonb_build_object('timezone', v_timezone,
            'today', timezone(v_timezone, statement_timestamp())::date,
            'now', to_char(timezone(v_timezone, statement_timestamp()), 'YYYY-MM-DD"T"HH24:MI'));
    END
$$;

CREATE FUNCTION app.ai_manager_tool_staff_day(p_actor uuid, p_property uuid, p_allowed uuid[],
    p_day date)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
    DECLARE
        v_timezone text := app.report_actor_property(p_actor, p_property, p_allowed);
        v_now timestamptz := statement_timestamp();
        v_checks jsonb;
        v_caretaker jsonb;
        v_housekeeping jsonb;
    BEGIN
        IF p_day IS NULL THEN
            RAISE EXCEPTION 'A day is needed' USING ERRCODE = '22023', HINT = 'OUT_OF_RANGE';
        END IF;
        -- Cleaning and Technical: one daily check per person on duty.
        WITH kinds (kind, role) AS (VALUES ('CLEANING', 'CLEANER'), ('TECHNICAL', 'TECHNICIAN')),
        people AS (
            SELECT DISTINCT employee.id, kinds.kind,
                coalesce(nullif(employee.name_en, ''), employee.name_km) AS name
            FROM kinds
            JOIN app.employee_telegram_links AS link ON link.report_role = kinds.role
            JOIN app.employees AS employee ON employee.id = link.employee_id
            CROSS JOIN LATERAL app.hr_shift_on(employee.id, p_day) AS plan
            WHERE employee.property_id = p_property
              AND app.hr_link_live(link.id, p_day) AND NOT coalesce(plan.is_day_off, false)
        ),
        latest AS (
            SELECT DISTINCT ON (report.employee_id, checklist.code) report.*, checklist.kind
            FROM app.staff_checklist_reports AS report
            JOIN app.staff_checklists AS checklist ON checklist.id = report.checklist_id
            WHERE report.property_id = p_property AND report.work_date = p_day
              AND checklist.kind IN ('CLEANING', 'TECHNICAL')
            ORDER BY report.employee_id, checklist.code, report.created_at DESC
        )
        SELECT jsonb_agg(jsonb_build_object(
                'kind', kinds.kind,
                'people_on_duty', (SELECT count(*) FROM people WHERE people.kind = kinds.kind),
                'sent', (SELECT count(DISTINCT latest.employee_id) FROM latest
                         WHERE latest.kind = kinds.kind),
                'not_sent', coalesce((SELECT jsonb_agg(people.name ORDER BY people.name) FROM people
                         WHERE people.kind = kinds.kind AND NOT EXISTS (
                             SELECT 1 FROM latest WHERE latest.kind = kinds.kind
                               AND latest.employee_id = people.id)), '[]'::jsonb),
                'not_done', coalesce((SELECT jsonb_agg(item.text_km ORDER BY item.sort_order)
                         FROM latest
                         CROSS JOIN LATERAL jsonb_each(latest.answers) AS answer
                         JOIN app.staff_checklist_items AS item
                           ON item.checklist_id = latest.checklist_id AND item.item_key = answer.key
                         WHERE latest.kind = kinds.kind AND answer.value ->> 'a' = 'NOT_OK'),
                         '[]'::jsonb))
            ORDER BY kinds.kind)
        INTO v_checks FROM kinds;

        -- Caretakers: the shifts that start on the day and their patrol rounds.
        WITH shifts AS (
            SELECT DISTINCT plan.shift_code, times.starts_at, times.ends_at
            FROM app.employee_telegram_links AS link
            JOIN app.employees AS employee ON employee.id = link.employee_id
            CROSS JOIN LATERAL app.hr_shift_on(employee.id, p_day) AS plan
            CROSS JOIN LATERAL app.hr_shift_times(plan.shift_code, p_day) AS times
            WHERE employee.property_id = p_property AND link.report_role = 'CARETAKER'
              AND app.hr_link_live(link.id, p_day) AND plan.shift_code IS NOT NULL
              AND NOT coalesce(plan.is_day_off, false)
        ), checklist AS (
            SELECT * FROM app.staff_live_checklists() AS live WHERE live.kind = 'CARETAKER'
            ORDER BY live.sort_order LIMIT 1
        ), rounds AS (
            SELECT shifts.shift_code, (round.value #>> '{}')::time AS round_time,
                app.staff_round_at(p_day, shifts.shift_code, (round.value #>> '{}')::time) AS due_at,
                EXISTS (SELECT 1 FROM app.staff_patrol_rounds AS sent
                        WHERE sent.property_id = p_property AND sent.work_date = p_day
                          AND sent.shift_code = shifts.shift_code
                          AND sent.round_time = (round.value #>> '{}')::time) AS done
            FROM shifts CROSS JOIN checklist
            CROSS JOIN LATERAL jsonb_array_elements(checklist.patrol_times -> shifts.shift_code) AS round
        ), reports AS (
            SELECT DISTINCT ON (report.shift_code) report.*
            FROM app.staff_checklist_reports AS report
            JOIN app.staff_checklists AS kind ON kind.id = report.checklist_id AND kind.kind = 'CARETAKER'
            WHERE report.property_id = p_property AND report.work_date = p_day
            ORDER BY report.shift_code, report.created_at DESC
        )
        SELECT jsonb_build_object(
            'shifts', (SELECT count(*) FROM shifts),
            'rounds_planned', (SELECT count(*) FROM rounds),
            'rounds_done', (SELECT count(*) FROM rounds WHERE rounds.done),
            'rounds_missed', coalesce((SELECT jsonb_agg(jsonb_build_object(
                    'shift', shift.name_en, 'time', to_char(rounds.round_time, 'HH24:MI'))
                    ORDER BY shift.sort_order, rounds.due_at)
                FROM rounds JOIN app.work_shifts AS shift ON shift.code = rounds.shift_code
                WHERE NOT rounds.done AND rounds.due_at <= v_now), '[]'::jsonb),
            'rounds_to_come', (SELECT count(*) FROM rounds
                WHERE NOT rounds.done AND rounds.due_at > v_now),
            'shifts_ended', (SELECT count(*) FROM shifts WHERE shifts.ends_at <= v_now),
            'shift_checks_sent', (SELECT count(*) FROM reports),
            'shift_checks_missing', coalesce((SELECT jsonb_agg(shift.name_en ORDER BY shift.sort_order)
                FROM shifts JOIN app.work_shifts AS shift ON shift.code = shifts.shift_code
                WHERE shifts.ends_at <= v_now AND NOT EXISTS (
                    SELECT 1 FROM reports WHERE reports.shift_code = shifts.shift_code)), '[]'::jsonb),
            'problems', coalesce((SELECT jsonb_agg(item.text_km ORDER BY reports.shift_code, item.sort_order)
                FROM reports
                CROSS JOIN LATERAL jsonb_each(reports.answers) AS answer
                JOIN app.staff_checklist_items AS item
                  ON item.checklist_id = reports.checklist_id AND item.item_key = answer.key
                WHERE answer.value ->> 'a' = 'NOT_OK'), '[]'::jsonb),
            'incidents', coalesce((SELECT jsonb_agg(left(reports.extras ->> 'INCIDENT', 300)
                    ORDER BY reports.shift_code)
                FROM reports WHERE reports.extras ? 'INCIDENT'), '[]'::jsonb))
        INTO v_caretaker;

        -- Housekeeping tasks of the day (short stays).
        SELECT jsonb_build_object(
            'to_do', count(*) FILTER (WHERE task.status = 'TO_DO'),
            'done', count(*) FILTER (WHERE task.status = 'DONE'),
            'skipped', count(*) FILTER (WHERE task.status = 'SKIPPED'),
            'not_done', coalesce(jsonb_agg(jsonb_build_object(
                    'unit', unit.unit_number, 'kind', task.kind,
                    'assigned_to', coalesce(nullif(employee.name_en, ''), employee.name_km))
                ORDER BY unit.unit_number, task.kind) FILTER (WHERE task.status = 'TO_DO'), '[]'::jsonb))
        INTO v_housekeeping
        FROM app.housekeeping_tasks AS task
        JOIN app.units AS unit ON unit.id = task.unit_id
        LEFT JOIN app.employees AS employee ON employee.id = task.assigned_to
        WHERE task.property_id = p_property AND task.task_on = p_day;

        RETURN jsonb_build_object(
            'date', p_day,
            'day_is_over', p_day < timezone(v_timezone, v_now)::date,
            'daily_checks', coalesce(v_checks, '[]'::jsonb),
            'caretakers', v_caretaker,
            'housekeeping', v_housekeeping);
    END
$$;
"""


def upgrade() -> None:
    op.execute(SQL)
    for signature in APP_FUNCTIONS:
        op.execute(f"REVOKE ALL ON FUNCTION {signature} FROM PUBLIC")
        op.execute(f"GRANT EXECUTE ON FUNCTION {signature} TO prm_runtime")


def downgrade() -> None:
    raise RuntimeError("AI Manager migration 20270824_450 is forward-only")
