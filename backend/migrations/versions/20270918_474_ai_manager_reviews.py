# ruff: noqa: E501
"""AI Manager upgrade step 2: the facts for the day reviews (DL-289).

Owner (AI staff thread, AI Manager upgrade phases 1 to 5 agreed 28 and 29 Nov 2026): at 07:30 and
18:00 the AI Manager reviews the team's work. What "needs attention" is found by fixed rules in
the app, with the numbers the Owner may change in Settings (migration 20270916_473), never by the
AI guessing. The AI only writes the short summary and suggests the person, from the app's list.

1. `app.ai_manager_review_facts(actor, property, allowed, at, day)`: read-only. The team's work of
   one day by area (repairs, cleaning, daily checks, attendance, expense requests, AI staff,
   meter readings, Books check) and the work that needs attention now, most urgent first:
   - a repair still open after 1 day when urgent, 3 days when normal;
   - the same problem in one Unit 3 times in 30 days;
   - a cleaning not done with the guest arriving today, or a past one with no answer (3 days);
   - a hand-over of the Tenant helper or the Front desk AI with no answer after 2 office hours;
   - an expense request waiting 2 days;
   - absent without leave (yesterday or today), late 2 times in one week;
   - a daily check not sent by the day review time (18:00);
   - meter readings missing 1 day after the reading day (the 24th);
   - the night's Books check found something.
   Each line names its area, so the Manager's review leaves out what the Manager may not see.
   It never gives a phone number, an ID number, a bank detail or a note.
2. `app.ai_manager_task_candidates(actor, property, allowed, day)`: the employees who could do
   the work that day: linked to the Staff bot, working there, not on leave, absent or a day
   off, with their job.
3. `app.ai_manager_office_minutes(property, from, to)`: office minutes between two moments, by
   the office days and hours shared with the Tenant helper and the Front desk AI (DL-278).
4. `app.ai_manager_undelivered` also sends the 18:00 day review (DAY_REVIEW).

Technical shape by Claude under the owner's 2026-10-23 22:30 rule. Additive, forward-only.
"""

from collections.abc import Sequence

from alembic import op

revision: str = "20270918_474"
down_revision: str | None = "20270916_473"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

FACTS = "app.ai_manager_review_facts(uuid,uuid,uuid[],timestamp with time zone,date)"
CANDIDATES = "app.ai_manager_task_candidates(uuid,uuid,uuid[],date)"
OFFICE_MINUTES = (
    "app.ai_manager_office_minutes(uuid,timestamp with time zone,timestamp with time zone)"
)
APP_FUNCTIONS = (FACTS, CANDIDATES, OFFICE_MINUTES)

SQL = r"""
CREATE FUNCTION app.ai_manager_office_minutes(
    p_property_id uuid, p_from timestamptz, p_to timestamptz)
RETURNS integer
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
    v_zone text;
    v_weekdays smallint[];
    v_windows time[];
    v_day date;
    v_last date;
    v_start timestamptz;
    v_end timestamptz;
    v_seconds numeric := 0;
    v_index integer;
BEGIN
    IF p_property_id IS NULL OR p_from IS NULL OR p_to IS NULL OR NOT isfinite(p_from)
        OR NOT isfinite(p_to) OR p_to <= p_from THEN
        RETURN 0;
    END IF;
    SELECT property.timezone_name,
           coalesce(saved.open_weekdays, '{1,2,3,4,5,6}'::smallint[]),
           ARRAY[coalesce(saved.morning_opens, '07:00'::time),
                 coalesce(saved.morning_closes, '11:00'::time),
                 coalesce(saved.afternoon_opens, '13:00'::time),
                 coalesce(saved.afternoon_closes, '17:00'::time)]
    INTO v_zone, v_weekdays, v_windows
    FROM app.properties AS property
    LEFT JOIN app.office_days AS saved ON saved.property_id = property.id
    WHERE property.id = p_property_id;
    IF v_zone IS NULL THEN
        RETURN 0;
    END IF;
    v_day := timezone(v_zone, p_from)::date;
    -- At most 31 days are counted: older waits are long past every rule.
    v_last := least(timezone(v_zone, p_to)::date, v_day + 31);
    WHILE v_day <= v_last LOOP
        IF extract(isodow FROM v_day)::smallint = ANY(v_weekdays) THEN
            FOR v_index IN 0..1 LOOP
                v_start := timezone(v_zone, v_day + v_windows[v_index * 2 + 1]);
                v_end := timezone(v_zone, v_day + v_windows[v_index * 2 + 2]);
                v_seconds := v_seconds + greatest(0,
                    extract(epoch FROM least(v_end, p_to) - greatest(v_start, p_from)));
            END LOOP;
        END IF;
        v_day := v_day + 1;
    END LOOP;
    RETURN floor(v_seconds / 60)::integer;
END $$;
COMMENT ON FUNCTION app.ai_manager_office_minutes(uuid, timestamptz, timestamptz) IS
    'AI Manager upgrade (DL-289): office minutes between two moments, by the shared office days and hours (DL-278)';

CREATE FUNCTION app.ai_manager_review_facts(
    p_actor uuid, p_property uuid, p_allowed uuid[], p_at timestamptz, p_day date)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
    v_zone text := app.report_actor_property(p_actor, p_property, p_allowed);
    v_settings jsonb;
    v_today date;
    v_local time;
    v_reading_day date;
    v_staff jsonb;
    v_now_staff jsonb;
    v_books jsonb;
    v_part jsonb;
    v_team jsonb := '{}'::jsonb;
    v_items jsonb := '[]'::jsonb;
    v_open text[] := ARRAY['RECEIVED', 'PLANNED', 'CHECKED', 'WAITING_TENANT', 'REPAIR_PLANNED',
        'WAITING_PARTS'];
BEGIN
    IF p_at IS NULL OR NOT isfinite(p_at) OR p_day IS NULL THEN
        RAISE EXCEPTION 'A moment and a day are needed' USING ERRCODE = '22023',
            HINT = 'OUT_OF_RANGE';
    END IF;
    v_today := timezone(v_zone, p_at)::date;
    v_local := timezone(v_zone, p_at)::time;
    IF p_day > v_today OR p_day < v_today - 366 THEN
        RAISE EXCEPTION 'The day must be within a year before today' USING ERRCODE = '22023',
            HINT = 'OUT_OF_RANGE';
    END IF;
    v_settings := app.ai_manager_settings(p_property);
    -- Meters are read on the 24th (as on the Home page; no reading-day setting is stored yet).
    v_reading_day := date_trunc('month', v_today)::date + 23;

    -- The team's work of the day, by area.
    SELECT jsonb_build_object(
        'new', count(*) FILTER (WHERE timezone(v_zone, report.created_at)::date = p_day
            AND report.status <> 'JOINED'),
        'done', count(*) FILTER (WHERE timezone(v_zone, report.done_at)::date = p_day),
        'open_now', count(*) FILTER (WHERE report.status = ANY(v_open)),
        'urgent_open_now', count(*) FILTER (WHERE report.status = ANY(v_open)
            AND (report.urgent OR report.always_urgent)))
    INTO v_part
    FROM app.problem_reports AS report WHERE report.property_id = p_property;
    v_team := v_team || jsonb_build_object('REPAIRS', v_part);

    SELECT jsonb_build_object(
        'tasks', count(*),
        'done', count(*) FILTER (WHERE task.status = 'DONE'),
        'skipped', count(*) FILTER (WHERE task.status = 'SKIPPED'),
        'not_done', count(*) FILTER (WHERE task.status = 'TO_DO'))
    INTO v_part
    FROM app.housekeeping_tasks AS task
    WHERE task.property_id = p_property AND task.task_on = p_day;
    v_team := v_team || jsonb_build_object('CLEANING', v_part);

    v_staff := app.ai_manager_tool_staff_day(p_actor, p_property, p_allowed, p_day);
    v_team := v_team || jsonb_build_object('CHECKS', jsonb_build_object(
        'daily_checks', coalesce((SELECT jsonb_agg(jsonb_build_object(
                'kind', checks.value ->> 'kind',
                'on_duty', checks.value -> 'people_on_duty',
                'sent', checks.value -> 'sent',
                'not_sent', checks.value -> 'not_sent') ORDER BY checks.value ->> 'kind')
            FROM jsonb_array_elements(v_staff -> 'daily_checks') AS checks), '[]'::jsonb),
        'rounds_missed', jsonb_array_length(coalesce(v_staff #> '{caretakers,rounds_missed}',
            '[]'::jsonb)),
        'shift_checks_missing', coalesce(v_staff #> '{caretakers,shift_checks_missing}',
            '[]'::jsonb)));

    WITH staff AS (
        SELECT coalesce(nullif(employee.name_en, ''), employee.name_km) AS name, entry.status,
            entry.status = 'WORKED' AND times.starts_at IS NOT NULL
                AND entry.check_in_at > times.starts_at + make_interval(mins =>
                    app.hr_rule('ATT_LATE_MIN', p_day, 10)::integer) AS late
        FROM app.employees AS employee
        LEFT JOIN LATERAL app.hr_entry_on(employee.id, p_day) AS entry ON true
        LEFT JOIN LATERAL app.hr_shift_on(employee.id, p_day) AS plan ON true
        LEFT JOIN LATERAL app.hr_shift_times(coalesce(entry.shift_code, plan.shift_code), p_day)
            AS times ON true
        WHERE employee.property_id = p_property AND app.hr_works_on(employee.id, p_day)
    )
    SELECT jsonb_build_object(
        'worked', count(*) FILTER (WHERE staff.status = 'WORKED'),
        'late', coalesce(jsonb_agg(staff.name ORDER BY staff.name) FILTER (WHERE staff.late),
            '[]'::jsonb),
        'absent', coalesce(jsonb_agg(staff.name ORDER BY staff.name)
            FILTER (WHERE staff.status = 'ABSENT'), '[]'::jsonb),
        'on_leave', count(*) FILTER (WHERE staff.status LIKE 'LEAVE\_%'))
    INTO v_part FROM staff;
    v_team := v_team || jsonb_build_object('ATTENDANCE', v_part);

    SELECT jsonb_build_object(
        'asked', count(*) FILTER (WHERE timezone(v_zone, request.created_at)::date = p_day),
        'waiting_now', count(*) FILTER (WHERE request.status = 'WAITING'))
    INTO v_part
    FROM app.gl_expense_requests AS request WHERE request.property_id = p_property;
    v_team := v_team || jsonb_build_object('EXPENSES', v_part);

    v_team := v_team || jsonb_build_object('AI_STAFF', jsonb_build_object(
        'tenant_helper', (SELECT jsonb_build_object(
                'answers', count(*) FILTER (WHERE message.kind = 'ANSWER'),
                'handovers', count(*) FILTER (WHERE message.kind = 'HANDOFF'))
            FROM app.tenant_helper_messages AS message
            WHERE message.property_id = p_property
              AND timezone(v_zone, message.occurred_at)::date = p_day),
        'front_desk_ai', (SELECT jsonb_build_object(
                'answers', count(*) FILTER (WHERE message.kind = 'ANSWER'),
                'handovers', count(*) FILTER (WHERE message.kind = 'HANDOFF'))
            FROM app.front_desk_ai_messages AS message
            WHERE message.property_id = p_property
              AND timezone(v_zone, message.occurred_at)::date = p_day),
        'bill_readings', (SELECT count(*) FROM app.accountant_ai_readings AS reading
            WHERE reading.property_id = p_property
              AND timezone(v_zone, reading.finished_at)::date = p_day),
        'handovers_waiting', (SELECT count(*) FROM app.telegram_contact_messages AS contact
            WHERE contact.property_id = p_property
              AND contact.received_at >= p_at - interval '7 days'
              AND (EXISTS (SELECT 1 FROM app.tenant_helper_handovers AS handover
                           WHERE handover.contact_message_id = contact.id)
                   OR EXISTS (SELECT 1 FROM app.front_desk_ai_handovers AS handover
                              WHERE handover.contact_message_id = contact.id))
              AND NOT EXISTS (SELECT 1 FROM app.telegram_contact_answers AS answer
                              WHERE answer.message_id = contact.id))));

    IF v_today >= v_reading_day THEN
        SELECT jsonb_build_object('reading_day', v_reading_day, 'missing', count(*))
        INTO v_part
        FROM app.utility_meters AS meter
        JOIN app.units AS unit ON unit.id = meter.unit_id
        WHERE unit.property_id = p_property AND meter.deactivated_date IS NULL
          AND meter.failure_date IS NULL AND meter.installed_date <= v_today
          AND NOT EXISTS (SELECT 1 FROM app.utility_readings AS reading
                          WHERE reading.meter_id = meter.id
                            AND reading.reading_date >= v_reading_day);
        v_team := v_team || jsonb_build_object('METERS', v_part);
    END IF;

    v_books := app.accountant_ai_books_count(p_property, v_today);
    IF v_books IS NOT NULL THEN
        v_team := v_team || jsonb_build_object('BOOKS', jsonb_build_object(
            'fix', v_books -> 'fix', 'check', v_books -> 'check'));
    END IF;

    -- The work that needs attention now, by the fixed rules and the Owner's numbers.
    -- Repairs still open: 1 day when urgent, 3 days when normal.
    SELECT v_items || coalesce(jsonb_agg(jsonb_build_object(
            'key', 'repair:' || open_repair.report_number, 'kind', 'REPAIR_OPEN',
            'area', 'REPAIRS', 'rank', CASE WHEN open_repair.urgent THEN 1 ELSE 4 END,
            'since', open_repair.created_at, 'number', open_repair.report_number,
            'unit', open_repair.unit_number, 'where', open_repair.place,
            'type', open_repair.problem_type, 'urgent', open_repair.urgent,
            'status', open_repair.status, 'days_open', open_repair.days_open,
            'technician', open_repair.technician)), '[]'::jsonb)
    INTO v_items
    FROM (
        SELECT report.report_number, report.created_at, report.status, report.technician,
            unit.unit_number, kind.name_en AS problem_type,
            CASE WHEN report.kind = 'UNIT' THEN 'Unit ' || unit.unit_number
                 ELSE concat_ws(' ', place.name_en, 'floor ' || report.floor_label) END AS place,
            (report.urgent OR report.always_urgent) AS urgent,
            v_today - timezone(v_zone, report.created_at)::date AS days_open
        FROM app.problem_reports AS report
        LEFT JOIN app.units AS unit ON unit.id = report.unit_id
        LEFT JOIN app.problem_places AS place ON place.id = report.problem_place_id
        LEFT JOIN app.problem_types AS kind ON kind.id = report.problem_type_id
        WHERE report.property_id = p_property AND report.status = ANY(v_open)
    ) AS open_repair
    WHERE open_repair.days_open >= CASE WHEN open_repair.urgent
        THEN (v_settings ->> 'repair_urgent_days')::integer
        ELSE (v_settings ->> 'repair_normal_days')::integer END;

    -- The same problem in one Unit 3 times in 30 days.
    SELECT v_items || coalesce(jsonb_agg(jsonb_build_object(
            'key', 'repeat:' || unit.unit_number || ':' || kind.code, 'kind', 'REPEAT_PROBLEM',
            'area', 'REPAIRS', 'rank', 5, 'since', repeated.first_at,
            'unit', unit.unit_number, 'type', kind.name_en, 'times', repeated.times,
            'days', (v_settings ->> 'repeat_problem_days')::integer,
            'numbers', repeated.numbers)), '[]'::jsonb)
    INTO v_items
    FROM (
        SELECT report.unit_id, report.problem_type_id, count(*) AS times,
            min(report.created_at) AS first_at,
            jsonb_agg(report.report_number ORDER BY report.created_at) AS numbers
        FROM app.problem_reports AS report
        WHERE report.property_id = p_property AND report.kind = 'UNIT'
          AND report.status NOT IN ('NOT_ACCEPTED', 'JOINED')
          AND report.created_at > p_at
              - make_interval(days => (v_settings ->> 'repeat_problem_days')::integer)
        GROUP BY report.unit_id, report.problem_type_id
        HAVING count(*) >= (v_settings ->> 'repeat_problem_count')::integer
    ) AS repeated
    JOIN app.units AS unit ON unit.id = repeated.unit_id
    JOIN app.problem_types AS kind ON kind.id = repeated.problem_type_id;

    -- A cleaning not done with the guest arriving today, or a past one with no answer.
    SELECT v_items || coalesce(jsonb_agg(jsonb_build_object(
            'key', 'cleaning:' || task.id, 'kind', 'CLEANING_NOT_DONE', 'area', 'CLEANING',
            'rank', 2, 'since', task.task_on, 'unit', unit.unit_number, 'task', task.kind,
            'day', task.task_on, 'guest_arrives_today', task.task_on = v_today,
            'assigned_to', coalesce(nullif(employee.name_en, ''), employee.name_km))), '[]'::jsonb)
    INTO v_items
    FROM app.housekeeping_tasks AS task
    JOIN app.units AS unit ON unit.id = task.unit_id
    LEFT JOIN app.employees AS employee ON employee.id = task.assigned_to
    WHERE task.property_id = p_property AND task.status = 'TO_DO'
      AND ((task.task_on = v_today AND EXISTS (
                SELECT 1 FROM app.short_stay_bookings AS booking
                WHERE booking.unit_id = task.unit_id AND booking.status = 'BOOKED'
                  AND booking.check_in_on = v_today))
           OR task.task_on BETWEEN v_today - 3 AND v_today - 1);

    -- A hand-over with no answer after 2 office hours (last 7 days).
    SELECT v_items || coalesce(jsonb_agg(jsonb_build_object(
            'key', 'handover:' || waiting.id, 'kind', 'HANDOVER_WAITING', 'area', 'AI_STAFF',
            'rank', 3, 'since', waiting.received_at, 'from', waiting.source,
            'reason', waiting.reason, 'who', waiting.sender_name,
            'office_hours_waited', waiting.minutes / 60)), '[]'::jsonb)
    INTO v_items
    FROM (
        SELECT contact.id, contact.received_at, contact.sender_name,
            CASE WHEN helper.contact_message_id IS NOT NULL THEN 'TENANT_HELPER'
                 ELSE 'FRONT_DESK_AI' END AS source,
            coalesce(helper.reason, desk.reason) AS reason,
            app.ai_manager_office_minutes(p_property, contact.received_at, p_at) AS minutes
        FROM app.telegram_contact_messages AS contact
        LEFT JOIN app.tenant_helper_handovers AS helper ON helper.contact_message_id = contact.id
        LEFT JOIN app.front_desk_ai_handovers AS desk ON desk.contact_message_id = contact.id
        WHERE contact.property_id = p_property
          AND contact.received_at >= p_at - interval '7 days'
          AND (helper.contact_message_id IS NOT NULL OR desk.contact_message_id IS NOT NULL)
          AND NOT EXISTS (SELECT 1 FROM app.telegram_contact_answers AS answer
                          WHERE answer.message_id = contact.id)
    ) AS waiting
    WHERE waiting.minutes >= 120;

    -- An expense request waiting 2 days.
    SELECT v_items || coalesce(jsonb_agg(jsonb_build_object(
            'key', 'expense:' || request.request_number, 'kind', 'EXPENSE_WAITING',
            'area', 'EXPENSES', 'rank', 7, 'since', request.created_at,
            'number', request.request_number,
            'amount_usd_cents', request.amount_cents,
            'days_waiting', v_today - timezone(v_zone, request.created_at)::date,
            'asked_by', account.display_name)), '[]'::jsonb)
    INTO v_items
    FROM app.gl_expense_requests AS request
    LEFT JOIN app.user_accounts AS account ON account.actor_id = request.requested_by
    WHERE request.property_id = p_property AND request.status = 'WAITING'
      AND request.created_at <= p_at
          - make_interval(days => (v_settings ->> 'expense_wait_days')::integer);

    -- Absent without leave (yesterday or today), and late 2 times in one week.
    WITH people AS (
        SELECT employee.id, coalesce(nullif(employee.name_en, ''), employee.name_km) AS name,
            title.name_en AS job
        FROM app.employees AS employee
        LEFT JOIN LATERAL app.hr_job_on(employee.id, v_today) AS job ON true
        LEFT JOIN app.job_titles AS title ON title.id = job.job_title_id
        WHERE employee.property_id = p_property
    ), days AS (
        SELECT people.*, series.on_day::date AS on_day, entry.status,
            entry.status = 'WORKED' AND times.starts_at IS NOT NULL
                AND entry.check_in_at > times.starts_at + make_interval(mins =>
                    app.hr_rule('ATT_LATE_MIN', series.on_day::date, 10)::integer) AS late
        FROM people
        CROSS JOIN generate_series(v_today - 6, v_today, interval '1 day') AS series (on_day)
        LEFT JOIN LATERAL app.hr_entry_on(people.id, series.on_day::date) AS entry ON true
        LEFT JOIN LATERAL app.hr_shift_on(people.id, series.on_day::date) AS plan ON true
        LEFT JOIN LATERAL app.hr_shift_times(coalesce(entry.shift_code, plan.shift_code),
            series.on_day::date) AS times ON true
        WHERE app.hr_works_on(people.id, series.on_day::date)
    )
    SELECT v_items
        || coalesce((SELECT jsonb_agg(jsonb_build_object(
                'key', 'absent:' || days.id || ':' || days.on_day, 'kind', 'ABSENT',
                'area', 'ATTENDANCE', 'rank', 6, 'since', days.on_day, 'name', days.name,
                'job', days.job, 'day', days.on_day))
            FROM days WHERE days.status = 'ABSENT' AND days.on_day >= v_today - 1), '[]'::jsonb)
        || coalesce((SELECT jsonb_agg(jsonb_build_object(
                'key', 'late:' || late.id || ':' || v_today, 'kind', 'LATE_OFTEN',
                'area', 'ATTENDANCE', 'rank', 10, 'since', late.first_day, 'name', late.name,
                'job', late.job, 'times', late.times, 'days', 7))
            FROM (SELECT days.id, days.name, days.job, count(*) AS times,
                         min(days.on_day) AS first_day
                  FROM days WHERE days.late GROUP BY days.id, days.name, days.job
                  HAVING count(*) >= (v_settings ->> 'late_count_per_week')::integer) AS late),
            '[]'::jsonb)
    INTO v_items;

    -- A daily check not sent by the day review time (18:00 by default).
    IF v_local >= (v_settings ->> 'day_review_time')::time THEN
        v_now_staff := CASE WHEN p_day = v_today THEN v_staff
            ELSE app.ai_manager_tool_staff_day(p_actor, p_property, p_allowed, v_today) END;
        SELECT v_items || coalesce(jsonb_agg(jsonb_build_object(
                'key', 'checks:' || (checks.value ->> 'kind') || ':' || v_today,
                'kind', 'CHECKLIST_NOT_SENT', 'area', 'CHECKS', 'rank', 8, 'since', v_today,
                'check', checks.value ->> 'kind', 'people', checks.value -> 'not_sent')),
            '[]'::jsonb)
        INTO v_items
        FROM jsonb_array_elements(v_now_staff -> 'daily_checks') AS checks
        WHERE jsonb_array_length(checks.value -> 'not_sent') > 0;
    END IF;

    -- Meter readings missing 1 day after the reading day.
    IF v_today >= v_reading_day + (v_settings ->> 'meter_late_days')::integer
        AND coalesce((v_team #>> '{METERS,missing}')::integer, 0) > 0 THEN
        v_items := v_items || jsonb_build_array(jsonb_build_object(
            'key', 'meters:' || v_reading_day, 'kind', 'METER_MISSING', 'area', 'METERS',
            'rank', 9, 'since', v_reading_day, 'reading_day', v_reading_day,
            'missing', (v_team #>> '{METERS,missing}')::integer));
    END IF;

    -- The night's Books check found something to fix or to check.
    IF coalesce((v_books ->> 'fix')::integer, 0) + coalesce((v_books ->> 'check')::integer, 0) > 0
    THEN
        v_items := v_items || jsonb_build_array(jsonb_build_object(
            'key', 'books:' || v_today, 'kind', 'BOOKS_CHECK', 'area', 'BOOKS', 'rank', 11,
            'since', v_today, 'fix', (v_books ->> 'fix')::integer,
            'check', (v_books ->> 'check')::integer));
    END IF;

    RETURN jsonb_build_object(
        'today', v_today,
        'day', p_day,
        'as_of', p_at,
        'team', v_team,
        'items', coalesce((SELECT jsonb_agg(item.value
                ORDER BY (item.value ->> 'rank')::integer, item.value ->> 'since',
                    item.value ->> 'key')
            FROM jsonb_array_elements(v_items) AS item), '[]'::jsonb));
END $$;
COMMENT ON FUNCTION app.ai_manager_review_facts(uuid, uuid, uuid[], timestamptz, date) IS
    'AI Manager upgrade (DL-289): the team''s work of one day by area and the work needing attention now by the fixed rules; read-only';

CREATE FUNCTION app.ai_manager_task_candidates(
    p_actor uuid, p_property uuid, p_allowed uuid[], p_day date)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
    v_zone text := app.report_actor_property(p_actor, p_property, p_allowed);
    v_found jsonb;
BEGIN
    IF p_day IS NULL OR p_day < timezone(v_zone, statement_timestamp())::date - 1
        OR p_day > timezone(v_zone, statement_timestamp())::date + 7 THEN
        RAISE EXCEPTION 'The day must be within the next 7 days' USING ERRCODE = '22023',
            HINT = 'OUT_OF_RANGE';
    END IF;
    SELECT coalesce(jsonb_agg(jsonb_build_object(
            'employee_id', person.id, 'name', person.name, 'job_code', person.job_code,
            'job', person.job, 'job_km', person.job_km, 'roles', to_jsonb(person.roles))
        ORDER BY person.sort_order NULLS LAST, person.name), '[]'::jsonb)
    INTO v_found
    FROM (
        SELECT employee.id, coalesce(nullif(employee.name_en, ''), employee.name_km) AS name,
            title.code AS job_code, title.name_en AS job, title.name_km AS job_km,
            title.sort_order, linked.roles
        FROM app.employees AS employee
        LEFT JOIN LATERAL app.hr_job_on(employee.id, p_day) AS job ON true
        LEFT JOIN app.job_titles AS title ON title.id = job.job_title_id
        LEFT JOIN LATERAL app.hr_shift_on(employee.id, p_day) AS plan ON true
        LEFT JOIN LATERAL app.hr_entry_on(employee.id, p_day) AS entry ON true
        CROSS JOIN LATERAL (
            SELECT array_agg(DISTINCT link.report_role ORDER BY link.report_role) AS roles
            FROM app.employee_telegram_links AS link
            WHERE link.employee_id = employee.id AND app.hr_link_live(link.id, p_day)
        ) AS linked
        WHERE employee.property_id = p_property AND app.hr_works_on(employee.id, p_day)
          AND linked.roles IS NOT NULL
          AND NOT coalesce(plan.is_day_off, false)
          AND coalesce(entry.status, 'WORKED') = 'WORKED'
    ) AS person;
    RETURN v_found;
END $$;
COMMENT ON FUNCTION app.ai_manager_task_candidates(uuid, uuid, uuid[], date) IS
    'AI Manager upgrade (DL-289): the employees who could do a task on a day: linked to the Staff bot, working, not on leave, absent or a day off; read-only';

CREATE OR REPLACE FUNCTION app.ai_manager_undelivered(p_property_id uuid, p_since timestamptz)
RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
    SELECT coalesce(jsonb_agg(jsonb_build_object(
            'id', waiting.id, 'occurred_at', waiting.occurred_at, 'kind', waiting.kind,
            'reply_to', waiting.reply_to, 'body', waiting.body,
            'chat_role', waiting.chat_role, 'telegram_user_id', waiting.telegram_user_id)
        ORDER BY waiting.occurred_at, waiting.id), '[]'::jsonb)
    FROM (
        SELECT message.* FROM app.ai_manager_messages AS message
        WHERE message.property_id = p_property_id
          AND message.kind IN ('ANSWER', 'LIMIT', 'NOTICE', 'MORNING_REPORT', 'WARNING', 'HELLO',
              'DAY_REVIEW')
          AND message.occurred_at >= p_since
          AND NOT EXISTS (SELECT 1 FROM app.ai_manager_deliveries AS delivery
                          WHERE delivery.message_id = message.id AND delivery.outcome = 'SENT')
          AND (SELECT count(*) FROM app.ai_manager_deliveries AS delivery
               WHERE delivery.message_id = message.id AND delivery.outcome = 'FAILED') < 5
        ORDER BY message.occurred_at, message.id
        LIMIT 20
    ) AS waiting
$$;
"""


def upgrade() -> None:
    op.execute(SQL)
    for signature in APP_FUNCTIONS:
        op.execute(f"REVOKE ALL ON FUNCTION {signature} FROM PUBLIC")
        op.execute(f"GRANT EXECUTE ON FUNCTION {signature} TO prm_runtime")


def downgrade() -> None:
    raise RuntimeError("AI Manager upgrade migration 20270918_474 is forward-only")
