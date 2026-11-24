# ruff: noqa: E501
"""Front desk AI step 1: settings, saved chats, shared office days, Chinese and Korean (DL-278).

Owner (Front desk AI thread, phases 1 to 5 agreed 24 Nov 2026): the Front desk AI is AI inside
the Customer bot for new customers (people who are not tenants yet). It answers from approved
facts, may fill a request the customer sends, and hands hard questions to the front desk with a
draft reply. It never moves money, never confirms a booking and never gives a Unit number.

1. `app.front_desk_ai_settings` (one row per Property, made at the first save): on or off, the
   monthly AI cost limit ($20.00), AI answers per person per day (15), the days of chat the AI
   remembers (7) and the months chats are kept (12). Money in USD cents.
2. `app.front_desk_ai_settings(property)` / `app.set_front_desk_ai_settings(...)`: read with
   defaults (off), save with the expected version and a reason; audited.
3. `app.front_desk_ai_messages`: one row per question or reply, by Telegram person, with the AI
   tokens and the cost in micro-dollars. Rows are never changed. The only delete is
   `app.purge_front_desk_ai_messages`, which removes chats older than the kept months (owner
   24 Nov: chats are kept 12 months, then deleted); it never touches inquiries or requests.
4. `app.record_front_desk_ai_message`, `app.front_desk_ai_history`, `app.front_desk_ai_chat`
   (one person's recent chat for the AI's memory), `app.front_desk_ai_month_cost`,
   `app.front_desk_ai_answers_today`.
5. `app.office_days` (owner 24 Nov: ONE office-days setting for the Tenant helper and the Front
   desk AI, Monday to Saturday, 7:00 to 11:00 and 13:00 to 17:00): `app.office_days(property)`,
   `app.set_office_days(...)` (audited) and `app.office_open_at(property, at)` (open now, and
   when it next opens).
6. Chinese ('zh') and Korean ('ko') become allowed chat languages for the Telegram tables and
   functions the Customer bot uses (owner 24 Nov: Khmer, English, Chinese, Korean). The checks
   are only widened (relaxing). The four functions are re-made from their current definition in
   the database with only the language list changed, so a change another step made to them is
   kept.

Technical shape by Claude under the owner's 2026-10-23 22:30 rule. Additive, forward-only. The
rights and the screens come in step 6.
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "20270905_461"
down_revision: str | None = "20270831_458"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

APP_FUNCTIONS = (
    "app.front_desk_ai_settings(uuid)",
    "app.set_front_desk_ai_settings(uuid,uuid,integer,boolean,bigint,integer,integer,integer,text)",
    "app.record_front_desk_ai_message(uuid,uuid,text,bigint,bigint,text,text,uuid,text,text,text[],integer,integer,bigint,text)",
    "app.front_desk_ai_history(uuid,text,integer,timestamp with time zone)",
    "app.front_desk_ai_chat(uuid,bigint,timestamp with time zone)",
    "app.front_desk_ai_month_cost(uuid,timestamp with time zone)",
    "app.front_desk_ai_answers_today(uuid,bigint,timestamp with time zone)",
    "app.purge_front_desk_ai_messages(uuid,timestamp with time zone)",
    "app.office_days(uuid)",
    "app.set_office_days(uuid,uuid,integer,smallint[],time without time zone,time without time zone,time without time zone,time without time zone,text)",
    "app.office_open_at(uuid,timestamp with time zone)",
)

# The Telegram tables and functions the Customer bot writes, and the exact language test each
# function holds today (it must appear exactly once).
LANGUAGE_TABLES = (
    "telegram_accounts",
    "telegram_outbox",
    "telegram_language_choices",
    "telegram_contact_messages",
    "visit_requests",
)
LANGUAGE_FUNCTIONS = (
    (
        "app.telegram_choose_language(uuid,text,bigint,text,uuid)",
        "p_language NOT IN ('km', 'en')",
        "p_language NOT IN ('km', 'en', 'zh', 'ko')",
    ),
    (
        "app.telegram_contact_add(uuid,uuid,text,bigint,bigint,text,text,text,uuid)",
        "p_language NOT IN ('km', 'en')",
        "p_language NOT IN ('km', 'en', 'zh', 'ko')",
    ),
    (
        "app.telegram_visit_request_add(uuid,uuid,bigint,bigint,text,jsonb,uuid)",
        "p_language NOT IN ('km', 'en')",
        "p_language NOT IN ('km', 'en', 'zh', 'ko')",
    ),
    (
        "app.telegram_bot_reply(uuid,text,bigint,bigint,text,jsonb,text,jsonb,uuid,text)",
        "p_language IS DISTINCT FROM 'km' AND p_language IS DISTINCT FROM 'en'",
        "p_language IS NULL OR p_language NOT IN ('km', 'en', 'zh', 'ko')",
    ),
)

SQL = r"""
CREATE FUNCTION app.reject_front_desk_ai_change() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
    -- Only app.purge_front_desk_ai_messages may delete (old chats, owner's keep rule).
    IF TG_OP = 'DELETE' AND current_setting('app.front_desk_ai_purge', true) = 'on' THEN
        RETURN OLD;
    END IF;
    RAISE EXCEPTION 'Front desk AI messages are never changed' USING ERRCODE = '55000';
END $$;
REVOKE ALL ON FUNCTION app.reject_front_desk_ai_change() FROM PUBLIC;

CREATE TABLE app.front_desk_ai_settings (
    property_id uuid PRIMARY KEY REFERENCES app.properties(id) ON DELETE RESTRICT,
    enabled boolean NOT NULL DEFAULT false,
    monthly_limit_usd_cents bigint NOT NULL DEFAULT 2000
        CHECK (monthly_limit_usd_cents BETWEEN 0 AND 100000),
    daily_answers_per_person integer NOT NULL DEFAULT 15
        CHECK (daily_answers_per_person BETWEEN 1 AND 200),
    memory_days integer NOT NULL DEFAULT 7 CHECK (memory_days BETWEEN 1 AND 30),
    keep_months integer NOT NULL DEFAULT 12 CHECK (keep_months BETWEEN 1 AND 60),
    version integer NOT NULL DEFAULT 1 CHECK (version > 0),
    updated_by uuid NOT NULL REFERENCES app.user_accounts(actor_id) ON DELETE RESTRICT,
    updated_at timestamptz NOT NULL DEFAULT statement_timestamp() CHECK (isfinite(updated_at))
);
COMMENT ON TABLE app.front_desk_ai_settings IS
    'Front desk AI (DL-278): the AI in the Customer bot, on or off and its limits; changed only by app.set_front_desk_ai_settings';
REVOKE ALL ON TABLE app.front_desk_ai_settings FROM PUBLIC, prm_runtime, prm_bootstrap;
GRANT SELECT ON TABLE app.front_desk_ai_settings TO prm_runtime;

CREATE TABLE app.front_desk_ai_messages (
    id uuid PRIMARY KEY CHECK (id <> '00000000-0000-0000-0000-000000000000'::uuid),
    property_id uuid NOT NULL REFERENCES app.properties(id) ON DELETE RESTRICT,
    occurred_at timestamptz NOT NULL DEFAULT statement_timestamp() CHECK (isfinite(occurred_at)),
    kind text NOT NULL CHECK (kind IN ('QUESTION', 'ANSWER', 'HANDOFF', 'LIMIT', 'NOTICE')),
    telegram_user_id bigint NOT NULL CHECK (telegram_user_id > 0),
    chat_id bigint NOT NULL CHECK (chat_id <> 0),
    sender_name text CHECK (char_length(btrim(sender_name)) BETWEEN 1 AND 120),
    language text NOT NULL CHECK (language IN ('km', 'en', 'zh', 'ko')),
    reply_to uuid REFERENCES app.front_desk_ai_messages(id) ON DELETE RESTRICT,
    body text NOT NULL CHECK (char_length(body) BETWEEN 1 AND 4000),
    reason text CHECK (reason IN ('NOT_KNOWN', 'DISCOUNT', 'COMPLAINT', 'LEGAL', 'GROUP_DEAL',
        'ANGRY', 'ASKED_FOR_PERSON', 'TOO_OLD', 'TENANT')),
    tools_used text[] NOT NULL DEFAULT '{}'::text[]
        CHECK (cardinality(tools_used) <= 20 AND array_position(tools_used, NULL) IS NULL),
    input_tokens integer NOT NULL DEFAULT 0 CHECK (input_tokens >= 0),
    output_tokens integer NOT NULL DEFAULT 0 CHECK (output_tokens >= 0),
    cost_micro_usd bigint NOT NULL DEFAULT 0 CHECK (cost_micro_usd >= 0),
    model text CHECK (model ~ '^[a-z0-9][a-z0-9.-]{1,60}$'),
    CONSTRAINT front_desk_ai_cost_needs_model CHECK (cost_micro_usd = 0 OR model IS NOT NULL),
    CONSTRAINT front_desk_ai_question_or_reply CHECK ((kind = 'QUESTION') = (reply_to IS NULL)),
    CONSTRAINT front_desk_ai_reason_only_on_handoff CHECK ((kind = 'HANDOFF') = (reason IS NOT NULL)),
    CONSTRAINT front_desk_ai_question_costs_nothing
        CHECK (kind <> 'QUESTION' OR (cost_micro_usd = 0 AND model IS NULL))
);
CREATE INDEX front_desk_ai_messages_newest ON app.front_desk_ai_messages (property_id, occurred_at DESC, id DESC);
CREATE INDEX front_desk_ai_messages_person ON app.front_desk_ai_messages (property_id, telegram_user_id, occurred_at DESC);
CREATE INDEX front_desk_ai_messages_reply ON app.front_desk_ai_messages (reply_to) WHERE reply_to IS NOT NULL;
COMMENT ON TABLE app.front_desk_ai_messages IS
    'Front desk AI (DL-278): every customer question and reply in the Customer bot, with AI tokens and cost in micro-dollars; never changed, deleted only by app.purge_front_desk_ai_messages after the kept months';
CREATE TRIGGER front_desk_ai_messages_never_changed BEFORE UPDATE OR DELETE ON app.front_desk_ai_messages
    FOR EACH ROW EXECUTE FUNCTION app.reject_front_desk_ai_change();
CREATE TRIGGER front_desk_ai_messages_reject_truncate BEFORE TRUNCATE ON app.front_desk_ai_messages
    FOR EACH STATEMENT EXECUTE FUNCTION app.reject_front_desk_ai_change();
REVOKE ALL ON TABLE app.front_desk_ai_messages FROM PUBLIC, prm_runtime, prm_bootstrap;
GRANT SELECT ON TABLE app.front_desk_ai_messages TO prm_runtime;

CREATE FUNCTION app.front_desk_ai_settings(p_property_id uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
    SELECT jsonb_build_object(
        'property_id', property.id,
        'enabled', coalesce(saved.enabled, false),
        'monthly_limit_usd_cents', coalesce(saved.monthly_limit_usd_cents, 2000),
        'daily_answers_per_person', coalesce(saved.daily_answers_per_person, 15),
        'memory_days', coalesce(saved.memory_days, 7),
        'keep_months', coalesce(saved.keep_months, 12),
        'version', coalesce(saved.version, 0),
        'updated_by', saved.updated_by,
        'updated_at', saved.updated_at)
    FROM app.properties AS property
    LEFT JOIN app.front_desk_ai_settings AS saved ON saved.property_id = property.id
    WHERE property.id = p_property_id
$$;

CREATE FUNCTION app.set_front_desk_ai_settings(
    p_property_id uuid, p_actor_id uuid, p_expected_version integer, p_enabled boolean,
    p_monthly_limit_usd_cents bigint, p_daily_answers_per_person integer, p_memory_days integer,
    p_keep_months integer, p_reason text)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
    v_timezone text;
    v_before jsonb;
    v_after jsonb;
    v_saved app.front_desk_ai_settings%ROWTYPE;
    v_reason text := btrim(coalesce(p_reason, ''));
BEGIN
    IF p_property_id IS NULL OR p_actor_id IS NULL OR p_expected_version IS NULL
        OR p_enabled IS NULL OR p_monthly_limit_usd_cents IS NULL
        OR p_daily_answers_per_person IS NULL OR p_memory_days IS NULL OR p_keep_months IS NULL
        OR char_length(v_reason) NOT BETWEEN 1 AND 500
    THEN
        RAISE EXCEPTION 'Front desk AI settings are invalid' USING ERRCODE = '22023';
    END IF;
    SELECT property.timezone_name INTO v_timezone FROM app.properties AS property
    WHERE property.id = p_property_id;
    IF NOT FOUND THEN RAISE EXCEPTION 'Property was not found' USING ERRCODE = 'P0002'; END IF;
    PERFORM 1 FROM app.properties WHERE id = p_property_id FOR UPDATE;
    SELECT * INTO v_saved FROM app.front_desk_ai_settings WHERE property_id = p_property_id FOR UPDATE;
    IF coalesce(v_saved.version, 0) <> p_expected_version THEN
        RAISE EXCEPTION 'Front desk AI settings were changed by someone else'
            USING ERRCODE = '40001', HINT = 'VERSION_CHANGED';
    END IF;
    v_before := app.front_desk_ai_settings(p_property_id);
    BEGIN
        INSERT INTO app.front_desk_ai_settings AS saved (property_id, enabled,
            monthly_limit_usd_cents, daily_answers_per_person, memory_days, keep_months,
            version, updated_by, updated_at)
        VALUES (p_property_id, p_enabled, p_monthly_limit_usd_cents, p_daily_answers_per_person,
            p_memory_days, p_keep_months, 1, p_actor_id, statement_timestamp())
        ON CONFLICT (property_id) DO UPDATE SET enabled = excluded.enabled,
            monthly_limit_usd_cents = excluded.monthly_limit_usd_cents,
            daily_answers_per_person = excluded.daily_answers_per_person,
            memory_days = excluded.memory_days, keep_months = excluded.keep_months,
            version = saved.version + 1, updated_by = excluded.updated_by,
            updated_at = excluded.updated_at;
    EXCEPTION WHEN check_violation THEN
        RAISE EXCEPTION 'Front desk AI settings are out of range' USING ERRCODE = '22023',
            HINT = 'OUT_OF_RANGE';
    END;
    v_after := app.front_desk_ai_settings(p_property_id);
    INSERT INTO app.audit_events(id, occurred_at, business_date, actor_id, action, entity_type,
        entity_id, reason, authorization_reference, property_id, previous_state, resulting_state,
        correlation_id, source, outcome, authorization_evidence)
    VALUES (gen_random_uuid(), statement_timestamp(),
        timezone(v_timezone, statement_timestamp())::date, p_actor_id,
        'front_desk_ai.settings.updated', 'front_desk_ai_settings', p_property_id, v_reason,
        'front_desk_ai.manage', p_property_id, v_before - 'updated_by' - 'updated_at',
        v_after - 'updated_by' - 'updated_at', gen_random_uuid(), 'API', 'SUCCEEDED',
        jsonb_build_object('capability', 'front_desk_ai.manage'));
    RETURN v_after;
END $$;
COMMENT ON FUNCTION app.set_front_desk_ai_settings(uuid, uuid, integer, boolean, bigint, integer, integer, integer, text) IS
    'Front desk AI (DL-278): saves the settings with the expected version and a reason; audited';

CREATE FUNCTION app.record_front_desk_ai_message(
    p_id uuid, p_property_id uuid, p_kind text, p_telegram_user_id bigint, p_chat_id bigint,
    p_sender_name text, p_language text, p_reply_to uuid, p_body text, p_reason text,
    p_tools_used text[], p_input_tokens integer, p_output_tokens integer,
    p_cost_micro_usd bigint, p_model text)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
    v_saved app.front_desk_ai_messages%ROWTYPE;
BEGIN
    IF p_id IS NULL OR p_property_id IS NULL OR p_kind IS NULL OR p_telegram_user_id IS NULL
        OR p_chat_id IS NULL OR p_language IS NULL OR p_body IS NULL
    THEN
        RAISE EXCEPTION 'Front desk AI message is invalid' USING ERRCODE = '22023';
    END IF;
    SELECT * INTO v_saved FROM app.front_desk_ai_messages WHERE id = p_id;
    IF FOUND THEN
        IF v_saved.property_id <> p_property_id OR v_saved.kind <> p_kind
            OR v_saved.telegram_user_id <> p_telegram_user_id OR v_saved.body <> p_body
        THEN
            RAISE EXCEPTION 'Front desk AI message identity was reused' USING ERRCODE = '23505';
        END IF;
    ELSE
        IF NOT EXISTS (SELECT 1 FROM app.properties WHERE id = p_property_id) THEN
            RAISE EXCEPTION 'Property was not found' USING ERRCODE = 'P0002';
        END IF;
        IF p_reply_to IS NOT NULL AND NOT EXISTS (SELECT 1 FROM app.front_desk_ai_messages AS asked
                WHERE asked.id = p_reply_to AND asked.property_id = p_property_id
                  AND asked.kind = 'QUESTION' AND asked.telegram_user_id = p_telegram_user_id) THEN
            RAISE EXCEPTION 'The question this answers was not found' USING ERRCODE = 'P0002';
        END IF;
        BEGIN
            INSERT INTO app.front_desk_ai_messages (id, property_id, kind, telegram_user_id,
                chat_id, sender_name, language, reply_to, body, reason, tools_used,
                input_tokens, output_tokens, cost_micro_usd, model)
            VALUES (p_id, p_property_id, p_kind, p_telegram_user_id, p_chat_id,
                nullif(btrim(coalesce(p_sender_name, '')), ''), p_language, p_reply_to, p_body,
                p_reason, coalesce(p_tools_used, '{}'::text[]), coalesce(p_input_tokens, 0),
                coalesce(p_output_tokens, 0), coalesce(p_cost_micro_usd, 0), p_model)
            RETURNING * INTO v_saved;
        EXCEPTION WHEN check_violation THEN
            RAISE EXCEPTION 'Front desk AI message is invalid' USING ERRCODE = '22023',
                HINT = 'OUT_OF_RANGE';
        END;
    END IF;
    RETURN jsonb_build_object('id', v_saved.id, 'kind', v_saved.kind,
        'occurred_at', v_saved.occurred_at, 'cost_micro_usd', v_saved.cost_micro_usd);
END $$;
COMMENT ON FUNCTION app.record_front_desk_ai_message(uuid, uuid, text, bigint, bigint, text, text, uuid, text, text, text[], integer, integer, bigint, text) IS
    'Front desk AI (DL-278): saves one customer question or reply; a retry with the same id answers again';

CREATE FUNCTION app.front_desk_ai_history(
    p_property_id uuid, p_language text, p_limit integer, p_before timestamptz)
RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
    SELECT coalesce(jsonb_agg(jsonb_build_object(
            'id', page.id, 'occurred_at', page.occurred_at, 'kind', page.kind,
            'reply_to', page.reply_to, 'telegram_user_id', page.telegram_user_id,
            'sender_name', page.sender_name, 'language', page.language, 'body', page.body,
            'reason', page.reason, 'tools_used', to_jsonb(page.tools_used),
            'input_tokens', page.input_tokens, 'output_tokens', page.output_tokens,
            'cost_micro_usd', page.cost_micro_usd, 'model', page.model)
        ORDER BY page.occurred_at DESC, page.id DESC), '[]'::jsonb)
    FROM (
        SELECT message.*
        FROM app.front_desk_ai_messages AS message
        WHERE message.property_id = p_property_id
          AND (p_language IS NULL OR message.language = p_language)
          AND (p_before IS NULL OR message.occurred_at < p_before)
        ORDER BY message.occurred_at DESC, message.id DESC
        LIMIT least(greatest(coalesce(p_limit, 50), 1), 200)
    ) AS page
$$;

-- The AI's memory: this person's chat of the last memory_days days, oldest first, at most 40.
CREATE FUNCTION app.front_desk_ai_chat(
    p_property_id uuid, p_telegram_user_id bigint, p_at timestamptz) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
    SELECT coalesce(jsonb_agg(jsonb_build_object('id', recent.id, 'occurred_at',
            recent.occurred_at, 'kind', recent.kind, 'language', recent.language,
            'body', recent.body) ORDER BY recent.occurred_at, recent.id), '[]'::jsonb)
    FROM (
        SELECT message.*
        FROM app.front_desk_ai_messages AS message
        WHERE message.property_id = p_property_id
          AND message.telegram_user_id = p_telegram_user_id
          AND message.occurred_at <= coalesce(p_at, statement_timestamp())
          AND message.occurred_at > coalesce(p_at, statement_timestamp())
              - make_interval(days => (app.front_desk_ai_settings(p_property_id)->>'memory_days')::integer)
        ORDER BY message.occurred_at DESC, message.id DESC
        LIMIT 40
    ) AS recent
$$;

CREATE FUNCTION app.front_desk_ai_month_cost(p_property_id uuid, p_at timestamptz) RETURNS bigint
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
    SELECT coalesce(sum(message.cost_micro_usd), 0)::bigint
    FROM app.properties AS property
    JOIN app.front_desk_ai_messages AS message ON message.property_id = property.id
    WHERE property.id = p_property_id
      AND message.occurred_at >= timezone(property.timezone_name,
          date_trunc('month', timezone(property.timezone_name, coalesce(p_at, statement_timestamp()))))
      AND message.occurred_at < timezone(property.timezone_name,
          date_trunc('month', timezone(property.timezone_name, coalesce(p_at, statement_timestamp())))
          + interval '1 month')
$$;

-- The daily limit counts the replies the AI wrote (a model is set) for this person today.
CREATE FUNCTION app.front_desk_ai_answers_today(
    p_property_id uuid, p_telegram_user_id bigint, p_at timestamptz) RETURNS integer
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
    SELECT count(*)::integer
    FROM app.properties AS property
    JOIN app.front_desk_ai_messages AS message ON message.property_id = property.id
    WHERE property.id = p_property_id
      AND message.telegram_user_id = p_telegram_user_id
      AND message.kind IN ('ANSWER', 'HANDOFF')
      AND message.model IS NOT NULL
      AND message.occurred_at >= timezone(property.timezone_name,
          date_trunc('day', timezone(property.timezone_name, coalesce(p_at, statement_timestamp()))))
      AND message.occurred_at < timezone(property.timezone_name,
          date_trunc('day', timezone(property.timezone_name, coalesce(p_at, statement_timestamp())))
          + interval '1 day')
$$;

-- Deletes chats older than the kept months (owner 24 Nov: 12 months). A reply goes with its
-- question, so a chat is never cut in half. Returns how many rows were deleted.
CREATE FUNCTION app.purge_front_desk_ai_messages(p_property_id uuid, p_at timestamptz)
RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
    v_cutoff timestamptz;
    v_replies integer;
    v_questions integer;
BEGIN
    IF p_property_id IS NULL THEN
        RAISE EXCEPTION 'Property is required' USING ERRCODE = '22023';
    END IF;
    v_cutoff := coalesce(p_at, statement_timestamp())
        - make_interval(months => (app.front_desk_ai_settings(p_property_id)->>'keep_months')::integer);
    PERFORM set_config('app.front_desk_ai_purge', 'on', true);
    DELETE FROM app.front_desk_ai_messages AS reply
    WHERE reply.property_id = p_property_id AND reply.reply_to IS NOT NULL
      AND EXISTS (SELECT 1 FROM app.front_desk_ai_messages AS asked
          WHERE asked.id = reply.reply_to AND asked.occurred_at < v_cutoff);
    GET DIAGNOSTICS v_replies = ROW_COUNT;
    DELETE FROM app.front_desk_ai_messages AS asked
    WHERE asked.property_id = p_property_id AND asked.reply_to IS NULL
      AND asked.occurred_at < v_cutoff;
    GET DIAGNOSTICS v_questions = ROW_COUNT;
    PERFORM set_config('app.front_desk_ai_purge', 'off', true);
    RETURN v_replies + v_questions;
END $$;
COMMENT ON FUNCTION app.purge_front_desk_ai_messages(uuid, timestamp with time zone) IS
    'Front desk AI (DL-278): deletes chats older than the kept months; the only delete of these rows';

CREATE TABLE app.office_days (
    property_id uuid PRIMARY KEY REFERENCES app.properties(id) ON DELETE RESTRICT,
    open_weekdays smallint[] NOT NULL DEFAULT '{1,2,3,4,5,6}'::smallint[]
        CHECK (cardinality(open_weekdays) BETWEEN 1 AND 7
            AND open_weekdays <@ '{1,2,3,4,5,6,7}'::smallint[]),
    morning_opens time NOT NULL DEFAULT '07:00',
    morning_closes time NOT NULL DEFAULT '11:00',
    afternoon_opens time NOT NULL DEFAULT '13:00',
    afternoon_closes time NOT NULL DEFAULT '17:00',
    version integer NOT NULL DEFAULT 1 CHECK (version > 0),
    updated_by uuid NOT NULL REFERENCES app.user_accounts(actor_id) ON DELETE RESTRICT,
    updated_at timestamptz NOT NULL DEFAULT statement_timestamp() CHECK (isfinite(updated_at)),
    CONSTRAINT office_days_hours_in_order CHECK (morning_opens < morning_closes
        AND morning_closes <= afternoon_opens AND afternoon_opens < afternoon_closes)
);
COMMENT ON TABLE app.office_days IS
    'Office days and hours (DL-278), shared by the Tenant helper and the Front desk AI; ISO weekdays 1 = Monday';
REVOKE ALL ON TABLE app.office_days FROM PUBLIC, prm_runtime, prm_bootstrap;
GRANT SELECT ON TABLE app.office_days TO prm_runtime;

CREATE FUNCTION app.office_days(p_property_id uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
    SELECT jsonb_build_object(
        'property_id', property.id,
        'open_weekdays', to_jsonb(coalesce(saved.open_weekdays, '{1,2,3,4,5,6}'::smallint[])),
        'morning_opens', to_char(coalesce(saved.morning_opens, '07:00'::time), 'HH24:MI'),
        'morning_closes', to_char(coalesce(saved.morning_closes, '11:00'::time), 'HH24:MI'),
        'afternoon_opens', to_char(coalesce(saved.afternoon_opens, '13:00'::time), 'HH24:MI'),
        'afternoon_closes', to_char(coalesce(saved.afternoon_closes, '17:00'::time), 'HH24:MI'),
        'version', coalesce(saved.version, 0),
        'updated_by', saved.updated_by,
        'updated_at', saved.updated_at)
    FROM app.properties AS property
    LEFT JOIN app.office_days AS saved ON saved.property_id = property.id
    WHERE property.id = p_property_id
$$;

CREATE FUNCTION app.set_office_days(
    p_property_id uuid, p_actor_id uuid, p_expected_version integer, p_open_weekdays smallint[],
    p_morning_opens time, p_morning_closes time, p_afternoon_opens time,
    p_afternoon_closes time, p_reason text)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
    v_timezone text;
    v_before jsonb;
    v_after jsonb;
    v_saved app.office_days%ROWTYPE;
    v_days smallint[];
    v_reason text := btrim(coalesce(p_reason, ''));
BEGIN
    IF p_property_id IS NULL OR p_actor_id IS NULL OR p_expected_version IS NULL
        OR p_open_weekdays IS NULL OR p_morning_opens IS NULL OR p_morning_closes IS NULL
        OR p_afternoon_opens IS NULL OR p_afternoon_closes IS NULL
        OR char_length(v_reason) NOT BETWEEN 1 AND 500
    THEN
        RAISE EXCEPTION 'Office days are invalid' USING ERRCODE = '22023';
    END IF;
    SELECT array_agg(DISTINCT day ORDER BY day) INTO v_days FROM unnest(p_open_weekdays) AS day;
    SELECT property.timezone_name INTO v_timezone FROM app.properties AS property
    WHERE property.id = p_property_id;
    IF NOT FOUND THEN RAISE EXCEPTION 'Property was not found' USING ERRCODE = 'P0002'; END IF;
    PERFORM 1 FROM app.properties WHERE id = p_property_id FOR UPDATE;
    SELECT * INTO v_saved FROM app.office_days WHERE property_id = p_property_id FOR UPDATE;
    IF coalesce(v_saved.version, 0) <> p_expected_version THEN
        RAISE EXCEPTION 'Office days were changed by someone else'
            USING ERRCODE = '40001', HINT = 'VERSION_CHANGED';
    END IF;
    v_before := app.office_days(p_property_id);
    BEGIN
        INSERT INTO app.office_days AS saved (property_id, open_weekdays, morning_opens,
            morning_closes, afternoon_opens, afternoon_closes, version, updated_by, updated_at)
        VALUES (p_property_id, v_days, p_morning_opens, p_morning_closes, p_afternoon_opens,
            p_afternoon_closes, 1, p_actor_id, statement_timestamp())
        ON CONFLICT (property_id) DO UPDATE SET open_weekdays = excluded.open_weekdays,
            morning_opens = excluded.morning_opens, morning_closes = excluded.morning_closes,
            afternoon_opens = excluded.afternoon_opens,
            afternoon_closes = excluded.afternoon_closes, version = saved.version + 1,
            updated_by = excluded.updated_by, updated_at = excluded.updated_at;
    EXCEPTION WHEN check_violation OR not_null_violation THEN
        RAISE EXCEPTION 'Office days are out of range' USING ERRCODE = '22023',
            HINT = 'OUT_OF_RANGE';
    END;
    v_after := app.office_days(p_property_id);
    INSERT INTO app.audit_events(id, occurred_at, business_date, actor_id, action, entity_type,
        entity_id, reason, authorization_reference, property_id, previous_state, resulting_state,
        correlation_id, source, outcome, authorization_evidence)
    VALUES (gen_random_uuid(), statement_timestamp(),
        timezone(v_timezone, statement_timestamp())::date, p_actor_id,
        'office_days.updated', 'office_days', p_property_id, v_reason,
        'front_desk_ai.manage', p_property_id, v_before - 'updated_by' - 'updated_at',
        v_after - 'updated_by' - 'updated_at', gen_random_uuid(), 'API', 'SUCCEEDED',
        jsonb_build_object('capability', 'front_desk_ai.manage'));
    RETURN v_after;
END $$;
COMMENT ON FUNCTION app.set_office_days(uuid, uuid, integer, smallint[], time, time, time, time, text) IS
    'Office days (DL-278): saves the open weekdays and hours with the expected version and a reason; audited';

-- Open at this moment (Property time), and when the office next opens (within 8 days).
CREATE FUNCTION app.office_open_at(p_property_id uuid, p_at timestamptz) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
    v_timezone text;
    v_days jsonb := app.office_days(p_property_id);
    v_local timestamp;
    v_day date;
    v_slot timestamp;
    v_open boolean := false;
    v_next timestamp;
    v_slots time[];
BEGIN
    SELECT property.timezone_name INTO v_timezone FROM app.properties AS property
    WHERE property.id = p_property_id;
    IF NOT FOUND THEN RAISE EXCEPTION 'Property was not found' USING ERRCODE = 'P0002'; END IF;
    v_local := timezone(v_timezone, coalesce(p_at, statement_timestamp()));
    v_slots := ARRAY[(v_days->>'morning_opens')::time, (v_days->>'morning_closes')::time,
        (v_days->>'afternoon_opens')::time, (v_days->>'afternoon_closes')::time];
    FOR offset_days IN 0..7 LOOP
        v_day := v_local::date + offset_days;
        CONTINUE WHEN NOT (v_days->'open_weekdays') @> to_jsonb(extract(isodow FROM v_day)::integer);
        IF offset_days = 0 AND ((v_local::time >= v_slots[1] AND v_local::time < v_slots[2])
            OR (v_local::time >= v_slots[3] AND v_local::time < v_slots[4])) THEN
            v_open := true;
        END IF;
        FOREACH v_slot IN ARRAY ARRAY[v_day + v_slots[1], v_day + v_slots[3]] LOOP
            IF v_slot > v_local THEN v_next := v_slot; EXIT; END IF;
        END LOOP;
        EXIT WHEN v_next IS NOT NULL;
    END LOOP;
    RETURN jsonb_build_object('open', v_open,
        'next_opens_at', CASE WHEN v_next IS NULL THEN NULL ELSE timezone(v_timezone, v_next) END,
        'next_opens_local', to_char(v_next, 'YYYY-MM-DD"T"HH24:MI'),
        'next_opens_weekday', extract(isodow FROM v_next)::integer);
END $$;
"""


def _widen_languages() -> None:
    connection = op.get_bind()
    for table in LANGUAGE_TABLES:
        op.execute(f"ALTER TABLE app.{table} DROP CONSTRAINT {table}_language_check")
        op.execute(
            f"ALTER TABLE app.{table} ADD CONSTRAINT {table}_language_check "
            "CHECK (language IN ('km', 'en', 'zh', 'ko'))"
        )
    for signature, old, new in LANGUAGE_FUNCTIONS:
        definition = connection.execute(
            sa.text("SELECT pg_get_functiondef(CAST(:signature AS regprocedure))"),
            {"signature": signature},
        ).scalar_one()
        if definition.count(old) != 1:
            raise RuntimeError(f"{signature} does not hold its language test exactly once")
        # The definition is replayed with CREATE OR REPLACE; owner, grants and comments stay.
        # Sent without parameters, so a % in the function body is not read as a placeholder.
        cursor = connection.connection.cursor()
        try:
            cursor.execute(definition.replace(old, new))
        finally:
            cursor.close()


def upgrade() -> None:
    op.execute(SQL)
    for signature in APP_FUNCTIONS:
        op.execute(f"REVOKE ALL ON FUNCTION {signature} FROM PUBLIC")
        op.execute(f"GRANT EXECUTE ON FUNCTION {signature} TO prm_runtime")
    _widen_languages()


def downgrade() -> None:
    raise RuntimeError("Front desk AI migration 20270905_461 is forward-only")
