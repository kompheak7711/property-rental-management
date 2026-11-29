# ruff: noqa: E501
"""AI Manager upgrade step 6: the AI office page and New task (DL-291).

Owner (AI staff thread, AI Manager upgrade phases 1 to 5 agreed 28 and 29 Nov 2026, "The AI
office page", flow 5 and phase 5 answer 2): a new first item under AI staff, for the Owner and
the Manager (right "AI office"). It shows one day at a time, today by default: one card per AI
staff (what it did that day and its cost this month against its limit), the suggestions with what
happened and who decided, the staff tasks, the questions to employees with their answers (or
"no answer"), and the FAQ suggestions. Each line opens the record it is about. Only the buttons
that also exist in the bot change anything: Give task and Not now (right "Give tasks"), Add to FAQ
and No (right `telegram.faq`). New task (flow 5): the Owner or the Manager gives a task
themselves: the title, the details, an employee linked to the Staff bot and not on leave that
day, the due day and, if they like, the Unit or the Problem report it is about. The employee gets
it in the Staff bot exactly as a task from a card, with no "AI suggested" mark, and the history
names the person who gave it.

1. `app.staff_tasks` gets `details` (the words written on New task, sent as written) and
   `request_id` (one task for one tap of Give task, also when the tap is sent twice).
2. Internal `app.staff_task_send(...)` makes and sends a task (the body of step 3's
   `app.staff_task_create`, which now calls it); a task with details goes with the new Staff bot
   text `staff.work_new_details`.
3. `app.give_staff_task(...)` (needs "Give tasks"): New task. The same request again gives the
   same task.
4. `app.ai_office_task_choices(...)` (needs "Give tasks"): for a due day (no day: today), the
   employees who can take a task (step 2's `app.ai_manager_task_candidates`), the Units, and
   the open Problem reports when the reader may read repairs.
5. `app.ai_office_day(...)` (needs "AI office"), read-only: the page for one day (no day:
   today). The caller gives the review areas the reader's rights open (the AREA_RIGHTS of the
   reviews): a suggestion or a question outside them is left out, the Front desk hand-overs need
   AI_STAFF and the Books check line needs BOOKS. The FAQ suggestions need `telegram.faq`. An AI
   staff's cost and limit show only to a reader who may open that AI staff's history (Claude's
   choice: the same right that already shows the cost of each message).

Decisions from the page use step 3's `app.ai_manager_change_card` and `app.ai_manager_decide`
and step 5's `app.ai_manager_faq_decide` with the chat OFFICE; the office job then edits the
cards in Telegram to show who decided, as for a tap in the other chat.

Technical shape by Claude under the owner's 2026-10-23 22:30 rule. Additive, forward-only.
"""

from collections.abc import Sequence

from alembic import op
from sqlalchemy import text

revision: str = "20270926_478"
down_revision: str | None = "20270924_477"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

GIVE = "app.give_staff_task(uuid,uuid,uuid,uuid,date,uuid,uuid,text,text)"
CHOICES = "app.ai_office_task_choices(uuid,uuid,date,text[])"
DAY = "app.ai_office_day(uuid,uuid,date,text[])"
APP_FUNCTIONS = (GIVE, CHOICES, DAY)
INTERNAL_FUNCTIONS = (
    "app.ai_office_holds(uuid,uuid,text)",
    "app.staff_task_send(uuid,text,text,text,uuid,text,text,uuid,date,uuid,text,uuid,date,uuid)",
)

SCHEMA = r"""
ALTER TABLE app.staff_tasks
    ADD COLUMN details text CHECK (details IS NULL OR char_length(btrim(details)) BETWEEN 1 AND 1000),
    ADD COLUMN request_id uuid UNIQUE;
COMMENT ON COLUMN app.staff_tasks.details IS
    'AI Manager upgrade (DL-291): the details written on New task (AI office page), sent to the employee as written';
COMMENT ON COLUMN app.staff_tasks.request_id IS
    'AI Manager upgrade (DL-291): the request of New task; the same request again gives the same task';
"""

FUNCTIONS = r"""
-- Internal: the person holds the right at the Property.
CREATE FUNCTION app.ai_office_holds(p_actor uuid, p_property uuid, p_capability text)
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
    SELECT p_actor IS NOT NULL AND EXISTS (
        SELECT 1 FROM app.actor_capability_grants(p_actor) AS held
        WHERE held.capability_id = p_capability AND held.property_id = p_property)
$$;

-- Internal: make a task and send it in the Staff bot (from a suggestion, or New task).
CREATE FUNCTION app.staff_task_send(p_property uuid, p_title_km text, p_title_en text,
    p_details text, p_unit uuid, p_item_key text, p_where text, p_employee uuid, p_due_on date,
    p_suggestion uuid, p_role text, p_actor uuid, p_today date, p_request uuid)
RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
    v_chat bigint;
    v_number integer;
    v_task uuid;
    v_outbox uuid;
    v_where text;
    v_details text := nullif(btrim(coalesce(p_details, '')), '');
    v_fields jsonb;
BEGIN
    IF p_due_on IS NULL OR p_due_on < p_today OR p_due_on > p_today + 7 THEN
        RAISE EXCEPTION 'The due day must be within the next 7 days' USING ERRCODE = '22023',
            HINT = 'OUT_OF_RANGE';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM app.employees AS employee
                   WHERE employee.id = p_employee AND employee.property_id = p_property) THEN
        RAISE EXCEPTION 'The employee is not at this Property' USING ERRCODE = '22023',
            HINT = 'NOT_FOUND';
    END IF;
    v_chat := app.staff_task_chat(p_employee, p_today);
    IF v_chat IS NULL THEN
        RAISE EXCEPTION 'The employee is not linked to the Staff bot' USING ERRCODE = '22023',
            HINT = 'NOT_LINKED';
    END IF;
    PERFORM pg_advisory_xact_lock(hashtextextended('staff_tasks:' || p_property::text, 0));
    SELECT coalesce(max(task.task_number), 0) + 1 INTO v_number
    FROM app.staff_tasks AS task WHERE task.property_id = p_property;
    INSERT INTO app.staff_tasks (property_id, task_number, title_km, title_en, unit_id, item_key,
        employee_id, due_on, suggestion_id, given_by, given_role, details, request_id)
    VALUES (p_property, v_number, btrim(p_title_km), btrim(p_title_en), p_unit, p_item_key,
        p_employee, p_due_on, p_suggestion, p_actor, p_role, v_details, p_request)
    RETURNING id INTO v_task;
    SELECT unit.unit_number INTO v_where FROM app.units AS unit WHERE unit.id = p_unit;
    v_fields := jsonb_build_object('number', 'T-' || lpad(v_number::text, 4, '0'),
        'title', btrim(p_title_km), 'where', coalesce(v_where, p_where, '-'),
        'due', to_char(p_due_on, 'DD/MM/YYYY'));
    SELECT once.o_id INTO v_outbox
    FROM app.telegram_queue_once(p_property, 'STAFF', v_chat,
        CASE WHEN v_details IS NULL THEN 'staff.work_new' ELSE 'staff.work_new_details' END,
        'km', CASE WHEN v_details IS NULL THEN v_fields
                   ELSE v_fields || jsonb_build_object('details', v_details) END,
        app.staff_task_buttons(v_task), NULL, 'task:' || v_task, p_actor) AS once;
    INSERT INTO app.staff_task_events (task_id, event, employee_id, outbox_id, recorded_by)
    VALUES (v_task, 'SENT', p_employee, v_outbox, p_actor);
    PERFORM app.product_audit(p_property, p_actor, p_today, 'staff_task.given', 'staff_task',
        v_task, 'Task given to an employee in the Staff bot', 'staff_tasks.give', NULL,
        jsonb_build_object('task_number', v_number, 'employee_id', p_employee,
            'due_on', p_due_on, 'suggestion_id', p_suggestion, 'given_role', p_role,
            'unit_id', p_unit, 'item_key', p_item_key, 'has_details', v_details IS NOT NULL),
        NULL);
    RETURN v_task;
END $$;

-- Step 3's task from a suggestion, now through app.staff_task_send (same behaviour).
CREATE OR REPLACE FUNCTION app.staff_task_create(p_property uuid, p_title_km text, p_title_en text,
    p_unit uuid, p_item_key text, p_employee uuid, p_due_on date, p_suggestion uuid,
    p_role text, p_actor uuid, p_today date)
RETURNS uuid
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog AS $$
    SELECT app.staff_task_send(p_property, p_title_km, p_title_en, NULL, p_unit, p_item_key,
        NULL, p_employee, p_due_on, p_suggestion, p_role, p_actor, p_today, NULL)
$$;

-- New task on the AI office page (flow 5).
CREATE FUNCTION app.give_staff_task(p_property uuid, p_actor uuid, p_request uuid,
    p_employee uuid, p_due_on date, p_unit uuid, p_problem uuid, p_title text, p_details text)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
    v_today date := app.require_product_right(p_actor, 'staff_tasks.give', p_property);
    v_title text := btrim(coalesce(p_title, ''));
    v_details text := nullif(btrim(coalesce(p_details, '')), '');
    v_earlier app.staff_tasks;
    v_unit uuid;
    v_key text;
    v_where text;
    v_task uuid;
BEGIN
    IF p_request IS NULL OR p_employee IS NULL OR p_due_on IS NULL
        OR char_length(v_title) NOT BETWEEN 1 AND 100
        OR char_length(coalesce(v_details, '')) > 1000
        OR (p_unit IS NOT NULL AND p_problem IS NOT NULL) THEN
        RAISE EXCEPTION 'The task is not valid' USING ERRCODE = '22023', HINT = 'NOT_VALID';
    END IF;
    PERFORM pg_advisory_xact_lock(hashtextextended('staff_tasks:' || p_property::text, 0));
    SELECT task.* INTO v_earlier FROM app.staff_tasks AS task WHERE task.request_id = p_request;
    IF FOUND THEN
        IF v_earlier.property_id <> p_property OR v_earlier.given_by <> p_actor THEN
            RAISE EXCEPTION 'The request was used for another task' USING ERRCODE = '22023',
                HINT = 'NOT_VALID';
        END IF;
        RETURN jsonb_build_object('result', 'ALREADY', 'task_id', v_earlier.id,
            'number', 'T-' || lpad(v_earlier.task_number::text, 4, '0'));
    END IF;
    IF p_due_on < v_today OR p_due_on > v_today + 7 THEN
        RAISE EXCEPTION 'The due day must be within the next 7 days' USING ERRCODE = '22023',
            HINT = 'OUT_OF_RANGE';
    END IF;
    IF p_unit IS NOT NULL THEN
        SELECT unit.id INTO v_unit FROM app.units AS unit
        WHERE unit.id = p_unit AND unit.property_id = p_property;
        IF NOT FOUND THEN
            RAISE EXCEPTION 'The Unit is not at this Property' USING ERRCODE = '22023',
                HINT = 'NOT_FOUND';
        END IF;
    END IF;
    IF p_problem IS NOT NULL THEN
        -- The same key as the review's line, so the AI does not suggest it while the task is open.
        SELECT report.unit_id, 'repair:' || report.report_number, report.report_number
        INTO v_unit, v_key, v_where
        FROM app.problem_reports AS report
        WHERE report.id = p_problem AND report.property_id = p_property;
        IF NOT FOUND THEN
            RAISE EXCEPTION 'The Problem report is not at this Property' USING ERRCODE = '22023',
                HINT = 'NOT_FOUND';
        END IF;
    END IF;
    IF NOT app.ai_office_free_on(p_property, p_employee, p_due_on) THEN
        RAISE EXCEPTION 'The employee cannot take a task that day' USING ERRCODE = '22023',
            HINT = 'NOT_FREE';
    END IF;
    -- Written once, sent as written: the same words in both title columns (no translation).
    v_task := app.staff_task_send(p_property, v_title, v_title, v_details, v_unit, v_key, v_where,
        p_employee, p_due_on, NULL, 'OFFICE', p_actor, v_today, p_request);
    RETURN jsonb_build_object('result', 'GIVEN', 'task_id', v_task,
        'number', (SELECT 'T-' || lpad(task.task_number::text, 4, '0')
                   FROM app.staff_tasks AS task WHERE task.id = v_task));
END $$;
COMMENT ON FUNCTION app.give_staff_task(uuid, uuid, uuid, uuid, date, uuid, uuid, text, text) IS
    'AI Manager upgrade (DL-291): New task on the AI office page: the title and details as written, an employee who can work that day, the due day and the Unit or Problem report; sent in the Staff bot; the same request gives the same task';

-- The choices of New task for a due day.
CREATE FUNCTION app.ai_office_task_choices(p_actor uuid, p_property uuid, p_day date,
    p_areas text[])
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
    v_today date := app.require_product_right(p_actor, 'staff_tasks.give', p_property);
    v_units jsonb;
    v_reports jsonb := '[]'::jsonb;
BEGIN
    p_day := coalesce(p_day, v_today);  -- no day: today
    IF p_day < v_today OR p_day > v_today + 7 THEN
        RAISE EXCEPTION 'The due day must be within the next 7 days' USING ERRCODE = '22023',
            HINT = 'OUT_OF_RANGE';
    END IF;
    SELECT coalesce(jsonb_agg(jsonb_build_object('unit_id', unit.id, 'number', unit.unit_number)
            ORDER BY unit.unit_number, unit.id), '[]'::jsonb)
    INTO v_units
    FROM app.units AS unit
    WHERE unit.property_id = p_property AND unit.unit_kind = 'HOME';
    IF 'REPAIRS' = ANY(coalesce(p_areas, '{}'::text[])) THEN
        SELECT coalesce(jsonb_agg(jsonb_build_object('problem_report_id', report.id,
                'number', report.report_number, 'unit', unit.unit_number,
                'type_en', kind.name_en, 'type_km', kind.name_kh,
                'urgent', report.urgent OR report.always_urgent)
                ORDER BY (report.urgent OR report.always_urgent) DESC, report.created_at,
                    report.id), '[]'::jsonb)
        INTO v_reports
        FROM app.problem_reports AS report
        LEFT JOIN app.units AS unit ON unit.id = report.unit_id
        LEFT JOIN app.problem_types AS kind ON kind.id = report.problem_type_id
        WHERE report.property_id = p_property
          AND report.status IN ('RECEIVED', 'PLANNED', 'CHECKED', 'WAITING_TENANT',
              'REPAIR_PLANNED', 'WAITING_PARTS');
    END IF;
    RETURN jsonb_build_object('day', p_day, 'today', v_today,
        'people', app.ai_manager_task_candidates(p_actor, p_property, ARRAY[p_property], p_day),
        'units', v_units, 'problem_reports', v_reports);
END $$;
COMMENT ON FUNCTION app.ai_office_task_choices(uuid, uuid, date, text[]) IS
    'AI Manager upgrade (DL-291): the choices of New task for a due day: the employees who can take it, the Units and the open Problem reports; read-only';

-- The AI office page for one day (read-only).
CREATE FUNCTION app.ai_office_day(p_actor uuid, p_property uuid, p_day date, p_areas text[])
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
    v_today date := app.require_product_right(p_actor, 'ai_office.view', p_property);
    v_areas text[] := coalesce(p_areas, '{}'::text[]);
    v_zone text;
    v_from timestamptz;
    v_to timestamptz;
    v_faq boolean := app.ai_office_holds(p_actor, p_property, 'telegram.faq');
    v_settings jsonb;
    v_staff jsonb := '[]'::jsonb;
    v_counts jsonb;
    v_books jsonb;
    v_suggestions jsonb;
    v_tasks jsonb;
    v_questions jsonb;
    v_handovers jsonb := '[]'::jsonb;
    v_faqs jsonb := '[]'::jsonb;
BEGIN
    p_day := coalesce(p_day, v_today);  -- no day: today
    IF p_day > v_today OR p_day < v_today - 366 THEN
        RAISE EXCEPTION 'The day must be within a year before today' USING ERRCODE = '22023',
            HINT = 'OUT_OF_RANGE';
    END IF;
    SELECT property.timezone_name INTO v_zone FROM app.properties AS property
    WHERE property.id = p_property;
    v_from := timezone(v_zone, p_day::timestamp);
    v_to := timezone(v_zone, (p_day + 1)::timestamp);

    -- One card per AI staff: the day's work, and the month's cost against the limit for a
    -- reader who may open that AI staff's history.
    SELECT jsonb_build_object(
            'reviews', greatest(
                count(*) FILTER (WHERE message.kind IN ('MORNING_REPORT', 'DAY_REVIEW')
                    AND message.chat_role = 'OWNER'),
                count(*) FILTER (WHERE message.kind IN ('MORNING_REPORT', 'DAY_REVIEW')
                    AND message.chat_role = 'MANAGER')),
            'warnings', greatest(
                count(*) FILTER (WHERE message.kind = 'WARNING' AND message.chat_role = 'OWNER'),
                count(*) FILTER (WHERE message.kind = 'WARNING'
                    AND message.chat_role = 'MANAGER')),
            'answers', count(*) FILTER (WHERE message.kind = 'ANSWER'))
    INTO v_counts
    FROM app.ai_manager_messages AS message
    WHERE message.property_id = p_property
      AND message.occurred_at >= v_from AND message.occurred_at < v_to;
    v_counts := v_counts || jsonb_build_object(
        'suggestions', (SELECT count(*) FROM app.ai_manager_suggestions AS suggestion
            WHERE suggestion.property_id = p_property AND suggestion.area = ANY(v_areas)
              AND suggestion.created_at >= v_from AND suggestion.created_at < v_to),
        'questions', (SELECT count(*) FROM app.ai_manager_questions AS question
            WHERE question.property_id = p_property AND question.area = ANY(v_areas)
              AND question.asked_on = p_day),
        'faq', CASE WHEN v_faq THEN (SELECT count(*) FROM app.ai_manager_faq_suggestions AS faq
            WHERE faq.property_id = p_property
              AND faq.created_at >= v_from AND faq.created_at < v_to) END);
    v_settings := app.ai_manager_settings(p_property);
    v_staff := v_staff || jsonb_build_array(jsonb_build_object('staff', 'AI_MANAGER',
        'enabled', v_settings -> 'enabled', 'counts', v_counts,
        'history', app.ai_office_holds(p_actor, p_property, 'ai_manager.manage'),
        'month_cost_micro_usd', CASE WHEN app.ai_office_holds(p_actor, p_property,
            'ai_manager.manage') THEN app.ai_manager_month_cost(p_property, v_from) END,
        'monthly_limit_usd_cents', CASE WHEN app.ai_office_holds(p_actor, p_property,
            'ai_manager.manage') THEN v_settings -> 'monthly_limit_usd_cents' END));

    SELECT jsonb_build_object(
            'questions', count(*) FILTER (WHERE message.kind = 'QUESTION'),
            'answers', count(*) FILTER (WHERE message.kind = 'ANSWER'),
            'handovers', count(*) FILTER (WHERE message.kind = 'HANDOFF'))
    INTO v_counts
    FROM app.tenant_helper_messages AS message
    WHERE message.property_id = p_property
      AND message.occurred_at >= v_from AND message.occurred_at < v_to;
    v_settings := app.tenant_helper_settings(p_property);
    v_staff := v_staff || jsonb_build_array(jsonb_build_object('staff', 'TENANT_HELPER',
        'enabled', v_settings -> 'enabled', 'counts', v_counts,
        'history', app.ai_office_holds(p_actor, p_property, 'tenant_helper.history'),
        'month_cost_micro_usd', CASE WHEN app.ai_office_holds(p_actor, p_property,
            'tenant_helper.history') THEN app.tenant_helper_month_cost(p_property, v_from) END,
        'monthly_limit_usd_cents', CASE WHEN app.ai_office_holds(p_actor, p_property,
            'tenant_helper.history') THEN v_settings -> 'monthly_limit_usd_cents' END));

    SELECT jsonb_build_object(
            'questions', count(*) FILTER (WHERE message.kind = 'QUESTION'),
            'answers', count(*) FILTER (WHERE message.kind = 'ANSWER'),
            'handovers', count(*) FILTER (WHERE message.kind = 'HANDOFF'),
            'requests', (SELECT count(*) FROM app.front_desk_ai_requests AS request
                JOIN app.visit_requests AS visit ON visit.id = request.visit_request_id
                WHERE visit.property_id = p_property
                  AND request.created_at >= v_from AND request.created_at < v_to))
    INTO v_counts
    FROM app.front_desk_ai_messages AS message
    WHERE message.property_id = p_property
      AND message.occurred_at >= v_from AND message.occurred_at < v_to;
    v_settings := app.front_desk_ai_settings(p_property);
    v_staff := v_staff || jsonb_build_array(jsonb_build_object('staff', 'FRONT_DESK_AI',
        'enabled', v_settings -> 'enabled', 'counts', v_counts,
        'history', app.ai_office_holds(p_actor, p_property, 'front_desk_ai.history'),
        'month_cost_micro_usd', CASE WHEN app.ai_office_holds(p_actor, p_property,
            'front_desk_ai.history') THEN app.front_desk_ai_month_cost(p_property, v_from) END,
        'monthly_limit_usd_cents', CASE WHEN app.ai_office_holds(p_actor, p_property,
            'front_desk_ai.history') THEN v_settings -> 'monthly_limit_usd_cents' END));

    SELECT jsonb_build_object(
            'bills_read', count(*) FILTER (WHERE reading.status = 'DONE'),
            'bills_not_read', count(*) FILTER (WHERE reading.status IN ('UNREADABLE', 'FAILED')))
    INTO v_counts
    FROM app.accountant_ai_readings AS reading
    WHERE reading.property_id = p_property
      AND reading.finished_at >= v_from AND reading.finished_at < v_to;
    IF 'BOOKS' = ANY(v_areas) THEN
        SELECT jsonb_build_object('status', run.status, 'fix', run.fix_count,
                'check', run.check_count)
        INTO v_books
        FROM app.accountant_ai_books_runs AS run
        WHERE run.property_id = p_property AND run.run_on = p_day;
    END IF;
    v_settings := app.accountant_ai_settings(p_property);
    v_staff := v_staff || jsonb_build_array(jsonb_build_object('staff', 'ACCOUNTANT_AI',
        'enabled', v_settings -> 'enabled',
        'counts', v_counts || jsonb_build_object('books', v_books),
        'history', app.ai_office_holds(p_actor, p_property, 'accountant_ai.manage'),
        'month_cost_micro_usd', CASE WHEN app.ai_office_holds(p_actor, p_property,
            'accountant_ai.manage') THEN app.accountant_ai_month_cost(p_property, v_from) END,
        'monthly_limit_usd_cents', CASE WHEN app.ai_office_holds(p_actor, p_property,
            'accountant_ai.manage') THEN v_settings -> 'monthly_limit_usd_cents' END));

    -- Suggestions made that day; on today's page also the ones still waiting for a decision.
    SELECT coalesce(jsonb_agg(listed.line ORDER BY listed.made_at DESC, listed.number DESC),
        '[]'::jsonb)
    INTO v_suggestions
    FROM (
        SELECT suggestion.created_at AS made_at, suggestion.suggestion_number AS number,
            jsonb_build_object(
                'number', suggestion.suggestion_number, 'made_on',
                timezone(v_zone, suggestion.created_at)::date,
                'time', to_char(timezone(v_zone, suggestion.created_at), 'HH24:MI'),
                'source', suggestion.source, 'kind', suggestion.kind, 'area', suggestion.area,
                'rank', suggestion.rank, 'text_en', suggestion.text_en,
                'text_km', suggestion.text_km, 'title_en', suggestion.title_en,
                'title_km', suggestion.title_km, 'unit', unit.unit_number, 'unit_id', unit.id,
                'problem_report', report.report_number, 'problem_report_id', report.id,
                'employee_id', chosen.employee_id,
                'employee', coalesce(nullif(worker.name_en, ''), worker.name_km),
                'employee_km', coalesce(nullif(worker.name_km, ''), worker.name_en),
                'due_on', chosen.due_on, 'closes_on', suggestion.closes_on,
                'decision', decided.decision, 'chat_role', decided.chat_role,
                'decided_by', account.display_name,
                'decided_time', to_char(timezone(v_zone, decided.decided_at), 'HH24:MI'),
                'decided_on', timezone(v_zone, decided.decided_at)::date,
                'task', CASE WHEN task.id IS NULL THEN NULL ELSE jsonb_build_object(
                    'number', 'T-' || lpad(task.task_number::text, 4, '0'),
                    'employee', coalesce(nullif(given.name_en, ''), given.name_km),
                    'employee_km', coalesce(nullif(given.name_km, ''), given.name_en),
                    'due_on', task.due_on) END,
                'open', decided.suggestion_id IS NULL AND suggestion.closes_on >= v_today)
                AS line
        FROM app.ai_manager_suggestions AS suggestion
        LEFT JOIN LATERAL (SELECT change.employee_id, change.due_on
                           FROM app.ai_manager_suggestion_changes AS change
                           WHERE change.suggestion_id = suggestion.id
                             AND change.chat_role = 'OFFICE'
                           ORDER BY change.change_number DESC LIMIT 1) AS changed ON true
        CROSS JOIN LATERAL (SELECT coalesce(changed.employee_id, suggestion.employee_id)
                                AS employee_id,
                                coalesce(changed.due_on, suggestion.due_on) AS due_on) AS chosen
        LEFT JOIN app.employees AS worker ON worker.id = chosen.employee_id
        LEFT JOIN app.units AS unit ON unit.id = suggestion.unit_id
        LEFT JOIN app.problem_reports AS report ON report.property_id = suggestion.property_id
            AND suggestion.item_key = 'repair:' || report.report_number
        LEFT JOIN app.ai_manager_suggestion_decisions AS decided
          ON decided.suggestion_id = suggestion.id
        LEFT JOIN app.user_accounts AS account ON account.actor_id = decided.decided_by
        LEFT JOIN app.staff_tasks AS task ON task.id = decided.task_id
        LEFT JOIN app.employees AS given ON given.id = task.employee_id
        WHERE suggestion.property_id = p_property AND suggestion.area = ANY(v_areas)
          AND ((suggestion.created_at >= v_from AND suggestion.created_at < v_to)
               OR (p_day = v_today AND decided.suggestion_id IS NULL
                   AND suggestion.closes_on >= v_today))
        ORDER BY suggestion.created_at DESC
        LIMIT 100
    ) AS listed;

    -- Tasks given or ended that day; on today's page also every open task.
    SELECT coalesce(jsonb_agg(listed.line ORDER BY listed.number DESC), '[]'::jsonb)
    INTO v_tasks
    FROM (
        SELECT task.task_number AS number, jsonb_build_object(
                'number', 'T-' || lpad(task.task_number::text, 4, '0'),
                'title_en', task.title_en, 'title_km', task.title_km, 'details', task.details,
                'unit', unit.unit_number, 'unit_id', unit.id,
                'problem_report', report.report_number, 'problem_report_id', report.id,
                'employee', coalesce(nullif(worker.name_en, ''), worker.name_km),
                'employee_km', coalesce(nullif(worker.name_km, ''), worker.name_en),
                'due_on', task.due_on,
                'status', CASE WHEN ended.event IS NOT NULL THEN ended.event
                    WHEN task.due_on < v_today THEN 'LATE' ELSE 'OPEN' END,
                'note', ended.note,
                'ended_on', timezone(v_zone, ended.occurred_at)::date,
                'ended_time', to_char(timezone(v_zone, ended.occurred_at), 'HH24:MI'),
                'given_by', account.display_name, 'given_role', task.given_role,
                'given_on', timezone(v_zone, task.created_at)::date,
                'given_time', to_char(timezone(v_zone, task.created_at), 'HH24:MI'),
                'ai_suggested', task.suggestion_id IS NOT NULL) AS line
        FROM app.staff_tasks AS task
        JOIN app.employees AS worker ON worker.id = task.employee_id
        LEFT JOIN app.units AS unit ON unit.id = task.unit_id
        LEFT JOIN app.problem_reports AS report ON report.property_id = task.property_id
            AND task.item_key = 'repair:' || report.report_number
        LEFT JOIN app.user_accounts AS account ON account.actor_id = task.given_by
        LEFT JOIN LATERAL (SELECT done.event, done.note, done.occurred_at
                           FROM app.staff_task_events AS done
                           WHERE done.task_id = task.id AND done.event IN ('DONE', 'CANNOT_DO')
                           LIMIT 1) AS ended ON true
        WHERE task.property_id = p_property
          AND ((task.created_at >= v_from AND task.created_at < v_to)
               OR (ended.occurred_at >= v_from AND ended.occurred_at < v_to)
               OR (p_day = v_today AND ended.event IS NULL))
        ORDER BY task.task_number DESC
        LIMIT 200
    ) AS listed;

    -- Questions to employees asked that day, with the answer or "no answer" after 2 office hours.
    SELECT coalesce(jsonb_agg(listed.line ORDER BY listed.asked_at DESC), '[]'::jsonb)
    INTO v_questions
    FROM (
        SELECT question.created_at AS asked_at, jsonb_build_object(
                'time', to_char(timezone(v_zone, question.created_at), 'HH24:MI'),
                'area', question.area,
                'employee', coalesce(nullif(worker.name_en, ''), worker.name_km),
                'employee_km', coalesce(nullif(worker.name_km, ''), worker.name_en),
                'question_en', question.body_en, 'question_km', question.body_km,
                'status', CASE WHEN answered.id IS NOT NULL THEN 'ANSWERED'
                    WHEN app.ai_manager_office_minutes(p_property, question.created_at,
                        statement_timestamp()) >= 120 THEN 'NO_ANSWER' ELSE 'WAITING' END,
                'answer', answered.answer, 'note', answered.note,
                'answered_time', to_char(timezone(v_zone, answered.occurred_at), 'HH24:MI'),
                'unit', coalesce(cleaned.unit_number, report_unit.unit_number),
                'unit_id', coalesce(cleaned.unit_id, report.unit_id),
                'problem_report', report.report_number, 'problem_report_id', report.id) AS line
        FROM app.ai_manager_questions AS question
        JOIN app.employees AS worker ON worker.id = question.employee_id
        LEFT JOIN app.ai_manager_question_events AS answered
          ON answered.question_id = question.id AND answered.event = 'ANSWERED'
        LEFT JOIN LATERAL (SELECT house.unit_id, unit.unit_number
                           FROM app.housekeeping_tasks AS house
                           JOIN app.units AS unit ON unit.id = house.unit_id
                           WHERE question.item_key = 'cleaning:' || house.id::text
                             AND house.property_id = p_property) AS cleaned ON true
        LEFT JOIN app.problem_reports AS report ON report.property_id = question.property_id
            AND question.item_key = 'repair:' || report.report_number
        LEFT JOIN app.units AS report_unit ON report_unit.id = report.unit_id
        WHERE question.property_id = p_property AND question.area = ANY(v_areas)
          AND question.asked_on = p_day
        ORDER BY question.created_at DESC
        LIMIT 100
    ) AS listed;

    -- Front desk hand-overs of that day (tenant and customer questions the AI could not answer).
    IF 'AI_STAFF' = ANY(v_areas) THEN
        SELECT coalesce(jsonb_agg(listed.line ORDER BY listed.received_at DESC), '[]'::jsonb)
        INTO v_handovers
        FROM (
            SELECT message.received_at, jsonb_build_object(
                    'time', to_char(timezone(v_zone, message.received_at), 'HH24:MI'),
                    'source', card ->> 'source', 'who_en', card ->> 'who_en',
                    'who_km', card ->> 'who_km', 'summary', card ->> 'summary',
                    'sent_to', (SELECT coalesce(jsonb_agg(DISTINCT coalesce(
                            nullif(person.name_en, ''), person.name_km)), '[]'::jsonb)
                        FROM app.front_desk_handover_sends AS sent
                        JOIN app.employees AS person ON person.id = sent.employee_id
                        WHERE sent.contact_message_id = message.id),
                    'to_manager', EXISTS (SELECT 1 FROM app.front_desk_handover_sends AS sent
                        WHERE sent.contact_message_id = message.id
                          AND sent.recipient = 'MANAGER'),
                    'answered_by', answered ->> 'name_en',
                    'answered_by_km', answered ->> 'name',
                    'answered_time', answered ->> 'time',
                    'status', CASE WHEN answered IS NULL THEN 'WAITING' ELSE 'ANSWERED' END)
                    AS line
            FROM app.telegram_contact_messages AS message
            CROSS JOIN LATERAL app.front_desk_handover_card(message.id) AS card
            LEFT JOIN LATERAL app.front_desk_answered_by(message.id) AS answered ON true
            WHERE message.property_id = p_property
              AND message.received_at >= v_from AND message.received_at < v_to
              AND card IS NOT NULL
              AND EXISTS (SELECT 1 FROM app.front_desk_handover_sends AS sent
                          WHERE sent.contact_message_id = message.id)
            ORDER BY message.received_at DESC
            LIMIT 100
        ) AS listed;
    END IF;

    -- FAQ suggestions made that day; on today's page also the ones still waiting.
    IF v_faq THEN
        SELECT coalesce(jsonb_agg(listed.line ORDER BY listed.made_at DESC, listed.number DESC),
            '[]'::jsonb)
        INTO v_faqs
        FROM (
            SELECT faq.created_at AS made_at, faq.suggestion_number AS number,
                jsonb_build_object(
                    'number', faq.suggestion_number,
                    'time', to_char(timezone(v_zone, faq.created_at), 'HH24:MI'),
                    'for_bots', faq.for_bots,
                    'question_en', faq.question_en, 'question_km', faq.question_km,
                    'answer_en', faq.answer_en, 'answer_km', faq.answer_km,
                    'closes_on', faq.closes_on,
                    'decision', decided.decision, 'chat_role', decided.chat_role,
                    'decided_by', account.display_name,
                    'decided_time', to_char(timezone(v_zone, decided.decided_at), 'HH24:MI'),
                    'faq_number', entry.question_number,
                    'open', decided.faq_suggestion_id IS NULL AND faq.closes_on >= v_today)
                    AS line
            FROM app.ai_manager_faq_suggestions AS faq
            LEFT JOIN app.ai_manager_faq_decisions AS decided
              ON decided.faq_suggestion_id = faq.id
            LEFT JOIN app.user_accounts AS account ON account.actor_id = decided.decided_by
            LEFT JOIN app.telegram_faq_questions AS entry ON entry.id = decided.faq_question_id
            WHERE faq.property_id = p_property
              AND ((faq.created_at >= v_from AND faq.created_at < v_to)
                   OR (p_day = v_today AND decided.faq_suggestion_id IS NULL
                       AND faq.closes_on >= v_today))
            ORDER BY faq.created_at DESC
            LIMIT 100
        ) AS listed;
    END IF;

    RETURN jsonb_build_object('day', p_day, 'today', v_today,
        'can_give', app.ai_office_holds(p_actor, p_property, 'staff_tasks.give'),
        'can_faq', v_faq, 'staff', v_staff, 'suggestions', v_suggestions, 'tasks', v_tasks,
        'questions', v_questions, 'handovers', v_handovers,
        'faq', CASE WHEN v_faq THEN v_faqs END);
END $$;
COMMENT ON FUNCTION app.ai_office_day(uuid, uuid, date, text[]) IS
    'AI Manager upgrade (DL-291): the AI office page for one day: each AI staff''s work and month cost, suggestions, staff tasks, questions to employees, Front desk hand-overs and FAQ suggestions, as the reader''s rights allow; read-only';
"""


def upgrade() -> None:
    op.execute(SCHEMA)
    op.execute(text(FUNCTIONS))
    for signature in INTERNAL_FUNCTIONS:
        op.execute(f"REVOKE ALL ON FUNCTION {signature} FROM PUBLIC")
    for signature in APP_FUNCTIONS:
        op.execute(f"REVOKE ALL ON FUNCTION {signature} FROM PUBLIC")
        op.execute(f"GRANT EXECUTE ON FUNCTION {signature} TO prm_runtime")


def downgrade() -> None:
    raise RuntimeError("AI Manager upgrade migration 20270926_478 is forward-only")
