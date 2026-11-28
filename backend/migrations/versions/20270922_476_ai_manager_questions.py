# ruff: noqa: E501
"""AI Manager upgrade step 4: questions to employees and the Front desk hand-over (DL-290).

Owner (AI staff thread, AI Manager upgrade phases 1 to 5 agreed 28 and 29 Nov 2026):

Questions to employees (flow 6). While making a review, the app sees a fact is missing and asks
the employee who knows, in the Staff bot, in Khmer, with Yes, No and Write an answer. Only in
office hours, at most 3 questions per employee a day, and one question about the same thing to
the same person ever. The answer is saved and shows in the next review; no answer in 2 office
hours shows as "no answer". The bot does not ask again. An answer never changes a record.

The Front desk hand-over (flow 7). A tenant's or a new customer's question the Tenant helper or
the Front desk AI cannot answer still goes to Contact office. In office hours it also goes to the
Front desk employees on duty in the Staff bot (linked, checked in today and not checked out; when
nobody has checked in, all linked Front desk employees): the AI's summary, who asks, their words,
and Reply. Reply opens the reply box; the bot shows the answer back with Send and Change, so
nothing goes by mistake. Send answers through Contact office (`telegram_contact_answer`, so a
question is answered once), marked "Reply from the office", and the history names the employee.
The other employees' messages change to "Answered by Sophea". With no answer after 2 office
hours, the Manager gets it in the AI Manager bot with Reply, and answers the same way.

1. `app.ai_manager_questions` and `app.ai_manager_question_events` (append-only): the question,
   who was asked, and Write an answer asked or the one answer (Yes, No or the typed words). A
   trigger keeps the rules that must never break: office hours only, at most 3 a day.
2. `app.front_desk_handover_sends` (append-only): who got a hand-over (a Front desk employee in
   the Staff bot, or the Manager in the AI Manager bot); `app.front_desk_reply_events`
   (append-only): Reply asked, each answer draft, and the one Send, naming the employee;
   `app.front_desk_handover_closings`: an employee's message was edited to "Answered by ...".
3. Job functions: `ai_manager_ask_employees` (from the review), `front_desk_handovers_send`
   (every run), `front_desk_handover_closing` and `front_desk_handover_closed`; for the Staff bot
   `telegram_staff_question_tap` ("aq:" taps), `telegram_staff_handover_tap` ("fd:" taps) and
   `telegram_staff_reply` (the reply box); for the AI Manager bot `front_desk_manager_tap`
   ("am:fd:" taps) and `front_desk_manager_reply`; read-only `ai_manager_question_facts` (the
   answers in the reviews).
4. `app.ai_manager_undelivered` also sends the hand-overs to the Manager (HANDOVER, with Reply),
   the reply box and the answer drafts; `app.telegram_contact_page` names the employee who
   answered from the Staff bot (and says Staff bot or AI Manager bot).

Everything here works only while the AI Manager is on (Claude's choice: one switch for the AI
office). Technical shape by Claude under the owner's 2026-10-23 22:30 rule. Additive,
forward-only.
"""

from collections.abc import Sequence

from alembic import op
from sqlalchemy import text

revision: str = "20270922_476"
down_revision: str | None = "20270920_475"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

ASK = "app.ai_manager_ask_employees(uuid,uuid)"
QUESTION_TAP = "app.telegram_staff_question_tap(uuid,text,bigint,bigint,text,uuid,uuid)"
HANDOVER_TAP = "app.telegram_staff_handover_tap(uuid,text,bigint,bigint,text,uuid,uuid)"
STAFF_REPLY = "app.telegram_staff_reply(uuid,text,bigint,bigint,bigint,text,uuid,uuid)"
HANDOVERS_SEND = "app.front_desk_handovers_send(uuid,uuid)"
CLOSING = "app.front_desk_handover_closing(uuid,uuid)"
CLOSED = "app.front_desk_handover_closed(uuid,text)"
MANAGER_TAP = "app.front_desk_manager_tap(uuid,text,text,uuid)"
MANAGER_REPLY = "app.front_desk_manager_reply(uuid,bigint,text,text,uuid)"
QUESTION_FACTS = "app.ai_manager_question_facts(uuid,uuid,uuid[],timestamp with time zone,date)"
CONTACT_PAGE = "app.telegram_contact_page(uuid,uuid)"
APP_FUNCTIONS = (
    ASK,
    QUESTION_TAP,
    HANDOVER_TAP,
    STAFF_REPLY,
    HANDOVERS_SEND,
    CLOSING,
    CLOSED,
    MANAGER_TAP,
    MANAGER_REPLY,
    QUESTION_FACTS,
)
INTERNAL_FUNCTIONS = (
    "app.ai_office_open(uuid,timestamp with time zone)",
    "app.ai_manager_question_buttons(uuid)",
    "app.front_desk_on_duty(uuid,date)",
    "app.front_desk_handover_card(uuid)",
    "app.front_desk_answered_by(uuid)",
    "app.front_desk_manager_words(text,text)",
)
TABLES = (
    "ai_manager_questions",
    "ai_manager_question_events",
    "front_desk_handover_sends",
    "front_desk_reply_events",
    "front_desk_handover_closings",
)
CONTACT_BY_BEFORE = "'by', app.telegram_user_name(answer.answered_by)) END) AS body"
CONTACT_BY_AFTER = (
    "'by', COALESCE(replied.name, app.telegram_user_name(answer.answered_by)),\n"
    "                    'via', replied.via) END) AS body"
)
CONTACT_JOIN_BEFORE = (
    "LEFT JOIN app.telegram_contact_answers AS answer ON answer.message_id = message.id"
)
CONTACT_JOIN_AFTER = """LEFT JOIN app.telegram_contact_answers AS answer ON answer.message_id = message.id
            LEFT JOIN LATERAL (
                SELECT CASE WHEN sent.recipient = 'STAFF'
                            THEN COALESCE(NULLIF(worker.name_en, ''), worker.name_km) END AS name,
                       CASE WHEN sent.recipient = 'STAFF' THEN 'STAFF_BOT'
                            ELSE 'MANAGER_BOT' END AS via
                FROM app.front_desk_reply_events AS sent
                LEFT JOIN app.employees AS worker ON worker.id = sent.employee_id
                WHERE sent.contact_message_id = message.id AND sent.event = 'SENT'
            ) AS replied ON true"""

SCHEMA = r"""
CREATE TABLE app.ai_manager_questions (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    property_id uuid NOT NULL REFERENCES app.properties(id) ON DELETE RESTRICT,
    item_key text NOT NULL CHECK (char_length(item_key) BETWEEN 3 AND 160
        AND item_key ~ '^[a-z_]{2,20}:\S'),
    area text NOT NULL CHECK (area IN ('CLEANING', 'REPAIRS')),
    employee_id uuid NOT NULL REFERENCES app.employees(id) ON DELETE RESTRICT,
    asked_on date NOT NULL,
    body_en text NOT NULL CHECK (char_length(btrim(body_en)) BETWEEN 1 AND 300),
    body_km text NOT NULL CHECK (char_length(btrim(body_km)) BETWEEN 1 AND 300),
    outbox_id uuid NOT NULL UNIQUE REFERENCES app.telegram_outbox(id) ON DELETE RESTRICT,
    created_at timestamptz NOT NULL DEFAULT statement_timestamp(),
    created_by uuid NOT NULL REFERENCES app.actor_identities(actor_id) ON DELETE RESTRICT,
    CONSTRAINT ai_manager_questions_once UNIQUE (property_id, item_key, employee_id)
);
CREATE INDEX ai_manager_questions_day ON app.ai_manager_questions (employee_id, asked_on);
CREATE INDEX ai_manager_questions_item
    ON app.ai_manager_questions (property_id, item_key, created_at DESC);
COMMENT ON TABLE app.ai_manager_questions IS
    'AI Manager upgrade (DL-290): a question to an employee in the Staff bot about a needs-attention line (office hours only, at most 3 a day, once per line and person); append-only';

CREATE TABLE app.ai_manager_question_events (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    question_id uuid NOT NULL REFERENCES app.ai_manager_questions(id) ON DELETE RESTRICT,
    event text NOT NULL CHECK (event IN ('REPLY_ASKED', 'ANSWERED')),
    answer text CHECK (answer IN ('YES', 'NO', 'TEXT')),
    note text CHECK (char_length(btrim(note)) BETWEEN 1 AND 300),
    outbox_id uuid REFERENCES app.telegram_outbox(id) ON DELETE RESTRICT,
    inbound_id text CHECK (inbound_id ~ '^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$'),
    recorded_by uuid NOT NULL REFERENCES app.actor_identities(actor_id) ON DELETE RESTRICT,
    occurred_at timestamptz NOT NULL DEFAULT statement_timestamp(),
    CONSTRAINT ai_manager_question_events_answer CHECK ((event = 'ANSWERED') = (answer IS NOT NULL)),
    CONSTRAINT ai_manager_question_events_note CHECK (
        (answer IS NOT DISTINCT FROM 'TEXT') = (note IS NOT NULL)),
    CONSTRAINT ai_manager_question_events_asked CHECK (event <> 'REPLY_ASKED'
        OR outbox_id IS NOT NULL)
);
CREATE UNIQUE INDEX ai_manager_question_events_one_answer
    ON app.ai_manager_question_events (question_id) WHERE event = 'ANSWERED';
CREATE UNIQUE INDEX ai_manager_question_events_inbound
    ON app.ai_manager_question_events (inbound_id, event) WHERE inbound_id IS NOT NULL;
CREATE INDEX ai_manager_question_events_outbox ON app.ai_manager_question_events (outbox_id)
    WHERE outbox_id IS NOT NULL;
COMMENT ON TABLE app.ai_manager_question_events IS
    'AI Manager upgrade (DL-290): Write an answer asked (the reply box), or the one answer to a question: Yes, No or the typed words; append-only';

CREATE TABLE app.front_desk_handover_sends (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    contact_message_id uuid NOT NULL REFERENCES app.telegram_contact_messages(id) ON DELETE RESTRICT,
    recipient text NOT NULL CHECK (recipient IN ('STAFF', 'MANAGER')),
    employee_id uuid REFERENCES app.employees(id) ON DELETE RESTRICT,
    outbox_id uuid UNIQUE REFERENCES app.telegram_outbox(id) ON DELETE RESTRICT,
    ai_message_id uuid UNIQUE REFERENCES app.ai_manager_messages(id) ON DELETE RESTRICT,
    created_at timestamptz NOT NULL DEFAULT statement_timestamp(),
    CONSTRAINT front_desk_handover_sends_shape CHECK (
        (recipient = 'STAFF' AND employee_id IS NOT NULL AND outbox_id IS NOT NULL
            AND ai_message_id IS NULL)
        OR (recipient = 'MANAGER' AND employee_id IS NULL AND outbox_id IS NULL
            AND ai_message_id IS NOT NULL))
);
CREATE UNIQUE INDEX front_desk_handover_sends_staff
    ON app.front_desk_handover_sends (contact_message_id, employee_id) WHERE recipient = 'STAFF';
CREATE UNIQUE INDEX front_desk_handover_sends_manager
    ON app.front_desk_handover_sends (contact_message_id) WHERE recipient = 'MANAGER';
COMMENT ON TABLE app.front_desk_handover_sends IS
    'AI Manager upgrade (DL-290): a hand-over of the Tenant helper or the Front desk AI sent to a Front desk employee in the Staff bot, or after 2 office hours to the Manager in the AI Manager bot; append-only';

CREATE TABLE app.front_desk_reply_events (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    contact_message_id uuid NOT NULL REFERENCES app.telegram_contact_messages(id) ON DELETE RESTRICT,
    recipient text NOT NULL CHECK (recipient IN ('STAFF', 'MANAGER')),
    employee_id uuid REFERENCES app.employees(id) ON DELETE RESTRICT,
    event text NOT NULL CHECK (event IN ('REPLY_ASKED', 'DRAFT', 'SENT')),
    body text CHECK (char_length(btrim(body)) BETWEEN 1 AND 600),
    draft_id uuid REFERENCES app.front_desk_reply_events(id) ON DELETE RESTRICT,
    outbox_id uuid UNIQUE REFERENCES app.telegram_outbox(id) ON DELETE RESTRICT,
    ai_message_id uuid UNIQUE REFERENCES app.ai_manager_messages(id) ON DELETE RESTRICT,
    inbound_id text CHECK (inbound_id ~ '^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$'),
    recorded_by uuid NOT NULL REFERENCES app.actor_identities(actor_id) ON DELETE RESTRICT,
    occurred_at timestamptz NOT NULL DEFAULT statement_timestamp(),
    CONSTRAINT front_desk_reply_events_who CHECK ((recipient = 'STAFF') = (employee_id IS NOT NULL)),
    CONSTRAINT front_desk_reply_events_body CHECK ((event = 'DRAFT') = (body IS NOT NULL)),
    CONSTRAINT front_desk_reply_events_draft CHECK ((event = 'SENT') = (draft_id IS NOT NULL)),
    CONSTRAINT front_desk_reply_events_message CHECK (event = 'SENT'
        OR (recipient = 'STAFF' AND outbox_id IS NOT NULL AND ai_message_id IS NULL)
        OR (recipient = 'MANAGER' AND ai_message_id IS NOT NULL AND outbox_id IS NULL))
);
CREATE UNIQUE INDEX front_desk_reply_events_one_send
    ON app.front_desk_reply_events (contact_message_id) WHERE event = 'SENT';
CREATE UNIQUE INDEX front_desk_reply_events_inbound
    ON app.front_desk_reply_events (inbound_id, event) WHERE inbound_id IS NOT NULL;
CREATE INDEX front_desk_reply_events_contact
    ON app.front_desk_reply_events (contact_message_id, occurred_at);
COMMENT ON TABLE app.front_desk_reply_events IS
    'AI Manager upgrade (DL-290): Reply asked (the reply box), each answer draft shown with Send and Change, and the one Send, naming the employee (or the Manager); append-only';

CREATE TABLE app.front_desk_handover_closings (
    send_id uuid PRIMARY KEY REFERENCES app.front_desk_handover_sends(id) ON DELETE RESTRICT,
    outcome text NOT NULL CHECK (outcome IN ('EDITED', 'NOT_EDITED')),
    closed_at timestamptz NOT NULL DEFAULT statement_timestamp()
);
COMMENT ON TABLE app.front_desk_handover_closings IS
    'AI Manager upgrade (DL-290): a Front desk employee''s hand-over message was edited to "Answered by ..." (or Telegram could no longer edit it); append-only';
"""

FUNCTIONS = r"""
-- Internal: the office is open at this moment (the office days and hours shared with the
-- Tenant helper and the Front desk AI, DL-278).
CREATE FUNCTION app.ai_office_open(p_property uuid, p_at timestamptz)
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
    SELECT app.ai_manager_office_minutes(p_property, p_at - interval '1 minute', p_at) >= 1
$$;

-- The rules that must never break: a question is made only in office hours, at most 3 for
-- one employee in a day.
CREATE FUNCTION app.ai_manager_questions_rules() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
    v_zone text;
BEGIN
    SELECT property.timezone_name INTO v_zone FROM app.properties AS property
    WHERE property.id = NEW.property_id;
    IF NEW.asked_on IS DISTINCT FROM timezone(v_zone, NEW.created_at)::date THEN
        RAISE EXCEPTION 'A question is asked on the day it is made' USING ERRCODE = '23514';
    END IF;
    IF NOT app.ai_office_open(NEW.property_id, NEW.created_at) THEN
        RAISE EXCEPTION 'Questions to employees go only in office hours' USING ERRCODE = '23514';
    END IF;
    PERFORM 1 FROM app.employees AS employee WHERE employee.id = NEW.employee_id FOR UPDATE;
    IF (SELECT count(*) FROM app.ai_manager_questions AS asked
        WHERE asked.employee_id = NEW.employee_id AND asked.asked_on = NEW.asked_on) >= 3 THEN
        RAISE EXCEPTION 'At most 3 questions to one employee in a day' USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
END $$;
CREATE TRIGGER ai_manager_questions_rules BEFORE INSERT ON app.ai_manager_questions
    FOR EACH ROW EXECUTE FUNCTION app.ai_manager_questions_rules();

-- Internal: Yes, No and Write an answer under a question in the Staff bot.
CREATE FUNCTION app.ai_manager_question_buttons(p_question uuid)
RETURNS jsonb
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog AS $$
    SELECT jsonb_build_array(
        jsonb_build_array(
            jsonb_build_object('text', '✅ បាទ/ចាស', 'callback_data', 'aq:yes:' || p_question),
            jsonb_build_object('text', '❌ ទេ', 'callback_data', 'aq:no:' || p_question)),
        jsonb_build_array(jsonb_build_object('text', '✍️ សរសេរចម្លើយ',
            'callback_data', 'aq:say:' || p_question)))
$$;

-- Internal: the Front desk employees on duty with their Staff bot chat: linked, checked in that
-- day and not checked out since; when nobody has checked in, every linked Front desk employee.
CREATE FUNCTION app.front_desk_on_duty(p_property uuid, p_day date)
RETURNS TABLE (employee_id uuid, chat_id bigint)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
    WITH linked AS (
        SELECT employee.id, app.staff_task_chat(employee.id, p_day) AS chat
        FROM app.employees AS employee
        JOIN LATERAL app.hr_job_on(employee.id, p_day) AS job ON true
        JOIN app.job_titles AS title ON title.id = job.job_title_id AND title.code = 'FRONT_DESK'
        WHERE employee.property_id = p_property AND app.hr_works_on(employee.id, p_day)
    ), on_duty AS (
        SELECT linked.id, linked.chat FROM linked
        JOIN LATERAL (SELECT max(scan.scanned_at) AS scanned FROM app.attendance_scans AS scan
                      WHERE scan.employee_id = linked.id AND scan.work_date = p_day
                        AND scan.direction = 'IN') AS checked_in ON checked_in.scanned IS NOT NULL
        WHERE linked.chat IS NOT NULL
          AND NOT EXISTS (SELECT 1 FROM app.attendance_scans AS left_work
                          WHERE left_work.employee_id = linked.id AND left_work.work_date = p_day
                            AND left_work.direction = 'OUT'
                            AND left_work.scanned_at > checked_in.scanned)
    )
    SELECT on_duty.id, on_duty.chat FROM on_duty
    UNION ALL
    SELECT linked.id, linked.chat FROM linked
    WHERE linked.chat IS NOT NULL AND NOT EXISTS (SELECT 1 FROM on_duty)
$$;

-- Internal: what the Front desk and the Manager read about a hand-over.
CREATE FUNCTION app.front_desk_handover_card(p_contact uuid)
RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
    SELECT jsonb_build_object(
        'id', message.id, 'property_id', message.property_id,
        'received_at', message.received_at,
        'source', CASE WHEN helper.contact_message_id IS NOT NULL THEN 'Tenant helper'
                       ELSE 'Front desk AI' END,
        'who_km', CASE WHEN message.bot_code = 'TENANT' THEN
                COALESCE(customer.legal_name, message.sender_name, 'អ្នកជួល')
                || COALESCE(' · បន្ទប់ ' || unit.unit_number, '')
            ELSE COALESCE(message.sender_name, 'អតិថិជន') || ' · អតិថិជនថ្មី' END,
        'who_en', CASE WHEN message.bot_code = 'TENANT' THEN
                COALESCE(customer.legal_name, message.sender_name, 'A tenant')
                || COALESCE(' · Unit ' || unit.unit_number, '')
            ELSE COALESCE(message.sender_name, 'A customer') || ' · new customer' END,
        'summary', COALESCE(helper.summary, desk.summary, '-'),
        'words', message.message,
        'translated', CASE WHEN desk.message_km IS NOT NULL
            AND desk.message_km <> message.message THEN desk.message_km END)
    FROM app.telegram_contact_messages AS message
    LEFT JOIN app.tenant_helper_handovers AS helper ON helper.contact_message_id = message.id
    LEFT JOIN app.front_desk_ai_handovers AS desk ON desk.contact_message_id = message.id
    LEFT JOIN app.tenant_telegram_links AS link ON link.id = message.link_id
    LEFT JOIN app.customers AS customer ON customer.id = link.customer_id
    LEFT JOIN app.units AS unit ON unit.id = link.unit_id
    WHERE message.id = p_contact
      AND (helper.contact_message_id IS NOT NULL OR desk.contact_message_id IS NOT NULL)
$$;

-- Internal: who answered a Contact office message and when, or NULL while it waits.
CREATE FUNCTION app.front_desk_answered_by(p_contact uuid)
RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
    SELECT jsonb_build_object(
        'name', COALESCE(COALESCE(NULLIF(worker.name_km, ''), worker.name_en),
            app.telegram_user_name(answer.answered_by), '-'),
        'name_en', COALESCE(COALESCE(NULLIF(worker.name_en, ''), worker.name_km),
            app.telegram_user_name(answer.answered_by), '-'),
        'time', to_char(timezone(property.timezone_name, answer.answered_at), 'HH24:MI'))
    FROM app.telegram_contact_answers AS answer
    JOIN app.telegram_contact_messages AS message ON message.id = answer.message_id
    JOIN app.properties AS property ON property.id = message.property_id
    LEFT JOIN app.front_desk_reply_events AS sent
      ON sent.contact_message_id = answer.message_id AND sent.event = 'SENT'
    LEFT JOIN app.employees AS worker ON worker.id = sent.employee_id
    WHERE answer.message_id = p_contact
$$;

-- Internal: the Manager's words in the AI Manager bot, in the Manager's language.
CREATE FUNCTION app.front_desk_manager_words(p_key text, p_language text)
RETURNS text
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog AS $$
    SELECT CASE WHEN p_language = 'en' THEN CASE p_key
            WHEN 'handover' THEN E'Nobody answered this question in 2 office hours.\nFrom: {who} ({source})\nAI summary: {summary}\nTheir words: «{words}»\n\nTap Reply to answer. Your words go to them exactly as you write them, from the office.'
            WHEN 'write' THEN '✍️ Write your answer to {who} as a reply to this message (at most 600 letters). It goes to them exactly as you write it, from the office.'
            WHEN 'too_long' THEN '✍️ Your answer is too long (at most 600 letters). Write it again, shorter, as a reply to this message.'
            WHEN 'draft' THEN E'Your answer to {who}:\n\n{text}\n\nTap Send to send it, or Change to write it again.'
            WHEN 'sent' THEN 'Sent to {who}, from the office.'
            WHEN 'answered' THEN 'This question was already answered by {name} at {time}.'
            WHEN 'old' THEN 'This is an older answer. Tap Send under your newest one.'
            WHEN 'not_yours' THEN 'This question is not for you.'
            WHEN 'owner_only' THEN 'This is for the Owner only.'
            END
        ELSE CASE p_key
            WHEN 'handover' THEN E'គ្មាននរណាឆ្លើយសំណួរនេះក្នុងរយៈពេល ២ ម៉ោងការិយាល័យ។\nពី៖ {who} ({source})\nសង្ខេប AI៖ {summary}\nពាក្យរបស់គាត់៖ «{words}»\n\nចុច «ឆ្លើយ» ដើម្បីឆ្លើយ។ ពាក្យរបស់អ្នកនឹងផ្ញើទៅគាត់ ដូចដែលអ្នកសរសេរ ពីការិយាល័យ។'
            WHEN 'write' THEN '✍️ សូមសរសេរចម្លើយទៅ {who} ជាការឆ្លើយតបលើសារនេះ (យ៉ាងច្រើន ៦០០ តួអក្សរ)។ វានឹងផ្ញើទៅគាត់ ដូចដែលអ្នកសរសេរ ពីការិយាល័យ។'
            WHEN 'too_long' THEN '✍️ ចម្លើយវែងពេក (យ៉ាងច្រើន ៦០០ តួអក្សរ)។ សូមសរសេរម្ដងទៀតឱ្យខ្លីជាងនេះ ជាការឆ្លើយតបលើសារនេះ។'
            WHEN 'draft' THEN E'ចម្លើយរបស់អ្នកទៅ {who}៖\n\n{text}\n\nចុច «ផ្ញើ» ដើម្បីផ្ញើ ឬ «កែ» ដើម្បីសរសេរម្ដងទៀត។'
            WHEN 'sent' THEN 'បានផ្ញើទៅ {who} ហើយ ពីការិយាល័យ។'
            WHEN 'answered' THEN 'សំណួរនេះបានឆ្លើយរួចហើយដោយ {name} ម៉ោង {time}។'
            WHEN 'old' THEN 'នេះជាចម្លើយចាស់។ សូមចុច «ផ្ញើ» នៅក្រោមចម្លើយថ្មីបំផុតរបស់អ្នក។'
            WHEN 'not_yours' THEN 'សំណួរនេះមិនមែនសម្រាប់អ្នកទេ។'
            WHEN 'owner_only' THEN 'នេះសម្រាប់តែម្ចាស់ប៉ុណ្ណោះ។'
            END
        END
$$;

CREATE FUNCTION app.ai_manager_ask_employees(p_property uuid, p_actor uuid)
RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
    v_settings jsonb;
    v_zone text;
    v_now timestamptz := statement_timestamp();
    v_today date;
    v_line record;
    v_id uuid;
    v_chat bigint;
    v_outbox uuid;
    v_count integer := 0;
    v_open text[] := ARRAY['RECEIVED', 'PLANNED', 'CHECKED', 'WAITING_TENANT', 'REPAIR_PLANNED',
        'WAITING_PARTS'];
BEGIN
    PERFORM app.require_telegram_right(p_actor, 'telegram.operate', p_property);
    v_settings := app.ai_manager_settings(p_property);
    IF NOT coalesce((v_settings ->> 'enabled')::boolean, false)
        OR NOT app.ai_office_open(p_property, v_now) THEN
        RETURN 0;
    END IF;
    SELECT property.timezone_name INTO v_zone FROM app.properties AS property
    WHERE property.id = p_property;
    v_today := timezone(v_zone, v_now)::date;
    -- The needs-attention lines one employee can answer with a fact, most urgent first: a past
    -- cleaning still To do (asked to the cleaner it was given to), and a repair open past the
    -- Owner's days (asked to the Technician whose name is on its visit).
    FOR v_line IN
        SELECT found.* FROM (
            SELECT 'cleaning:' || task.id AS item_key, 'CLEANING'::text AS area, 2 AS rank,
                task.task_on AS since, task.assigned_to AS employee_id,
                'បន្ទប់ ' || unit.unit_number || '៖ ការសម្អាតថ្ងៃ ' || to_char(task.task_on, 'DD/MM')
                    || ' មិនទាន់មានចម្លើយ។ តើបានសម្អាតហើយឬនៅ?' AS body_km,
                'Unit ' || unit.unit_number || ': cleaning on ' || to_char(task.task_on, 'DD/MM')
                    || ' has no answer. Was it cleaned?' AS body_en
            FROM app.housekeeping_tasks AS task
            JOIN app.units AS unit ON unit.id = task.unit_id
            WHERE task.property_id = p_property AND task.status = 'TO_DO'
              AND task.assigned_to IS NOT NULL
              AND task.task_on BETWEEN v_today - 3 AND v_today - 1
            UNION ALL
            SELECT 'repair:' || repair.report_number, 'REPAIRS',
                CASE WHEN repair.urgent THEN 1 ELSE 4 END, repair.created_on, repair.technician_id,
                'ការជួសជុល ' || repair.report_number || ' (' || repair.place_km || ') នៅបើក '
                    || repair.days_open || ' ថ្ងៃ។ តើជួសជុលរួចហើយឬនៅ?',
                'Repair ' || repair.report_number || ' (' || repair.place_en || ') is open '
                    || repair.days_open || ' days. Is it fixed?'
            FROM (
                SELECT report.report_number, (report.urgent OR report.always_urgent) AS urgent,
                    timezone(v_zone, report.created_at)::date AS created_on,
                    v_today - timezone(v_zone, report.created_at)::date AS days_open,
                    CASE WHEN report.kind = 'UNIT' THEN 'បន្ទប់ ' || unit.unit_number
                         ELSE concat_ws(' ', place.name_kh, 'ជាន់ ' || report.floor_label) END
                        AS place_km,
                    CASE WHEN report.kind = 'UNIT' THEN 'Unit ' || unit.unit_number
                         ELSE concat_ws(' ', place.name_en, 'floor ' || report.floor_label) END
                        AS place_en,
                    (SELECT min(worker.id::text)::uuid FROM app.employees AS worker
                     JOIN LATERAL app.hr_job_on(worker.id, v_today) AS job ON true
                     JOIN app.job_titles AS title
                       ON title.id = job.job_title_id AND title.code = 'TECHNICIAN'
                     WHERE worker.property_id = p_property
                       AND (lower(worker.name_en) = lower(report.technician)
                            OR worker.name_km = report.technician)
                     HAVING count(*) = 1) AS technician_id
                FROM app.problem_reports AS report
                LEFT JOIN app.units AS unit ON unit.id = report.unit_id
                LEFT JOIN app.problem_places AS place ON place.id = report.problem_place_id
                WHERE report.property_id = p_property AND report.status = ANY(v_open)
                  AND report.technician IS NOT NULL
            ) AS repair
            WHERE repair.technician_id IS NOT NULL
              AND repair.days_open >= CASE WHEN repair.urgent
                  THEN (v_settings ->> 'repair_urgent_days')::integer
                  ELSE (v_settings ->> 'repair_normal_days')::integer END
        ) AS found
        WHERE found.body_km IS NOT NULL AND found.body_en IS NOT NULL
        ORDER BY found.rank, found.since, found.item_key
        LIMIT 50
    LOOP
        CONTINUE WHEN EXISTS (SELECT 1 FROM app.ai_manager_questions AS asked
                              WHERE asked.property_id = p_property
                                AND asked.item_key = v_line.item_key
                                AND asked.employee_id = v_line.employee_id);
        CONTINUE WHEN (SELECT count(*) FROM app.ai_manager_questions AS asked
                       WHERE asked.employee_id = v_line.employee_id
                         AND asked.asked_on = v_today) >= 3;
        -- Only someone at work today, with the Staff bot.
        CONTINUE WHEN NOT app.ai_office_free_on(p_property, v_line.employee_id, v_today);
        v_chat := app.staff_task_chat(v_line.employee_id, v_today);
        CONTINUE WHEN v_chat IS NULL;
        v_id := gen_random_uuid();
        SELECT once.o_id INTO v_outbox
        FROM app.telegram_queue_once(p_property, 'STAFF', v_chat, 'staff.ask', 'km',
            jsonb_build_object('question', left(v_line.body_km, 300)),
            app.ai_manager_question_buttons(v_id), NULL, 'ai-question:' || v_id, p_actor) AS once;
        INSERT INTO app.ai_manager_questions (id, property_id, item_key, area, employee_id,
            asked_on, body_en, body_km, outbox_id, created_at, created_by)
        VALUES (v_id, p_property, v_line.item_key, v_line.area, v_line.employee_id, v_today,
            left(v_line.body_en, 300), left(v_line.body_km, 300), v_outbox, v_now, p_actor);
        v_count := v_count + 1;
    END LOOP;
    RETURN v_count;
END $$;
COMMENT ON FUNCTION app.ai_manager_ask_employees(uuid, uuid) IS
    'AI Manager upgrade (DL-290): from the review, ask the employee who knows about a past cleaning or an open repair, in the Staff bot (office hours only, at most 3 a day, once per line and person)';

CREATE FUNCTION app.telegram_staff_question_tap(p_property uuid, p_inbound text, p_user bigint,
    p_chat bigint, p_data text, p_service uuid, p_actor uuid)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
    v_day date;
    v_parts text[];
    v_question app.ai_manager_questions;
    v_employee uuid;
    v_result text;
    v_code text;
    v_keyboard text;
    v_outbox uuid;
BEGIN
    PERFORM app.require_telegram_right(p_actor, 'telegram.operate', p_property);
    v_day := app.hr_require_service(p_service, p_property);
    IF p_inbound IS NULL OR p_inbound !~ '^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$'
        OR p_user IS NULL OR p_user <= 0 OR p_chat IS NULL OR p_chat = 0 THEN
        RAISE EXCEPTION 'the tap is not valid' USING ERRCODE = '22023';
    END IF;
    v_parts := regexp_match(coalesce(p_data, ''),
        '^aq:(yes|no|say):([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$');
    IF v_parts IS NULL THEN
        RETURN jsonb_build_object('result', 'NOT_A_QUESTION');
    END IF;
    v_employee := app.hr_linked_employee(p_property, p_user, v_day);
    SELECT question.* INTO v_question FROM app.ai_manager_questions AS question
    WHERE question.id = v_parts[2]::uuid AND question.property_id = p_property FOR UPDATE;
    IF v_question.id IS NULL OR v_employee IS NULL OR v_question.employee_id <> v_employee THEN
        v_result := 'NOT_YOURS';
        v_code := 'staff.ask_not_yours';
    ELSIF EXISTS (SELECT 1 FROM app.ai_manager_question_events AS answered
                  WHERE answered.question_id = v_question.id AND answered.event = 'ANSWERED') THEN
        v_result := 'ANSWERED';
        v_code := 'staff.ask_answered';
    ELSIF v_parts[1] IN ('yes', 'no') THEN
        INSERT INTO app.ai_manager_question_events (question_id, event, answer, inbound_id,
            recorded_by)
        VALUES (v_question.id, 'ANSWERED', upper(v_parts[1]), p_inbound, p_service);
        v_result := 'SAVED';
        v_code := 'staff.ask_thanks';
    ELSE
        v_result := 'ASKED';
        v_code := 'staff.ask_write';
        v_keyboard := 'force_reply';
    END IF;
    SELECT once.o_id INTO v_outbox
    FROM app.telegram_queue_once(p_property, 'STAFF', p_chat, v_code, 'km',
        jsonb_build_object('question', coalesce(v_question.body_km, '')), NULL, v_keyboard,
        'reply:' || p_inbound || ':' || 1, p_actor) AS once;
    IF v_result = 'ASKED' THEN
        INSERT INTO app.ai_manager_question_events (question_id, event, outbox_id, inbound_id,
            recorded_by)
        VALUES (v_question.id, 'REPLY_ASKED', v_outbox, p_inbound, p_service)
        ON CONFLICT (inbound_id, event) WHERE inbound_id IS NOT NULL DO NOTHING;
    END IF;
    RETURN jsonb_build_object('result', v_result, 'question_id', v_question.id);
END $$;
COMMENT ON FUNCTION app.telegram_staff_question_tap(uuid, text, bigint, bigint, text, uuid, uuid) IS
    'AI Manager upgrade (DL-290): Yes, No or Write an answer tapped under a question in the Staff bot ("aq:"); the first answer counts';

CREATE FUNCTION app.telegram_staff_handover_tap(p_property uuid, p_inbound text, p_user bigint,
    p_chat bigint, p_data text, p_service uuid, p_actor uuid)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
    v_day date;
    v_parts text[];
    v_employee uuid;
    v_draft app.front_desk_reply_events;
    v_contact uuid;
    v_card jsonb;
    v_answered jsonb;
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
        '^fd:(say|send|edit):([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$');
    IF v_parts IS NULL THEN
        RETURN jsonb_build_object('result', 'NOT_A_HANDOVER');
    END IF;
    v_employee := app.hr_linked_employee(p_property, p_user, v_day);
    IF v_parts[1] = 'send' THEN
        SELECT draft.* INTO v_draft FROM app.front_desk_reply_events AS draft
        WHERE draft.id = v_parts[2]::uuid AND draft.event = 'DRAFT' AND draft.recipient = 'STAFF';
        v_contact := v_draft.contact_message_id;
    ELSE
        v_contact := v_parts[2]::uuid;
    END IF;
    -- One tap at a time on the same question.
    PERFORM 1 FROM app.telegram_contact_messages AS message
    WHERE message.id = v_contact AND message.property_id = p_property FOR UPDATE;
    v_card := app.front_desk_handover_card(v_contact);
    v_answered := app.front_desk_answered_by(v_contact);
    v_details := jsonb_build_object('who', coalesce(v_card ->> 'who_km', ''));
    IF v_card IS NULL OR (v_card ->> 'property_id')::uuid <> p_property OR v_employee IS NULL
        OR NOT EXISTS (SELECT 1 FROM app.front_desk_handover_sends AS sent
                       WHERE sent.contact_message_id = v_contact AND sent.recipient = 'STAFF'
                         AND sent.employee_id = v_employee)
        OR (v_parts[1] = 'send' AND v_draft.employee_id IS DISTINCT FROM v_employee) THEN
        v_result := 'NOT_YOURS';
        v_code := 'staff.handover_not_yours';
    ELSIF v_answered IS NOT NULL THEN
        v_result := 'ANSWERED';
        v_code := 'staff.handover_answered';
        v_details := v_details || jsonb_build_object('name', v_answered ->> 'name',
            'time', v_answered ->> 'time');
    ELSIF v_parts[1] IN ('say', 'edit') THEN
        v_result := 'ASKED';
        v_code := 'staff.handover_write';
        v_keyboard := 'force_reply';
    ELSIF v_draft.id <> (SELECT newest.id FROM app.front_desk_reply_events AS newest
                         WHERE newest.contact_message_id = v_contact AND newest.event = 'DRAFT'
                           AND newest.employee_id = v_employee
                         ORDER BY newest.occurred_at DESC, newest.id DESC LIMIT 1) THEN
        v_result := 'OLD_DRAFT';
        v_code := 'staff.handover_old';
    ELSE
        BEGIN
            -- Contact office answers it, so a question is answered only once and the person
            -- gets it marked "Reply from the office".
            PERFORM app.telegram_contact_answer(p_property, v_contact, 'TELEGRAM', v_draft.body,
                p_actor);
            INSERT INTO app.front_desk_reply_events (contact_message_id, recipient, employee_id,
                event, draft_id, inbound_id, recorded_by)
            VALUES (v_contact, 'STAFF', v_employee, 'SENT', v_draft.id, p_inbound, p_service);
            PERFORM app.product_audit(p_property, p_service, v_day,
                'telegram_contact.staff_answer', 'telegram_contact_message', v_contact,
                'Answered from the Staff bot by a Front desk employee', 'telegram.contact', NULL,
                jsonb_build_object('employee_id', v_employee, 'draft_id', v_draft.id), NULL);
            v_result := 'SENT';
            v_code := 'staff.handover_sent';
        EXCEPTION
            WHEN SQLSTATE '55000' THEN
                v_answered := app.front_desk_answered_by(v_contact);
                v_result := 'ANSWERED';
                v_code := 'staff.handover_answered';
                v_details := v_details || jsonb_build_object(
                    'name', coalesce(v_answered ->> 'name', '-'),
                    'time', coalesce(v_answered ->> 'time', '-'));
            WHEN SQLSTATE '42501' THEN
                -- The bot jobs' account may not answer Contact office messages.
                v_result := 'NO_RIGHT';
                v_code := 'staff.handover_not_sent';
        END;
    END IF;
    SELECT once.o_id INTO v_outbox
    FROM app.telegram_queue_once(p_property, 'STAFF', p_chat, v_code, 'km', v_details, NULL,
        v_keyboard, 'reply:' || p_inbound || ':' || 1, p_actor) AS once;
    IF v_result = 'ASKED' THEN
        INSERT INTO app.front_desk_reply_events (contact_message_id, recipient, employee_id,
            event, outbox_id, inbound_id, recorded_by)
        VALUES (v_contact, 'STAFF', v_employee, 'REPLY_ASKED', v_outbox, p_inbound, p_service)
        ON CONFLICT DO NOTHING;
    END IF;
    RETURN jsonb_build_object('result', v_result, 'contact_message_id', v_contact);
END $$;
COMMENT ON FUNCTION app.telegram_staff_handover_tap(uuid, text, bigint, bigint, text, uuid, uuid) IS
    'AI Manager upgrade (DL-290): Reply, Send or Change tapped under a hand-over in the Staff bot ("fd:"); Send answers through Contact office once and names the employee';

CREATE FUNCTION app.telegram_staff_reply(p_property uuid, p_inbound text, p_user bigint,
    p_chat bigint, p_reply_to bigint, p_text text, p_service uuid, p_actor uuid)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
    v_day date;
    v_employee uuid;
    v_question_id uuid;
    v_question app.ai_manager_questions;
    v_asked app.front_desk_reply_events;
    v_text text := btrim(regexp_replace(coalesce(p_text, ''), '[ \t]+', ' ', 'g'));
    v_card jsonb;
    v_answered jsonb;
    v_result text;
    v_code text;
    v_keyboard text;
    v_buttons jsonb;
    v_details jsonb;
    v_outbox uuid;
    v_draft uuid;
BEGIN
    PERFORM app.require_telegram_right(p_actor, 'telegram.operate', p_property);
    v_day := app.hr_require_service(p_service, p_property);
    IF p_inbound IS NULL OR p_inbound !~ '^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$'
        OR p_user IS NULL OR p_user <= 0 OR p_chat IS NULL OR p_chat = 0 THEN
        RAISE EXCEPTION 'the reply is not valid' USING ERRCODE = '22023';
    END IF;
    IF p_reply_to IS NULL OR p_reply_to <= 0 THEN
        RETURN jsonb_build_object('result', 'NOT_A_REPLY');
    END IF;
    v_employee := app.hr_linked_employee(p_property, p_user, v_day);

    -- The answer to a question's "Write an answer", matched by the message it replies to.
    SELECT asked.question_id INTO v_question_id
    FROM app.ai_manager_question_events AS asked
    JOIN app.telegram_outbox AS outbox ON outbox.id = asked.outbox_id
    JOIN app.telegram_outbox_attempts AS attempt
      ON attempt.outbox_id = outbox.id AND attempt.outcome = 'SENT'
    WHERE asked.event = 'REPLY_ASKED' AND outbox.property_id = p_property
      AND outbox.bot_code = 'STAFF' AND outbox.chat_id = p_chat
      AND attempt.telegram_message_id = p_reply_to
    ORDER BY asked.occurred_at DESC LIMIT 1;
    IF v_question_id IS NOT NULL THEN
        SELECT question.* INTO v_question FROM app.ai_manager_questions AS question
        WHERE question.id = v_question_id FOR UPDATE;
        IF v_employee IS NULL OR v_question.employee_id <> v_employee THEN
            v_result := 'NOT_YOURS';
            v_code := 'staff.ask_not_yours';
        ELSIF EXISTS (SELECT 1 FROM app.ai_manager_question_events AS answered
                      WHERE answered.question_id = v_question.id
                        AND answered.event = 'ANSWERED') THEN
            v_result := 'ANSWERED';
            v_code := 'staff.ask_answered';
        ELSIF v_text = '' THEN
            v_result := 'ASKED_AGAIN';
            v_code := 'staff.ask_write';
            v_keyboard := 'force_reply';
        ELSE
            INSERT INTO app.ai_manager_question_events (question_id, event, answer, note,
                inbound_id, recorded_by)
            VALUES (v_question.id, 'ANSWERED', 'TEXT',
                left(regexp_replace(v_text, '\s+', ' ', 'g'), 300), p_inbound, p_service);
            v_result := 'SAVED';
            v_code := 'staff.ask_thanks';
        END IF;
        SELECT once.o_id INTO v_outbox
        FROM app.telegram_queue_once(p_property, 'STAFF', p_chat, v_code, 'km',
            jsonb_build_object('question', v_question.body_km), NULL, v_keyboard,
            'reply:' || p_inbound || ':' || 1, p_actor) AS once;
        IF v_result = 'ASKED_AGAIN' THEN
            INSERT INTO app.ai_manager_question_events (question_id, event, outbox_id,
                inbound_id, recorded_by)
            VALUES (v_question.id, 'REPLY_ASKED', v_outbox, p_inbound, p_service)
            ON CONFLICT (inbound_id, event) WHERE inbound_id IS NOT NULL DO NOTHING;
        END IF;
        RETURN jsonb_build_object('result', v_result, 'question_id', v_question.id);
    END IF;

    -- The answer to a hand-over's Reply: shown back with Send and Change.
    SELECT asked.* INTO v_asked
    FROM app.front_desk_reply_events AS asked
    JOIN app.telegram_outbox AS outbox ON outbox.id = asked.outbox_id
    JOIN app.telegram_outbox_attempts AS attempt
      ON attempt.outbox_id = outbox.id AND attempt.outcome = 'SENT'
    WHERE asked.event = 'REPLY_ASKED' AND asked.recipient = 'STAFF'
      AND outbox.property_id = p_property AND outbox.bot_code = 'STAFF'
      AND outbox.chat_id = p_chat AND attempt.telegram_message_id = p_reply_to
    ORDER BY asked.occurred_at DESC LIMIT 1;
    IF v_asked.id IS NULL THEN
        RETURN jsonb_build_object('result', 'NOT_A_REPLY');
    END IF;
    PERFORM 1 FROM app.telegram_contact_messages AS message
    WHERE message.id = v_asked.contact_message_id FOR UPDATE;
    v_card := app.front_desk_handover_card(v_asked.contact_message_id);
    v_answered := app.front_desk_answered_by(v_asked.contact_message_id);
    v_details := jsonb_build_object('who', coalesce(v_card ->> 'who_km', ''));
    IF v_employee IS NULL OR v_asked.employee_id <> v_employee THEN
        v_result := 'NOT_YOURS';
        v_code := 'staff.handover_not_yours';
    ELSIF v_answered IS NOT NULL THEN
        v_result := 'ANSWERED';
        v_code := 'staff.handover_answered';
        v_details := v_details || jsonb_build_object('name', v_answered ->> 'name',
            'time', v_answered ->> 'time');
    ELSIF v_text = '' THEN
        v_result := 'ASKED_AGAIN';
        v_code := 'staff.handover_write';
        v_keyboard := 'force_reply';
    ELSIF char_length(v_text) > 600 THEN
        v_result := 'ASKED_AGAIN';
        v_code := 'staff.handover_too_long';
        v_keyboard := 'force_reply';
    ELSE
        v_result := 'DRAFT';
        v_code := 'staff.handover_draft';
        v_draft := gen_random_uuid();
        v_details := v_details || jsonb_build_object('text', v_text);
        v_buttons := jsonb_build_array(jsonb_build_array(
            jsonb_build_object('text', '📤 ផ្ញើ', 'callback_data', 'fd:send:' || v_draft),
            jsonb_build_object('text', '✏️ កែ',
                'callback_data', 'fd:edit:' || v_asked.contact_message_id)));
    END IF;
    SELECT once.o_id INTO v_outbox
    FROM app.telegram_queue_once(p_property, 'STAFF', p_chat, v_code, 'km', v_details, v_buttons,
        v_keyboard, 'reply:' || p_inbound || ':' || 1, p_actor) AS once;
    IF v_result = 'ASKED_AGAIN' THEN
        INSERT INTO app.front_desk_reply_events (contact_message_id, recipient, employee_id,
            event, outbox_id, inbound_id, recorded_by)
        VALUES (v_asked.contact_message_id, 'STAFF', v_employee, 'REPLY_ASKED', v_outbox,
            p_inbound, p_service)
        ON CONFLICT DO NOTHING;
    ELSIF v_result = 'DRAFT' THEN
        INSERT INTO app.front_desk_reply_events (id, contact_message_id, recipient, employee_id,
            event, body, outbox_id, inbound_id, recorded_by)
        VALUES (v_draft, v_asked.contact_message_id, 'STAFF', v_employee, 'DRAFT', v_text,
            v_outbox, p_inbound, p_service)
        ON CONFLICT DO NOTHING;
    END IF;
    RETURN jsonb_build_object('result', v_result,
        'contact_message_id', v_asked.contact_message_id);
END $$;
COMMENT ON FUNCTION app.telegram_staff_reply(uuid, text, bigint, bigint, bigint, text, uuid, uuid) IS
    'AI Manager upgrade (DL-290): a reply-box answer in the Staff bot: the typed answer to a question, or the answer to a hand-over shown back with Send and Change';

CREATE FUNCTION app.front_desk_handovers_send(p_property uuid, p_actor uuid)
RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
    v_settings jsonb;
    v_zone text;
    v_now timestamptz := statement_timestamp();
    v_today date;
    v_contact record;
    v_card jsonb;
    v_person record;
    v_outbox uuid;
    v_details jsonb;
    v_count integer := 0;
    v_account bigint;
    v_manager uuid;
    v_language text;
    v_message uuid;
BEGIN
    PERFORM app.require_telegram_right(p_actor, 'telegram.operate', p_property);
    v_settings := app.ai_manager_settings(p_property);
    IF NOT coalesce((v_settings ->> 'enabled')::boolean, false) THEN
        RETURN 0;
    END IF;
    SELECT property.timezone_name INTO v_zone FROM app.properties AS property
    WHERE property.id = p_property;
    v_today := timezone(v_zone, v_now)::date;

    -- In office hours, each new hand-over (last 3 days, not answered) to the Front desk on duty.
    IF app.ai_office_open(p_property, v_now) THEN
        FOR v_contact IN
            SELECT message.id FROM app.telegram_contact_messages AS message
            WHERE message.property_id = p_property
              AND message.received_at >= v_now - interval '3 days'
              AND (EXISTS (SELECT 1 FROM app.tenant_helper_handovers AS helper
                           WHERE helper.contact_message_id = message.id)
                   OR EXISTS (SELECT 1 FROM app.front_desk_ai_handovers AS desk
                              WHERE desk.contact_message_id = message.id))
              AND NOT EXISTS (SELECT 1 FROM app.telegram_contact_answers AS answer
                              WHERE answer.message_id = message.id)
              AND NOT EXISTS (SELECT 1 FROM app.front_desk_handover_sends AS sent
                              WHERE sent.contact_message_id = message.id
                                AND sent.recipient = 'STAFF')
            ORDER BY message.received_at, message.id
            LIMIT 20
        LOOP
            v_card := app.front_desk_handover_card(v_contact.id);
            v_details := jsonb_build_object('source', v_card ->> 'source',
                'who', v_card ->> 'who_km', 'summary', v_card ->> 'summary',
                'words', v_card ->> 'words');
            IF v_card ->> 'translated' IS NOT NULL THEN
                v_details := v_details || jsonb_build_object('translated', v_card ->> 'translated');
            END IF;
            FOR v_person IN SELECT * FROM app.front_desk_on_duty(p_property, v_today) LOOP
                SELECT once.o_id INTO v_outbox
                FROM app.telegram_queue_once(p_property, 'STAFF', v_person.chat_id,
                    CASE WHEN v_card ->> 'translated' IS NULL THEN 'staff.handover'
                         ELSE 'staff.handover_translated' END, 'km', v_details,
                    jsonb_build_array(jsonb_build_array(jsonb_build_object('text', '✍️ ឆ្លើយ',
                        'callback_data', 'fd:say:' || v_contact.id))), NULL,
                    'handover:' || v_contact.id || ':' || v_person.employee_id, p_actor) AS once;
                INSERT INTO app.front_desk_handover_sends (contact_message_id, recipient,
                    employee_id, outbox_id)
                VALUES (v_contact.id, 'STAFF', v_person.employee_id, v_outbox)
                ON CONFLICT DO NOTHING;
                v_count := v_count + 1;
            END LOOP;
        END LOOP;
    END IF;

    -- With no answer after 2 office hours, to the Manager in the AI Manager bot, when the
    -- Manager may answer Contact office messages in the app.
    v_account := (v_settings ->> 'manager_telegram_user_id')::bigint;
    v_manager := (v_settings ->> 'manager_actor_id')::uuid;
    v_language := CASE WHEN v_settings ->> 'manager_language' = 'en' THEN 'en' ELSE 'km' END;
    IF v_account IS NOT NULL AND v_manager IS NOT NULL
        AND v_account IS DISTINCT FROM (v_settings ->> 'owner_telegram_user_id')::bigint
        AND EXISTS (SELECT 1 FROM app.actor_capability_grants(v_manager) AS held
                    WHERE held.capability_id = 'telegram.contact'
                      AND held.property_id = p_property) THEN
        FOR v_contact IN
            SELECT message.id FROM app.telegram_contact_messages AS message
            WHERE message.property_id = p_property
              AND message.received_at >= v_now - interval '7 days'
              AND (EXISTS (SELECT 1 FROM app.tenant_helper_handovers AS helper
                           WHERE helper.contact_message_id = message.id)
                   OR EXISTS (SELECT 1 FROM app.front_desk_ai_handovers AS desk
                              WHERE desk.contact_message_id = message.id))
              AND NOT EXISTS (SELECT 1 FROM app.telegram_contact_answers AS answer
                              WHERE answer.message_id = message.id)
              AND NOT EXISTS (SELECT 1 FROM app.front_desk_handover_sends AS sent
                              WHERE sent.contact_message_id = message.id
                                AND sent.recipient = 'MANAGER')
              AND app.ai_manager_office_minutes(p_property, message.received_at, v_now) >= 120
            ORDER BY message.received_at, message.id
            LIMIT 10
        LOOP
            v_card := app.front_desk_handover_card(v_contact.id);
            v_message := md5('ai-manager-handover:' || v_contact.id::text)::uuid;
            INSERT INTO app.ai_manager_messages (id, property_id, kind, chat_role,
                telegram_user_id, body)
            VALUES (v_message, p_property, 'HANDOVER', 'MANAGER', v_account,
                left(replace(replace(replace(replace(
                    app.front_desk_manager_words('handover', v_language),
                    '{who}', v_card ->> CASE WHEN v_language = 'en' THEN 'who_en' ELSE 'who_km' END),
                    '{source}', v_card ->> 'source'), '{summary}', v_card ->> 'summary'),
                    '{words}', coalesce(v_card ->> 'translated', v_card ->> 'words')), 8000))
            ON CONFLICT (id) DO NOTHING;
            INSERT INTO app.front_desk_handover_sends (contact_message_id, recipient, ai_message_id)
            VALUES (v_contact.id, 'MANAGER', v_message)
            ON CONFLICT DO NOTHING;
            v_count := v_count + 1;
        END LOOP;
    END IF;
    RETURN v_count;
END $$;
COMMENT ON FUNCTION app.front_desk_handovers_send(uuid, uuid) IS
    'AI Manager upgrade (DL-290): every run, a new hand-over to the Front desk on duty in the Staff bot (office hours), and one with no answer after 2 office hours to the Manager in the AI Manager bot';

CREATE FUNCTION app.front_desk_handover_closing(p_property uuid, p_actor uuid)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
    v_found jsonb;
BEGIN
    PERFORM app.require_telegram_right(p_actor, 'telegram.operate', p_property);
    SELECT coalesce(jsonb_agg(jsonb_build_object(
            'send_id', waiting.id, 'chat_id', waiting.chat_id,
            'telegram_message_id', waiting.telegram_message_id,
            'text_code', waiting.text_code, 'details', waiting.details,
            'answered_by', waiting.answered ->> 'name')
        ORDER BY waiting.answered_at, waiting.id), '[]'::jsonb)
    INTO v_found
    FROM (
        SELECT sent.id, outbox.chat_id, attempt.telegram_message_id, outbox.text_code,
            outbox.details, answer.answered_at,
            app.front_desk_answered_by(sent.contact_message_id) AS answered
        FROM app.front_desk_handover_sends AS sent
        JOIN app.telegram_contact_answers AS answer ON answer.message_id = sent.contact_message_id
        JOIN app.telegram_outbox AS outbox ON outbox.id = sent.outbox_id
        JOIN LATERAL (SELECT tried.telegram_message_id FROM app.telegram_outbox_attempts AS tried
                      WHERE tried.outbox_id = outbox.id AND tried.outcome = 'SENT'
                      ORDER BY tried.attempted_at LIMIT 1) AS attempt ON true
        WHERE sent.recipient = 'STAFF' AND outbox.property_id = p_property
          AND answer.answered_at > statement_timestamp() - interval '7 days'
          AND NOT EXISTS (SELECT 1 FROM app.front_desk_handover_closings AS closed
                          WHERE closed.send_id = sent.id)
        ORDER BY answer.answered_at, sent.id
        LIMIT 20
    ) AS waiting;
    RETURN v_found;
END $$;
COMMENT ON FUNCTION app.front_desk_handover_closing(uuid, uuid) IS
    'AI Manager upgrade (DL-290): the Front desk employees'' hand-over messages of answered questions, to be edited to "Answered by ..."';

CREATE FUNCTION app.front_desk_handover_closed(p_send uuid, p_outcome text)
RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
    v_saved boolean;
BEGIN
    IF p_outcome IS NULL OR p_outcome NOT IN ('EDITED', 'NOT_EDITED') THEN
        RAISE EXCEPTION 'the outcome is EDITED or NOT_EDITED' USING ERRCODE = '22023';
    END IF;
    INSERT INTO app.front_desk_handover_closings (send_id, outcome)
    SELECT sent.id, p_outcome FROM app.front_desk_handover_sends AS sent
    WHERE sent.id = p_send AND sent.recipient = 'STAFF'
    ON CONFLICT (send_id) DO NOTHING;
    GET DIAGNOSTICS v_saved = ROW_COUNT;
    RETURN v_saved;
END $$;
COMMENT ON FUNCTION app.front_desk_handover_closed(uuid, text) IS
    'AI Manager upgrade (DL-290): a Front desk employee''s hand-over message was edited to "Answered by ..." (or could not be)';

CREATE FUNCTION app.front_desk_manager_tap(p_property uuid, p_data text, p_tap text, p_actor uuid)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
    v_settings jsonb;
    v_account bigint;
    v_language text;
    v_parts text[];
    v_draft app.front_desk_reply_events;
    v_contact uuid;
    v_card jsonb;
    v_answered jsonb;
    v_result text;
    v_key text;
    v_prompt uuid;
    v_day date;
BEGIN
    v_settings := app.ai_manager_settings(p_property);
    v_account := (v_settings ->> 'manager_telegram_user_id')::bigint;
    IF NOT coalesce((v_settings ->> 'enabled')::boolean, false) OR v_account IS NULL
        OR p_actor IS NULL OR p_actor IS DISTINCT FROM (v_settings ->> 'manager_actor_id')::uuid THEN
        RAISE EXCEPTION 'only the Manager answers here' USING ERRCODE = '42501';
    END IF;
    IF p_tap IS NULL OR p_tap !~ '^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$' THEN
        RAISE EXCEPTION 'the tap is not valid' USING ERRCODE = '22023';
    END IF;
    v_language := CASE WHEN v_settings ->> 'manager_language' = 'en' THEN 'en' ELSE 'km' END;
    v_parts := regexp_match(coalesce(p_data, ''),
        '^am:fd:(say|send|edit):([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$');
    IF v_parts IS NULL THEN
        RETURN jsonb_build_object('result', 'NOT_A_HANDOVER');
    END IF;
    IF v_parts[1] = 'send' THEN
        SELECT draft.* INTO v_draft FROM app.front_desk_reply_events AS draft
        WHERE draft.id = v_parts[2]::uuid AND draft.event = 'DRAFT'
          AND draft.recipient = 'MANAGER';
        v_contact := v_draft.contact_message_id;
    ELSE
        v_contact := v_parts[2]::uuid;
    END IF;
    PERFORM 1 FROM app.telegram_contact_messages AS message
    WHERE message.id = v_contact AND message.property_id = p_property FOR UPDATE;
    v_card := app.front_desk_handover_card(v_contact);
    v_answered := app.front_desk_answered_by(v_contact);
    IF v_card IS NULL OR (v_card ->> 'property_id')::uuid <> p_property
        OR NOT EXISTS (SELECT 1 FROM app.front_desk_handover_sends AS sent
                       WHERE sent.contact_message_id = v_contact
                         AND sent.recipient = 'MANAGER') THEN
        v_result := 'NOT_YOURS';
        v_key := 'not_yours';
    ELSIF v_answered IS NOT NULL THEN
        v_result := 'ANSWERED';
        v_key := 'answered';
    ELSIF v_parts[1] IN ('say', 'edit') THEN
        v_result := 'ASKED';
        v_prompt := md5('front-desk-manager-ask:' || p_tap)::uuid;
        INSERT INTO app.ai_manager_messages (id, property_id, kind, chat_role, telegram_user_id,
            body)
        VALUES (v_prompt, p_property, 'NOTICE', 'MANAGER', v_account,
            replace(app.front_desk_manager_words('write', v_language), '{who}',
                v_card ->> CASE WHEN v_language = 'en' THEN 'who_en' ELSE 'who_km' END))
        ON CONFLICT (id) DO NOTHING;
        INSERT INTO app.front_desk_reply_events (contact_message_id, recipient, event,
            ai_message_id, inbound_id, recorded_by)
        VALUES (v_contact, 'MANAGER', 'REPLY_ASKED', v_prompt, p_tap, p_actor)
        ON CONFLICT DO NOTHING;
    ELSIF v_draft.id <> (SELECT newest.id FROM app.front_desk_reply_events AS newest
                         WHERE newest.contact_message_id = v_contact AND newest.event = 'DRAFT'
                           AND newest.recipient = 'MANAGER'
                         ORDER BY newest.occurred_at DESC, newest.id DESC LIMIT 1) THEN
        v_result := 'OLD_DRAFT';
        v_key := 'old';
    ELSE
        BEGIN
            -- The Manager answers as the Manager's app user, through Contact office.
            PERFORM app.telegram_contact_answer(p_property, v_contact, 'TELEGRAM', v_draft.body,
                p_actor);
            INSERT INTO app.front_desk_reply_events (contact_message_id, recipient, event,
                draft_id, inbound_id, recorded_by)
            VALUES (v_contact, 'MANAGER', 'SENT', v_draft.id, p_tap, p_actor);
            SELECT timezone(property.timezone_name, statement_timestamp())::date INTO v_day
            FROM app.properties AS property WHERE property.id = p_property;
            PERFORM app.product_audit(p_property, p_actor, v_day,
                'telegram_contact.manager_answer', 'telegram_contact_message', v_contact,
                'Answered from the AI Manager bot by the Manager', 'telegram.contact', NULL,
                jsonb_build_object('draft_id', v_draft.id), NULL);
            v_result := 'SENT';
            v_key := 'sent';
        EXCEPTION
            WHEN SQLSTATE '55000' THEN
                v_answered := app.front_desk_answered_by(v_contact);
                v_result := 'ANSWERED';
                v_key := 'answered';
            WHEN SQLSTATE '42501' THEN
                v_result := 'NO_RIGHT';
                v_key := 'owner_only';
        END;
    END IF;
    IF v_key IS NOT NULL THEN
        INSERT INTO app.ai_manager_messages (id, property_id, kind, chat_role, telegram_user_id,
            body)
        VALUES (md5('front-desk-manager-notice:' || p_tap)::uuid, p_property, 'NOTICE',
            'MANAGER', v_account,
            replace(replace(replace(app.front_desk_manager_words(v_key, v_language),
                '{who}', coalesce(v_card ->> CASE WHEN v_language = 'en' THEN 'who_en'
                    ELSE 'who_km' END, '-')),
                '{name}', coalesce(v_answered ->> CASE WHEN v_language = 'en' THEN 'name_en'
                    ELSE 'name' END, '-')),
                '{time}', coalesce(v_answered ->> 'time', '-')))
        ON CONFLICT (id) DO NOTHING;
    END IF;
    RETURN jsonb_build_object('result', v_result, 'contact_message_id', v_contact);
END $$;
COMMENT ON FUNCTION app.front_desk_manager_tap(uuid, text, text, uuid) IS
    'AI Manager upgrade (DL-290): Reply, Send or Change tapped under a hand-over in the Manager''s AI Manager bot ("am:fd:"); Send answers through Contact office once, as the Manager';

CREATE FUNCTION app.front_desk_manager_reply(p_property uuid, p_reply_to bigint, p_text text,
    p_item text, p_actor uuid)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
    v_settings jsonb;
    v_account bigint;
    v_language text;
    v_asked app.front_desk_reply_events;
    v_text text := btrim(regexp_replace(coalesce(p_text, ''), '[ \t]+', ' ', 'g'));
    v_card jsonb;
    v_answered jsonb;
    v_who text;
    v_message uuid;
    v_body text;
    v_result text;
BEGIN
    v_settings := app.ai_manager_settings(p_property);
    v_account := (v_settings ->> 'manager_telegram_user_id')::bigint;
    IF NOT coalesce((v_settings ->> 'enabled')::boolean, false) OR v_account IS NULL
        OR p_actor IS NULL OR p_actor IS DISTINCT FROM (v_settings ->> 'manager_actor_id')::uuid THEN
        RAISE EXCEPTION 'only the Manager answers here' USING ERRCODE = '42501';
    END IF;
    IF p_item IS NULL OR p_item !~ '^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$' THEN
        RAISE EXCEPTION 'the reply is not valid' USING ERRCODE = '22023';
    END IF;
    IF p_reply_to IS NULL OR p_reply_to <= 0 THEN
        RETURN jsonb_build_object('result', 'NOT_A_REPLY');
    END IF;
    v_language := CASE WHEN v_settings ->> 'manager_language' = 'en' THEN 'en' ELSE 'km' END;
    -- Matched by the "Write your answer" message it replies to.
    SELECT asked.* INTO v_asked
    FROM app.front_desk_reply_events AS asked
    JOIN app.ai_manager_messages AS prompt ON prompt.id = asked.ai_message_id
    JOIN app.ai_manager_deliveries AS delivery
      ON delivery.message_id = prompt.id AND delivery.outcome = 'SENT'
    WHERE asked.event = 'REPLY_ASKED' AND asked.recipient = 'MANAGER'
      AND prompt.property_id = p_property AND delivery.telegram_message_id = p_reply_to
    ORDER BY asked.occurred_at DESC LIMIT 1;
    IF v_asked.id IS NULL THEN
        RETURN jsonb_build_object('result', 'NOT_A_REPLY');
    END IF;
    PERFORM 1 FROM app.telegram_contact_messages AS message
    WHERE message.id = v_asked.contact_message_id FOR UPDATE;
    v_card := app.front_desk_handover_card(v_asked.contact_message_id);
    v_answered := app.front_desk_answered_by(v_asked.contact_message_id);
    v_who := coalesce(v_card ->> CASE WHEN v_language = 'en' THEN 'who_en' ELSE 'who_km' END, '-');
    v_message := md5('front-desk-manager-reply:' || p_item)::uuid;
    IF v_answered IS NOT NULL THEN
        v_result := 'ANSWERED';
        v_body := replace(replace(app.front_desk_manager_words('answered', v_language),
            '{name}', v_answered ->> CASE WHEN v_language = 'en' THEN 'name_en' ELSE 'name' END),
            '{time}', v_answered ->> 'time');
    ELSIF v_text = '' OR char_length(v_text) > 600 THEN
        v_result := 'ASKED_AGAIN';
        v_body := replace(app.front_desk_manager_words(
            CASE WHEN v_text = '' THEN 'write' ELSE 'too_long' END, v_language), '{who}', v_who);
    ELSE
        v_result := 'DRAFT';
        v_body := replace(replace(app.front_desk_manager_words('draft', v_language),
            '{who}', v_who), '{text}', v_text);
    END IF;
    INSERT INTO app.ai_manager_messages (id, property_id, kind, chat_role, telegram_user_id, body)
    VALUES (v_message, p_property, 'NOTICE', 'MANAGER', v_account, left(v_body, 8000))
    ON CONFLICT (id) DO NOTHING;
    IF v_result = 'ASKED_AGAIN' THEN
        INSERT INTO app.front_desk_reply_events (contact_message_id, recipient, event,
            ai_message_id, inbound_id, recorded_by)
        VALUES (v_asked.contact_message_id, 'MANAGER', 'REPLY_ASKED', v_message, p_item, p_actor)
        ON CONFLICT DO NOTHING;
    ELSIF v_result = 'DRAFT' THEN
        INSERT INTO app.front_desk_reply_events (contact_message_id, recipient, event, body,
            ai_message_id, inbound_id, recorded_by)
        VALUES (v_asked.contact_message_id, 'MANAGER', 'DRAFT', v_text, v_message, p_item,
            p_actor)
        ON CONFLICT DO NOTHING;
    END IF;
    RETURN jsonb_build_object('result', v_result,
        'contact_message_id', v_asked.contact_message_id);
END $$;
COMMENT ON FUNCTION app.front_desk_manager_reply(uuid, bigint, text, text, uuid) IS
    'AI Manager upgrade (DL-290): the Manager''s answer to a hand-over, typed in the reply box of the AI Manager bot, shown back with Send and Change';

CREATE FUNCTION app.ai_manager_question_facts(p_actor uuid, p_property uuid, p_allowed uuid[],
    p_at timestamptz, p_day date)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
    v_zone text := app.report_actor_property(p_actor, p_property, p_allowed);
    v_today date;
    v_team jsonb;
    v_answers jsonb;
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
    WITH shown AS (
        SELECT question.*, answered.answer, answered.note, answered.occurred_at AS answered_at,
            CASE WHEN answered.id IS NOT NULL THEN 'ANSWERED'
                 WHEN app.ai_manager_office_minutes(p_property, question.created_at, p_at) >= 120
                 THEN 'NO_ANSWER' ELSE 'WAITING' END AS status,
            coalesce(nullif(worker.name_en, ''), worker.name_km) AS employee
        FROM app.ai_manager_questions AS question
        JOIN app.employees AS worker ON worker.id = question.employee_id
        LEFT JOIN app.ai_manager_question_events AS answered
          ON answered.question_id = question.id AND answered.event = 'ANSWERED'
             AND answered.occurred_at <= p_at
        WHERE question.property_id = p_property AND question.created_at <= p_at
          AND question.created_at > p_at - interval '3 days'
    )
    SELECT jsonb_build_object(
            'asked', count(*) FILTER (WHERE shown.asked_on = p_day),
            'answered', count(*) FILTER (WHERE shown.asked_on = p_day
                AND shown.status = 'ANSWERED'),
            'no_answer', count(*) FILTER (WHERE shown.asked_on = p_day
                AND shown.status = 'NO_ANSWER'),
            'waiting', count(*) FILTER (WHERE shown.asked_on = p_day
                AND shown.status = 'WAITING')),
        coalesce(jsonb_object_agg(shown.item_key, jsonb_build_object(
            'employee', shown.employee, 'asked_at', shown.created_at, 'status', shown.status,
            'answer', shown.answer, 'note', shown.note, 'answered_at', shown.answered_at,
            'time', to_char(timezone(v_zone, shown.answered_at), 'HH24:MI')))
            FILTER (WHERE shown.newest), '{}'::jsonb)
    INTO v_team, v_answers
    FROM (SELECT shown.*, row_number() OVER (PARTITION BY shown.item_key
              ORDER BY shown.created_at DESC, shown.id DESC) = 1 AS newest
          FROM shown) AS shown;
    RETURN jsonb_build_object('team', jsonb_build_object('QUESTIONS', v_team),
        'answers', v_answers);
END $$;
COMMENT ON FUNCTION app.ai_manager_question_facts(uuid, uuid, uuid[], timestamptz, date) IS
    'AI Manager upgrade (DL-290): the questions to employees for the reviews: how many were asked and answered that day, and the newest answer (or no answer) for each needs-attention line; read-only';

CREATE OR REPLACE FUNCTION app.ai_manager_undelivered(p_property_id uuid, p_since timestamptz)
RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
    SELECT coalesce(jsonb_agg(jsonb_build_object(
            'id', waiting.id, 'occurred_at', waiting.occurred_at, 'kind', waiting.kind,
            'reply_to', waiting.reply_to, 'body', waiting.body,
            'chat_role', waiting.chat_role, 'telegram_user_id', waiting.telegram_user_id,
            'suggestion_number', waiting.suggestion_number, 'language', waiting.language,
            'contact_message_id', waiting.contact_message_id,
            'reply_box', waiting.reply_box, 'draft_id', waiting.draft_id)
        ORDER BY waiting.occurred_at, waiting.id), '[]'::jsonb)
    FROM (
        SELECT message.*, suggestion.suggestion_number, card.language,
            coalesce(handed.contact_message_id, replied.contact_message_id) AS contact_message_id,
            coalesce(replied.event = 'REPLY_ASKED', false) AS reply_box,
            CASE WHEN replied.event = 'DRAFT' THEN replied.id END AS draft_id
        FROM app.ai_manager_messages AS message
        LEFT JOIN app.ai_manager_cards AS card ON card.message_id = message.id
        LEFT JOIN app.ai_manager_suggestions AS suggestion ON suggestion.id = card.suggestion_id
        LEFT JOIN app.front_desk_handover_sends AS handed ON handed.ai_message_id = message.id
        LEFT JOIN app.front_desk_reply_events AS replied ON replied.ai_message_id = message.id
        WHERE message.property_id = p_property_id
          AND message.kind IN ('ANSWER', 'LIMIT', 'NOTICE', 'MORNING_REPORT', 'WARNING', 'HELLO',
              'DAY_REVIEW', 'SUGGESTION', 'TASK_NOTE', 'HANDOVER')
          AND message.occurred_at >= p_since
          -- A card decided before it was sent is not sent.
          AND (message.kind <> 'SUGGESTION' OR (card.message_id IS NOT NULL
              AND NOT EXISTS (SELECT 1 FROM app.ai_manager_suggestion_decisions AS decided
                              WHERE decided.suggestion_id = card.suggestion_id)))
          -- A hand-over answered before it reached the Manager is not sent.
          AND (message.kind <> 'HANDOVER' OR NOT EXISTS (
              SELECT 1 FROM app.telegram_contact_answers AS answer
              WHERE answer.message_id = handed.contact_message_id))
          AND NOT EXISTS (SELECT 1 FROM app.ai_manager_deliveries AS delivery
                          WHERE delivery.message_id = message.id AND delivery.outcome = 'SENT')
          AND (SELECT count(*) FROM app.ai_manager_deliveries AS delivery
               WHERE delivery.message_id = message.id AND delivery.outcome = 'FAILED') < 5
        ORDER BY message.occurred_at, message.id
        LIMIT 20
    ) AS waiting
$$;
"""


def _patch(signature: str, changes: Sequence[tuple[str, str]]) -> None:
    definition = str(
        op.get_bind()
        .execute(
            text("SELECT pg_catalog.pg_get_functiondef(CAST(:signature AS regprocedure))"),
            {"signature": signature},
        )
        .scalar_one()
    )
    for before, after in changes:
        if definition.count(before) != 1:
            raise RuntimeError(f"{signature} does not have the expected text")
        definition = definition.replace(before, after)
    op.execute(text(definition))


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
    op.execute(text(FUNCTIONS))
    op.execute("REVOKE ALL ON FUNCTION app.ai_manager_questions_rules() FROM PUBLIC")
    for signature in INTERNAL_FUNCTIONS:
        op.execute(f"REVOKE ALL ON FUNCTION {signature} FROM PUBLIC")
    for signature in APP_FUNCTIONS:
        op.execute(f"REVOKE ALL ON FUNCTION {signature} FROM PUBLIC")
        op.execute(f"GRANT EXECUTE ON FUNCTION {signature} TO prm_runtime")
    _patch(
        CONTACT_PAGE,
        ((CONTACT_BY_BEFORE, CONTACT_BY_AFTER), (CONTACT_JOIN_BEFORE, CONTACT_JOIN_AFTER)),
    )


def downgrade() -> None:
    raise RuntimeError("AI Manager upgrade migration 20270922_476 is forward-only")
