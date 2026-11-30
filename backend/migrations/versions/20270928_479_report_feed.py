# ruff: noqa: E501
"""All reports in one place, step 1: every report saved once, and the Reports list (DL-292).

Owner (30 Nov 2026, "Gather all bot reports in one place"): "I work as manager, I need to read
all report. and all reports from telegram are in different chat box." Agreed the same day: the
bots post their reports in one private Telegram group with Topics (step 2, DL-293), and the AI
office page gets a Reports list. Phase 1, the PRD and phases 3 to 5 agreed ("All recommended",
then "Ok"): five topics, Daily reports, Urgent, Money, Tasks and AI staff; the list picks a day
(back one year), filters by topic and searches all days; the Manager and anyone else with the AI
office right see only the topics their rights allow; reports are never edited or removed; the
reports the app saved before show too.

1. `app.report_feed_items`, append-only: one row per report with its topic, kind, time and
   Property day, the words in English and in Khmer (one may be empty), who may read it (NULL:
   everyone with the right; OWNER: the Owner's copy; MANAGER: the Manager's own copy) and the
   right needed. A source key makes each report saved once.
2. Where the rows come from:
   - the AI Manager's reports, warnings and month notes: the office job saves the row with the
     message, in the same transaction (`app.save_report_feed_item`), and the night's Books check
     line and the tasks not done by the due day (`app.report_feed_tasks_not_done`, at the day
     review time) as rows of their own;
   - the 18:00 staff summary, a task given, Done or Cannot do, a question the Tenant helper or
     the Front desk AI passed to the office and the office answer: copied by triggers when the
     record is saved. A copy never stops the record itself: a copy that fails is left out with a
     warning in the database log (Claude's choice: a Done tap must never fail for a report).
3. The AI Manager reports, warnings and month notes, the staff summaries, the task events and the
   hand-overs saved before this migration are copied, at the time each was made.
4. `app.ai_office_reports(...)` (needs "AI office"), read-only: the reports of one day, or a
   search of all days (at least 2 letters, newest 50), as the reader's rights allow.

Customers' own words are never copied, only the AI's short summary. Technical shape by Claude
under the owner's 2026-10-23 22:30 rule. Additive, forward-only; no money record changes.
"""

from collections.abc import Sequence

from alembic import op
from sqlalchemy import text

revision: str = "20270928_479"
down_revision: str | None = "20270926_478"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

SAVE = "app.save_report_feed_item(uuid,text,text,text,text,text,text,text)"
NOT_DONE = "app.report_feed_tasks_not_done(uuid,date)"
READ = "app.ai_office_reports(uuid,uuid,date,text,text)"
APP_FUNCTIONS = (SAVE, NOT_DONE, READ)
INTERNAL_FUNCTIONS = (
    "app.report_feed_put(uuid,text,text,text,timestamptz,text,text,text,text)",
    "app.report_feed_task_event(uuid)",
    "app.report_feed_staff_summary(uuid,date)",
    "app.report_feed_handover(uuid)",
    "app.report_feed_handover_answer(uuid)",
    "app.report_feed_copy()",
)

SCHEMA = r"""
CREATE TABLE app.report_feed_items (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    property_id uuid NOT NULL REFERENCES app.properties(id) ON DELETE RESTRICT,
    source_key text NOT NULL CHECK (source_key ~ '^[a-z][a-z-]*:[A-Za-z0-9:_-]{1,120}$'),
    topic text NOT NULL CHECK (topic IN ('DAILY', 'URGENT', 'MONEY', 'TASKS', 'AI_STAFF')),
    kind text NOT NULL,
    made_at timestamptz NOT NULL,
    work_date date NOT NULL,
    body_en text CHECK (char_length(btrim(body_en)) BETWEEN 1 AND 8000),
    body_km text CHECK (char_length(btrim(body_km)) BETWEEN 1 AND 8000),
    reader text CHECK (reader IN ('OWNER', 'MANAGER')),
    right_needed text CHECK (right_needed ~ '^[a-z_]+(\.[a-z_]+)+$'),
    created_at timestamptz NOT NULL DEFAULT statement_timestamp(),
    CONSTRAINT report_feed_items_words CHECK (body_en IS NOT NULL OR body_km IS NOT NULL),
    CONSTRAINT report_feed_items_kind CHECK (
        (topic = 'DAILY' AND kind IN ('MORNING_REPORT', 'DAY_REVIEW', 'STAFF_SUMMARY'))
        OR (topic = 'URGENT' AND kind IN ('URGENT_PROBLEM', 'REPAIR_NOT_TAKEN'))
        OR (topic = 'MONEY' AND kind IN ('BIG_PAYMENT', 'MONTH_NOTE', 'BOOKS_CHECK'))
        OR (topic = 'TASKS' AND kind IN ('TASK_GIVEN', 'TASK_DONE', 'TASK_CANNOT_DO',
            'TASKS_NOT_DONE'))
        OR (topic = 'AI_STAFF' AND kind IN ('AI_COST', 'HANDOVER', 'HANDOVER_ANSWERED'))),
    CONSTRAINT report_feed_items_once UNIQUE (property_id, source_key)
);
CREATE INDEX report_feed_items_day ON app.report_feed_items (property_id, work_date, made_at DESC);
CREATE INDEX report_feed_items_newest ON app.report_feed_items (property_id, made_at DESC);
COMMENT ON TABLE app.report_feed_items IS
    'All reports in one place (DL-292): every report once, with its topic, words in English and Khmer, reader and right; the Reports list and (step 2) the Reports group read it; append-only';
COMMENT ON COLUMN app.report_feed_items.reader IS
    'NULL: everyone with the AI office right and right_needed; OWNER: the Owner''s copy of an AI Manager report; MANAGER: the Manager''s own copy';
"""

FUNCTIONS = r"""
-- Internal: save one report once (the Property day from the Property's time zone).
CREATE FUNCTION app.report_feed_put(p_property uuid, p_source_key text, p_topic text,
    p_kind text, p_made_at timestamptz, p_body_en text, p_body_km text, p_reader text,
    p_right text)
RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
    v_id uuid;
    v_en text := left(nullif(btrim(coalesce(p_body_en, '')), ''), 8000);
    v_km text := left(nullif(btrim(coalesce(p_body_km, '')), ''), 8000);
BEGIN
    INSERT INTO app.report_feed_items (property_id, source_key, topic, kind, made_at, work_date,
        body_en, body_km, reader, right_needed)
    SELECT p_property, p_source_key, p_topic, p_kind, p_made_at,
        timezone(property.timezone_name, p_made_at)::date, v_en, v_km, p_reader, p_right
    FROM app.properties AS property
    WHERE property.id = p_property
    ON CONFLICT ON CONSTRAINT report_feed_items_once DO NOTHING
    RETURNING id INTO v_id;
    RETURN v_id;
END $$;

-- The office job saves an AI Manager report, warning or month note, or the Books check line.
CREATE FUNCTION app.save_report_feed_item(p_property uuid, p_source_key text, p_topic text,
    p_kind text, p_body_en text, p_body_km text, p_reader text, p_right text)
RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
BEGIN
    IF p_property IS NULL OR p_source_key IS NULL
        OR p_source_key !~ '^(ai-manager|books-check):'
        OR p_kind NOT IN ('MORNING_REPORT', 'DAY_REVIEW', 'URGENT_PROBLEM', 'REPAIR_NOT_TAKEN',
            'BIG_PAYMENT', 'MONTH_NOTE', 'BOOKS_CHECK', 'AI_COST') THEN
        RAISE EXCEPTION 'The report is not valid' USING ERRCODE = '22023', HINT = 'NOT_VALID';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM app.properties AS property WHERE property.id = p_property) THEN
        RAISE EXCEPTION 'The Property was not found' USING ERRCODE = '22023', HINT = 'NOT_FOUND';
    END IF;
    BEGIN
        RETURN app.report_feed_put(p_property, p_source_key, p_topic, p_kind,
            statement_timestamp(), p_body_en, p_body_km, p_reader, p_right);
    EXCEPTION WHEN check_violation THEN
        RAISE EXCEPTION 'The report is not valid' USING ERRCODE = '22023', HINT = 'NOT_VALID';
    END;
END $$;
COMMENT ON FUNCTION app.save_report_feed_item(uuid, text, text, text, text, text, text, text) IS
    'All reports in one place (DL-292): the office job saves an AI Manager report, warning or month note (with its message) or the Books check line, once';

-- Internal: a task given, Done or Cannot do, in English and Khmer.
CREATE FUNCTION app.report_feed_task_event(p_event uuid)
RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
    v_row record;
    v_number text;
    v_en text;
    v_km text;
BEGIN
    SELECT event.event, event.note, event.occurred_at, task.property_id, task.task_number,
        task.title_en, task.title_km, task.due_on, task.suggestion_id,
        coalesce(nullif(worker.name_en, ''), worker.name_km) AS name_en,
        coalesce(nullif(worker.name_km, ''), worker.name_en) AS name_km,
        coalesce(unit.unit_number, report.report_number, '-') AS place,
        coalesce(account.display_name, '-') AS giver
    INTO v_row
    FROM app.staff_task_events AS event
    JOIN app.staff_tasks AS task ON task.id = event.task_id
    JOIN app.employees AS worker ON worker.id = task.employee_id
    LEFT JOIN app.units AS unit ON unit.id = task.unit_id
    LEFT JOIN app.problem_reports AS report ON report.property_id = task.property_id
        AND task.item_key = 'repair:' || report.report_number
    LEFT JOIN app.user_accounts AS account ON account.actor_id = task.given_by
    WHERE event.id = p_event AND event.event IN ('SENT', 'DONE', 'CANNOT_DO');
    IF NOT FOUND THEN
        RETURN NULL;
    END IF;
    v_number := 'T-' || lpad(v_row.task_number::text, 4, '0');
    IF v_row.event = 'SENT' THEN
        v_en := 'Task ' || v_number || ' given to ' || v_row.name_en || ': ' || v_row.title_en
            || E'\nWhere: ' || v_row.place || '. Due: ' || to_char(v_row.due_on, 'DD/MM/YYYY')
            || '. Given by: ' || v_row.giver
            || CASE WHEN v_row.suggestion_id IS NOT NULL THEN ' (AI suggestion)' ELSE '' END || '.';
        v_km := 'ការងារ ' || v_number || ' បានប្រគល់ឱ្យ ' || v_row.name_km || '៖ ' || v_row.title_km
            || E'\nកន្លែង៖ ' || v_row.place || '។ ថ្ងៃកំណត់៖ ' || to_char(v_row.due_on, 'DD/MM/YYYY')
            || '។ ប្រគល់ដោយ៖ ' || v_row.giver
            || CASE WHEN v_row.suggestion_id IS NOT NULL THEN ' (AI ស្នើ)' ELSE '' END || '។';
    ELSIF v_row.event = 'DONE' THEN
        v_en := 'Task ' || v_number || ' done: ' || v_row.title_en || '. By ' || v_row.name_en
            || '.';
        v_km := 'ការងារ ' || v_number || ' រួចរាល់៖ ' || v_row.title_km || '។ ដោយ '
            || v_row.name_km || '។';
    ELSE
        v_en := 'Task ' || v_number || ' cannot be done: ' || v_row.title_en || E'.\n'
            || v_row.name_en || ' says: ' || v_row.note;
        v_km := 'ការងារ ' || v_number || ' មិនអាចធ្វើបាន៖ ' || v_row.title_km || E'។\n'
            || v_row.name_km || ' និយាយថា៖ ' || v_row.note;
    END IF;
    RETURN app.report_feed_put(v_row.property_id, 'task-event:' || p_event, 'TASKS',
        CASE v_row.event WHEN 'SENT' THEN 'TASK_GIVEN' WHEN 'DONE' THEN 'TASK_DONE'
            ELSE 'TASK_CANNOT_DO' END,
        v_row.occurred_at, v_en, v_km, NULL, NULL);
END $$;

-- Internal: the 18:00 staff summary, in Khmer as the Staff bot sends it.
CREATE FUNCTION app.report_feed_staff_summary(p_property uuid, p_day date)
RETURNS uuid
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog AS $$
    SELECT app.report_feed_put(run.property_id, 'staff-summary:' || run.work_date::text,
        'DAILY', 'STAFF_SUMMARY', run.created_at, NULL,
        '📋 សង្ខេបប្រចាំថ្ងៃ ' || coalesce(run.details ->> 'date', to_char(run.work_date, 'DD/MM/YYYY'))
            || E'\n\n' || coalesce(run.details ->> 'list', ''),
        NULL, 'hr.employees.read')
    FROM app.staff_summary_runs AS run
    WHERE run.property_id = p_property AND run.work_date = p_day
$$;

-- Internal: a question the Tenant helper or the Front desk AI passed to the office: who and the
-- AI's short summary, never the person's own words.
CREATE FUNCTION app.report_feed_handover(p_contact uuid)
RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
    v_card jsonb := app.front_desk_handover_card(p_contact);
BEGIN
    IF v_card IS NULL THEN
        RETURN NULL;
    END IF;
    RETURN app.report_feed_put((v_card ->> 'property_id')::uuid, 'handover:' || p_contact,
        'AI_STAFF', 'HANDOVER',
        coalesce((SELECT handover.created_at FROM app.tenant_helper_handovers AS handover
                  WHERE handover.contact_message_id = p_contact),
                 (SELECT handover.created_at FROM app.front_desk_ai_handovers AS handover
                  WHERE handover.contact_message_id = p_contact),
                 statement_timestamp()),
        (v_card ->> 'source') || E' passed a question to the office.\nFrom: '
            || (v_card ->> 'who_en') || E'\nAI summary: ' || (v_card ->> 'summary'),
        (v_card ->> 'source') || E' បានបញ្ជូនសំណួរទៅការិយាល័យ។\nពី៖ '
            || (v_card ->> 'who_km') || E'\nសង្ខេប AI៖ ' || (v_card ->> 'summary'),
        NULL, 'telegram.contact');
END $$;

-- Internal: who answered a question passed to the office, and when (not the answer's words).
CREATE FUNCTION app.report_feed_handover_answer(p_contact uuid)
RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
    v_card jsonb := app.front_desk_handover_card(p_contact);
    v_by jsonb := app.front_desk_answered_by(p_contact);
BEGIN
    IF v_card IS NULL OR v_by IS NULL THEN
        RETURN NULL;
    END IF;
    RETURN app.report_feed_put((v_card ->> 'property_id')::uuid, 'handover-answer:' || p_contact,
        'AI_STAFF', 'HANDOVER_ANSWERED',
        (SELECT answer.answered_at FROM app.telegram_contact_answers AS answer
         WHERE answer.message_id = p_contact),
        'Answered by ' || (v_by ->> 'name_en') || ' at ' || (v_by ->> 'time')
            || ': the question from ' || (v_card ->> 'who_en') || ' ('
            || (v_card ->> 'source') || ').',
        'បានឆ្លើយដោយ ' || (v_by ->> 'name') || ' ម៉ោង ' || (v_by ->> 'time')
            || '៖ សំណួរពី ' || (v_card ->> 'who_km') || ' (' || (v_card ->> 'source') || ')។',
        NULL, 'telegram.contact');
END $$;

-- Internal trigger: copy the record that was just saved. A copy that fails is left out with a
-- warning, so the record itself (a Done tap, a staff summary, an answer) is always saved.
CREATE FUNCTION app.report_feed_copy() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
BEGIN
    BEGIN
        IF TG_TABLE_NAME = 'staff_task_events' THEN
            PERFORM app.report_feed_task_event(NEW.id);
        ELSIF TG_TABLE_NAME = 'staff_summary_runs' THEN
            PERFORM app.report_feed_staff_summary(NEW.property_id, NEW.work_date);
        ELSIF TG_TABLE_NAME = 'telegram_contact_answers' THEN
            PERFORM app.report_feed_handover_answer(NEW.message_id);
        ELSE
            PERFORM app.report_feed_handover(NEW.contact_message_id);
        END IF;
    EXCEPTION WHEN OTHERS THEN
        RAISE WARNING 'report_feed: % not copied: %', TG_TABLE_NAME, SQLERRM;
    END;
    RETURN NULL;
END $$;

-- The tasks not done by the due day, once at the day review time (only when there are some).
CREATE FUNCTION app.report_feed_tasks_not_done(p_property uuid, p_day date)
RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
    v_count integer;
    v_en text;
    v_km text;
BEGIN
    IF p_property IS NULL OR p_day IS NULL THEN
        RAISE EXCEPTION 'The day is not valid' USING ERRCODE = '22023', HINT = 'NOT_VALID';
    END IF;
    SELECT count(*),
        string_agg('- T-' || lpad(listed.task_number::text, 4, '0') || ' ' || listed.title_en
            || ' · ' || listed.name_en || ' · due ' || to_char(listed.due_on, 'DD/MM/YYYY'),
            E'\n' ORDER BY listed.due_on, listed.task_number) FILTER (WHERE listed.place <= 20),
        string_agg('- T-' || lpad(listed.task_number::text, 4, '0') || ' ' || listed.title_km
            || ' · ' || listed.name_km || ' · ថ្ងៃកំណត់ ' || to_char(listed.due_on, 'DD/MM/YYYY'),
            E'\n' ORDER BY listed.due_on, listed.task_number) FILTER (WHERE listed.place <= 20)
    INTO v_count, v_en, v_km
    FROM (
        SELECT task.task_number, task.title_en, task.title_km, task.due_on,
            coalesce(nullif(worker.name_en, ''), worker.name_km) AS name_en,
            coalesce(nullif(worker.name_km, ''), worker.name_en) AS name_km,
            row_number() OVER (ORDER BY task.due_on, task.task_number) AS place
        FROM app.staff_tasks AS task
        JOIN app.employees AS worker ON worker.id = task.employee_id
        WHERE task.property_id = p_property AND task.due_on <= p_day
          AND NOT EXISTS (SELECT 1 FROM app.staff_task_events AS ended
                          WHERE ended.task_id = task.id AND ended.event IN ('DONE', 'CANNOT_DO'))
    ) AS listed;
    IF v_count = 0 THEN
        RETURN false;
    END IF;
    RETURN app.report_feed_put(p_property, 'tasks-not-done:' || p_day::text, 'TASKS',
        'TASKS_NOT_DONE', statement_timestamp(),
        'Tasks not done by the due day (' || v_count || E'):\n' || v_en
            || CASE WHEN v_count > 20 THEN E'\n…and ' || (v_count - 20) || ' more' ELSE '' END,
        'ការងារមិនទាន់រួចតាមថ្ងៃកំណត់ (' || v_count || E')៖\n' || v_km
            || CASE WHEN v_count > 20 THEN E'\n…និង ' || (v_count - 20) || ' ទៀត' ELSE '' END,
        NULL, NULL) IS NOT NULL;
END $$;
COMMENT ON FUNCTION app.report_feed_tasks_not_done(uuid, date) IS
    'All reports in one place (DL-292): at the day review time, one report of the staff tasks not done by the due day, once a day, only when there are some';

-- The Reports list on the AI office page (read-only).
CREATE FUNCTION app.ai_office_reports(p_actor uuid, p_property uuid, p_day date, p_topic text,
    p_search text)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
    v_today date := app.require_product_right(p_actor, 'ai_office.view', p_property);
    v_rights text[];
    v_owner boolean;
    v_manager boolean;
    v_zone text;
    v_search text := nullif(btrim(coalesce(p_search, '')), '');
    v_like text;
    v_items jsonb;
    v_counts jsonb := '{}'::jsonb;
BEGIN
    IF p_topic IS NOT NULL AND p_topic NOT IN ('DAILY', 'URGENT', 'MONEY', 'TASKS', 'AI_STAFF') THEN
        RAISE EXCEPTION 'The topic is not valid' USING ERRCODE = '22023', HINT = 'NOT_VALID';
    END IF;
    IF v_search IS NOT NULL AND char_length(v_search) NOT BETWEEN 2 AND 100 THEN
        RAISE EXCEPTION 'Search with 2 to 100 letters' USING ERRCODE = '22023',
            HINT = 'NOT_VALID';
    END IF;
    p_day := coalesce(p_day, v_today);  -- no day: today
    IF v_search IS NULL AND (p_day > v_today OR p_day < v_today - 366) THEN
        RAISE EXCEPTION 'The day must be within a year before today' USING ERRCODE = '22023',
            HINT = 'OUT_OF_RANGE';
    END IF;
    v_rights := ARRAY(SELECT held.capability_id FROM app.actor_capability_grants(p_actor) AS held
                      WHERE held.property_id = p_property);
    v_owner := 'ai_manager.manage' = ANY(v_rights);
    -- The Manager reads the own copies; the Owner reads the Owner's copies (never both).
    v_manager := NOT v_owner AND coalesce(p_actor = (app.ai_manager_settings(p_property)
        ->> 'manager_actor_id')::uuid, false);
    SELECT property.timezone_name INTO v_zone FROM app.properties AS property
    WHERE property.id = p_property;
    v_like := '%' || replace(replace(replace(v_search, '\', '\\'), '%', '\%'), '_', '\_') || '%';

    SELECT coalesce(jsonb_agg(listed.line ORDER BY listed.made_at DESC, listed.id DESC),
        '[]'::jsonb)
    INTO v_items
    FROM (
        SELECT item.made_at, item.id, jsonb_build_object(
                'id', item.id, 'topic', item.topic, 'kind', item.kind,
                'day', item.work_date,
                'time', to_char(timezone(v_zone, item.made_at), 'HH24:MI'),
                'body_en', item.body_en, 'body_km', item.body_km, 'reader', item.reader) AS line
        FROM app.report_feed_items AS item
        WHERE item.property_id = p_property
          AND (item.reader IS NULL OR (item.reader = 'OWNER' AND v_owner)
               OR (item.reader = 'MANAGER' AND v_manager))
          AND (item.right_needed IS NULL OR item.right_needed = ANY(v_rights))
          AND (p_topic IS NULL OR item.topic = p_topic)
          AND CASE WHEN v_search IS NULL THEN item.work_date = p_day
                   ELSE (item.body_en ILIKE v_like ESCAPE '\' OR item.body_km ILIKE v_like ESCAPE '\')
              END
        ORDER BY item.made_at DESC, item.id DESC
        LIMIT CASE WHEN v_search IS NULL THEN 300 ELSE 50 END
    ) AS listed;

    IF v_search IS NULL THEN
        SELECT coalesce(jsonb_object_agg(counted.topic, counted.number), '{}'::jsonb)
        INTO v_counts
        FROM (
            SELECT item.topic, count(*) AS number
            FROM app.report_feed_items AS item
            WHERE item.property_id = p_property AND item.work_date = p_day
              AND (item.reader IS NULL OR (item.reader = 'OWNER' AND v_owner)
                   OR (item.reader = 'MANAGER' AND v_manager))
              AND (item.right_needed IS NULL OR item.right_needed = ANY(v_rights))
            GROUP BY item.topic
        ) AS counted;
    END IF;

    RETURN jsonb_build_object('day', CASE WHEN v_search IS NULL THEN p_day END,
        'today', v_today, 'search', v_search, 'topic', p_topic, 'counts', v_counts,
        'items', v_items);
END $$;
COMMENT ON FUNCTION app.ai_office_reports(uuid, uuid, date, text, text) IS
    'All reports in one place (DL-292): the Reports list on the AI office page: one day''s reports (back one year) with the count of each topic, or a search of all days (newest 50), as the reader''s rights allow; read-only';
"""

TRIGGERS = r"""
CREATE TRIGGER report_feed_items_append_only BEFORE UPDATE OR DELETE ON app.report_feed_items
    FOR EACH ROW EXECUTE FUNCTION app.reject_ai_office_change();
CREATE TRIGGER report_feed_items_reject_truncate BEFORE TRUNCATE ON app.report_feed_items
    FOR EACH STATEMENT EXECUTE FUNCTION app.reject_ai_office_change();

CREATE TRIGGER staff_task_events_report_feed AFTER INSERT ON app.staff_task_events
    FOR EACH ROW WHEN (NEW.event IN ('SENT', 'DONE', 'CANNOT_DO'))
    EXECUTE FUNCTION app.report_feed_copy();
CREATE TRIGGER staff_summary_runs_report_feed AFTER INSERT ON app.staff_summary_runs
    FOR EACH ROW EXECUTE FUNCTION app.report_feed_copy();
CREATE TRIGGER tenant_helper_handovers_report_feed AFTER INSERT ON app.tenant_helper_handovers
    FOR EACH ROW EXECUTE FUNCTION app.report_feed_copy();
CREATE TRIGGER front_desk_ai_handovers_report_feed AFTER INSERT ON app.front_desk_ai_handovers
    FOR EACH ROW EXECUTE FUNCTION app.report_feed_copy();
-- At the end of the transaction: the Staff bot and the AI Manager bot save who answered after
-- the answer itself.
CREATE CONSTRAINT TRIGGER telegram_contact_answers_report_feed
    AFTER INSERT ON app.telegram_contact_answers DEFERRABLE INITIALLY DEFERRED
    FOR EACH ROW EXECUTE FUNCTION app.report_feed_copy();
"""

# The reports saved before this migration, at the time each was made. The AI Manager's warnings
# are known by their fixed first words (the app writes them; the customer never does).
BACKFILL = r"""
INSERT INTO app.report_feed_items (property_id, source_key, topic, kind, made_at, work_date,
    body_en, body_km, reader, right_needed)
SELECT message.property_id, 'ai-manager:' || message.id, sorted.topic, sorted.kind,
    message.occurred_at, timezone(property.timezone_name, message.occurred_at)::date,
    CASE WHEN sorted.khmer THEN NULL ELSE left(message.body, 8000) END,
    CASE WHEN sorted.khmer THEN left(message.body, 8000) END,
    sorted.reader, sorted.right_needed
FROM app.ai_manager_messages AS message
JOIN app.properties AS property ON property.id = message.property_id
CROSS JOIN LATERAL (
    SELECT message.chat_role = 'MANAGER' AND message.body ~ '[ក-៹]' AS khmer,
        CASE WHEN message.kind IN ('MORNING_REPORT', 'DAY_REVIEW') THEN 'DAILY'
             WHEN message.body LIKE 'Urgent problem %' THEN 'URGENT'
             WHEN message.body LIKE 'Urgent repair nobody has taken:%' THEN 'URGENT'
             WHEN message.body LIKE 'Big payment received:%' THEN 'MONEY'
             WHEN message.body LIKE 'The %has used %this month''s limit%' THEN 'AI_STAFF'
             WHEN message.body LIKE '% is closed. Month note from the Accountant AI:%' THEN 'MONEY'
        END AS topic,
        CASE WHEN message.kind IN ('MORNING_REPORT', 'DAY_REVIEW') THEN message.kind
             WHEN message.body LIKE 'Urgent problem %' THEN 'URGENT_PROBLEM'
             WHEN message.body LIKE 'Urgent repair nobody has taken:%' THEN 'REPAIR_NOT_TAKEN'
             WHEN message.body LIKE 'Big payment received:%' THEN 'BIG_PAYMENT'
             WHEN message.body LIKE 'The %has used %this month''s limit%' THEN 'AI_COST'
             WHEN message.body LIKE '% is closed. Month note from the Accountant AI:%'
                 THEN 'MONTH_NOTE'
        END AS kind,
        CASE WHEN message.kind IN ('MORNING_REPORT', 'DAY_REVIEW') THEN message.chat_role
             WHEN message.body LIKE 'The %has used %this month''s limit%' THEN 'OWNER'
        END AS reader,
        CASE WHEN message.kind IN ('MORNING_REPORT', 'DAY_REVIEW') THEN NULL
             WHEN message.body LIKE 'Urgent %' THEN 'problem_reports.read'
             WHEN message.body LIKE 'Big payment received:%' THEN 'payments.read'
             WHEN message.body LIKE '% is closed. Month note from the Accountant AI:%'
                 THEN 'ledger.read'
        END AS right_needed
) AS sorted
WHERE sorted.kind IS NOT NULL
  AND (message.kind IN ('MORNING_REPORT', 'DAY_REVIEW')
       OR (message.chat_role = 'OWNER' AND message.kind IN ('WARNING', 'NOTICE')))
  AND (message.kind <> 'NOTICE' OR sorted.kind = 'MONTH_NOTE')
ON CONFLICT ON CONSTRAINT report_feed_items_once DO NOTHING;

SELECT app.report_feed_staff_summary(run.property_id, run.work_date)
FROM app.staff_summary_runs AS run;
SELECT app.report_feed_task_event(event.id)
FROM app.staff_task_events AS event WHERE event.event IN ('SENT', 'DONE', 'CANNOT_DO');
SELECT app.report_feed_handover(handover.contact_message_id)
FROM app.tenant_helper_handovers AS handover;
SELECT app.report_feed_handover(handover.contact_message_id)
FROM app.front_desk_ai_handovers AS handover;
SELECT app.report_feed_handover_answer(answer.message_id)
FROM app.telegram_contact_answers AS answer;
"""


def upgrade() -> None:
    op.execute(SCHEMA)
    op.execute(text(FUNCTIONS))
    op.execute(TRIGGERS)
    op.execute(text(BACKFILL))
    op.execute(
        "REVOKE ALL ON TABLE app.report_feed_items FROM PUBLIC, prm_runtime, prm_bootstrap"
    )
    op.execute("GRANT SELECT ON TABLE app.report_feed_items TO prm_runtime")
    for signature in INTERNAL_FUNCTIONS:
        op.execute(f"REVOKE ALL ON FUNCTION {signature} FROM PUBLIC")
    for signature in APP_FUNCTIONS:
        op.execute(f"REVOKE ALL ON FUNCTION {signature} FROM PUBLIC")
        op.execute(f"GRANT EXECUTE ON FUNCTION {signature} TO prm_runtime")


def downgrade() -> None:
    raise RuntimeError("All reports in one place migration 20270928_479 is forward-only")
