# ruff: noqa: E501
"""AI Manager upgrade step 1: the Manager joins the AI Manager bot (DL-288).

Owner (AI staff thread, AI Manager upgrade phases 1 to 5 agreed 28 and 29 Nov 2026): the Manager
uses the AI Manager bot too, with the Manager's own rights in the app. The Owner picks the
Manager's app user and types the Manager's Telegram account on the AI Manager card (Settings);
the Manager then picks Khmer or English. The AI cost limit of the AI Manager is $30.00 a month.

1. `app.ai_manager_settings` gets: the Manager's app user and Telegram account (both or
   neither; never the Owner's account), the 18:00 day review time, the urgent repair warning
   time (60 minutes) and the "needs attention" numbers of the next step (a repair open 1 day
   when urgent and 3 days when normal, the same problem 3 times in 30 days, a meter reading 1 day
   late, late 2 times in one week, an expense request waiting 2 days). The default monthly AI
   cost limit becomes $30.00; a saved limit still at the old $20.00 default is raised once,
   audited.
2. `app.ai_manager_settings(property)` also gives the new values and the Manager's name and
   language (keys added; nothing removed).
3. `app.set_ai_manager_manager(...)`: the Manager's app user and Telegram account, with the
   expected version and a reason; audited as `ai_manager.manager.updated`. The app user must be
   active, not the Owner, and hold "AI office" at the Property. A new account gets the hello
   message (HELLO) with the language buttons.
4. `app.set_ai_manager_review(...)`: the review time, the warning time and the numbers; audited
   as `ai_manager.review.updated`.
5. `app.ai_manager_languages` (append-only) and `app.record_ai_manager_language(...)`: the
   Manager's Khmer or English; the newest one counts.
6. `app.ai_manager_messages.chat_role`: whose chat a message is in, OWNER or MANAGER (every
   older message is the Owner's). New kinds for the next steps: HELLO, DAY_REVIEW, SUGGESTION,
   TASK_NOTE, HANDOVER and FAQ_SUGGESTION. `app.record_ai_manager_chat_message(...)` saves one
   in its chat (a reply stays in its question's chat); `app.ai_manager_unanswered`,
   `app.ai_manager_undelivered` and `app.ai_manager_history` also give the chat, and HELLO
   messages are sent too.
7. Two bundle rights, under Administration in Users and access: "AI office" (`ai_office.view`)
   and "Give tasks" (`staff_tasks.give`), for the Owner and the Manager roles of every Property
   (a new Property's Manager role takes them too, like every right that is not the Owner's only).

Technical shape by Claude under the owner's 2026-10-23 22:30 rule. Additive, forward-only.
"""

from collections.abc import Sequence

from alembic import op

revision: str = "20270916_473"
down_revision: str | None = "20270915_472"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

PROVENANCE = "ai-manager-upgrade-step-1"
OFFICE = "ai_office.view"
TASKS = "staff_tasks.give"
CAPABILITIES = (
    (OFFICE, "See the AI office page: the AI staff's work, suggestions, tasks and questions"),
    (TASKS, "Give tasks to employees and decide the AI Manager's suggestions"),
)
PERMISSIONS = (
    ("AI_OFFICE", "AI office", "ការិយាល័យ AI", OFFICE),
    ("STAFF_TASKS", "Give tasks", "ផ្ដល់ការងារ", TASKS),
)
REASON = "Owner 2026-11-29: AI office and Give tasks for the Owner and the Manager (DL-288)"
LIMIT_REASON = "Owner 2026-11-28: the AI Manager's AI cost limit is $30.00 a month (DL-288)"

SET_MANAGER = "app.set_ai_manager_manager(uuid,uuid,integer,uuid,bigint,text)"
SET_REVIEW = (
    "app.set_ai_manager_review(uuid,uuid,integer,time without time zone,integer,integer,"
    "integer,integer,integer,integer,integer,integer,text)"
)
LANGUAGE = "app.record_ai_manager_language(uuid,bigint,text)"
RECORD = "app.record_ai_manager_chat_message(uuid,uuid,text,text,bigint,uuid,text,text[],integer,integer,bigint,text)"
APP_FUNCTIONS = (SET_MANAGER, SET_REVIEW, LANGUAGE, RECORD)

TABLES = r"""
ALTER TABLE app.ai_manager_settings
    ADD COLUMN manager_actor_id uuid REFERENCES app.user_accounts(actor_id) ON DELETE RESTRICT,
    ADD COLUMN manager_telegram_user_id bigint CHECK (manager_telegram_user_id > 0),
    ADD COLUMN day_review_time time NOT NULL DEFAULT '18:00',
    ADD COLUMN urgent_repair_minutes integer NOT NULL DEFAULT 60
        CHECK (urgent_repair_minutes BETWEEN 15 AND 1440),
    ADD COLUMN repair_urgent_days integer NOT NULL DEFAULT 1
        CHECK (repair_urgent_days BETWEEN 1 AND 30),
    ADD COLUMN repair_normal_days integer NOT NULL DEFAULT 3
        CHECK (repair_normal_days BETWEEN 1 AND 60),
    ADD COLUMN repeat_problem_count integer NOT NULL DEFAULT 3
        CHECK (repeat_problem_count BETWEEN 2 AND 20),
    ADD COLUMN repeat_problem_days integer NOT NULL DEFAULT 30
        CHECK (repeat_problem_days BETWEEN 7 AND 365),
    ADD COLUMN meter_late_days integer NOT NULL DEFAULT 1
        CHECK (meter_late_days BETWEEN 1 AND 15),
    ADD COLUMN late_count_per_week integer NOT NULL DEFAULT 2
        CHECK (late_count_per_week BETWEEN 1 AND 7),
    ADD COLUMN expense_wait_days integer NOT NULL DEFAULT 2
        CHECK (expense_wait_days BETWEEN 1 AND 30),
    ADD CONSTRAINT ai_manager_manager_both_or_neither
        CHECK ((manager_actor_id IS NULL) = (manager_telegram_user_id IS NULL)),
    ADD CONSTRAINT ai_manager_manager_not_the_owner_account
        CHECK (manager_telegram_user_id IS NULL OR owner_telegram_user_id IS NULL
            OR manager_telegram_user_id <> owner_telegram_user_id),
    ALTER COLUMN monthly_limit_usd_cents SET DEFAULT 3000;

ALTER TABLE app.ai_manager_messages
    ADD COLUMN chat_role text NOT NULL DEFAULT 'OWNER' CHECK (chat_role IN ('OWNER', 'MANAGER'));
ALTER TABLE app.ai_manager_messages DROP CONSTRAINT ai_manager_messages_kind_check;
ALTER TABLE app.ai_manager_messages ADD CONSTRAINT ai_manager_messages_kind_check CHECK (kind IN (
    'QUESTION', 'ANSWER', 'MORNING_REPORT', 'WARNING', 'BLOCKED', 'LIMIT', 'NOTICE',
    'HELLO', 'DAY_REVIEW', 'SUGGESTION', 'TASK_NOTE', 'HANDOVER', 'FAQ_SUGGESTION'));
COMMENT ON COLUMN app.ai_manager_messages.chat_role IS
    'AI Manager upgrade (DL-288): whose chat the message is in, the Owner''s or the Manager''s';

CREATE TABLE app.ai_manager_languages (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    property_id uuid NOT NULL REFERENCES app.properties(id) ON DELETE RESTRICT,
    telegram_user_id bigint NOT NULL CHECK (telegram_user_id > 0),
    language text NOT NULL CHECK (language IN ('km', 'en')),
    chosen_at timestamptz NOT NULL DEFAULT statement_timestamp() CHECK (isfinite(chosen_at))
);
CREATE INDEX ai_manager_languages_newest
    ON app.ai_manager_languages (property_id, telegram_user_id, chosen_at DESC, id DESC);
COMMENT ON TABLE app.ai_manager_languages IS
    'AI Manager upgrade (DL-288): the language the Manager picked in the AI Manager bot; the newest counts; append-only';
CREATE TRIGGER ai_manager_languages_append_only BEFORE UPDATE OR DELETE ON app.ai_manager_languages
    FOR EACH ROW EXECUTE FUNCTION app.reject_ai_manager_append_only();
CREATE TRIGGER ai_manager_languages_reject_truncate BEFORE TRUNCATE ON app.ai_manager_languages
    FOR EACH STATEMENT EXECUTE FUNCTION app.reject_ai_manager_append_only();
REVOKE ALL ON TABLE app.ai_manager_languages FROM PUBLIC, prm_runtime, prm_bootstrap;
GRANT SELECT ON TABLE app.ai_manager_languages TO prm_runtime;
"""

FUNCTIONS = r"""
CREATE OR REPLACE FUNCTION app.ai_manager_settings(p_property_id uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
    SELECT jsonb_build_object(
        'property_id', property.id,
        'enabled', coalesce(saved.enabled, false),
        'owner_telegram_user_id', saved.owner_telegram_user_id,
        'report_time', to_char(coalesce(saved.report_time, '07:30'::time), 'HH24:MI'),
        'big_payment_usd_cents', coalesce(saved.big_payment_usd_cents, 50000),
        'quiet_from', to_char(coalesce(saved.quiet_from, '22:00'::time), 'HH24:MI'),
        'quiet_until', to_char(coalesce(saved.quiet_until, '06:00'::time), 'HH24:MI'),
        'monthly_limit_usd_cents', coalesce(saved.monthly_limit_usd_cents, 3000),
        'manager_actor_id', saved.manager_actor_id,
        'manager_name', manager.display_name,
        'manager_telegram_user_id', saved.manager_telegram_user_id,
        'manager_language', (SELECT chosen.language FROM app.ai_manager_languages AS chosen
            WHERE chosen.property_id = property.id
              AND chosen.telegram_user_id = saved.manager_telegram_user_id
            ORDER BY chosen.chosen_at DESC, chosen.id DESC LIMIT 1),
        'day_review_time', to_char(coalesce(saved.day_review_time, '18:00'::time), 'HH24:MI'),
        'urgent_repair_minutes', coalesce(saved.urgent_repair_minutes, 60),
        'repair_urgent_days', coalesce(saved.repair_urgent_days, 1),
        'repair_normal_days', coalesce(saved.repair_normal_days, 3),
        'repeat_problem_count', coalesce(saved.repeat_problem_count, 3),
        'repeat_problem_days', coalesce(saved.repeat_problem_days, 30),
        'meter_late_days', coalesce(saved.meter_late_days, 1),
        'late_count_per_week', coalesce(saved.late_count_per_week, 2),
        'expense_wait_days', coalesce(saved.expense_wait_days, 2),
        'version', coalesce(saved.version, 0),
        'updated_by', saved.updated_by,
        'updated_at', saved.updated_at)
    FROM app.properties AS property
    LEFT JOIN app.ai_manager_settings AS saved ON saved.property_id = property.id
    LEFT JOIN app.user_accounts AS manager ON manager.actor_id = saved.manager_actor_id
    WHERE property.id = p_property_id
$$;

CREATE FUNCTION app.ai_manager_may_be_manager(p_actor_id uuid, p_property_id uuid)
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
    SELECT EXISTS (
        SELECT 1 FROM app.user_accounts AS account
        JOIN app.user_account_classes AS classification
          ON classification.actor_id = account.actor_id
        WHERE account.actor_id = p_actor_id AND account.lifecycle_state = 'active'
          AND classification.account_class <> 'owner'
          AND EXISTS (SELECT 1 FROM app.actor_capability_grants(p_actor_id) AS held
                      WHERE held.capability_id = 'ai_office.view'
                        AND held.property_id = p_property_id))
$$;
COMMENT ON FUNCTION app.ai_manager_may_be_manager(uuid, uuid) IS
    'AI Manager upgrade (DL-288): whether an app user may be the Manager in the AI Manager bot: active, not the Owner, holds AI office at the Property';
REVOKE ALL ON FUNCTION app.ai_manager_may_be_manager(uuid, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.ai_manager_may_be_manager(uuid, uuid) TO prm_runtime;

CREATE FUNCTION app.ai_manager_manager_choices(p_property_id uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
    SELECT coalesce(jsonb_agg(jsonb_build_object('actor_id', account.actor_id,
            'name', account.display_name) ORDER BY account.display_name, account.actor_id),
        '[]'::jsonb)
    FROM app.user_accounts AS account
    WHERE app.ai_manager_may_be_manager(account.actor_id, p_property_id)
$$;
COMMENT ON FUNCTION app.ai_manager_manager_choices(uuid) IS
    'AI Manager upgrade (DL-288): the app users the Owner may pick as the Manager in the AI Manager bot';
REVOKE ALL ON FUNCTION app.ai_manager_manager_choices(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.ai_manager_manager_choices(uuid) TO prm_runtime;

-- Both saves below take the same locks and version as app.set_ai_manager_settings.
CREATE FUNCTION app.set_ai_manager_manager(
    p_property_id uuid, p_actor_id uuid, p_expected_version integer, p_manager_actor_id uuid,
    p_manager_telegram_user_id bigint, p_reason text)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
    v_timezone text;
    v_before jsonb;
    v_after jsonb;
    v_saved app.ai_manager_settings%ROWTYPE;
    v_reason text := btrim(coalesce(p_reason, ''));
BEGIN
    IF p_property_id IS NULL OR p_actor_id IS NULL OR p_expected_version IS NULL
        OR (p_manager_actor_id IS NULL) <> (p_manager_telegram_user_id IS NULL)
        OR char_length(v_reason) NOT BETWEEN 1 AND 500
    THEN
        RAISE EXCEPTION 'The Manager''s app user and Telegram account go together'
            USING ERRCODE = '22023';
    END IF;
    IF p_manager_telegram_user_id IS NOT NULL AND p_manager_telegram_user_id <= 0 THEN
        RAISE EXCEPTION 'The Telegram account number is not valid' USING ERRCODE = '22023',
            HINT = 'OUT_OF_RANGE';
    END IF;
    SELECT property.timezone_name INTO v_timezone FROM app.properties AS property
    WHERE property.id = p_property_id;
    IF NOT FOUND THEN RAISE EXCEPTION 'Property was not found' USING ERRCODE = 'P0002'; END IF;
    PERFORM 1 FROM app.properties WHERE id = p_property_id FOR UPDATE;
    SELECT * INTO v_saved FROM app.ai_manager_settings WHERE property_id = p_property_id FOR UPDATE;
    IF coalesce(v_saved.version, 0) <> p_expected_version THEN
        RAISE EXCEPTION 'AI Manager settings were changed by someone else'
            USING ERRCODE = '40001', HINT = 'VERSION_CHANGED';
    END IF;
    IF p_manager_actor_id IS NOT NULL
        AND NOT app.ai_manager_may_be_manager(p_manager_actor_id, p_property_id) THEN
        RAISE EXCEPTION 'This app user cannot be the Manager in the AI Manager bot'
            USING ERRCODE = '22023', HINT = 'NOT_A_MANAGER';
    END IF;
    IF p_manager_telegram_user_id IS NOT NULL
        AND p_manager_telegram_user_id = v_saved.owner_telegram_user_id THEN
        RAISE EXCEPTION 'This is the Owner''s Telegram account' USING ERRCODE = '22023',
            HINT = 'OWNER_ACCOUNT';
    END IF;
    v_before := app.ai_manager_settings(p_property_id);
    INSERT INTO app.ai_manager_settings AS saved (property_id, manager_actor_id,
        manager_telegram_user_id, version, updated_by, updated_at)
    VALUES (p_property_id, p_manager_actor_id, p_manager_telegram_user_id, 1, p_actor_id,
        statement_timestamp())
    ON CONFLICT (property_id) DO UPDATE SET manager_actor_id = excluded.manager_actor_id,
        manager_telegram_user_id = excluded.manager_telegram_user_id,
        version = saved.version + 1, updated_by = excluded.updated_by,
        updated_at = excluded.updated_at;
    -- A new Telegram account gets the hello message, with the Khmer and English buttons.
    IF p_manager_telegram_user_id IS NOT NULL
        AND p_manager_telegram_user_id IS DISTINCT FROM v_saved.manager_telegram_user_id THEN
        INSERT INTO app.ai_manager_messages (id, property_id, kind, chat_role, telegram_user_id,
            body)
        VALUES (gen_random_uuid(), p_property_id, 'HELLO', 'MANAGER',
            p_manager_telegram_user_id,
            'Hello. You will get the 07:30 and 18:00 reviews here. Pick your language.'
            || E'\n' || 'សួស្តី។ អ្នកនឹងទទួលបានការពិនិត្យម៉ោង 07:30 និង 18:00 នៅទីនេះ។ សូមជ្រើសរើសភាសា។');
    END IF;
    v_after := app.ai_manager_settings(p_property_id);
    INSERT INTO app.audit_events(id, occurred_at, business_date, actor_id, action, entity_type,
        entity_id, reason, authorization_reference, property_id, previous_state, resulting_state,
        correlation_id, source, outcome, authorization_evidence)
    VALUES (gen_random_uuid(), statement_timestamp(),
        timezone(v_timezone, statement_timestamp())::date, p_actor_id,
        'ai_manager.manager.updated', 'ai_manager_settings', p_property_id, v_reason,
        'ai_manager.manage', p_property_id,
        jsonb_build_object('manager_actor_id', v_before -> 'manager_actor_id',
            'manager_telegram_user_id', v_before -> 'manager_telegram_user_id',
            'version', v_before -> 'version'),
        jsonb_build_object('manager_actor_id', v_after -> 'manager_actor_id',
            'manager_telegram_user_id', v_after -> 'manager_telegram_user_id',
            'version', v_after -> 'version'),
        gen_random_uuid(), 'API', 'SUCCEEDED', jsonb_build_object('capability', 'ai_manager.manage'));
    RETURN v_after;
END $$;
COMMENT ON FUNCTION app.set_ai_manager_manager(uuid, uuid, integer, uuid, bigint, text) IS
    'AI Manager upgrade (DL-288): the Owner sets or clears the Manager in the AI Manager bot; versioned, audited; a new account gets the hello message';

CREATE FUNCTION app.set_ai_manager_review(
    p_property_id uuid, p_actor_id uuid, p_expected_version integer, p_day_review_time time,
    p_urgent_repair_minutes integer, p_repair_urgent_days integer, p_repair_normal_days integer,
    p_repeat_problem_count integer, p_repeat_problem_days integer, p_meter_late_days integer,
    p_late_count_per_week integer, p_expense_wait_days integer, p_reason text)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
    v_timezone text;
    v_before jsonb;
    v_after jsonb;
    v_saved app.ai_manager_settings%ROWTYPE;
    v_reason text := btrim(coalesce(p_reason, ''));
    v_keys text[] := ARRAY['day_review_time', 'urgent_repair_minutes', 'repair_urgent_days',
        'repair_normal_days', 'repeat_problem_count', 'repeat_problem_days', 'meter_late_days',
        'late_count_per_week', 'expense_wait_days', 'version'];
BEGIN
    IF p_property_id IS NULL OR p_actor_id IS NULL OR p_expected_version IS NULL
        OR p_day_review_time IS NULL OR p_urgent_repair_minutes IS NULL
        OR p_repair_urgent_days IS NULL OR p_repair_normal_days IS NULL
        OR p_repeat_problem_count IS NULL OR p_repeat_problem_days IS NULL
        OR p_meter_late_days IS NULL OR p_late_count_per_week IS NULL
        OR p_expense_wait_days IS NULL OR char_length(v_reason) NOT BETWEEN 1 AND 500
    THEN
        RAISE EXCEPTION 'AI Manager review settings are invalid' USING ERRCODE = '22023';
    END IF;
    SELECT property.timezone_name INTO v_timezone FROM app.properties AS property
    WHERE property.id = p_property_id;
    IF NOT FOUND THEN RAISE EXCEPTION 'Property was not found' USING ERRCODE = 'P0002'; END IF;
    PERFORM 1 FROM app.properties WHERE id = p_property_id FOR UPDATE;
    SELECT * INTO v_saved FROM app.ai_manager_settings WHERE property_id = p_property_id FOR UPDATE;
    IF coalesce(v_saved.version, 0) <> p_expected_version THEN
        RAISE EXCEPTION 'AI Manager settings were changed by someone else'
            USING ERRCODE = '40001', HINT = 'VERSION_CHANGED';
    END IF;
    v_before := app.ai_manager_settings(p_property_id);
    BEGIN
        INSERT INTO app.ai_manager_settings AS saved (property_id, day_review_time,
            urgent_repair_minutes, repair_urgent_days, repair_normal_days, repeat_problem_count,
            repeat_problem_days, meter_late_days, late_count_per_week, expense_wait_days,
            version, updated_by, updated_at)
        VALUES (p_property_id, p_day_review_time, p_urgent_repair_minutes, p_repair_urgent_days,
            p_repair_normal_days, p_repeat_problem_count, p_repeat_problem_days,
            p_meter_late_days, p_late_count_per_week, p_expense_wait_days, 1, p_actor_id,
            statement_timestamp())
        ON CONFLICT (property_id) DO UPDATE SET day_review_time = excluded.day_review_time,
            urgent_repair_minutes = excluded.urgent_repair_minutes,
            repair_urgent_days = excluded.repair_urgent_days,
            repair_normal_days = excluded.repair_normal_days,
            repeat_problem_count = excluded.repeat_problem_count,
            repeat_problem_days = excluded.repeat_problem_days,
            meter_late_days = excluded.meter_late_days,
            late_count_per_week = excluded.late_count_per_week,
            expense_wait_days = excluded.expense_wait_days,
            version = saved.version + 1, updated_by = excluded.updated_by,
            updated_at = excluded.updated_at;
    EXCEPTION WHEN check_violation THEN
        RAISE EXCEPTION 'AI Manager review settings are out of range' USING ERRCODE = '22023',
            HINT = 'OUT_OF_RANGE';
    END;
    v_after := app.ai_manager_settings(p_property_id);
    INSERT INTO app.audit_events(id, occurred_at, business_date, actor_id, action, entity_type,
        entity_id, reason, authorization_reference, property_id, previous_state, resulting_state,
        correlation_id, source, outcome, authorization_evidence)
    VALUES (gen_random_uuid(), statement_timestamp(),
        timezone(v_timezone, statement_timestamp())::date, p_actor_id,
        'ai_manager.review.updated', 'ai_manager_settings', p_property_id, v_reason,
        'ai_manager.manage', p_property_id,
        (SELECT jsonb_object_agg(key, v_before -> key) FROM unnest(v_keys) AS key),
        (SELECT jsonb_object_agg(key, v_after -> key) FROM unnest(v_keys) AS key),
        gen_random_uuid(), 'API', 'SUCCEEDED', jsonb_build_object('capability', 'ai_manager.manage'));
    RETURN v_after;
END $$;
COMMENT ON FUNCTION app.set_ai_manager_review(uuid, uuid, integer, time, integer, integer, integer, integer, integer, integer, integer, integer, text) IS
    'AI Manager upgrade (DL-288): the Owner sets the day review time, the urgent repair warning time and the needs-attention numbers; versioned, audited';

CREATE FUNCTION app.record_ai_manager_language(
    p_property_id uuid, p_telegram_user_id bigint, p_language text)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
BEGIN
    IF p_property_id IS NULL OR p_telegram_user_id IS NULL
        OR p_language IS NULL OR p_language NOT IN ('km', 'en') THEN
        RAISE EXCEPTION 'AI Manager language is invalid' USING ERRCODE = '22023';
    END IF;
    -- Only the Manager's account picks a language; anyone else's tap is not saved.
    IF NOT EXISTS (SELECT 1 FROM app.ai_manager_settings AS saved
                   WHERE saved.property_id = p_property_id
                     AND saved.manager_telegram_user_id = p_telegram_user_id) THEN
        RETURN jsonb_build_object('saved', false);
    END IF;
    INSERT INTO app.ai_manager_languages (property_id, telegram_user_id, language)
    VALUES (p_property_id, p_telegram_user_id, p_language);
    RETURN jsonb_build_object('saved', true, 'language', p_language);
END $$;
COMMENT ON FUNCTION app.record_ai_manager_language(uuid, bigint, text) IS
    'AI Manager upgrade (DL-288): saves the language the Manager tapped; another account''s tap is not saved';

CREATE FUNCTION app.record_ai_manager_chat_message(
    p_id uuid, p_property_id uuid, p_kind text, p_chat_role text, p_telegram_user_id bigint,
    p_reply_to uuid, p_body text, p_tools_used text[], p_input_tokens integer,
    p_output_tokens integer, p_cost_micro_usd bigint, p_model text)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
    v_saved app.ai_manager_messages%ROWTYPE;
BEGIN
    IF p_id IS NULL OR p_property_id IS NULL OR p_kind IS NULL OR p_body IS NULL
        OR p_chat_role IS NULL THEN
        RAISE EXCEPTION 'AI Manager message is invalid' USING ERRCODE = '22023';
    END IF;
    SELECT * INTO v_saved FROM app.ai_manager_messages WHERE id = p_id;
    IF FOUND THEN
        IF v_saved.property_id <> p_property_id OR v_saved.kind <> p_kind
            OR v_saved.body <> p_body OR v_saved.chat_role <> p_chat_role
        THEN
            RAISE EXCEPTION 'AI Manager message identity was reused' USING ERRCODE = '23505';
        END IF;
    ELSE
        -- A reply stays in the chat of the question it answers.
        IF p_reply_to IS NOT NULL AND NOT EXISTS (SELECT 1 FROM app.ai_manager_messages AS asked
                WHERE asked.id = p_reply_to AND asked.property_id = p_property_id
                  AND asked.chat_role = p_chat_role) THEN
            RAISE EXCEPTION 'The question this answers was not found' USING ERRCODE = 'P0002';
        END IF;
        BEGIN
            INSERT INTO app.ai_manager_messages (id, property_id, kind, chat_role,
                telegram_user_id, reply_to, body, tools_used, input_tokens, output_tokens,
                cost_micro_usd, model)
            VALUES (p_id, p_property_id, p_kind, p_chat_role, p_telegram_user_id, p_reply_to,
                p_body, coalesce(p_tools_used, '{}'::text[]), coalesce(p_input_tokens, 0),
                coalesce(p_output_tokens, 0), coalesce(p_cost_micro_usd, 0), p_model)
            RETURNING * INTO v_saved;
        EXCEPTION WHEN check_violation THEN
            RAISE EXCEPTION 'AI Manager message is invalid' USING ERRCODE = '22023',
                HINT = 'OUT_OF_RANGE';
        END;
    END IF;
    RETURN jsonb_build_object('id', v_saved.id, 'kind', v_saved.kind,
        'chat_role', v_saved.chat_role, 'occurred_at', v_saved.occurred_at,
        'cost_micro_usd', v_saved.cost_micro_usd);
END $$;
COMMENT ON FUNCTION app.record_ai_manager_chat_message(uuid, uuid, text, text, bigint, uuid, text, text[], integer, integer, bigint, text) IS
    'AI Manager upgrade (DL-288): saves one message in the Owner''s or the Manager''s chat; a retry with the same id answers again';

CREATE OR REPLACE FUNCTION app.ai_manager_unanswered(p_property_id uuid, p_since timestamptz)
RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
    SELECT coalesce(jsonb_agg(jsonb_build_object(
            'id', asked.id, 'occurred_at', asked.occurred_at,
            'telegram_user_id', asked.telegram_user_id, 'body', asked.body,
            'chat_role', asked.chat_role)
        ORDER BY asked.occurred_at, asked.id), '[]'::jsonb)
    FROM (
        SELECT question.* FROM app.ai_manager_messages AS question
        WHERE question.property_id = p_property_id AND question.kind = 'QUESTION'
          AND question.occurred_at >= p_since
          AND NOT EXISTS (SELECT 1 FROM app.ai_manager_messages AS reply
                          WHERE reply.reply_to = question.id)
        ORDER BY question.occurred_at, question.id
        LIMIT 20
    ) AS asked
$$;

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
          AND message.kind IN ('ANSWER', 'LIMIT', 'NOTICE', 'MORNING_REPORT', 'WARNING', 'HELLO')
          AND message.occurred_at >= p_since
          AND NOT EXISTS (SELECT 1 FROM app.ai_manager_deliveries AS delivery
                          WHERE delivery.message_id = message.id AND delivery.outcome = 'SENT')
          AND (SELECT count(*) FROM app.ai_manager_deliveries AS delivery
               WHERE delivery.message_id = message.id AND delivery.outcome = 'FAILED') < 5
        ORDER BY message.occurred_at, message.id
        LIMIT 20
    ) AS waiting
$$;

CREATE OR REPLACE FUNCTION app.ai_manager_history(
    p_property_id uuid, p_limit integer, p_before timestamptz)
RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
    SELECT coalesce(jsonb_agg(jsonb_build_object(
            'id', page.id, 'occurred_at', page.occurred_at, 'kind', page.kind,
            'reply_to', page.reply_to, 'body', page.body, 'tools_used', to_jsonb(page.tools_used),
            'input_tokens', page.input_tokens, 'output_tokens', page.output_tokens,
            'cost_micro_usd', page.cost_micro_usd, 'model', page.model,
            'chat_role', page.chat_role)
        ORDER BY page.occurred_at DESC, page.id DESC), '[]'::jsonb)
    FROM (
        SELECT message.* FROM app.ai_manager_messages AS message
        WHERE message.property_id = p_property_id
          AND (p_before IS NULL OR message.occurred_at < p_before)
        ORDER BY message.occurred_at DESC, message.id DESC
        LIMIT least(greatest(coalesce(p_limit, 50), 1), 200)
    ) AS page
$$;
"""


def _text(value: str) -> str:
    return "'" + value.replace("'", "''") + "'"


def _array(names: Sequence[str]) -> str:
    return "ARRAY[" + ", ".join(_text(name) for name in names) + "]::text[]"


def _rights() -> None:
    for name, description in CAPABILITIES:
        op.execute(
            "INSERT INTO app.capabilities (capability_id, family, description, grant_path, "
            f"provenance) VALUES ({_text(name)}, {_text(name.split('.')[0])}, {_text(description)}, "
            f"'bundle', '{PROVENANCE}')"
        )
    for code, name_en, name_kh, name in PERMISSIONS:
        op.execute(
            "INSERT INTO app.permissions (permission_code, group_code, sort_order, name_en, "
            f"name_kh, provenance) VALUES ({_text(code)}, 'ADMIN', "
            "(SELECT max(sort_order) FROM app.permissions) + 1, "
            f"{_text(name_en)}, {_text(name_kh)}, '{PROVENANCE}')"
        )
        op.execute(
            "INSERT INTO app.permission_capabilities (permission_code, capability_id, provenance) "
            f"VALUES ({_text(code)}, {_text(name)}, '{PROVENANCE}')"
        )
    # New Properties: the Owner role takes every catalog right and the Manager role every right
    # that is not the Owner's only, so the seed already gives both. The Properties of today:
    added = _array((OFFICE, TASKS))
    op.execute(
        f"""
        DO $$
        DECLARE
            v_default record;
            v_owner uuid;
            v_timezone text;
            v_at timestamptz := pg_catalog.statement_timestamp();
        BEGIN
            SELECT classification.actor_id INTO v_owner
            FROM app.user_account_classes AS classification
            WHERE classification.account_class = 'owner';
            FOR v_default IN
                SELECT seeded.property_id, bundle.role_bundle_id, bundle.version,
                    {added} AS added
                FROM app.default_role_bundles AS seeded
                JOIN app.role_bundles AS bundle
                  ON bundle.role_bundle_id IN (seeded.owner_bundle_id, seeded.manager_bundle_id)
                ORDER BY seeded.property_id, bundle.role_bundle_id
                FOR UPDATE OF bundle
            LOOP
                UPDATE app.role_bundles SET version = v_default.version + 1
                WHERE role_bundle_id = v_default.role_bundle_id;
                INSERT INTO app.role_bundle_capabilities (role_bundle_id, version, capability_id)
                SELECT v_default.role_bundle_id, v_default.version + 1, held.capability_id
                FROM app.role_bundle_capabilities AS held
                WHERE held.role_bundle_id = v_default.role_bundle_id
                  AND held.version = v_default.version
                UNION
                SELECT v_default.role_bundle_id, v_default.version + 1, added
                FROM pg_catalog.unnest(v_default.added) AS added;
                SELECT property.timezone_name INTO v_timezone
                FROM app.properties AS property WHERE property.id = v_default.property_id;
                IF v_owner IS NOT NULL THEN
                    INSERT INTO app.audit_events (
                        id, occurred_at, business_date, actor_id, action, entity_type, entity_id,
                        reason, authorization_reference, property_id, previous_state,
                        resulting_state, correlation_id, source, outcome
                    ) VALUES (
                        pg_catalog.gen_random_uuid(), v_at,
                        pg_catalog.timezone(v_timezone, v_at)::date, v_owner,
                        'identity.role_bundle.updated', 'role_bundle', v_default.role_bundle_id,
                        {_text(REASON)}, 'identity.manage_access', v_default.property_id,
                        pg_catalog.jsonb_build_object('version', v_default.version),
                        pg_catalog.jsonb_build_object(
                            'version', v_default.version + 1,
                            'capabilities_added', pg_catalog.to_jsonb(v_default.added)),
                        pg_catalog.gen_random_uuid(), 'ADMINISTRATIVE', 'SUCCEEDED'
                    );
                END IF;
            END LOOP;
        END $$;
        """
    )


def _raise_old_limit() -> None:
    """A saved limit still at the old $20.00 default becomes $30.00 (owner, phase 1), audited."""
    op.execute(
        f"""
        DO $$
        DECLARE
            v_saved record;
            v_owner uuid;
            v_at timestamptz := pg_catalog.statement_timestamp();
        BEGIN
            SELECT classification.actor_id INTO v_owner
            FROM app.user_account_classes AS classification
            WHERE classification.account_class = 'owner';
            FOR v_saved IN
                SELECT saved.property_id, saved.version, property.timezone_name
                FROM app.ai_manager_settings AS saved
                JOIN app.properties AS property ON property.id = saved.property_id
                WHERE saved.monthly_limit_usd_cents = 2000
                FOR UPDATE OF saved
            LOOP
                UPDATE app.ai_manager_settings
                SET monthly_limit_usd_cents = 3000, version = v_saved.version + 1, updated_at = v_at
                WHERE property_id = v_saved.property_id;
                IF v_owner IS NOT NULL THEN
                    INSERT INTO app.audit_events (
                        id, occurred_at, business_date, actor_id, action, entity_type, entity_id,
                        reason, authorization_reference, property_id, previous_state,
                        resulting_state, correlation_id, source, outcome
                    ) VALUES (
                        pg_catalog.gen_random_uuid(), v_at,
                        pg_catalog.timezone(v_saved.timezone_name, v_at)::date, v_owner,
                        'ai_manager.settings.updated', 'ai_manager_settings', v_saved.property_id,
                        {_text(LIMIT_REASON)}, 'ai_manager.manage', v_saved.property_id,
                        pg_catalog.jsonb_build_object('monthly_limit_usd_cents', 2000,
                            'version', v_saved.version),
                        pg_catalog.jsonb_build_object('monthly_limit_usd_cents', 3000,
                            'version', v_saved.version + 1),
                        pg_catalog.gen_random_uuid(), 'ADMINISTRATIVE', 'SUCCEEDED'
                    );
                END IF;
            END LOOP;
        END $$;
        """
    )


def upgrade() -> None:
    op.execute(TABLES)
    _raise_old_limit()
    op.execute(FUNCTIONS)
    for signature in APP_FUNCTIONS:
        op.execute(f"REVOKE ALL ON FUNCTION {signature} FROM PUBLIC")
        op.execute(f"GRANT EXECUTE ON FUNCTION {signature} TO prm_runtime")
    _rights()


def downgrade() -> None:
    raise RuntimeError("AI Manager upgrade migration 20270916_473 is forward-only")
