# ruff: noqa: E501
"""AI Manager upgrade step 5: memory of office replies and FAQ suggestions (DL-290).

Owner (AI staff thread, AI Manager upgrade phases 1 to 5 agreed 28 and 29 Nov 2026, point 8 and
flow 8; phase 5 answer 1 = B):

Same person. Every office reply to a tenant or a customer (from Contact office in the app, from
the Staff bot or from the AI Manager bot: all are Contact office answers) is read with that
person's next question for 7 days, by the Tenant helper and the Front desk AI. The Tenant helper
also keeps its own last 5 answers for 7 days (before: the last 3 from the past hour).

Everyone. When an office reply answers a general question (not about one person), the next review
may carry an FAQ suggestion: the question and the answer in Khmer and English, written by the AI
from the reply, with Add to FAQ and No. The Owner or the Manager decides; the first tap wins. Add
to FAQ makes a normal FAQ entry that all AI staff use at once, also when the Manager taps it
(answer B: for FAQ suggestions only; other FAQ changes by the Manager still wait for the Owner).
The app refuses a suggestion that holds a Unit number, a name, a phone number or an amount; the
AI never adds to the FAQ by itself.

1. `app.ai_manager_faq_suggestions` (numbered per Property, one per answered question),
   `app.ai_manager_faq_cards`, `app.ai_manager_faq_card_closings` and
   `app.ai_manager_faq_decisions` (one per suggestion: ADDED with the FAQ entry, NO, or
   NOT_DECIDED when nobody tapped by the end of the next day). All append-only.
2. `app.telegram_office_replies`: the office replies sent in Telegram to one person in the last
   7 days (the newest 5). `app.tenant_helper_recent` gives the last 5 answers (was 3).
3. `app.ai_manager_faq_candidates` (read-only, for the review), `app.ai_manager_suggest_faq`,
   `app.record_ai_manager_faq_card`, `app.ai_manager_faq_card`, `app.ai_manager_faq_decide`,
   `app.ai_manager_faq_closing_cards` and `app.ai_manager_faq_card_closed`.
4. `app.ai_manager_undelivered` also sends the FAQ suggestion cards (only while not decided).

Technical shape by Claude under the owner's 2026-10-23 22:30 rule. Additive, forward-only.
"""

from collections.abc import Sequence

from alembic import op
from sqlalchemy import text

revision: str = "20270924_477"
down_revision: str | None = "20270922_476"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

OFFICE_REPLIES = "app.telegram_office_replies(uuid,uuid,text,bigint,timestamp with time zone)"
CANDIDATES = "app.ai_manager_faq_candidates(uuid,uuid,timestamp with time zone)"
SUGGEST_FAQ = "app.ai_manager_suggest_faq(uuid,jsonb,uuid)"
RECORD_FAQ_CARD = "app.record_ai_manager_faq_card(uuid,uuid,uuid,text,bigint,text,text)"
FAQ_CARD = "app.ai_manager_faq_card(uuid,integer,text,uuid)"
FAQ_DECIDE = "app.ai_manager_faq_decide(uuid,integer,text,text,uuid)"
FAQ_CLOSING = "app.ai_manager_faq_closing_cards(uuid,uuid)"
FAQ_CLOSED = "app.ai_manager_faq_card_closed(uuid,text)"
APP_FUNCTIONS = (
    OFFICE_REPLIES,
    CANDIDATES,
    SUGGEST_FAQ,
    RECORD_FAQ_CARD,
    FAQ_CARD,
    FAQ_DECIDE,
    FAQ_CLOSING,
    FAQ_CLOSED,
)
INTERNAL_FUNCTIONS = (
    "app.ai_manager_faq_text_problem(uuid,text)",
    "app.ai_manager_faq_card_info(uuid,text)",
)
TABLES = (
    "ai_manager_faq_suggestions",
    "ai_manager_faq_cards",
    "ai_manager_faq_card_closings",
    "ai_manager_faq_decisions",
)

SCHEMA = r"""
CREATE TABLE app.ai_manager_faq_suggestions (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    property_id uuid NOT NULL REFERENCES app.properties(id) ON DELETE RESTRICT,
    suggestion_number integer NOT NULL CHECK (suggestion_number BETWEEN 1 AND 99999999),
    contact_message_id uuid NOT NULL UNIQUE
        REFERENCES app.telegram_contact_messages(id) ON DELETE RESTRICT,
    for_bots text NOT NULL CHECK (for_bots IN ('BOTH', 'TENANT', 'CUSTOMER')),
    question_en text NOT NULL CHECK (char_length(btrim(question_en)) BETWEEN 1 AND 160),
    question_km text NOT NULL CHECK (char_length(btrim(question_km)) BETWEEN 1 AND 160),
    answer_en text NOT NULL CHECK (char_length(btrim(answer_en)) BETWEEN 1 AND 800),
    answer_km text NOT NULL CHECK (char_length(btrim(answer_km)) BETWEEN 1 AND 800),
    closes_on date NOT NULL,
    created_at timestamptz NOT NULL DEFAULT statement_timestamp(),
    created_by uuid NOT NULL REFERENCES app.actor_identities(actor_id) ON DELETE RESTRICT,
    CONSTRAINT ai_manager_faq_suggestions_number UNIQUE (property_id, suggestion_number)
);
CREATE INDEX ai_manager_faq_suggestions_open
    ON app.ai_manager_faq_suggestions (property_id, closes_on);
COMMENT ON TABLE app.ai_manager_faq_suggestions IS
    'AI Manager upgrade (DL-290): an FAQ suggestion the AI wrote from an office reply to a general question, in English and Khmer, with no Unit number, name, phone number or amount; append-only';

CREATE TABLE app.ai_manager_faq_cards (
    message_id uuid PRIMARY KEY REFERENCES app.ai_manager_messages(id) ON DELETE RESTRICT,
    faq_suggestion_id uuid NOT NULL
        REFERENCES app.ai_manager_faq_suggestions(id) ON DELETE RESTRICT,
    chat_role text NOT NULL CHECK (chat_role IN ('OWNER', 'MANAGER')),
    language text NOT NULL CHECK (language IN ('km', 'en')),
    CONSTRAINT ai_manager_faq_cards_one_per_chat UNIQUE (faq_suggestion_id, chat_role)
);
COMMENT ON TABLE app.ai_manager_faq_cards IS
    'AI Manager upgrade (DL-290): the card message of an FAQ suggestion in the Owner''s or the Manager''s chat; append-only';

CREATE TABLE app.ai_manager_faq_card_closings (
    message_id uuid PRIMARY KEY REFERENCES app.ai_manager_faq_cards(message_id) ON DELETE RESTRICT,
    outcome text NOT NULL CHECK (outcome IN ('EDITED', 'NOT_EDITED')),
    closed_at timestamptz NOT NULL DEFAULT statement_timestamp()
);
COMMENT ON TABLE app.ai_manager_faq_card_closings IS
    'AI Manager upgrade (DL-290): an FAQ suggestion card was edited to its final words (or Telegram could no longer edit it); append-only';

CREATE TABLE app.ai_manager_faq_decisions (
    faq_suggestion_id uuid PRIMARY KEY
        REFERENCES app.ai_manager_faq_suggestions(id) ON DELETE RESTRICT,
    decision text NOT NULL CHECK (decision IN ('ADDED', 'NO', 'NOT_DECIDED')),
    chat_role text CHECK (chat_role IN ('OWNER', 'MANAGER', 'OFFICE')),
    decided_by uuid REFERENCES app.actor_identities(actor_id) ON DELETE RESTRICT,
    faq_question_id uuid UNIQUE REFERENCES app.telegram_faq_questions(id) ON DELETE RESTRICT,
    faq_version_id uuid UNIQUE REFERENCES app.telegram_faq_versions(id) ON DELETE RESTRICT,
    decided_at timestamptz NOT NULL DEFAULT statement_timestamp(),
    CONSTRAINT ai_manager_faq_decisions_entry CHECK ((decision = 'ADDED')
        = (faq_question_id IS NOT NULL) AND (decision = 'ADDED') = (faq_version_id IS NOT NULL)),
    CONSTRAINT ai_manager_faq_decisions_person CHECK ((decision = 'NOT_DECIDED')
        = (decided_by IS NULL) AND (decision = 'NOT_DECIDED') = (chat_role IS NULL))
);
COMMENT ON TABLE app.ai_manager_faq_decisions IS
    'AI Manager upgrade (DL-290): the one decision of an FAQ suggestion (the first tap wins): added to the FAQ, no, or not decided; append-only';
"""

FUNCTIONS = r"""
-- The office replies sent in Telegram to one person of one bot in the last 7 days (the newest 5,
-- oldest first), read with that person's next question by the Tenant helper and the Front desk
-- AI. A phone call's note is not a reply the person read, so it is left out.
CREATE FUNCTION app.telegram_office_replies(p_property uuid, p_actor uuid, p_bot text,
    p_user bigint, p_at timestamptz)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
    v_at timestamptz := coalesce(p_at, statement_timestamp());
BEGIN
    PERFORM app.require_telegram_right(p_actor, 'telegram.operate', p_property);
    IF p_bot IS NULL OR p_bot NOT IN ('TENANT', 'CUSTOMER') THEN
        RAISE EXCEPTION 'The bot is not valid' USING ERRCODE = '22023', HINT = 'NOT_VALID';
    END IF;
    RETURN (
        SELECT coalesce(jsonb_agg(jsonb_build_object('question', reply.question,
                'answer', reply.answer, 'answered_at', reply.answered_at)
            ORDER BY reply.answered_at, reply.id), '[]'::jsonb)
        FROM (
            SELECT message.id, left(message.message, 500) AS question, answer.answer,
                answer.answered_at
            FROM app.telegram_contact_messages AS message
            JOIN app.telegram_contact_answers AS answer ON answer.message_id = message.id
            WHERE message.property_id = p_property AND message.bot_code = p_bot
              AND message.telegram_user_id = p_user AND answer.how = 'TELEGRAM'
              AND answer.answered_at <= v_at AND answer.answered_at > v_at - interval '7 days'
            ORDER BY answer.answered_at DESC, message.id DESC
            LIMIT 5
        ) AS reply
    );
END $$;
COMMENT ON FUNCTION app.telegram_office_replies(uuid, uuid, text, bigint, timestamptz) IS
    'AI Manager upgrade (DL-290): the office replies sent in Telegram to one person in the last 7 days (newest 5), the AI staff''s memory of what the office told them';

CREATE OR REPLACE FUNCTION app.tenant_helper_recent(
    p_property uuid, p_actor uuid, p_user bigint, p_since timestamptz)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
BEGIN
    PERFORM app.require_telegram_right(p_actor, 'telegram.operate', p_property);
    RETURN (
        SELECT coalesce(jsonb_agg(jsonb_build_object('question', pair.question,
                'answer', pair.answer) ORDER BY pair.occurred_at, pair.id), '[]'::jsonb)
        FROM (
            SELECT question.id, question.occurred_at, question.body AS question,
                answer.body AS answer
            FROM app.tenant_helper_messages AS question
            JOIN app.tenant_helper_messages AS answer
              ON answer.reply_to = question.id AND answer.kind = 'ANSWER'
            WHERE question.property_id = p_property AND question.kind = 'QUESTION'
              AND question.telegram_user_id = p_user AND question.occurred_at >= p_since
            ORDER BY question.occurred_at DESC, question.id DESC
            LIMIT 5
        ) AS pair
    );
END $$;
COMMENT ON FUNCTION app.tenant_helper_recent(uuid, uuid, bigint, timestamptz) IS
    'Tenant helper (DL-273, DL-290): the person''s last 5 questions with their AI answers, oldest first (the caller asks for 7 days)';

-- Internal: why an FAQ text may not be used, or NULL: a phone number (8 digits or more, with
-- spaces, dots or dashes between them, or +855), an amount (a number with $, USD, riel or KHR),
-- a Unit number of the Property, or a name of a person in the app (the whole name; for an
-- employee also a part of the Latin name of 4 letters or more). Khmer digits count as digits.
CREATE FUNCTION app.ai_manager_faq_text_problem(p_property uuid, p_text text)
RETURNS text
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
    v_text text := lower(translate(coalesce(p_text, ''), '០១២៣៤៥៦៧៨៩', '0123456789'));
BEGIN
    IF regexp_replace(v_text, '([0-9])[[:space:].()/-]+(?=[0-9])', '\1', 'g') ~ '[0-9]{8,}'
        OR v_text ~ '\+[[:space:]]*855' THEN
        RETURN 'PHONE';
    END IF;
    IF v_text ~ '[$៛][[:space:]]*[0-9]'
        OR v_text ~ '[0-9][[:space:]]*([$៛]|usd|khr|dollars?|riels?|ដុល្លារ|រៀល)' THEN
        RETURN 'AMOUNT';
    END IF;
    IF EXISTS (
        SELECT 1 FROM app.units AS unit
        CROSS JOIN LATERAL (VALUES (lower(btrim(unit.unit_number))),
            (substring(unit.unit_number FROM '^[A-Za-z]{0,3}-?([0-9]{3,5})$'))) AS form(word)
        WHERE unit.property_id = p_property AND form.word IS NOT NULL AND form.word <> ''
          AND position(form.word IN v_text) > 0
          AND v_text ~ ('(^|[^[:alnum:]])'
              || regexp_replace(form.word, '([^[:alnum:]])', '\\\1', 'g')
              || '($|[^[:alnum:]])')
    ) THEN
        RETURN 'UNIT';
    END IF;
    IF EXISTS (
        -- People: employees by the whole name and by a part of it (their names are real people's
        -- names); app users, Contact office senders, visit requests and customers by the whole
        -- name only, since a Telegram or account name may hold common words ("Guest", "Front
        -- desk") that a general answer needs.
        WITH people AS (
            SELECT lower(btrim(employee.name_en)) AS name, true AS parts
            FROM app.employees AS employee WHERE employee.property_id = p_property
            UNION SELECT lower(btrim(employee.name_km)), false FROM app.employees AS employee
            WHERE employee.property_id = p_property
            UNION SELECT lower(btrim(account.display_name)), false
            FROM app.user_accounts AS account
            UNION SELECT lower(btrim(message.sender_name)), false
            FROM app.telegram_contact_messages AS message
            WHERE message.property_id = p_property
            UNION SELECT lower(btrim(request.customer_name)), false
            FROM app.visit_requests AS request WHERE request.property_id = p_property
            UNION SELECT lower(btrim(customer.legal_name)), false FROM app.customers AS customer
        ), words AS (
            SELECT people.name AS word FROM people
            WHERE people.name IS NOT NULL AND char_length(people.name) >= 3
            UNION
            SELECT part.word FROM people
            CROSS JOIN LATERAL regexp_split_to_table(people.name, '[^a-z]+') AS part(word)
            WHERE people.parts AND people.name ~ '^[a-z .''-]+$' AND part.word ~ '^[a-z]{4,}$'
        )
        SELECT 1 FROM words
        WHERE position(words.word IN v_text) > 0
          AND (words.word !~ '^[a-z .''-]+$'
               OR v_text ~ ('(^|[^a-z])'
                   || regexp_replace(words.word, '([^a-z ])', '\\\1', 'g') || '($|[^a-z])'))
    ) THEN
        RETURN 'NAME';
    END IF;
    RETURN NULL;
END $$;

-- The office replies the review may turn into FAQ suggestions: Contact office questions answered
-- in Telegram since the given time and not suggested yet (the newest 10).
CREATE FUNCTION app.ai_manager_faq_candidates(p_actor uuid, p_property uuid, p_since timestamptz)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
BEGIN
    PERFORM app.require_product_right(p_actor, 'ai_office.view', p_property);
    RETURN (
        SELECT coalesce(jsonb_agg(jsonb_build_object('contact_message_id', found.id,
                'bot', found.bot_code, 'question', found.question, 'answer', found.answer)
            ORDER BY found.answered_at, found.id), '[]'::jsonb)
        FROM (
            SELECT message.id, message.bot_code, left(message.message, 500) AS question,
                answer.answer, answer.answered_at
            FROM app.telegram_contact_messages AS message
            JOIN app.telegram_contact_answers AS answer ON answer.message_id = message.id
            WHERE message.property_id = p_property AND answer.how = 'TELEGRAM'
              AND answer.answered_at >= p_since
              AND NOT EXISTS (SELECT 1 FROM app.ai_manager_faq_suggestions AS suggested
                              WHERE suggested.contact_message_id = message.id)
            ORDER BY answer.answered_at DESC, message.id DESC
            LIMIT 10
        ) AS found
    );
END $$;
COMMENT ON FUNCTION app.ai_manager_faq_candidates(uuid, uuid, timestamptz) IS
    'AI Manager upgrade (DL-290): office replies sent in Telegram since a time and not suggested yet, for the review''s FAQ suggestions; read-only';

CREATE FUNCTION app.ai_manager_suggest_faq(p_property uuid, p_items jsonb, p_actor uuid)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
    v_today date := app.require_product_right(p_actor, 'ai_office.view', p_property);
    v_item jsonb;
    v_contact uuid;
    v_problem text;
    v_number integer;
    v_id uuid;
    v_made jsonb := '[]'::jsonb;
    v_refused jsonb := '[]'::jsonb;
    v_skipped integer := 0;
BEGIN
    IF jsonb_typeof(p_items) IS DISTINCT FROM 'array' OR jsonb_array_length(p_items) > 3 THEN
        RAISE EXCEPTION 'At most 3 FAQ suggestions at a time' USING ERRCODE = '22023',
            HINT = 'OUT_OF_RANGE';
    END IF;
    FOR v_item IN SELECT item.value FROM jsonb_array_elements(p_items) AS item LOOP
        IF jsonb_typeof(v_item) IS DISTINCT FROM 'object'
            OR coalesce(v_item ->> 'contact_message_id', '')
                !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
            OR coalesce(v_item ->> 'for_bots', '') NOT IN ('BOTH', 'TENANT', 'CUSTOMER')
            OR char_length(btrim(coalesce(v_item ->> 'question_en', ''))) NOT BETWEEN 1 AND 160
            OR char_length(btrim(coalesce(v_item ->> 'question_km', ''))) NOT BETWEEN 1 AND 160
            OR char_length(btrim(coalesce(v_item ->> 'answer_en', ''))) NOT BETWEEN 1 AND 800
            OR char_length(btrim(coalesce(v_item ->> 'answer_km', ''))) NOT BETWEEN 1 AND 800 THEN
            RAISE EXCEPTION 'The FAQ suggestion is not valid' USING ERRCODE = '22023',
                HINT = 'NOT_VALID';
        END IF;
        v_contact := (v_item ->> 'contact_message_id')::uuid;
        -- Only an office reply of this Property sent in Telegram, and one suggestion per reply.
        IF NOT EXISTS (SELECT 1 FROM app.telegram_contact_messages AS message
                       JOIN app.telegram_contact_answers AS answer
                         ON answer.message_id = message.id AND answer.how = 'TELEGRAM'
                       WHERE message.id = v_contact AND message.property_id = p_property)
            OR EXISTS (SELECT 1 FROM app.ai_manager_faq_suggestions AS suggested
                       WHERE suggested.contact_message_id = v_contact) THEN
            v_skipped := v_skipped + 1;
            CONTINUE;
        END IF;
        v_problem := coalesce(
            app.ai_manager_faq_text_problem(p_property, v_item ->> 'question_en'),
            app.ai_manager_faq_text_problem(p_property, v_item ->> 'question_km'),
            app.ai_manager_faq_text_problem(p_property, v_item ->> 'answer_en'),
            app.ai_manager_faq_text_problem(p_property, v_item ->> 'answer_km'));
        IF v_problem IS NOT NULL THEN
            v_refused := v_refused || jsonb_build_object('contact_message_id', v_contact,
                'problem', v_problem);
            CONTINUE;
        END IF;
        -- One new number at a time for the Property, so numbers never clash.
        PERFORM 1 FROM app.properties AS property WHERE property.id = p_property FOR UPDATE;
        SELECT coalesce(max(suggested.suggestion_number), 0) + 1 INTO v_number
        FROM app.ai_manager_faq_suggestions AS suggested
        WHERE suggested.property_id = p_property;
        INSERT INTO app.ai_manager_faq_suggestions (property_id, suggestion_number,
            contact_message_id, for_bots, question_en, question_km, answer_en, answer_km,
            closes_on, created_by)
        VALUES (p_property, v_number, v_contact, v_item ->> 'for_bots',
            btrim(v_item ->> 'question_en'), btrim(v_item ->> 'question_km'),
            btrim(v_item ->> 'answer_en'), btrim(v_item ->> 'answer_km'), v_today + 1, p_actor)
        RETURNING id INTO v_id;
        v_made := v_made || jsonb_build_object('faq_suggestion_id', v_id, 'number', v_number,
            'contact_message_id', v_contact);
    END LOOP;
    RETURN jsonb_build_object('made', v_made, 'skipped', v_skipped, 'refused', v_refused);
END $$;
COMMENT ON FUNCTION app.ai_manager_suggest_faq(uuid, jsonb, uuid) IS
    'AI Manager upgrade (DL-290): saves up to 3 FAQ suggestions from office replies, refusing a text with a Unit number, a name, a phone number or an amount';

-- Internal: one FAQ suggestion as its cards show it, with the decision and the sent cards.
CREATE FUNCTION app.ai_manager_faq_card_info(p_suggestion uuid, p_chat_role text)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
    v_suggestion app.ai_manager_faq_suggestions;
    v_decision jsonb;
    v_cards jsonb;
BEGIN
    SELECT suggested.* INTO v_suggestion FROM app.ai_manager_faq_suggestions AS suggested
    WHERE suggested.id = p_suggestion;
    IF NOT FOUND THEN
        RETURN jsonb_build_object('found', false);
    END IF;
    SELECT jsonb_build_object('decision', decision.decision, 'chat_role', decision.chat_role,
            'decided_at', decision.decided_at, 'decided_by', decision.decided_by,
            'decided_by_name', account.display_name, 'faq_number', question.question_number)
    INTO v_decision
    FROM app.ai_manager_faq_decisions AS decision
    LEFT JOIN app.user_accounts AS account ON account.actor_id = decision.decided_by
    LEFT JOIN app.telegram_faq_questions AS question ON question.id = decision.faq_question_id
    WHERE decision.faq_suggestion_id = p_suggestion;
    SELECT coalesce(jsonb_agg(jsonb_build_object('message_id', card.message_id,
            'chat_role', card.chat_role, 'language', card.language, 'body', message.body,
            'telegram_user_id', message.telegram_user_id,
            'telegram_message_id', (SELECT delivery.telegram_message_id
                FROM app.ai_manager_deliveries AS delivery
                WHERE delivery.message_id = card.message_id AND delivery.outcome = 'SENT'
                LIMIT 1),
            'closed', EXISTS (SELECT 1 FROM app.ai_manager_faq_card_closings AS closing
                              WHERE closing.message_id = card.message_id))
        ORDER BY card.chat_role), '[]'::jsonb)
    INTO v_cards
    FROM app.ai_manager_faq_cards AS card
    JOIN app.ai_manager_messages AS message ON message.id = card.message_id
    WHERE card.faq_suggestion_id = p_suggestion;
    RETURN jsonb_build_object('found', true, 'faq_suggestion_id', v_suggestion.id,
        'number', v_suggestion.suggestion_number, 'for_bots', v_suggestion.for_bots,
        'question_en', v_suggestion.question_en, 'question_km', v_suggestion.question_km,
        'answer_en', v_suggestion.answer_en, 'answer_km', v_suggestion.answer_km,
        'closes_on', v_suggestion.closes_on, 'chat_role', p_chat_role,
        'decision', v_decision, 'cards', v_cards);
END $$;

CREATE FUNCTION app.record_ai_manager_faq_card(p_message_id uuid, p_property uuid,
    p_suggestion uuid, p_chat_role text, p_telegram_user_id bigint, p_language text,
    p_body text)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM app.ai_manager_faq_suggestions AS suggested
                   WHERE suggested.id = p_suggestion AND suggested.property_id = p_property)
        OR p_chat_role IS NULL OR p_chat_role NOT IN ('OWNER', 'MANAGER')
        OR p_language IS NULL OR p_language NOT IN ('km', 'en') THEN
        RAISE EXCEPTION 'The card is not valid' USING ERRCODE = '22023', HINT = 'NOT_VALID';
    END IF;
    INSERT INTO app.ai_manager_messages (id, property_id, kind, chat_role, telegram_user_id,
        body)
    VALUES (p_message_id, p_property, 'FAQ_SUGGESTION', p_chat_role, p_telegram_user_id, p_body)
    ON CONFLICT (id) DO NOTHING;
    IF NOT FOUND THEN
        RETURN jsonb_build_object('saved', false);
    END IF;
    INSERT INTO app.ai_manager_faq_cards (message_id, faq_suggestion_id, chat_role, language)
    VALUES (p_message_id, p_suggestion, p_chat_role, p_language);
    RETURN jsonb_build_object('saved', true);
END $$;
COMMENT ON FUNCTION app.record_ai_manager_faq_card(uuid, uuid, uuid, text, bigint, text, text) IS
    'AI Manager upgrade (DL-290): saves an FAQ suggestion card in the Owner''s or the Manager''s chat (sent by the job)';

CREATE FUNCTION app.ai_manager_faq_card(p_property uuid, p_number integer, p_chat_role text,
    p_actor uuid)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
    v_today date := app.require_product_right(p_actor, 'ai_office.view', p_property);
    v_id uuid;
BEGIN
    SELECT suggested.id INTO v_id FROM app.ai_manager_faq_suggestions AS suggested
    WHERE suggested.property_id = p_property AND suggested.suggestion_number = p_number;
    IF v_id IS NULL THEN
        RETURN jsonb_build_object('found', false, 'today', v_today);
    END IF;
    RETURN app.ai_manager_faq_card_info(v_id, p_chat_role);
END $$;
COMMENT ON FUNCTION app.ai_manager_faq_card(uuid, integer, text, uuid) IS
    'AI Manager upgrade (DL-290): one FAQ suggestion as its cards show it in one chat; read-only';

CREATE FUNCTION app.ai_manager_faq_decide(p_property uuid, p_number integer, p_decision text,
    p_chat_role text, p_actor uuid)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
    v_today date;
    v_suggestion app.ai_manager_faq_suggestions;
    v_number integer;
    v_question uuid;
    v_version uuid;
    v_result text;
BEGIN
    PERFORM app.require_telegram_right(p_actor, 'telegram.faq', p_property);
    IF p_decision IS NULL OR p_decision NOT IN ('ADD', 'NO')
        OR p_chat_role IS NULL OR p_chat_role NOT IN ('OWNER', 'MANAGER', 'OFFICE') THEN
        RAISE EXCEPTION 'The decision is not valid' USING ERRCODE = '22023', HINT = 'NOT_VALID';
    END IF;
    SELECT timezone(property.timezone_name, statement_timestamp())::date INTO v_today
    FROM app.properties AS property WHERE property.id = p_property;
    SELECT suggested.* INTO v_suggestion FROM app.ai_manager_faq_suggestions AS suggested
    WHERE suggested.property_id = p_property AND suggested.suggestion_number = p_number
    FOR UPDATE;
    IF NOT FOUND THEN
        RETURN jsonb_build_object('result', 'NOT_FOUND');
    END IF;
    IF EXISTS (SELECT 1 FROM app.ai_manager_faq_decisions AS decided
               WHERE decided.faq_suggestion_id = v_suggestion.id) THEN
        v_result := 'ALREADY';
    ELSIF v_suggestion.closes_on < v_today THEN
        INSERT INTO app.ai_manager_faq_decisions (faq_suggestion_id, decision)
        VALUES (v_suggestion.id, 'NOT_DECIDED');
        v_result := 'CLOSED';
    ELSIF p_decision = 'NO' THEN
        INSERT INTO app.ai_manager_faq_decisions (faq_suggestion_id, decision, chat_role,
            decided_by)
        VALUES (v_suggestion.id, 'NO', p_chat_role, p_actor);
        PERFORM app.product_audit(p_property, p_actor, v_today, 'ai_manager.faq.no',
            'ai_manager_faq_suggestion', v_suggestion.id, 'AI Manager FAQ suggestion: No',
            'telegram.faq', NULL, jsonb_build_object('decision', 'NO',
                'chat_role', p_chat_role), NULL);
        v_result := 'NO';
    ELSE
        -- A normal FAQ entry, used by all AI staff at once: the Owner's FAQ answers are
        -- approved as saved, and the Manager's Add to FAQ from a suggestion too (answer B).
        PERFORM 1 FROM app.properties AS property WHERE property.id = p_property FOR UPDATE;
        SELECT coalesce(max(question.question_number), 0) + 1 INTO v_number
        FROM app.telegram_faq_questions AS question WHERE question.property_id = p_property;
        IF v_number > 999 THEN
            RAISE EXCEPTION 'The FAQ is full (999 questions)' USING ERRCODE = '22023',
                HINT = 'OUT_OF_RANGE';
        END IF;
        INSERT INTO app.telegram_faq_questions (property_id, question_number, created_by)
        VALUES (p_property, v_number, p_actor) RETURNING id INTO v_question;
        INSERT INTO app.telegram_faq_versions (question_id, for_bots, question_en, answer_en,
            question_km, answer_km, proposed_by)
        VALUES (v_question, v_suggestion.for_bots, v_suggestion.question_en,
            v_suggestion.answer_en, v_suggestion.question_km, v_suggestion.answer_km, p_actor)
        RETURNING id INTO v_version;
        PERFORM app.telegram_faq_approve_version(v_version, p_actor);
        INSERT INTO app.ai_manager_faq_decisions (faq_suggestion_id, decision, chat_role,
            decided_by, faq_question_id, faq_version_id)
        VALUES (v_suggestion.id, 'ADDED', p_chat_role, p_actor, v_question, v_version);
        PERFORM app.product_audit(p_property, p_actor, v_today, 'ai_manager.faq.added',
            'ai_manager_faq_suggestion', v_suggestion.id, 'AI Manager FAQ suggestion: Add to FAQ',
            'telegram.faq', NULL, jsonb_build_object('decision', 'ADDED',
                'chat_role', p_chat_role, 'faq_number', v_number), NULL);
        v_result := 'ADDED';
    END IF;
    RETURN jsonb_build_object('result', v_result,
        'card', app.ai_manager_faq_card_info(v_suggestion.id, p_chat_role));
END $$;
COMMENT ON FUNCTION app.ai_manager_faq_decide(uuid, integer, text, text, uuid) IS
    'AI Manager upgrade (DL-290): Add to FAQ or No on an FAQ suggestion card; the first tap wins; Add to FAQ makes an approved FAQ entry';

CREATE FUNCTION app.ai_manager_faq_closing_cards(p_property uuid, p_actor uuid)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
    v_today date := app.require_product_right(p_actor, 'ai_office.view', p_property);
    v_found jsonb;
BEGIN
    -- An FAQ suggestion nobody tapped closes at the end of the next day.
    INSERT INTO app.ai_manager_faq_decisions (faq_suggestion_id, decision)
    SELECT suggested.id, 'NOT_DECIDED' FROM app.ai_manager_faq_suggestions AS suggested
    WHERE suggested.property_id = p_property AND suggested.closes_on < v_today
      AND NOT EXISTS (SELECT 1 FROM app.ai_manager_faq_decisions AS decided
                      WHERE decided.faq_suggestion_id = suggested.id)
    ON CONFLICT (faq_suggestion_id) DO NOTHING;
    SELECT coalesce(jsonb_agg(app.ai_manager_faq_card_info(waiting.faq_suggestion_id,
                waiting.chat_role)
            || jsonb_build_object('message_id', waiting.message_id,
                'telegram_message_id', waiting.telegram_message_id,
                'telegram_user_id', waiting.telegram_user_id,
                'language', waiting.language, 'body', waiting.body)
            ORDER BY waiting.decided_at, waiting.message_id), '[]'::jsonb)
    INTO v_found
    FROM (
        SELECT card.message_id, card.faq_suggestion_id, card.chat_role, card.language,
            message.body, message.telegram_user_id, decided.decided_at, sent.telegram_message_id
        FROM app.ai_manager_faq_cards AS card
        JOIN app.ai_manager_faq_suggestions AS suggested ON suggested.id = card.faq_suggestion_id
        JOIN app.ai_manager_faq_decisions AS decided
          ON decided.faq_suggestion_id = card.faq_suggestion_id
        JOIN app.ai_manager_messages AS message ON message.id = card.message_id
        CROSS JOIN LATERAL (SELECT delivery.telegram_message_id
                            FROM app.ai_manager_deliveries AS delivery
                            WHERE delivery.message_id = card.message_id
                              AND delivery.outcome = 'SENT' LIMIT 1) AS sent
        WHERE suggested.property_id = p_property
          AND NOT EXISTS (SELECT 1 FROM app.ai_manager_faq_card_closings AS closing
                          WHERE closing.message_id = card.message_id)
        ORDER BY decided.decided_at, card.message_id
        LIMIT 20
    ) AS waiting;
    RETURN v_found;
END $$;
COMMENT ON FUNCTION app.ai_manager_faq_closing_cards(uuid, uuid) IS
    'AI Manager upgrade (DL-290): closes the FAQ suggestions nobody tapped by the end of the next day, and gives the sent cards of decided ones not yet edited';

CREATE FUNCTION app.ai_manager_faq_card_closed(p_message_id uuid, p_outcome text)
RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
BEGIN
    IF p_outcome IS NULL OR p_outcome NOT IN ('EDITED', 'NOT_EDITED') THEN
        RAISE EXCEPTION 'The outcome is not valid' USING ERRCODE = '22023', HINT = 'NOT_VALID';
    END IF;
    INSERT INTO app.ai_manager_faq_card_closings (message_id, outcome)
    SELECT card.message_id, p_outcome FROM app.ai_manager_faq_cards AS card
    JOIN app.ai_manager_faq_decisions AS decided
      ON decided.faq_suggestion_id = card.faq_suggestion_id
    WHERE card.message_id = p_message_id
    ON CONFLICT (message_id) DO NOTHING;
    RETURN FOUND;
END $$;
COMMENT ON FUNCTION app.ai_manager_faq_card_closed(uuid, text) IS
    'AI Manager upgrade (DL-290): a decided FAQ suggestion card was edited to its final words (once)';

CREATE OR REPLACE FUNCTION app.ai_manager_undelivered(p_property_id uuid, p_since timestamptz)
RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
    SELECT coalesce(jsonb_agg(jsonb_build_object(
            'id', waiting.id, 'occurred_at', waiting.occurred_at, 'kind', waiting.kind,
            'reply_to', waiting.reply_to, 'body', waiting.body,
            'chat_role', waiting.chat_role, 'telegram_user_id', waiting.telegram_user_id,
            'suggestion_number', waiting.suggestion_number, 'language', waiting.language,
            'contact_message_id', waiting.contact_message_id,
            'reply_box', waiting.reply_box, 'draft_id', waiting.draft_id,
            'faq_number', waiting.faq_number)
        ORDER BY waiting.occurred_at, waiting.id), '[]'::jsonb)
    FROM (
        SELECT message.*, suggestion.suggestion_number,
            coalesce(card.language, faq_card.language) AS language,
            faq.suggestion_number AS faq_number,
            coalesce(handed.contact_message_id, replied.contact_message_id) AS contact_message_id,
            coalesce(replied.event = 'REPLY_ASKED', false) AS reply_box,
            CASE WHEN replied.event = 'DRAFT' THEN replied.id END AS draft_id
        FROM app.ai_manager_messages AS message
        LEFT JOIN app.ai_manager_cards AS card ON card.message_id = message.id
        LEFT JOIN app.ai_manager_suggestions AS suggestion ON suggestion.id = card.suggestion_id
        LEFT JOIN app.ai_manager_faq_cards AS faq_card ON faq_card.message_id = message.id
        LEFT JOIN app.ai_manager_faq_suggestions AS faq ON faq.id = faq_card.faq_suggestion_id
        LEFT JOIN app.front_desk_handover_sends AS handed ON handed.ai_message_id = message.id
        LEFT JOIN app.front_desk_reply_events AS replied ON replied.ai_message_id = message.id
        WHERE message.property_id = p_property_id
          AND message.kind IN ('ANSWER', 'LIMIT', 'NOTICE', 'MORNING_REPORT', 'WARNING', 'HELLO',
              'DAY_REVIEW', 'SUGGESTION', 'TASK_NOTE', 'HANDOVER', 'FAQ_SUGGESTION')
          AND message.occurred_at >= p_since
          -- A card decided before it was sent is not sent.
          AND (message.kind <> 'SUGGESTION' OR (card.message_id IS NOT NULL
              AND NOT EXISTS (SELECT 1 FROM app.ai_manager_suggestion_decisions AS decided
                              WHERE decided.suggestion_id = card.suggestion_id)))
          AND (message.kind <> 'FAQ_SUGGESTION' OR (faq_card.message_id IS NOT NULL
              AND NOT EXISTS (SELECT 1 FROM app.ai_manager_faq_decisions AS decided
                              WHERE decided.faq_suggestion_id = faq_card.faq_suggestion_id)))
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
    for signature in INTERNAL_FUNCTIONS:
        op.execute(f"REVOKE ALL ON FUNCTION {signature} FROM PUBLIC")
    for signature in APP_FUNCTIONS:
        op.execute(f"REVOKE ALL ON FUNCTION {signature} FROM PUBLIC")
        op.execute(f"GRANT EXECUTE ON FUNCTION {signature} TO prm_runtime")


def downgrade() -> None:
    raise RuntimeError("AI Manager upgrade migration 20270924_477 is forward-only")
