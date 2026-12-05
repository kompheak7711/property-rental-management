# ruff: noqa: E501
"""HR design (DL-355, DL-358, owner 04/12/2026): one read-only answer for the HR overview page.

The owner approved the HR overview as the first page of Human resources (Idea 14:15, PRD and
users 14:20, picture 14:44, tech plan 16:33). ``app.hr_overview`` reads; it never changes
anything. It sends only the cards and lines the person may see, and leaves the others out:

- ``needs``: the waiting work whose next step is this person's. New staff from Telegram
  (``hr.employees.manage``), salary loans to approve (``hr.loans.approve``), approved loans to
  pay out (``hr.loans.prepare``), overtime to approve (``hr.overtime.approve``), scans to check
  and missing check-outs in the last 7 days (``hr.attendance.manage``), and each payroll whose
  next step is to send it (``hr.payroll.prepare``), approve it (``hr.payroll.approve``) or pay
  it (``hr.payroll.pay``).
- ``today_sheet`` (``hr.attendance.read``): each person working today with a state: IN, LATE,
  NOT_IN (the shift started, no check-in), LATER (the shift has not started), LEAVE, ABSENT or
  DAY_OFF. The same day answer as the Attendance page (``app.hr_day_json``).
- ``pay`` (``hr.salaries.read``): the next pay day (the PAY_DAY rule, day 5; a short month pays
  on its last day), the payroll of the month it pays, and the open salary loans with what is
  still owed.
- ``coming_up`` (``hr.employees.read``): the next 30 days: start days, last days, files that
  expire, fixed-term contracts that end, probation that ends, work anniversaries and birthdays.
  DL-358: a birthday is sent as this year's date only, never the year of birth. An ID card's
  end date is sent only to people who may see the ID details (``hr.salaries.read``), as on the
  employee page.

The page needs at least one of ``hr.employees.read``, ``hr.attendance.read`` and
``hr.salaries.read``. Technical choices by Claude under the owner's 2026-10-23 22:30 rule.
Additive, forward-only.
"""

from collections.abc import Sequence

from alembic import op

revision: str = "20271006_493"
down_revision: str | Sequence[str] | None = "20271011_496"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

FUNCTIONS = r"""
    -- Waiting salary loans in one state, the first three people by name.
    CREATE FUNCTION app.hr_overview_loans(p_property uuid, p_state text, p_kind text)
    RETURNS jsonb LANGUAGE sql STABLE SET search_path = pg_catalog AS $$
        WITH found AS (
            SELECT loan.amount_usd_cents, employee.name_en, employee.name_km,
                row_number() OVER (ORDER BY loan.created_at, loan.loan_number) AS n
            FROM app.salary_loans AS loan
            JOIN app.employees AS employee ON employee.id = loan.employee_id
            WHERE loan.property_id = p_property AND app.hr_loan_state(loan.id) = p_state)
        SELECT jsonb_build_object('kind', p_kind, 'count', count(*),
            'amount_usd_cents', coalesce(sum(found.amount_usd_cents), 0),
            'people', coalesce(jsonb_agg(jsonb_build_object('name_en', found.name_en,
                    'name_km', found.name_km, 'amount_usd_cents', found.amount_usd_cents)
                ORDER BY found.n) FILTER (WHERE found.n <= 3), '[]'::jsonb))
        FROM found
    $$;
    REVOKE ALL ON FUNCTION app.hr_overview_loans(uuid, text, text) FROM PUBLIC;

    -- The next 30 days for the people who work here or start soon.
    CREATE FUNCTION app.hr_overview_coming_up(p_property uuid, p_today date, p_id_cards boolean)
    RETURNS jsonb LANGUAGE sql STABLE SET search_path = pg_catalog AS $$
        WITH staff AS (
            SELECT employee.id, employee.employee_code, employee.name_en, employee.name_km,
                app.hr_hired_on(employee.id) AS hired_on, app.hr_left_on(employee.id) AS left_on
            FROM app.employees AS employee WHERE employee.property_id = p_property
        ), live AS (
            SELECT staff.* FROM staff
            WHERE staff.hired_on IS NOT NULL AND staff.hired_on <= p_today + 30
              AND (staff.left_on IS NULL OR staff.left_on >= p_today)
        ), items AS (
            SELECT live.id, live.hired_on AS day, 'START' AS kind, NULL::integer AS years,
                NULL::text AS title, NULL::text AS document_kind
            FROM live WHERE live.hired_on >= p_today
            UNION ALL
            SELECT live.id, live.left_on, 'LAST_DAY', NULL, NULL, NULL
            FROM live WHERE live.left_on <= p_today + 30
            UNION ALL
            SELECT live.id, occurs.day, 'ANNIVERSARY', occurs.years, NULL, NULL
            FROM live
            CROSS JOIN LATERAL (SELECT step.years,
                    (live.hired_on + make_interval(years => step.years))::date AS day
                FROM (VALUES (date_part('year', p_today)::integer
                        - date_part('year', live.hired_on)::integer),
                    (date_part('year', p_today)::integer
                        - date_part('year', live.hired_on)::integer + 1)) AS step (years)
                ) AS occurs
            WHERE occurs.years >= 1 AND occurs.day BETWEEN p_today AND p_today + 30
            UNION ALL
            -- DL-358: this year's date only; the year of birth never leaves the database.
            SELECT live.id, occurs.day, 'BIRTHDAY', NULL, NULL, NULL
            FROM live
            CROSS JOIN LATERAL (SELECT record.date_of_birth
                FROM app.employee_identity_records AS record
                WHERE record.employee_id = live.id
                ORDER BY record.created_at DESC LIMIT 1) AS birth
            CROSS JOIN LATERAL (SELECT
                    (birth.date_of_birth + make_interval(years => step.years))::date AS day
                FROM (VALUES (date_part('year', p_today)::integer
                        - date_part('year', birth.date_of_birth)::integer),
                    (date_part('year', p_today)::integer
                        - date_part('year', birth.date_of_birth)::integer + 1)) AS step (years)
                ) AS occurs
            WHERE birth.date_of_birth IS NOT NULL AND occurs.day BETWEEN p_today AND p_today + 30
            UNION ALL
            SELECT live.id, (contract.value ->> 'ends_on')::date, 'CONTRACT_ENDS', NULL, NULL, NULL
            FROM live CROSS JOIN LATERAL (SELECT app.hr_contract_json(live.id) AS value) AS contract
            WHERE (contract.value ->> 'ends_on')::date BETWEEN p_today AND p_today + 30
            UNION ALL
            SELECT live.id, (contract.value ->> 'probation_ends_on')::date, 'PROBATION_ENDS',
                NULL, NULL, NULL
            FROM live CROSS JOIN LATERAL (SELECT app.hr_contract_json(live.id) AS value) AS contract
            WHERE (contract.value ->> 'probation_ends_on')::date BETWEEN p_today AND p_today + 30
            UNION ALL
            SELECT live.id, document.expires_on, 'FILE_EXPIRES', NULL, document.title,
                document.document_kind
            FROM live
            JOIN app.employee_documents AS document ON document.employee_id = live.id
            WHERE document.expires_on BETWEEN p_today AND p_today + 30
              AND (p_id_cards OR document.document_kind <> 'ID_CARD')
              AND NOT EXISTS (SELECT 1 FROM app.employee_document_removals AS removal
                  WHERE removal.employee_document_id = document.id)
        )
        SELECT coalesce(jsonb_agg(jsonb_strip_nulls(jsonb_build_object(
                'day', items.day, 'kind', items.kind, 'employee_id', live.id,
                'employee_code', live.employee_code, 'name_en', live.name_en,
                'name_km', live.name_km, 'years', items.years, 'title', items.title,
                'document_kind', items.document_kind,
                'job_en', CASE WHEN items.kind IN ('START', 'LAST_DAY') THEN title.name_en END,
                'job_km', CASE WHEN items.kind IN ('START', 'LAST_DAY') THEN title.name_km END))
            ORDER BY items.day, live.employee_code, items.kind), '[]'::jsonb)
        FROM items
        JOIN live ON live.id = items.id
        LEFT JOIN LATERAL app.hr_job_on(live.id, items.day) AS job ON true
        LEFT JOIN app.job_titles AS title ON title.id = job.job_title_id
    $$;
    REVOKE ALL ON FUNCTION app.hr_overview_coming_up(uuid, date, boolean) FROM PUBLIC;

    CREATE FUNCTION app.hr_overview(p_property uuid, p_actor uuid) RETURNS jsonb
    LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog SET jit = off AS $$
        DECLARE
            v_people boolean := app.hr_can(p_actor, p_property, 'hr.employees.read');
            v_attendance boolean := app.hr_can(p_actor, p_property, 'hr.attendance.read');
            v_salaries boolean := app.hr_can(p_actor, p_property, 'hr.salaries.read');
            -- Refuses someone with none of the three rights (42501), as the other HR reads do.
            v_today date := app.require_product_right(p_actor, CASE
                WHEN v_people THEN 'hr.employees.read'
                WHEN v_attendance THEN 'hr.attendance.read'
                ELSE 'hr.salaries.read' END, p_property);
            v_now timestamptz := statement_timestamp();
            v_needs jsonb := '[]'::jsonb;
            v_line jsonb;
            v_week jsonb;
            v_answer jsonb;
            v_pay_day integer;
            v_next date;
            v_month date;
            v_run uuid;
            v_payroll jsonb;
        BEGIN
            IF app.hr_can(p_actor, p_property, 'hr.employees.manage') THEN
                SELECT jsonb_build_object('kind', 'STAFF_REQUEST', 'count', count(*),
                    'given_name', (array_agg(request.given_name
                        ORDER BY request.received_at DESC))[1],
                    'at', max(request.received_at))
                INTO v_line
                FROM app.telegram_staff_requests AS request
                WHERE request.property_id = p_property AND NOT EXISTS (
                    SELECT 1 FROM app.telegram_staff_request_decisions AS decision
                    WHERE decision.request_id = request.id);
                IF (v_line ->> 'count')::integer > 0 THEN
                    v_needs := v_needs || jsonb_build_array(v_line);
                END IF;
            END IF;
            IF app.hr_can(p_actor, p_property, 'hr.loans.approve') THEN
                v_line := app.hr_overview_loans(p_property, 'WAITING', 'LOAN_APPROVE');
                IF (v_line ->> 'count')::integer > 0 THEN
                    v_needs := v_needs || jsonb_build_array(v_line);
                END IF;
            END IF;
            IF app.hr_can(p_actor, p_property, 'hr.loans.prepare') THEN
                v_line := app.hr_overview_loans(p_property, 'APPROVED', 'LOAN_PAY_OUT');
                IF (v_line ->> 'count')::integer > 0 THEN
                    v_needs := v_needs || jsonb_build_array(v_line);
                END IF;
            END IF;
            IF app.hr_can(p_actor, p_property, 'hr.overtime.approve') THEN
                WITH waiting AS (
                    SELECT request.work_date, request.starts_at, request.ends_at,
                        employee.name_en, employee.name_km,
                        row_number() OVER (ORDER BY request.starts_at, request.overtime_number) AS n
                    FROM app.overtime_requests AS request
                    JOIN app.employees AS employee ON employee.id = request.employee_id
                    WHERE request.property_id = p_property AND NOT EXISTS (
                        SELECT 1 FROM app.overtime_decisions AS decision
                        WHERE decision.overtime_request_id = request.id))
                SELECT jsonb_build_object('kind', 'OVERTIME', 'count', count(*),
                    'first', (jsonb_agg(jsonb_build_object('name_en', waiting.name_en,
                        'name_km', waiting.name_km, 'work_date', waiting.work_date,
                        'starts_at', waiting.starts_at, 'ends_at', waiting.ends_at))
                        FILTER (WHERE waiting.n = 1)) -> 0)
                INTO v_line FROM waiting;
                IF (v_line ->> 'count')::integer > 0 THEN
                    v_needs := v_needs || jsonb_build_array(v_line);
                END IF;
            END IF;
            IF v_attendance THEN
                -- The last 7 days, read as the Attendance page reads them.
                SELECT coalesce(jsonb_agg(jsonb_build_object('day', days.day,
                        'person', app.hr_day_json(employee.id, days.day, v_now))
                        ORDER BY days.day, employee.employee_code), '[]'::jsonb)
                INTO v_week
                FROM (SELECT v_today - back AS day FROM generate_series(0, 6) AS back) AS days
                CROSS JOIN app.employees AS employee
                WHERE employee.property_id = p_property AND app.hr_works_on(employee.id, days.day);
            END IF;
            IF app.hr_can(p_actor, p_property, 'hr.attendance.manage') THEN
                WITH scans AS (
                    SELECT (sheet.value ->> 'day')::date AS day, sheet.value -> 'person' AS person,
                        row_number() OVER (ORDER BY (sheet.value ->> 'day')::date DESC,
                            scan.value ->> 'scanned_at' DESC) AS n
                    FROM jsonb_array_elements(v_week) AS sheet (value)
                    CROSS JOIN LATERAL jsonb_array_elements(sheet.value -> 'person' -> 'scans')
                        AS scan (value)
                    WHERE (scan.value ->> 'needs_check')::boolean)
                SELECT jsonb_build_object('kind', 'SCAN_CHECK', 'count', count(*),
                    'first', (jsonb_agg(jsonb_build_object('day', scans.day,
                        'name_en', scans.person ->> 'name_en',
                        'name_km', scans.person ->> 'name_km'))
                        FILTER (WHERE scans.n = 1)) -> 0)
                INTO v_line FROM scans;
                IF (v_line ->> 'count')::integer > 0 THEN
                    v_needs := v_needs || jsonb_build_array(v_line);
                END IF;
                WITH unclosed AS (
                    SELECT (sheet.value ->> 'day')::date AS day, sheet.value -> 'person' AS person,
                        row_number() OVER (ORDER BY (sheet.value ->> 'day')::date DESC,
                            sheet.value -> 'person' ->> 'employee_code') AS n
                    FROM jsonb_array_elements(v_week) AS sheet (value)
                    WHERE (sheet.value -> 'person' ->> 'no_check_out')::boolean)
                SELECT jsonb_build_object('kind', 'NO_CHECK_OUT', 'count', count(*),
                    'first', (jsonb_agg(jsonb_build_object('day', unclosed.day,
                        'name_en', unclosed.person ->> 'name_en',
                        'name_km', unclosed.person ->> 'name_km'))
                        FILTER (WHERE unclosed.n = 1)) -> 0)
                INTO v_line FROM unclosed;
                IF (v_line ->> 'count')::integer > 0 THEN
                    v_needs := v_needs || jsonb_build_array(v_line);
                END IF;
            END IF;
            -- Each payroll whose next step is this person's: send, approve or pay.
            SELECT v_needs || coalesce(jsonb_agg(jsonb_build_object('kind', 'PAYROLL',
                    'count', 1, 'step', pending.step, 'state', pending.state, 'run_id', run.id,
                    'run_number', run.run_number, 'salary_month', run.salary_month,
                    'run_kind', run.run_kind, 'pay_date', run.pay_date,
                    'last_by', account.display_name, 'last_at', event.created_at,
                    'people', slips.people, 'paid', slips.paid)
                    ORDER BY run.salary_month DESC, run.created_at DESC), '[]'::jsonb)
            INTO v_needs
            FROM app.payroll_runs AS run
            CROSS JOIN LATERAL (SELECT state.state, CASE
                    WHEN state.state IN ('LIST_MADE', 'SENT_BACK') THEN 'SEND'
                    WHEN state.state = 'SENT_FOR_APPROVAL' THEN 'APPROVE'
                    WHEN state.state = 'APPROVED' THEN 'PAY' END AS step
                FROM (SELECT app.hr_payroll_state(run.id) AS state) AS state) AS pending
            CROSS JOIN LATERAL (SELECT count(*) AS people, count(*) FILTER (WHERE EXISTS (
                    SELECT 1 FROM app.salary_payments AS payment
                    WHERE payment.payslip_id = slip.id AND NOT EXISTS (
                        SELECT 1 FROM app.salary_payment_reversals AS undo
                        WHERE undo.salary_payment_id = payment.id))) AS paid
                FROM app.payslips AS slip WHERE slip.payroll_run_id = run.id) AS slips
            LEFT JOIN LATERAL (SELECT last.created_at, last.created_by
                FROM app.payroll_run_events AS last WHERE last.payroll_run_id = run.id
                ORDER BY last.step_no DESC LIMIT 1) AS event ON true
            LEFT JOIN app.user_accounts AS account ON account.actor_id = event.created_by
            WHERE run.property_id = p_property AND (
                (pending.step = 'SEND' AND app.hr_can(p_actor, p_property, 'hr.payroll.prepare'))
                OR (pending.step = 'APPROVE'
                    AND app.hr_can(p_actor, p_property, 'hr.payroll.approve'))
                OR (pending.step = 'PAY' AND slips.paid < slips.people
                    AND app.hr_can(p_actor, p_property, 'hr.payroll.pay')));

            v_answer := jsonb_build_object('today', v_today, 'needs', v_needs,
                'can_add_employee', app.hr_can(p_actor, p_property, 'hr.employees.manage'));
            IF v_attendance THEN
                v_answer := v_answer || jsonb_build_object('today_sheet', (
                    SELECT coalesce(jsonb_agg(jsonb_build_object(
                            'employee_id', person ->> 'employee_id',
                            'employee_code', person ->> 'employee_code',
                            'name_en', person ->> 'name_en', 'name_km', person ->> 'name_km',
                            'job_en', person ->> 'job_en', 'job_km', person ->> 'job_km',
                            'shift_code', person ->> 'shift_code',
                            'starts_at', to_char(shift.starts_at, 'HH24:MI'),
                            'late_minutes', (person ->> 'late_minutes')::integer,
                            'state', CASE
                                WHEN person ->> 'status' = 'DAY_OFF' OR (person ->> 'status' IS NULL
                                    AND coalesce((person ->> 'day_off')::boolean, false))
                                    THEN 'DAY_OFF'
                                WHEN person ->> 'status' LIKE 'LEAVE%' THEN 'LEAVE'
                                WHEN person ->> 'status' = 'ABSENT' THEN 'ABSENT'
                                WHEN person ->> 'status' = 'WORKED'
                                    AND person ->> 'late_minutes' IS NOT NULL THEN 'LATE'
                                WHEN person ->> 'status' = 'WORKED' THEN 'IN'
                                WHEN times.starts_at <= v_now THEN 'NOT_IN'
                                ELSE 'LATER' END)
                            ORDER BY person ->> 'employee_code'), '[]'::jsonb)
                    FROM (SELECT sheet.value -> 'person' AS person
                        FROM jsonb_array_elements(v_week) AS sheet (value)
                        WHERE (sheet.value ->> 'day')::date = v_today) AS today
                    LEFT JOIN app.work_shifts AS shift ON shift.code = person ->> 'shift_code'
                    LEFT JOIN LATERAL app.hr_shift_times(person ->> 'shift_code', v_today) AS times
                        ON true));
            END IF;
            IF v_salaries THEN
                -- The next pay day on or after today; a short month pays on its last day.
                v_pay_day := coalesce(app.business_rule_value('PAY_DAY', v_today), 5)::integer;
                v_month := date_trunc('month', v_today)::date;
                v_next := least(v_month + (v_pay_day - 1),
                    (v_month + interval '1 month' - interval '1 day')::date);
                IF v_next < v_today THEN
                    v_month := (v_month + interval '1 month')::date;
                    v_next := least(v_month + (v_pay_day - 1),
                        (v_month + interval '1 month' - interval '1 day')::date);
                END IF;
                -- That pay day pays the month before it.
                v_month := (date_trunc('month', v_next) - interval '1 month')::date;
                SELECT run.id INTO v_run FROM app.payroll_runs AS run
                WHERE run.property_id = p_property AND run.salary_month = v_month
                  AND run.run_kind = 'REGULAR'
                ORDER BY run.created_at DESC LIMIT 1;
                IF v_run IS NOT NULL THEN
                    v_payroll := app.hr_payroll_json(v_run);
                    v_payroll := (v_payroll - 'people') || jsonb_build_object(
                        'people', jsonb_array_length(v_payroll -> 'people'),
                        'paid', (SELECT count(*) FROM jsonb_array_elements(v_payroll -> 'people')
                            AS one (value)
                            WHERE jsonb_typeof(one.value -> 'payslip' -> 'payment') = 'object'));
                END IF;
                v_answer := v_answer || jsonb_build_object('pay', jsonb_build_object(
                    'pay_day', v_next, 'salary_month', v_month, 'payroll', v_payroll,
                    'open_loans', (SELECT count(*) FROM app.salary_loans AS loan
                        WHERE loan.property_id = p_property
                          AND app.hr_loan_state(loan.id) = 'PAID_OUT'),
                    'owed_usd_cents', (SELECT coalesce(sum(loan.amount_usd_cents
                            - app.hr_loan_repaid(loan.id)), 0)
                        FROM app.salary_loans AS loan
                        WHERE loan.property_id = p_property
                          AND app.hr_loan_state(loan.id) = 'PAID_OUT')));
            END IF;
            IF v_people THEN
                v_answer := v_answer || jsonb_build_object('coming_up',
                    app.hr_overview_coming_up(p_property, v_today, v_salaries));
            END IF;
            RETURN v_answer;
        END $$;
    REVOKE ALL ON FUNCTION app.hr_overview(uuid, uuid) FROM PUBLIC;
    GRANT EXECUTE ON FUNCTION app.hr_overview(uuid, uuid) TO prm_runtime;
"""


def upgrade() -> None:
    op.execute(FUNCTIONS)


def downgrade() -> None:
    raise RuntimeError("HR overview migration is forward-only")
