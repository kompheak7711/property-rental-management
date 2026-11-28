# ruff: noqa: E501
"""AI Manager upgrade step 3: suggestion cards and staff tasks (DL-289).

Owner (AI staff thread, AI Manager upgrade phases 1 to 5 agreed 28 and 29 Nov 2026): after each
review the AI Manager sends up to 5 suggestion cards, most urgent first, each with Give task,
Change and Not now. The first tap wins: the other chat's card shows who decided. Give task sends
the task to the employee in the Staff bot, in Khmer, with Done and Cannot do. Cannot do asks
"Why?" with Telegram's reply box, and the note goes at once to the person who gave the task. A
task still open on its due day gets one reminder at 09:00. Not now: the same thing is not
suggested again for 3 days, unless it gets more urgent. A card nobody taps closes at the end of
the next day as "Not decided". A task never changes another record by itself.

1. `app.ai_manager_suggestions` (append-only): one suggestion, with a number per Property (the
   card buttons carry it), the needs-attention line it is about, the AI's words, the task title,
   the suggested employee and due day, and the day it closes (the day after it was made).
2. `app.ai_manager_cards`: the card message of a suggestion in the Owner's or the Manager's
   chat; `app.ai_manager_card_closings`: the card was edited to its final words.
3. `app.ai_manager_suggestion_changes` (append-only): Change, per chat; the newest one counts.
4. `app.ai_manager_suggestion_decisions`: one decision per suggestion (the first tap wins):
   GIVEN (with its task), NOT_NOW, or NOT_DECIDED (nobody tapped).
5. `app.staff_tasks` (T-0001 per Property) and `app.staff_task_events` (append-only): SENT,
   DONE, WHY_ASKED, CANNOT_DO with the note, REMINDER_SENT; only one DONE or CANNOT_DO.
6. Functions for the jobs: `ai_manager_suggest`, `record_ai_manager_card`, `ai_manager_card`,
   `ai_manager_change_card`, `ai_manager_decide` (needs "Give tasks"), `ai_manager_closing_cards`,
   `ai_manager_card_closed`; for the Staff bot `telegram_staff_work_tap` ("tk:" taps, like the
   Housekeeping "hk:" taps), `telegram_staff_work_note` (the reply to "Why?") and
   `staff_task_reminders`; read-only `ai_manager_task_facts` (the TASKS area of the reviews) and
   `ai_manager_staff_tasks` (the AI's "tasks" question).
7. `app.ai_manager_undelivered` also sends the cards (only while not decided) and the Cannot do
   notes (TASK_NOTE).

Technical shape by Claude under the owner's 2026-10-23 22:30 rule. Additive, forward-only.
"""

from collections.abc import Sequence

from alembic import op

revision: str = "20270920_475"
down_revision: str | None = "20270918_474"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

SUGGEST = "app.ai_manager_suggest(uuid,text,jsonb,uuid)"
RECORD_CARD = "app.record_ai_manager_card(uuid,uuid,uuid,text,bigint,text,text)"
CARD = "app.ai_manager_card(uuid,integer,text,uuid)"
CHANGE = "app.ai_manager_change_card(uuid,integer,text,uuid,date,uuid)"
DECIDE = "app.ai_manager_decide(uuid,integer,text,text,uuid)"
CLOSING = "app.ai_manager_closing_cards(uuid,uuid)"
CLOSED = "app.ai_manager_card_closed(uuid,text)"
WORK_TAP = "app.telegram_staff_work_tap(uuid,text,bigint,bigint,text,uuid,uuid)"
WORK_NOTE = "app.telegram_staff_work_note(uuid,text,bigint,bigint,bigint,text,uuid,uuid)"
REMINDERS = "app.staff_task_reminders(uuid,uuid,uuid)"
TASK_FACTS = "app.ai_manager_task_facts(uuid,uuid,uuid[],timestamp with time zone,date)"
STAFF_TASKS = "app.ai_manager_staff_tasks(uuid,uuid,uuid[],timestamp with time zone)"
APP_FUNCTIONS = (
    SUGGEST,
    RECORD_CARD,
    CARD,
    CHANGE,
    DECIDE,
    CLOSING,
    CLOSED,
    WORK_TAP,
    WORK_NOTE,
    REMINDERS,
    TASK_FACTS,
    STAFF_TASKS,
)
INTERNAL_FUNCTIONS = (
    "app.ai_office_free_on(uuid,uuid,date)",
    "app.staff_task_chat(uuid,date)",
    "app.staff_task_buttons(uuid)",
    "app.staff_task_open(uuid)",
    "app.ai_manager_card_info(uuid,text)",
    "app.staff_task_create(uuid,text,text,uuid,text,uuid,date,uuid,text,uuid,date)",
)
TABLES = (
    "ai_manager_suggestions",
    "ai_manager_cards",
    "ai_manager_card_closings",
    "ai_manager_suggestion_changes",
    "staff_tasks",
    "staff_task_events",
    "ai_manager_suggestion_decisions",
)

SCHEMA = r"""
CREATE FUNCTION app.reject_ai_office_change() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
    RAISE EXCEPTION 'AI office records are append-only' USING ERRCODE = '55000';
END $$;

CREATE TABLE app.ai_manager_suggestions (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    property_id uuid NOT NULL REFERENCES app.properties(id) ON DELETE RESTRICT,
    suggestion_number integer NOT NULL CHECK (suggestion_number BETWEEN 1 AND 99999999),
    source text NOT NULL CHECK (source IN ('REVIEW', 'WARNING')),
    item_key text NOT NULL CHECK (char_length(item_key) BETWEEN 3 AND 160
        AND item_key ~ '^[a-z_]{2,20}:\S'),
    kind text NOT NULL CHECK (kind ~ '^[A-Z][A-Z_]{1,40}$'),
    area text NOT NULL CHECK (area ~ '^[A-Z][A-Z_]{1,20}$'),
    rank smallint NOT NULL CHECK (rank BETWEEN 0 AND 50),
    text_en text NOT NULL CHECK (char_length(btrim(text_en)) BETWEEN 1 AND 300),
    text_km text NOT NULL CHECK (char_length(btrim(text_km)) BETWEEN 1 AND 300),
    title_en text NOT NULL CHECK (char_length(btrim(title_en)) BETWEEN 1 AND 100),
    title_km text NOT NULL CHECK (char_length(btrim(title_km)) BETWEEN 1 AND 100),
    unit_id uuid REFERENCES app.units(id) ON DELETE RESTRICT,
    employee_id uuid REFERENCES app.employees(id) ON DELETE RESTRICT,
    due_on date NOT NULL,
    closes_on date NOT NULL,
    created_at timestamptz NOT NULL DEFAULT statement_timestamp(),
    created_by uuid NOT NULL REFERENCES app.actor_identities(actor_id) ON DELETE RESTRICT,
    CONSTRAINT ai_manager_suggestions_number UNIQUE (property_id, suggestion_number),
    CONSTRAINT ai_manager_suggestions_due_soon CHECK (due_on BETWEEN closes_on - 1
        AND closes_on + 6)
);
CREATE INDEX ai_manager_suggestions_item
    ON app.ai_manager_suggestions (property_id, item_key, created_at DESC);
CREATE INDEX ai_manager_suggestions_open ON app.ai_manager_suggestions (property_id, closes_on);
COMMENT ON TABLE app.ai_manager_suggestions IS
    'AI Manager upgrade (DL-289): the AI Manager''s suggestion about one needs-attention line, with the suggested employee and due day; append-only';

CREATE TABLE app.ai_manager_cards (
    message_id uuid PRIMARY KEY REFERENCES app.ai_manager_messages(id) ON DELETE RESTRICT,
    suggestion_id uuid NOT NULL REFERENCES app.ai_manager_suggestions(id) ON DELETE RESTRICT,
    chat_role text NOT NULL CHECK (chat_role IN ('OWNER', 'MANAGER')),
    language text NOT NULL CHECK (language IN ('km', 'en')),
    CONSTRAINT ai_manager_cards_one_per_chat UNIQUE (suggestion_id, chat_role)
);
COMMENT ON TABLE app.ai_manager_cards IS
    'AI Manager upgrade (DL-289): the card message of a suggestion in the Owner''s or the Manager''s chat; append-only';

CREATE TABLE app.ai_manager_card_closings (
    message_id uuid PRIMARY KEY REFERENCES app.ai_manager_cards(message_id) ON DELETE RESTRICT,
    outcome text NOT NULL CHECK (outcome IN ('EDITED', 'NOT_EDITED')),
    closed_at timestamptz NOT NULL DEFAULT statement_timestamp()
);
COMMENT ON TABLE app.ai_manager_card_closings IS
    'AI Manager upgrade (DL-289): a card was edited to its final words (or Telegram could no longer edit it); append-only';

CREATE TABLE app.ai_manager_suggestion_changes (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    change_number bigint GENERATED ALWAYS AS IDENTITY,
    suggestion_id uuid NOT NULL REFERENCES app.ai_manager_suggestions(id) ON DELETE RESTRICT,
    chat_role text NOT NULL CHECK (chat_role IN ('OWNER', 'MANAGER', 'OFFICE')),
    employee_id uuid NOT NULL REFERENCES app.employees(id) ON DELETE RESTRICT,
    due_on date NOT NULL,
    changed_by uuid NOT NULL REFERENCES app.actor_identities(actor_id) ON DELETE RESTRICT,
    changed_at timestamptz NOT NULL DEFAULT statement_timestamp()
);
CREATE INDEX ai_manager_suggestion_changes_newest
    ON app.ai_manager_suggestion_changes (suggestion_id, chat_role, change_number DESC);
COMMENT ON TABLE app.ai_manager_suggestion_changes IS
    'AI Manager upgrade (DL-289): Change on a card (another employee or due day), per chat; the newest one counts; append-only';

CREATE TABLE app.staff_tasks (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    property_id uuid NOT NULL REFERENCES app.properties(id) ON DELETE RESTRICT,
    task_number integer NOT NULL CHECK (task_number BETWEEN 1 AND 9999999),
    title_km text NOT NULL CHECK (char_length(btrim(title_km)) BETWEEN 1 AND 100),
    title_en text NOT NULL CHECK (char_length(btrim(title_en)) BETWEEN 1 AND 100),
    unit_id uuid REFERENCES app.units(id) ON DELETE RESTRICT,
    item_key text CHECK (char_length(item_key) BETWEEN 3 AND 160),
    employee_id uuid NOT NULL REFERENCES app.employees(id) ON DELETE RESTRICT,
    due_on date NOT NULL,
    suggestion_id uuid UNIQUE REFERENCES app.ai_manager_suggestions(id) ON DELETE RESTRICT,
    given_by uuid NOT NULL REFERENCES app.actor_identities(actor_id) ON DELETE RESTRICT,
    given_role text NOT NULL CHECK (given_role IN ('OWNER', 'MANAGER', 'OFFICE')),
    created_at timestamptz NOT NULL DEFAULT statement_timestamp(),
    CONSTRAINT staff_tasks_number UNIQUE (property_id, task_number)
);
CREATE INDEX staff_tasks_employee ON app.staff_tasks (property_id, employee_id, due_on);
CREATE INDEX staff_tasks_item ON app.staff_tasks (property_id, item_key);
COMMENT ON TABLE app.staff_tasks IS
    'AI Manager upgrade (DL-289): a task given to an employee (T-0001), sent in the Staff bot with Done and Cannot do; it never changes another record by itself; append-only';

CREATE TABLE app.staff_task_events (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    task_id uuid NOT NULL REFERENCES app.staff_tasks(id) ON DELETE RESTRICT,
    event text NOT NULL CHECK (event IN ('SENT', 'DONE', 'WHY_ASKED', 'CANNOT_DO',
        'REMINDER_SENT')),
    note text CHECK (char_length(btrim(note)) BETWEEN 1 AND 300),
    employee_id uuid REFERENCES app.employees(id) ON DELETE RESTRICT,
    outbox_id uuid REFERENCES app.telegram_outbox(id) ON DELETE RESTRICT,
    inbound_id text CHECK (inbound_id ~ '^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$'),
    recorded_by uuid NOT NULL REFERENCES app.actor_identities(actor_id) ON DELETE RESTRICT,
    occurred_at timestamptz NOT NULL DEFAULT statement_timestamp(),
    CONSTRAINT staff_task_events_note CHECK ((event = 'CANNOT_DO') = (note IS NOT NULL)),
    CONSTRAINT staff_task_events_sent CHECK (event NOT IN ('SENT', 'WHY_ASKED', 'REMINDER_SENT')
        OR outbox_id IS NOT NULL)
);
CREATE UNIQUE INDEX staff_task_events_one_end ON app.staff_task_events (task_id)
    WHERE event IN ('DONE', 'CANNOT_DO');
CREATE UNIQUE INDEX staff_task_events_one_sent ON app.staff_task_events (task_id)
    WHERE event = 'SENT';
CREATE UNIQUE INDEX staff_task_events_one_reminder ON app.staff_task_events (task_id)
    WHERE event = 'REMINDER_SENT';
CREATE UNIQUE INDEX staff_task_events_inbound ON app.staff_task_events (inbound_id, event)
    WHERE inbound_id IS NOT NULL;
CREATE INDEX staff_task_events_task ON app.staff_task_events (task_id, occurred_at);
CREATE INDEX staff_task_events_outbox ON app.staff_task_events (outbox_id)
    WHERE outbox_id IS NOT NULL;
COMMENT ON TABLE app.staff_task_events IS
    'AI Manager upgrade (DL-289): what happened to a staff task: sent, done, why asked, cannot do with the note, reminder sent; append-only';

CREATE TABLE app.ai_manager_suggestion_decisions (
    suggestion_id uuid PRIMARY KEY REFERENCES app.ai_manager_suggestions(id) ON DELETE RESTRICT,
    decision text NOT NULL CHECK (decision IN ('GIVEN', 'NOT_NOW', 'NOT_DECIDED')),
    chat_role text CHECK (chat_role IN ('OWNER', 'MANAGER', 'OFFICE')),
    decided_by uuid REFERENCES app.actor_identities(actor_id) ON DELETE RESTRICT,
    task_id uuid UNIQUE REFERENCES app.staff_tasks(id) ON DELETE RESTRICT,
    decided_at timestamptz NOT NULL DEFAULT statement_timestamp(),
    CONSTRAINT ai_manager_decisions_task CHECK ((decision = 'GIVEN') = (task_id IS NOT NULL)),
    CONSTRAINT ai_manager_decisions_person CHECK ((decision = 'NOT_DECIDED') = (decided_by IS NULL)
        AND (decision = 'NOT_DECIDED') = (chat_role IS NULL))
);
COMMENT ON TABLE app.ai_manager_suggestion_decisions IS
    'AI Manager upgrade (DL-289): the one decision of a suggestion (the first tap wins): task given, not now, or not decided; append-only';
"""

FUNCTIONS = r"""
-- Internal: the employee could take a task that day (as app.ai_manager_task_candidates).
CREATE FUNCTION app.ai_office_free_on(p_property uuid, p_employee uuid, p_day date)
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
    SELECT EXISTS (
        SELECT 1 FROM app.employees AS employee
        LEFT JOIN LATERAL app.hr_shift_on(employee.id, p_day) AS plan ON true
        LEFT JOIN LATERAL app.hr_entry_on(employee.id, p_day) AS entry ON true
        WHERE employee.id = p_employee AND employee.property_id = p_property
          AND app.hr_works_on(employee.id, p_day)
          AND NOT coalesce(plan.is_day_off, false)
          AND coalesce(entry.status, 'WORKED') = 'WORKED'
          AND EXISTS (SELECT 1 FROM app.employee_telegram_links AS link
                      WHERE link.employee_id = employee.id AND app.hr_link_live(link.id, p_day)))
$$;

-- Internal: the Staff bot chat of an employee (a live link), or NULL.
CREATE FUNCTION app.staff_task_chat(p_employee uuid, p_day date)
RETURNS bigint
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
    SELECT link.telegram_user_id FROM app.employee_telegram_links AS link
    WHERE link.employee_id = p_employee AND app.hr_link_live(link.id, p_day)
    ORDER BY link.created_at DESC, link.id
    LIMIT 1
$$;

-- Internal: Done and Cannot do under a task in the Staff bot.
CREATE FUNCTION app.staff_task_buttons(p_task uuid)
RETURNS jsonb
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog AS $$
    SELECT jsonb_build_array(
        jsonb_build_array(jsonb_build_object('text', '✅ រួចរាល់',
            'callback_data', 'tk:done:' || p_task)),
        jsonb_build_array(jsonb_build_object('text', '❌ មិនអាចធ្វើបាន',
            'callback_data', 'tk:cant:' || p_task)))
$$;

-- Internal: the task has no DONE or CANNOT_DO yet.
CREATE FUNCTION app.staff_task_open(p_task uuid)
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
    SELECT NOT EXISTS (SELECT 1 FROM app.staff_task_events AS done
                       WHERE done.task_id = p_task AND done.event IN ('DONE', 'CANNOT_DO'))
$$;

-- Internal: a suggestion as its cards show it in one chat.
CREATE FUNCTION app.ai_manager_card_info(p_suggestion uuid, p_chat_role text)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
    v_suggestion app.ai_manager_suggestions;
    v_zone text;
    v_employee uuid;
    v_due date;
    v_changed boolean := false;
    v_chosen jsonb;
    v_decision jsonb;
    v_cards jsonb;
BEGIN
    SELECT suggestion.* INTO v_suggestion FROM app.ai_manager_suggestions AS suggestion
    WHERE suggestion.id = p_suggestion;
    IF NOT FOUND THEN
        RETURN jsonb_build_object('found', false);
    END IF;
    SELECT property.timezone_name INTO v_zone FROM app.properties AS property
    WHERE property.id = v_suggestion.property_id;
    SELECT change.employee_id, change.due_on, true INTO v_employee, v_due, v_changed
    FROM app.ai_manager_suggestion_changes AS change
    WHERE change.suggestion_id = p_suggestion AND change.chat_role = p_chat_role
    ORDER BY change.change_number DESC LIMIT 1;
    IF NOT coalesce(v_changed, false) THEN
        v_employee := v_suggestion.employee_id;
        v_due := v_suggestion.due_on;
        v_changed := false;
    END IF;
    SELECT jsonb_build_object('employee_id', employee.id, 'name_en', employee.name_en,
            'name_km', employee.name_km, 'job', title.name_en, 'job_km', title.name_km)
    INTO v_chosen
    FROM app.employees AS employee
    LEFT JOIN LATERAL app.hr_job_on(employee.id, v_due) AS job ON true
    LEFT JOIN app.job_titles AS title ON title.id = job.job_title_id
    WHERE employee.id = v_employee;
    SELECT jsonb_build_object('decision', decision.decision, 'chat_role', decision.chat_role,
            'decided_at', decision.decided_at, 'decided_by', decision.decided_by,
            'decided_by_name', account.display_name,
            'task', CASE WHEN task.id IS NULL THEN NULL ELSE jsonb_build_object(
                'task_id', task.id, 'number', 'T-' || lpad(task.task_number::text, 4, '0'),
                'employee_id', task.employee_id, 'name_en', worker.name_en,
                'name_km', worker.name_km, 'due_on', task.due_on) END)
    INTO v_decision
    FROM app.ai_manager_suggestion_decisions AS decision
    LEFT JOIN app.user_accounts AS account ON account.actor_id = decision.decided_by
    LEFT JOIN app.staff_tasks AS task ON task.id = decision.task_id
    LEFT JOIN app.employees AS worker ON worker.id = task.employee_id
    WHERE decision.suggestion_id = p_suggestion;
    SELECT coalesce(jsonb_agg(jsonb_build_object('message_id', card.message_id,
            'chat_role', card.chat_role, 'language', card.language, 'body', message.body,
            'telegram_user_id', message.telegram_user_id,
            'telegram_message_id', (SELECT delivery.telegram_message_id
                FROM app.ai_manager_deliveries AS delivery
                WHERE delivery.message_id = card.message_id AND delivery.outcome = 'SENT'
                LIMIT 1),
            'closed', EXISTS (SELECT 1 FROM app.ai_manager_card_closings AS closing
                              WHERE closing.message_id = card.message_id))
        ORDER BY card.chat_role), '[]'::jsonb)
    INTO v_cards
    FROM app.ai_manager_cards AS card
    JOIN app.ai_manager_messages AS message ON message.id = card.message_id
    WHERE card.suggestion_id = p_suggestion;
    RETURN jsonb_build_object('found', true, 'suggestion_id', v_suggestion.id,
        'number', v_suggestion.suggestion_number, 'source', v_suggestion.source,
        'item_key', v_suggestion.item_key, 'kind', v_suggestion.kind,
        'area', v_suggestion.area, 'rank', v_suggestion.rank,
        'text_en', v_suggestion.text_en, 'text_km', v_suggestion.text_km,
        'title_en', v_suggestion.title_en, 'title_km', v_suggestion.title_km,
        'unit', (SELECT unit.unit_number FROM app.units AS unit
                 WHERE unit.id = v_suggestion.unit_id),
        'closes_on', v_suggestion.closes_on,
        'today', timezone(v_zone, statement_timestamp())::date,
        'chat_role', p_chat_role,
        'chosen', coalesce(v_chosen, '{}'::jsonb) || jsonb_build_object('due_on', v_due,
            'changed', v_changed),
        'decision', v_decision, 'cards', v_cards);
END $$;

-- Internal: give a task (from a suggestion now; from the AI office page in step 6).
CREATE FUNCTION app.staff_task_create(p_property uuid, p_title_km text, p_title_en text,
    p_unit uuid, p_item_key text, p_employee uuid, p_due_on date, p_suggestion uuid,
    p_role text, p_actor uuid, p_today date)
RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
    v_chat bigint;
    v_number integer;
    v_task uuid;
    v_outbox uuid;
    v_unit text;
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
        employee_id, due_on, suggestion_id, given_by, given_role)
    VALUES (p_property, v_number, btrim(p_title_km), btrim(p_title_en), p_unit, p_item_key,
        p_employee, p_due_on, p_suggestion, p_actor, p_role)
    RETURNING id INTO v_task;
    SELECT unit.unit_number INTO v_unit FROM app.units AS unit WHERE unit.id = p_unit;
    SELECT once.o_id INTO v_outbox
    FROM app.telegram_queue_once(p_property, 'STAFF', v_chat, 'staff.work_new', 'km',
        jsonb_build_object('number', 'T-' || lpad(v_number::text, 4, '0'),
            'title', btrim(p_title_km), 'where', coalesce(v_unit, '-'),
            'due', to_char(p_due_on, 'DD/MM/YYYY')),
        app.staff_task_buttons(v_task), NULL, 'task:' || v_task, p_actor) AS once;
    INSERT INTO app.staff_task_events (task_id, event, employee_id, outbox_id, recorded_by)
    VALUES (v_task, 'SENT', p_employee, v_outbox, p_actor);
    PERFORM app.product_audit(p_property, p_actor, p_today, 'staff_task.given', 'staff_task',
        v_task, 'Task given to an employee in the Staff bot', 'staff_tasks.give', NULL,
        jsonb_build_object('task_number', v_number, 'employee_id', p_employee,
            'due_on', p_due_on, 'suggestion_id', p_suggestion, 'given_role', p_role), NULL);
    RETURN v_task;
END $$;

CREATE FUNCTION app.ai_manager_suggest(p_property uuid, p_source text, p_items jsonb,
    p_actor uuid)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
    v_today date := app.require_product_right(p_actor, 'ai_office.view', p_property);
    v_item jsonb;
    v_key text;
    v_rank integer;
    v_due date;
    v_employee uuid;
    v_unit uuid;
    v_number integer;
    v_id uuid;
    v_made jsonb := '[]'::jsonb;
    v_skipped integer := 0;
BEGIN
    IF p_source IS NULL OR p_source NOT IN ('REVIEW', 'WARNING')
        OR jsonb_typeof(p_items) IS DISTINCT FROM 'array' OR jsonb_array_length(p_items) > 10 THEN
        RAISE EXCEPTION 'The suggestions are not valid' USING ERRCODE = '22023',
            HINT = 'NOT_VALID';
    END IF;
    PERFORM pg_advisory_xact_lock(hashtextextended('ai_manager_suggestions:' || p_property::text,
        0));
    FOR v_item IN SELECT item.value FROM jsonb_array_elements(p_items) AS item LOOP
        IF jsonb_typeof(v_item) IS DISTINCT FROM 'object'
            OR jsonb_typeof(v_item -> 'key') IS DISTINCT FROM 'string'
            OR jsonb_typeof(v_item -> 'rank') IS DISTINCT FROM 'number'
            OR jsonb_typeof(v_item -> 'employee_id') NOT IN ('string', 'null')
            OR jsonb_typeof(v_item -> 'due_on') NOT IN ('string', 'null')
            OR jsonb_typeof(v_item -> 'unit') NOT IN ('string', 'null') THEN
            RAISE EXCEPTION 'A suggestion is not valid' USING ERRCODE = '22023',
                HINT = 'NOT_VALID';
        END IF;
        v_key := v_item ->> 'key';
        v_rank := (v_item ->> 'rank')::numeric::integer;
        v_due := (v_item ->> 'due_on')::date;
        IF v_due IS NOT NULL AND (v_due < v_today OR v_due > v_today + 7) THEN
            RAISE EXCEPTION 'The due day must be within the next 7 days' USING ERRCODE = '22023',
                HINT = 'OUT_OF_RANGE';
        END IF;
        v_due := coalesce(v_due, CASE WHEN v_rank <= 1 THEN v_today ELSE v_today + 1 END);
        v_employee := NULL;
        IF v_item ->> 'employee_id' IS NOT NULL THEN
            SELECT employee.id INTO v_employee FROM app.employees AS employee
            WHERE employee.id = (v_item ->> 'employee_id')::uuid
              AND employee.property_id = p_property;
            IF v_employee IS NULL THEN
                RAISE EXCEPTION 'The employee is not at this Property' USING ERRCODE = '22023',
                    HINT = 'NOT_FOUND';
            END IF;
        END IF;
        v_unit := NULL;
        IF v_item ->> 'unit' IS NOT NULL THEN
            SELECT unit.id INTO v_unit FROM app.units AS unit
            WHERE unit.property_id = p_property AND unit.unit_number = v_item ->> 'unit'
            ORDER BY unit.created_at LIMIT 1;
        END IF;
        -- Not again while the same line has a card waiting or a task open, nor for 3 days after
        -- Not now unless it is more urgent now (a smaller rank).
        IF EXISTS (SELECT 1 FROM app.ai_manager_suggestions AS waiting
                   WHERE waiting.property_id = p_property AND waiting.item_key = v_key
                     AND waiting.closes_on >= v_today
                     AND NOT EXISTS (SELECT 1 FROM app.ai_manager_suggestion_decisions AS decided
                                     WHERE decided.suggestion_id = waiting.id))
            OR EXISTS (SELECT 1 FROM app.staff_tasks AS task
                       WHERE task.property_id = p_property AND task.item_key = v_key
                         AND app.staff_task_open(task.id))
            OR EXISTS (SELECT 1 FROM app.ai_manager_suggestions AS earlier
                       JOIN app.ai_manager_suggestion_decisions AS decided
                         ON decided.suggestion_id = earlier.id
                       WHERE earlier.property_id = p_property AND earlier.item_key = v_key
                         AND decided.decision = 'NOT_NOW'
                         AND decided.decided_at > statement_timestamp() - interval '3 days'
                         AND earlier.rank <= v_rank) THEN
            v_skipped := v_skipped + 1;
            CONTINUE;
        END IF;
        SELECT coalesce(max(suggestion.suggestion_number), 0) + 1 INTO v_number
        FROM app.ai_manager_suggestions AS suggestion WHERE suggestion.property_id = p_property;
        INSERT INTO app.ai_manager_suggestions (property_id, suggestion_number, source, item_key,
            kind, area, rank, text_en, text_km, title_en, title_km, unit_id, employee_id, due_on,
            closes_on, created_by)
        VALUES (p_property, v_number, p_source, v_key, v_item ->> 'kind', v_item ->> 'area',
            v_rank, btrim(v_item ->> 'text_en'), btrim(v_item ->> 'text_km'),
            btrim(v_item ->> 'title_en'), btrim(v_item ->> 'title_km'), v_unit, v_employee, v_due,
            v_today + 1, p_actor)
        RETURNING id INTO v_id;
        v_made := v_made || jsonb_build_object('suggestion_id', v_id, 'number', v_number,
            'key', v_key);
    END LOOP;
    RETURN jsonb_build_object('made', v_made, 'skipped', v_skipped);
END $$;
COMMENT ON FUNCTION app.ai_manager_suggest(uuid, text, jsonb, uuid) IS
    'AI Manager upgrade (DL-289): saves the suggestions of a review or warning, leaving out a line with a card waiting, a task open, or Not now in the last 3 days unless more urgent';

CREATE FUNCTION app.record_ai_manager_card(p_message_id uuid, p_property uuid,
    p_suggestion uuid, p_chat_role text, p_telegram_user_id bigint, p_language text,
    p_body text)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM app.ai_manager_suggestions AS suggestion
                   WHERE suggestion.id = p_suggestion AND suggestion.property_id = p_property)
        OR p_chat_role IS NULL OR p_chat_role NOT IN ('OWNER', 'MANAGER')
        OR p_language IS NULL OR p_language NOT IN ('km', 'en') THEN
        RAISE EXCEPTION 'The card is not valid' USING ERRCODE = '22023', HINT = 'NOT_VALID';
    END IF;
    INSERT INTO app.ai_manager_messages (id, property_id, kind, chat_role, telegram_user_id,
        body)
    VALUES (p_message_id, p_property, 'SUGGESTION', p_chat_role, p_telegram_user_id, p_body)
    ON CONFLICT (id) DO NOTHING;
    IF NOT FOUND THEN
        RETURN jsonb_build_object('saved', false);
    END IF;
    INSERT INTO app.ai_manager_cards (message_id, suggestion_id, chat_role, language)
    VALUES (p_message_id, p_suggestion, p_chat_role, p_language);
    RETURN jsonb_build_object('saved', true);
END $$;
COMMENT ON FUNCTION app.record_ai_manager_card(uuid, uuid, uuid, text, bigint, text, text) IS
    'AI Manager upgrade (DL-289): saves a suggestion card in the Owner''s or the Manager''s chat (sent by the job)';

CREATE FUNCTION app.ai_manager_card(p_property uuid, p_number integer, p_chat_role text,
    p_actor uuid)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
    v_today date := app.require_product_right(p_actor, 'ai_office.view', p_property);
    v_id uuid;
BEGIN
    SELECT suggestion.id INTO v_id FROM app.ai_manager_suggestions AS suggestion
    WHERE suggestion.property_id = p_property AND suggestion.suggestion_number = p_number;
    IF v_id IS NULL THEN
        RETURN jsonb_build_object('found', false, 'today', v_today);
    END IF;
    RETURN app.ai_manager_card_info(v_id, p_chat_role);
END $$;
COMMENT ON FUNCTION app.ai_manager_card(uuid, integer, text, uuid) IS
    'AI Manager upgrade (DL-289): one suggestion as its cards show it in one chat; read-only';

CREATE FUNCTION app.ai_manager_change_card(p_property uuid, p_number integer, p_chat_role text,
    p_employee uuid, p_due_on date, p_actor uuid)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
    v_today date := app.require_product_right(p_actor, 'staff_tasks.give', p_property);
    v_suggestion app.ai_manager_suggestions;
    v_result text;
BEGIN
    IF p_chat_role IS NULL OR p_chat_role NOT IN ('OWNER', 'MANAGER', 'OFFICE') THEN
        RAISE EXCEPTION 'The chat is not valid' USING ERRCODE = '22023', HINT = 'NOT_VALID';
    END IF;
    IF p_due_on IS NULL OR p_due_on < v_today OR p_due_on > v_today + 7 THEN
        RAISE EXCEPTION 'The due day must be within the next 7 days' USING ERRCODE = '22023',
            HINT = 'OUT_OF_RANGE';
    END IF;
    SELECT suggestion.* INTO v_suggestion FROM app.ai_manager_suggestions AS suggestion
    WHERE suggestion.property_id = p_property AND suggestion.suggestion_number = p_number
    FOR UPDATE;
    IF NOT FOUND THEN
        RETURN jsonb_build_object('result', 'NOT_FOUND');
    END IF;
    IF EXISTS (SELECT 1 FROM app.ai_manager_suggestion_decisions AS decided
               WHERE decided.suggestion_id = v_suggestion.id) THEN
        v_result := 'DECIDED';
    ELSIF v_suggestion.closes_on < v_today THEN
        v_result := 'CLOSED';
    ELSIF NOT app.ai_office_free_on(p_property, p_employee, p_due_on) THEN
        v_result := 'NOT_FREE';
    ELSE
        INSERT INTO app.ai_manager_suggestion_changes (suggestion_id, chat_role, employee_id,
            due_on, changed_by)
        VALUES (v_suggestion.id, p_chat_role, p_employee, p_due_on, p_actor);
        v_result := 'CHANGED';
    END IF;
    RETURN jsonb_build_object('result', v_result,
        'card', app.ai_manager_card_info(v_suggestion.id, p_chat_role));
END $$;
COMMENT ON FUNCTION app.ai_manager_change_card(uuid, integer, text, uuid, date, uuid) IS
    'AI Manager upgrade (DL-289): Change on a card: another employee who can work that day, or another due day within 7 days';

CREATE FUNCTION app.ai_manager_decide(p_property uuid, p_number integer, p_decision text,
    p_chat_role text, p_actor uuid)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
    v_today date := app.require_product_right(p_actor, 'staff_tasks.give', p_property);
    v_suggestion app.ai_manager_suggestions;
    v_employee uuid;
    v_due date;
    v_found boolean;
    v_task uuid;
    v_result text;
BEGIN
    IF p_decision IS NULL OR p_decision NOT IN ('GIVEN', 'NOT_NOW')
        OR p_chat_role IS NULL OR p_chat_role NOT IN ('OWNER', 'MANAGER', 'OFFICE') THEN
        RAISE EXCEPTION 'The decision is not valid' USING ERRCODE = '22023', HINT = 'NOT_VALID';
    END IF;
    SELECT suggestion.* INTO v_suggestion FROM app.ai_manager_suggestions AS suggestion
    WHERE suggestion.property_id = p_property AND suggestion.suggestion_number = p_number
    FOR UPDATE;
    IF NOT FOUND THEN
        RETURN jsonb_build_object('result', 'NOT_FOUND');
    END IF;
    IF EXISTS (SELECT 1 FROM app.ai_manager_suggestion_decisions AS decided
               WHERE decided.suggestion_id = v_suggestion.id) THEN
        v_result := 'ALREADY';
    ELSIF v_suggestion.closes_on < v_today THEN
        INSERT INTO app.ai_manager_suggestion_decisions (suggestion_id, decision)
        VALUES (v_suggestion.id, 'NOT_DECIDED');
        v_result := 'CLOSED';
    ELSIF p_decision = 'NOT_NOW' THEN
        INSERT INTO app.ai_manager_suggestion_decisions (suggestion_id, decision, chat_role,
            decided_by)
        VALUES (v_suggestion.id, 'NOT_NOW', p_chat_role, p_actor);
        PERFORM app.product_audit(p_property, p_actor, v_today, 'ai_manager.suggestion.not_now',
            'ai_manager_suggestion', v_suggestion.id, 'AI Manager suggestion: Not now',
            'staff_tasks.give', NULL, jsonb_build_object('decision', 'NOT_NOW',
                'chat_role', p_chat_role, 'item_key', v_suggestion.item_key), NULL);
        v_result := 'NOT_NOW';
    ELSE
        SELECT change.employee_id, change.due_on, true INTO v_employee, v_due, v_found
        FROM app.ai_manager_suggestion_changes AS change
        WHERE change.suggestion_id = v_suggestion.id AND change.chat_role = p_chat_role
        ORDER BY change.change_number DESC LIMIT 1;
        IF NOT coalesce(v_found, false) THEN
            v_employee := v_suggestion.employee_id;
            v_due := v_suggestion.due_on;
        END IF;
        v_due := greatest(v_due, v_today);
        IF v_employee IS NULL THEN
            v_result := 'NO_PERSON';
        ELSIF NOT app.ai_office_free_on(p_property, v_employee, v_due) THEN
            v_result := 'NOT_FREE';
        ELSE
            v_task := app.staff_task_create(p_property, v_suggestion.title_km,
                v_suggestion.title_en, v_suggestion.unit_id, v_suggestion.item_key, v_employee,
                v_due, v_suggestion.id, p_chat_role, p_actor, v_today);
            INSERT INTO app.ai_manager_suggestion_decisions (suggestion_id, decision, chat_role,
                decided_by, task_id)
            VALUES (v_suggestion.id, 'GIVEN', p_chat_role, p_actor, v_task);
            v_result := 'GIVEN';
        END IF;
    END IF;
    RETURN jsonb_build_object('result', v_result,
        'card', app.ai_manager_card_info(v_suggestion.id, p_chat_role));
END $$;
COMMENT ON FUNCTION app.ai_manager_decide(uuid, integer, text, text, uuid) IS
    'AI Manager upgrade (DL-289): Give task or Not now on a card; the first tap wins (one decision per suggestion)';

CREATE FUNCTION app.ai_manager_closing_cards(p_property uuid, p_actor uuid)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
    v_today date := app.require_product_right(p_actor, 'ai_office.view', p_property);
    v_found jsonb;
BEGIN
    -- A card nobody tapped closes at the end of the next day.
    INSERT INTO app.ai_manager_suggestion_decisions (suggestion_id, decision)
    SELECT suggestion.id, 'NOT_DECIDED' FROM app.ai_manager_suggestions AS suggestion
    WHERE suggestion.property_id = p_property AND suggestion.closes_on < v_today
      AND NOT EXISTS (SELECT 1 FROM app.ai_manager_suggestion_decisions AS decided
                      WHERE decided.suggestion_id = suggestion.id)
    ON CONFLICT (suggestion_id) DO NOTHING;
    SELECT coalesce(jsonb_agg(app.ai_manager_card_info(waiting.suggestion_id, waiting.chat_role)
            || jsonb_build_object('message_id', waiting.message_id,
                'telegram_message_id', waiting.telegram_message_id,
                'telegram_user_id', waiting.telegram_user_id,
                'language', waiting.language, 'body', waiting.body)
            ORDER BY waiting.decided_at, waiting.message_id), '[]'::jsonb)
    INTO v_found
    FROM (
        SELECT card.message_id, card.suggestion_id, card.chat_role, card.language, message.body,
            message.telegram_user_id, decided.decided_at, sent.telegram_message_id
        FROM app.ai_manager_cards AS card
        JOIN app.ai_manager_suggestions AS suggestion ON suggestion.id = card.suggestion_id
        JOIN app.ai_manager_suggestion_decisions AS decided
          ON decided.suggestion_id = card.suggestion_id
        JOIN app.ai_manager_messages AS message ON message.id = card.message_id
        CROSS JOIN LATERAL (SELECT delivery.telegram_message_id
                            FROM app.ai_manager_deliveries AS delivery
                            WHERE delivery.message_id = card.message_id
                              AND delivery.outcome = 'SENT' LIMIT 1) AS sent
        WHERE suggestion.property_id = p_property
          AND NOT EXISTS (SELECT 1 FROM app.ai_manager_card_closings AS closing
                          WHERE closing.message_id = card.message_id)
        ORDER BY decided.decided_at, card.message_id
        LIMIT 20
    ) AS waiting;
    RETURN v_found;
END $$;
COMMENT ON FUNCTION app.ai_manager_closing_cards(uuid, uuid) IS
    'AI Manager upgrade (DL-289): closes the cards nobody tapped by the end of the next day, and gives the sent cards whose suggestion is decided but not yet edited';

CREATE FUNCTION app.ai_manager_card_closed(p_message_id uuid, p_outcome text)
RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
BEGIN
    IF p_outcome IS NULL OR p_outcome NOT IN ('EDITED', 'NOT_EDITED') THEN
        RAISE EXCEPTION 'The outcome is not valid' USING ERRCODE = '22023', HINT = 'NOT_VALID';
    END IF;
    INSERT INTO app.ai_manager_card_closings (message_id, outcome)
    SELECT card.message_id, p_outcome FROM app.ai_manager_cards AS card
    JOIN app.ai_manager_suggestion_decisions AS decided
      ON decided.suggestion_id = card.suggestion_id
    WHERE card.message_id = p_message_id
    ON CONFLICT (message_id) DO NOTHING;
    RETURN FOUND;
END $$;
COMMENT ON FUNCTION app.ai_manager_card_closed(uuid, text) IS
    'AI Manager upgrade (DL-289): a decided card was edited to its final words (once)';

CREATE FUNCTION app.telegram_staff_work_tap(p_property uuid, p_inbound text, p_user bigint,
    p_chat bigint, p_data text, p_service uuid, p_actor uuid)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
    v_day date;
    v_parts text[];
    v_task app.staff_tasks;
    v_employee uuid;
    v_result text;
    v_code text;
    v_keyboard text;
    v_outbox uuid;
    v_details jsonb;
BEGIN
    PERFORM app.require_telegram_right(p_actor, 'telegram.operate', p_property);
    v_day := app.hr_require_service(p_service, p_property);
    IF p_inbound IS NULL OR p_inbound !~ '^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$'
        OR p_user IS NULL OR p_user <= 0 OR p_chat IS NULL OR p_chat = 0 THEN
        RAISE EXCEPTION 'the tap is not valid' USING ERRCODE = '22023';
    END IF;
    v_parts := regexp_match(coalesce(p_data, ''),
        '^tk:(done|cant):([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$');
    IF v_parts IS NULL THEN
        RETURN jsonb_build_object('result', 'NOT_A_TASK');
    END IF;
    SELECT link.employee_id INTO v_employee
    FROM app.employee_telegram_links AS link
    JOIN app.employees AS employee ON employee.id = link.employee_id
    WHERE link.telegram_user_id = p_user AND employee.property_id = p_property
      AND app.hr_link_live(link.id, v_day)
    LIMIT 1;
    SELECT task.* INTO v_task FROM app.staff_tasks AS task
    WHERE task.id = v_parts[2]::uuid AND task.property_id = p_property FOR UPDATE;
    v_details := jsonb_build_object('number', 'T-' || lpad(coalesce(v_task.task_number, 0)::text,
        4, '0'), 'title', coalesce(v_task.title_km, ''));
    IF v_task.id IS NULL OR v_employee IS NULL OR v_task.employee_id <> v_employee THEN
        v_result := 'NOT_YOURS';
        v_code := 'staff.work_not_yours';
    ELSIF NOT app.staff_task_open(v_task.id) THEN
        v_result := 'CLOSED';
        v_code := 'staff.work_closed';
    ELSIF v_parts[1] = 'done' THEN
        INSERT INTO app.staff_task_events (task_id, event, employee_id, inbound_id, recorded_by)
        VALUES (v_task.id, 'DONE', v_employee, p_inbound, p_service);
        PERFORM app.product_audit(p_property, p_service, v_day, 'staff_task.done', 'staff_task',
            v_task.id, 'Task done, tapped in the Staff bot', 'staff_tasks.give', NULL,
            jsonb_build_object('event', 'DONE', 'employee_id', v_employee), NULL);
        v_result := 'DONE';
        v_code := 'staff.work_done';
    ELSE
        v_result := 'ASKED_WHY';
        v_code := 'staff.work_why';
        v_keyboard := 'force_reply';
    END IF;
    SELECT once.o_id INTO v_outbox
    FROM app.telegram_queue_once(p_property, 'STAFF', p_chat, v_code, 'km', v_details, NULL,
        v_keyboard, 'reply:' || p_inbound || ':' || 1, p_actor) AS once;
    IF v_result = 'ASKED_WHY' THEN
        INSERT INTO app.staff_task_events (task_id, event, employee_id, outbox_id, inbound_id,
            recorded_by)
        VALUES (v_task.id, 'WHY_ASKED', v_employee, v_outbox, p_inbound, p_service)
        ON CONFLICT (inbound_id, event) WHERE inbound_id IS NOT NULL DO NOTHING;
    END IF;
    RETURN jsonb_build_object('result', v_result, 'task_id', v_task.id);
END $$;
COMMENT ON FUNCTION app.telegram_staff_work_tap(uuid, text, bigint, bigint, text, uuid, uuid) IS
    'AI Manager upgrade (DL-289): Done or Cannot do tapped under a task in the Staff bot ("tk:"); Cannot do asks "Why?" with the reply box';

CREATE FUNCTION app.telegram_staff_work_note(p_property uuid, p_inbound text, p_user bigint,
    p_chat bigint, p_reply_to bigint, p_text text, p_service uuid, p_actor uuid)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
    v_day date;
    v_task_id uuid;
    v_task app.staff_tasks;
    v_employee uuid;
    v_worker app.employees;
    v_note text;
    v_result text;
    v_code text;
    v_keyboard text;
    v_outbox uuid;
    v_details jsonb;
    v_settings jsonb;
    v_account bigint;
    v_language text;
    v_number text;
BEGIN
    PERFORM app.require_telegram_right(p_actor, 'telegram.operate', p_property);
    v_day := app.hr_require_service(p_service, p_property);
    IF p_inbound IS NULL OR p_inbound !~ '^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$'
        OR p_user IS NULL OR p_user <= 0 OR p_chat IS NULL OR p_chat = 0 THEN
        RAISE EXCEPTION 'the note is not valid' USING ERRCODE = '22023';
    END IF;
    IF p_reply_to IS NULL OR p_reply_to <= 0 THEN
        RETURN jsonb_build_object('result', 'NOT_A_NOTE');
    END IF;
    -- The note answers the "Why?" message it replies to, so it is matched to the right task.
    SELECT asked.task_id INTO v_task_id
    FROM app.staff_task_events AS asked
    JOIN app.telegram_outbox AS outbox ON outbox.id = asked.outbox_id
    JOIN app.telegram_outbox_attempts AS attempt
      ON attempt.outbox_id = outbox.id AND attempt.outcome = 'SENT'
    WHERE asked.event = 'WHY_ASKED' AND outbox.property_id = p_property
      AND outbox.bot_code = 'STAFF' AND outbox.chat_id = p_chat
      AND attempt.telegram_message_id = p_reply_to
    ORDER BY asked.occurred_at DESC LIMIT 1;
    IF v_task_id IS NULL THEN
        RETURN jsonb_build_object('result', 'NOT_A_NOTE');
    END IF;
    SELECT link.employee_id INTO v_employee
    FROM app.employee_telegram_links AS link
    JOIN app.employees AS employee ON employee.id = link.employee_id
    WHERE link.telegram_user_id = p_user AND employee.property_id = p_property
      AND app.hr_link_live(link.id, v_day)
    LIMIT 1;
    SELECT task.* INTO v_task FROM app.staff_tasks AS task WHERE task.id = v_task_id FOR UPDATE;
    v_number := 'T-' || lpad(v_task.task_number::text, 4, '0');
    v_details := jsonb_build_object('number', v_number, 'title', v_task.title_km);
    v_note := left(btrim(regexp_replace(coalesce(p_text, ''), '\s+', ' ', 'g')), 300);
    IF v_employee IS NULL OR v_task.employee_id <> v_employee THEN
        v_result := 'NOT_YOURS';
        v_code := 'staff.work_not_yours';
    ELSIF NOT app.staff_task_open(v_task.id) THEN
        v_result := 'CLOSED';
        v_code := 'staff.work_closed';
    ELSIF v_note = '' THEN
        v_result := 'ASKED_AGAIN';
        v_code := 'staff.work_why';
        v_keyboard := 'force_reply';
    ELSE
        INSERT INTO app.staff_task_events (task_id, event, note, employee_id, inbound_id,
            recorded_by)
        VALUES (v_task.id, 'CANNOT_DO', v_note, v_employee, p_inbound, p_service);
        PERFORM app.product_audit(p_property, p_service, v_day, 'staff_task.cannot_do',
            'staff_task', v_task.id, 'Task cannot be done, with a note from the Staff bot',
            'staff_tasks.give', NULL,
            jsonb_build_object('event', 'CANNOT_DO', 'employee_id', v_employee), NULL);
        -- At once to the person who gave the task, in the AI Manager bot, while it is on.
        v_settings := app.ai_manager_settings(p_property);
        IF coalesce((v_settings ->> 'enabled')::boolean, false)
            AND v_task.given_role IN ('OWNER', 'MANAGER') THEN
            SELECT employee.* INTO v_worker FROM app.employees AS employee
            WHERE employee.id = v_task.employee_id;
            IF v_task.given_role = 'OWNER' THEN
                v_account := (v_settings ->> 'owner_telegram_user_id')::bigint;
                v_language := 'en';
            ELSE
                v_account := (v_settings ->> 'manager_telegram_user_id')::bigint;
                v_language := coalesce(v_settings ->> 'manager_language', 'km');
            END IF;
            IF v_account IS NOT NULL THEN
                INSERT INTO app.ai_manager_messages (id, property_id, kind, chat_role,
                    telegram_user_id, body)
                VALUES (md5('ai-manager-task-note:' || v_task.id::text)::uuid, p_property,
                    'TASK_NOTE', v_task.given_role, v_account,
                    CASE WHEN v_language = 'km' THEN
                        v_number || ' ' || coalesce(nullif(v_worker.name_km, ''),
                            v_worker.name_en) || ' មិនអាចធ្វើបាន៖ ' || v_task.title_km
                        || '។ ចំណាំ៖ ' || v_note
                    ELSE
                        v_number || ' ' || coalesce(nullif(v_worker.name_en, ''),
                            v_worker.name_km) || ' cannot do: ' || v_task.title_en
                        || '. Note: ' || v_note
                    END)
                ON CONFLICT (id) DO NOTHING;
            END IF;
        END IF;
        v_result := 'NOTED';
        v_code := 'staff.work_noted';
    END IF;
    SELECT once.o_id INTO v_outbox
    FROM app.telegram_queue_once(p_property, 'STAFF', p_chat, v_code, 'km', v_details, NULL,
        v_keyboard, 'reply:' || p_inbound || ':' || 1, p_actor) AS once;
    IF v_result = 'ASKED_AGAIN' THEN
        INSERT INTO app.staff_task_events (task_id, event, employee_id, outbox_id, inbound_id,
            recorded_by)
        VALUES (v_task.id, 'WHY_ASKED', v_employee, v_outbox, p_inbound, p_service)
        ON CONFLICT (inbound_id, event) WHERE inbound_id IS NOT NULL DO NOTHING;
    END IF;
    RETURN jsonb_build_object('result', v_result, 'task_id', v_task.id);
END $$;
COMMENT ON FUNCTION app.telegram_staff_work_note(uuid, text, bigint, bigint, bigint, text, uuid, uuid) IS
    'AI Manager upgrade (DL-289): the employee''s reply to "Why?" closes the task as Cannot do with the note, and tells the person who gave it';

CREATE FUNCTION app.staff_task_reminders(p_property uuid, p_service uuid, p_actor uuid)
RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
    v_day date;
    v_zone text;
    v_local time;
    v_task app.staff_tasks;
    v_chat bigint;
    v_outbox uuid;
    v_count integer := 0;
BEGIN
    PERFORM app.require_telegram_right(p_actor, 'telegram.operate', p_property);
    v_day := app.hr_require_service(p_service, p_property);
    SELECT property.timezone_name INTO v_zone FROM app.properties AS property
    WHERE property.id = p_property;
    v_local := timezone(v_zone, statement_timestamp())::time;
    IF v_local < time '09:00' OR v_local >= time '22:00' THEN
        RETURN 0;
    END IF;
    -- One reminder at 09:00 on the due day, for a task given before that day and still open.
    FOR v_task IN
        SELECT task.* FROM app.staff_tasks AS task
        WHERE task.property_id = p_property AND task.due_on = v_day
          AND timezone(v_zone, task.created_at)::date < v_day
          AND app.staff_task_open(task.id)
          AND NOT EXISTS (SELECT 1 FROM app.staff_task_events AS sent
                          WHERE sent.task_id = task.id AND sent.event = 'REMINDER_SENT')
        ORDER BY task.task_number
        LIMIT 50
    LOOP
        v_chat := app.staff_task_chat(v_task.employee_id, v_day);
        CONTINUE WHEN v_chat IS NULL;
        SELECT once.o_id INTO v_outbox
        FROM app.telegram_queue_once(p_property, 'STAFF', v_chat, 'staff.work_reminder', 'km',
            jsonb_build_object('number', 'T-' || lpad(v_task.task_number::text, 4, '0'),
                'title', v_task.title_km), app.staff_task_buttons(v_task.id), NULL,
            'task-reminder:' || v_task.id, p_actor) AS once;
        INSERT INTO app.staff_task_events (task_id, event, employee_id, outbox_id, recorded_by)
        VALUES (v_task.id, 'REMINDER_SENT', v_task.employee_id, v_outbox, p_service);
        v_count := v_count + 1;
    END LOOP;
    RETURN v_count;
END $$;
COMMENT ON FUNCTION app.staff_task_reminders(uuid, uuid, uuid) IS
    'AI Manager upgrade (DL-289): one 09:00 reminder in the Staff bot for each task still open on its due day';

CREATE FUNCTION app.ai_manager_task_facts(p_actor uuid, p_property uuid, p_allowed uuid[],
    p_at timestamptz, p_day date)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
    v_zone text := app.report_actor_property(p_actor, p_property, p_allowed);
    v_today date;
    v_team jsonb;
    v_items jsonb;
BEGIN
    IF p_at IS NULL OR NOT isfinite(p_at) OR p_day IS NULL THEN
        RAISE EXCEPTION 'A moment and a day are needed' USING ERRCODE = '22023',
            HINT = 'OUT_OF_RANGE';
    END IF;
    v_today := timezone(v_zone, p_at)::date;
    IF p_day > v_today OR p_day < v_today - 366 THEN
        RAISE EXCEPTION 'The day must be within a year before today' USING ERRCODE = '22023',
            HINT = 'OUT_OF_RANGE';
    END IF;
    SELECT jsonb_build_object(
        'given', count(*) FILTER (WHERE timezone(v_zone, task.created_at)::date = p_day),
        'done', count(*) FILTER (WHERE timezone(v_zone, ended.occurred_at)::date = p_day
            AND ended.event = 'DONE'),
        'cannot_do', count(*) FILTER (WHERE timezone(v_zone, ended.occurred_at)::date = p_day
            AND ended.event = 'CANNOT_DO'),
        'open_now', count(*) FILTER (WHERE ended.event IS NULL),
        'late_now', count(*) FILTER (WHERE ended.event IS NULL AND task.due_on < v_today))
    INTO v_team
    FROM app.staff_tasks AS task
    LEFT JOIN LATERAL (SELECT done.event, done.occurred_at FROM app.staff_task_events AS done
                       WHERE done.task_id = task.id AND done.event IN ('DONE', 'CANNOT_DO')
                       LIMIT 1) AS ended ON true
    WHERE task.property_id = p_property;
    SELECT coalesce(jsonb_agg(line ORDER BY line ->> 'key'), '[]'::jsonb) INTO v_items
    FROM (
        SELECT jsonb_build_object('key', 'task:T-' || lpad(task.task_number::text, 4, '0'),
                'kind', 'TASK_LATE', 'area', 'TASKS', 'rank', 3, 'since', task.due_on,
                'number', 'T-' || lpad(task.task_number::text, 4, '0'), 'title', task.title_en,
                'unit', unit.unit_number,
                'employee', coalesce(nullif(worker.name_en, ''), worker.name_km),
                'due', task.due_on, 'days_late', v_today - task.due_on) AS line
        FROM app.staff_tasks AS task
        JOIN app.employees AS worker ON worker.id = task.employee_id
        LEFT JOIN app.units AS unit ON unit.id = task.unit_id
        WHERE task.property_id = p_property AND task.due_on < v_today
          AND app.staff_task_open(task.id)
        UNION ALL
        SELECT jsonb_build_object('key', 'cannot:T-' || lpad(task.task_number::text, 4, '0'),
                'kind', 'TASK_CANNOT_DO', 'area', 'TASKS', 'rank', 3,
                'since', ended.occurred_at,
                'number', 'T-' || lpad(task.task_number::text, 4, '0'), 'title', task.title_en,
                'unit', unit.unit_number,
                'employee', coalesce(nullif(worker.name_en, ''), worker.name_km),
                'note', ended.note)
        FROM app.staff_tasks AS task
        JOIN app.staff_task_events AS ended
          ON ended.task_id = task.id AND ended.event = 'CANNOT_DO'
        JOIN app.employees AS worker ON worker.id = task.employee_id
        LEFT JOIN app.units AS unit ON unit.id = task.unit_id
        WHERE task.property_id = p_property AND ended.occurred_at > p_at - interval '2 days'
          AND ended.occurred_at <= p_at
    ) AS found;
    RETURN jsonb_build_object('team', jsonb_build_object('TASKS', v_team), 'items', v_items);
END $$;
COMMENT ON FUNCTION app.ai_manager_task_facts(uuid, uuid, uuid[], timestamptz, date) IS
    'AI Manager upgrade (DL-289): the TASKS area of the reviews: tasks given, done and cannot do that day, late tasks and recent Cannot do notes; read-only';

CREATE FUNCTION app.ai_manager_staff_tasks(p_actor uuid, p_property uuid, p_allowed uuid[],
    p_at timestamptz)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
    v_zone text := app.report_actor_property(p_actor, p_property, p_allowed);
    v_today date;
BEGIN
    IF p_at IS NULL OR NOT isfinite(p_at) THEN
        RAISE EXCEPTION 'A moment is needed' USING ERRCODE = '22023', HINT = 'OUT_OF_RANGE';
    END IF;
    v_today := timezone(v_zone, p_at)::date;
    RETURN (
        SELECT coalesce(jsonb_agg(listed.line ORDER BY listed.task_number DESC), '[]'::jsonb)
        FROM (
            SELECT task.task_number, jsonb_build_object(
                    'number', 'T-' || lpad(task.task_number::text, 4, '0'),
                    'title', task.title_en, 'unit', unit.unit_number,
                    'employee', coalesce(nullif(worker.name_en, ''), worker.name_km),
                    'due', task.due_on,
                    'status', CASE WHEN ended.event IS NOT NULL THEN ended.event
                        WHEN task.due_on < v_today THEN 'LATE' ELSE 'OPEN' END,
                    'note', ended.note, 'ended_at', ended.occurred_at,
                    'given_by', coalesce(account.display_name, task.given_role),
                    'given_at', task.created_at,
                    'ai_suggested', task.suggestion_id IS NOT NULL) AS line
            FROM app.staff_tasks AS task
            JOIN app.employees AS worker ON worker.id = task.employee_id
            LEFT JOIN app.units AS unit ON unit.id = task.unit_id
            LEFT JOIN app.user_accounts AS account ON account.actor_id = task.given_by
            LEFT JOIN LATERAL (SELECT done.event, done.note, done.occurred_at
                               FROM app.staff_task_events AS done
                               WHERE done.task_id = task.id
                                 AND done.event IN ('DONE', 'CANNOT_DO') LIMIT 1) AS ended
              ON true
            WHERE task.property_id = p_property AND task.created_at <= p_at
              AND (ended.event IS NULL OR ended.occurred_at > p_at - interval '14 days')
            ORDER BY task.task_number DESC
            LIMIT 50
        ) AS listed
    );
END $$;
COMMENT ON FUNCTION app.ai_manager_staff_tasks(uuid, uuid, uuid[], timestamptz) IS
    'AI Manager upgrade (DL-289): staff tasks open now or ended in the last 14 days, with the employee, due day and status; read-only';

CREATE OR REPLACE FUNCTION app.ai_manager_undelivered(p_property_id uuid, p_since timestamptz)
RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
    SELECT coalesce(jsonb_agg(jsonb_build_object(
            'id', waiting.id, 'occurred_at', waiting.occurred_at, 'kind', waiting.kind,
            'reply_to', waiting.reply_to, 'body', waiting.body,
            'chat_role', waiting.chat_role, 'telegram_user_id', waiting.telegram_user_id,
            'suggestion_number', waiting.suggestion_number, 'language', waiting.language)
        ORDER BY waiting.occurred_at, waiting.id), '[]'::jsonb)
    FROM (
        SELECT message.*, suggestion.suggestion_number, card.language
        FROM app.ai_manager_messages AS message
        LEFT JOIN app.ai_manager_cards AS card ON card.message_id = message.id
        LEFT JOIN app.ai_manager_suggestions AS suggestion ON suggestion.id = card.suggestion_id
        WHERE message.property_id = p_property_id
          AND message.kind IN ('ANSWER', 'LIMIT', 'NOTICE', 'MORNING_REPORT', 'WARNING', 'HELLO',
              'DAY_REVIEW', 'SUGGESTION', 'TASK_NOTE')
          AND message.occurred_at >= p_since
          -- A card decided before it was sent is not sent.
          AND (message.kind <> 'SUGGESTION' OR (card.message_id IS NOT NULL
              AND NOT EXISTS (SELECT 1 FROM app.ai_manager_suggestion_decisions AS decided
                              WHERE decided.suggestion_id = card.suggestion_id)))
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
    op.execute(SCHEMA)
    for table in TABLES:
        op.execute(
            f"CREATE TRIGGER {table}_append_only BEFORE UPDATE OR DELETE ON app.{table} "
            "FOR EACH ROW EXECUTE FUNCTION app.reject_ai_office_change()"
        )
        op.execute(
            f"CREATE TRIGGER {table}_reject_truncate BEFORE TRUNCATE ON app.{table} "
            "FOR EACH STATEMENT EXECUTE FUNCTION app.reject_ai_office_change()"
        )
        op.execute(f"REVOKE ALL ON TABLE app.{table} FROM PUBLIC, prm_runtime, prm_bootstrap")
        op.execute(f"GRANT SELECT ON TABLE app.{table} TO prm_runtime")
    op.execute(FUNCTIONS)
    for signature in INTERNAL_FUNCTIONS:
        op.execute(f"REVOKE ALL ON FUNCTION {signature} FROM PUBLIC")
    for signature in APP_FUNCTIONS:
        op.execute(f"REVOKE ALL ON FUNCTION {signature} FROM PUBLIC")
        op.execute(f"GRANT EXECUTE ON FUNCTION {signature} TO prm_runtime")


def downgrade() -> None:
    raise RuntimeError("AI Manager upgrade migration 20270920_475 is forward-only")
