# ruff: noqa: E501
"""AI Manager step 1: the owner's settings and the saved messages (DL-261).

Owner (AI staff thread, phases 1 to 5 agreed 22 Nov 2026): the AI Manager is a private Telegram
bot for the Owner only. It reads the app and never changes anything. Every question, answer,
morning report and warning is saved, and the Owner reads them on "AI Manager history".

1. `app.ai_manager_settings` (one row per Property, made at the first save): on or off, the
   Owner's Telegram account, the morning report time (07:30), the big payment warning ($500.00),
   the quiet hours (22:00 to 06:00) and the monthly AI cost limit ($20.00). Money in USD cents.
2. `app.ai_manager_settings(property)`: the saved settings, or the defaults (off) when none.
3. `app.set_ai_manager_settings(...)`: saves them with the expected version and a reason;
   audited as `ai_manager.settings.updated`.
4. `app.ai_manager_messages` (append-only): one row per message to or from the bot, with the AI
   tokens used and the cost in micro-dollars (1 USD = 1,000,000), so cost is never a float.
5. `app.record_ai_manager_message(...)`: saves one; a retry with the same id answers again.
6. `app.ai_manager_history(property, limit, before)`: newest first, at most 200 a page.
7. `app.ai_manager_month_cost(property, at)`: the AI cost of the calendar month (Property time).

Technical shape by Claude under the owner's 2026-10-23 22:30 rule. Additive, forward-only. The
Owner-only right and the screens come in step 3.
"""

from collections.abc import Sequence

from alembic import op

revision: str = "20270823_449"
down_revision: str | None = "20270822_447"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

SET = "app.set_ai_manager_settings(uuid,uuid,integer,boolean,bigint,time without time zone,bigint,time without time zone,time without time zone,bigint,text)"
RECORD = "app.record_ai_manager_message(uuid,uuid,text,bigint,uuid,text,text[],integer,integer,bigint,text)"
APP_FUNCTIONS = (
    "app.ai_manager_settings(uuid)",
    SET,
    RECORD,
    "app.ai_manager_history(uuid,integer,timestamp with time zone)",
    "app.ai_manager_month_cost(uuid,timestamp with time zone)",
)

SQL = r"""
CREATE FUNCTION app.reject_ai_manager_append_only() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
    RAISE EXCEPTION 'AI Manager messages are append-only' USING ERRCODE = '55000';
END $$;
REVOKE ALL ON FUNCTION app.reject_ai_manager_append_only() FROM PUBLIC;

CREATE TABLE app.ai_manager_settings (
    property_id uuid PRIMARY KEY REFERENCES app.properties(id) ON DELETE RESTRICT,
    enabled boolean NOT NULL DEFAULT false,
    owner_telegram_user_id bigint CHECK (owner_telegram_user_id > 0),
    report_time time NOT NULL DEFAULT '07:30',
    big_payment_usd_cents bigint NOT NULL DEFAULT 50000
        CHECK (big_payment_usd_cents BETWEEN 1 AND 100000000),
    quiet_from time NOT NULL DEFAULT '22:00',
    quiet_until time NOT NULL DEFAULT '06:00',
    monthly_limit_usd_cents bigint NOT NULL DEFAULT 2000
        CHECK (monthly_limit_usd_cents BETWEEN 0 AND 100000),
    version integer NOT NULL DEFAULT 1 CHECK (version > 0),
    updated_by uuid NOT NULL REFERENCES app.user_accounts(actor_id) ON DELETE RESTRICT,
    updated_at timestamptz NOT NULL DEFAULT statement_timestamp() CHECK (isfinite(updated_at)),
    CONSTRAINT ai_manager_enabled_needs_owner_account
        CHECK (NOT enabled OR owner_telegram_user_id IS NOT NULL)
);
COMMENT ON TABLE app.ai_manager_settings IS
    'AI Manager (DL-261): the Owner''s private Telegram bot settings; changed only by app.set_ai_manager_settings';
REVOKE ALL ON TABLE app.ai_manager_settings FROM PUBLIC, prm_runtime, prm_bootstrap;
GRANT SELECT ON TABLE app.ai_manager_settings TO prm_runtime;

CREATE TABLE app.ai_manager_messages (
    id uuid PRIMARY KEY CHECK (id <> '00000000-0000-0000-0000-000000000000'::uuid),
    property_id uuid NOT NULL REFERENCES app.properties(id) ON DELETE RESTRICT,
    occurred_at timestamptz NOT NULL DEFAULT statement_timestamp() CHECK (isfinite(occurred_at)),
    kind text NOT NULL CHECK (kind IN (
        'QUESTION', 'ANSWER', 'MORNING_REPORT', 'WARNING', 'BLOCKED', 'LIMIT', 'NOTICE')),
    telegram_user_id bigint CHECK (telegram_user_id > 0),
    reply_to uuid REFERENCES app.ai_manager_messages(id) ON DELETE RESTRICT,
    body text NOT NULL CHECK (char_length(body) BETWEEN 1 AND 8000),
    tools_used text[] NOT NULL DEFAULT '{}'::text[]
        CHECK (cardinality(tools_used) <= 20 AND array_position(tools_used, NULL) IS NULL),
    input_tokens integer NOT NULL DEFAULT 0 CHECK (input_tokens >= 0),
    output_tokens integer NOT NULL DEFAULT 0 CHECK (output_tokens >= 0),
    cost_micro_usd bigint NOT NULL DEFAULT 0 CHECK (cost_micro_usd >= 0),
    model text CHECK (model ~ '^[a-z0-9][a-z0-9.-]{1,60}$'),
    CONSTRAINT ai_manager_message_cost_needs_model CHECK (cost_micro_usd = 0 OR model IS NOT NULL),
    CONSTRAINT ai_manager_reply_is_an_answer CHECK (reply_to IS NULL OR kind IN ('ANSWER', 'LIMIT', 'NOTICE'))
);
CREATE INDEX ai_manager_messages_newest ON app.ai_manager_messages (property_id, occurred_at DESC, id DESC);
COMMENT ON TABLE app.ai_manager_messages IS
    'AI Manager (DL-261): every message to or from the Owner''s private bot, with AI tokens and cost in micro-dollars; append-only';
CREATE TRIGGER ai_manager_messages_append_only BEFORE UPDATE OR DELETE ON app.ai_manager_messages
    FOR EACH ROW EXECUTE FUNCTION app.reject_ai_manager_append_only();
CREATE TRIGGER ai_manager_messages_reject_truncate BEFORE TRUNCATE ON app.ai_manager_messages
    FOR EACH STATEMENT EXECUTE FUNCTION app.reject_ai_manager_append_only();
REVOKE ALL ON TABLE app.ai_manager_messages FROM PUBLIC, prm_runtime, prm_bootstrap;
GRANT SELECT ON TABLE app.ai_manager_messages TO prm_runtime;

CREATE FUNCTION app.ai_manager_settings(p_property_id uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
    SELECT jsonb_build_object(
        'property_id', property.id,
        'enabled', coalesce(saved.enabled, false),
        'owner_telegram_user_id', saved.owner_telegram_user_id,
        'report_time', to_char(coalesce(saved.report_time, '07:30'::time), 'HH24:MI'),
        'big_payment_usd_cents', coalesce(saved.big_payment_usd_cents, 50000),
        'quiet_from', to_char(coalesce(saved.quiet_from, '22:00'::time), 'HH24:MI'),
        'quiet_until', to_char(coalesce(saved.quiet_until, '06:00'::time), 'HH24:MI'),
        'monthly_limit_usd_cents', coalesce(saved.monthly_limit_usd_cents, 2000),
        'version', coalesce(saved.version, 0),
        'updated_by', saved.updated_by,
        'updated_at', saved.updated_at)
    FROM app.properties AS property
    LEFT JOIN app.ai_manager_settings AS saved ON saved.property_id = property.id
    WHERE property.id = p_property_id
$$;

CREATE FUNCTION app.set_ai_manager_settings(
    p_property_id uuid, p_actor_id uuid, p_expected_version integer, p_enabled boolean,
    p_owner_telegram_user_id bigint, p_report_time time, p_big_payment_usd_cents bigint,
    p_quiet_from time, p_quiet_until time, p_monthly_limit_usd_cents bigint, p_reason text)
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
        OR p_enabled IS NULL OR p_report_time IS NULL OR p_big_payment_usd_cents IS NULL
        OR p_quiet_from IS NULL OR p_quiet_until IS NULL OR p_monthly_limit_usd_cents IS NULL
        OR char_length(v_reason) NOT BETWEEN 1 AND 500
    THEN
        RAISE EXCEPTION 'AI Manager settings are invalid' USING ERRCODE = '22023';
    END IF;
    IF p_enabled AND p_owner_telegram_user_id IS NULL THEN
        RAISE EXCEPTION 'Type the Owner''s Telegram account before turning the AI Manager on'
            USING ERRCODE = '22023', HINT = 'OWNER_ACCOUNT_NEEDED';
    END IF;
    SELECT property.timezone_name INTO v_timezone FROM app.properties AS property
    WHERE property.id = p_property_id;
    IF NOT FOUND THEN RAISE EXCEPTION 'Property was not found' USING ERRCODE = 'P0002'; END IF;
    -- One save at a time per Property; the first save takes the Property row lock.
    PERFORM 1 FROM app.properties WHERE id = p_property_id FOR UPDATE;
    SELECT * INTO v_saved FROM app.ai_manager_settings WHERE property_id = p_property_id FOR UPDATE;
    IF coalesce(v_saved.version, 0) <> p_expected_version THEN
        RAISE EXCEPTION 'AI Manager settings were changed by someone else'
            USING ERRCODE = '40001', HINT = 'VERSION_CHANGED';
    END IF;
    v_before := app.ai_manager_settings(p_property_id);
    BEGIN
        INSERT INTO app.ai_manager_settings AS saved (property_id, enabled, owner_telegram_user_id,
            report_time, big_payment_usd_cents, quiet_from, quiet_until, monthly_limit_usd_cents,
            version, updated_by, updated_at)
        VALUES (p_property_id, p_enabled, p_owner_telegram_user_id, p_report_time,
            p_big_payment_usd_cents, p_quiet_from, p_quiet_until, p_monthly_limit_usd_cents,
            1, p_actor_id, statement_timestamp())
        ON CONFLICT (property_id) DO UPDATE SET enabled = excluded.enabled,
            owner_telegram_user_id = excluded.owner_telegram_user_id,
            report_time = excluded.report_time,
            big_payment_usd_cents = excluded.big_payment_usd_cents,
            quiet_from = excluded.quiet_from, quiet_until = excluded.quiet_until,
            monthly_limit_usd_cents = excluded.monthly_limit_usd_cents,
            version = saved.version + 1, updated_by = excluded.updated_by,
            updated_at = excluded.updated_at;
    EXCEPTION WHEN check_violation THEN
        RAISE EXCEPTION 'AI Manager settings are out of range' USING ERRCODE = '22023',
            HINT = 'OUT_OF_RANGE';
    END;
    v_after := app.ai_manager_settings(p_property_id);
    INSERT INTO app.audit_events(id, occurred_at, business_date, actor_id, action, entity_type,
        entity_id, reason, authorization_reference, property_id, previous_state, resulting_state,
        correlation_id, source, outcome, authorization_evidence)
    VALUES (gen_random_uuid(), statement_timestamp(),
        timezone(v_timezone, statement_timestamp())::date, p_actor_id,
        'ai_manager.settings.updated', 'ai_manager_settings', p_property_id, v_reason,
        'ai_manager.manage', p_property_id, v_before - 'updated_by' - 'updated_at',
        v_after - 'updated_by' - 'updated_at', gen_random_uuid(), 'API', 'SUCCEEDED',
        jsonb_build_object('capability', 'ai_manager.manage'));
    RETURN v_after;
END $$;
COMMENT ON FUNCTION app.set_ai_manager_settings(uuid, uuid, integer, boolean, bigint, time, bigint, time, time, bigint, text) IS
    'AI Manager (DL-261): saves the Owner''s bot settings with the expected version and a reason; audited';

CREATE FUNCTION app.record_ai_manager_message(
    p_id uuid, p_property_id uuid, p_kind text, p_telegram_user_id bigint, p_reply_to uuid,
    p_body text, p_tools_used text[], p_input_tokens integer, p_output_tokens integer,
    p_cost_micro_usd bigint, p_model text)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
    v_saved app.ai_manager_messages%ROWTYPE;
BEGIN
    IF p_id IS NULL OR p_property_id IS NULL OR p_kind IS NULL OR p_body IS NULL THEN
        RAISE EXCEPTION 'AI Manager message is invalid' USING ERRCODE = '22023';
    END IF;
    SELECT * INTO v_saved FROM app.ai_manager_messages WHERE id = p_id;
    IF FOUND THEN
        IF v_saved.property_id <> p_property_id OR v_saved.kind <> p_kind
            OR v_saved.body <> p_body
        THEN
            RAISE EXCEPTION 'AI Manager message identity was reused' USING ERRCODE = '23505';
        END IF;
    ELSE
        IF p_reply_to IS NOT NULL AND NOT EXISTS (SELECT 1 FROM app.ai_manager_messages AS asked
                WHERE asked.id = p_reply_to AND asked.property_id = p_property_id) THEN
            RAISE EXCEPTION 'The question this answers was not found' USING ERRCODE = 'P0002';
        END IF;
        BEGIN
            INSERT INTO app.ai_manager_messages (id, property_id, kind, telegram_user_id, reply_to,
                body, tools_used, input_tokens, output_tokens, cost_micro_usd, model)
            VALUES (p_id, p_property_id, p_kind, p_telegram_user_id, p_reply_to, p_body,
                coalesce(p_tools_used, '{}'::text[]), coalesce(p_input_tokens, 0),
                coalesce(p_output_tokens, 0), coalesce(p_cost_micro_usd, 0), p_model)
            RETURNING * INTO v_saved;
        EXCEPTION WHEN check_violation THEN
            RAISE EXCEPTION 'AI Manager message is invalid' USING ERRCODE = '22023',
                HINT = 'OUT_OF_RANGE';
        END;
    END IF;
    RETURN jsonb_build_object('id', v_saved.id, 'kind', v_saved.kind,
        'occurred_at', v_saved.occurred_at, 'cost_micro_usd', v_saved.cost_micro_usd);
END $$;
COMMENT ON FUNCTION app.record_ai_manager_message(uuid, uuid, text, bigint, uuid, text, text[], integer, integer, bigint, text) IS
    'AI Manager (DL-261): saves one message to or from the Owner''s bot; a retry with the same id answers again';

CREATE FUNCTION app.ai_manager_history(p_property_id uuid, p_limit integer, p_before timestamptz)
RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
    SELECT coalesce(jsonb_agg(jsonb_build_object(
            'id', page.id, 'occurred_at', page.occurred_at, 'kind', page.kind,
            'reply_to', page.reply_to, 'body', page.body, 'tools_used', to_jsonb(page.tools_used),
            'input_tokens', page.input_tokens, 'output_tokens', page.output_tokens,
            'cost_micro_usd', page.cost_micro_usd, 'model', page.model)
        ORDER BY page.occurred_at DESC, page.id DESC), '[]'::jsonb)
    FROM (
        SELECT message.* FROM app.ai_manager_messages AS message
        WHERE message.property_id = p_property_id
          AND (p_before IS NULL OR message.occurred_at < p_before)
        ORDER BY message.occurred_at DESC, message.id DESC
        LIMIT least(greatest(coalesce(p_limit, 50), 1), 200)
    ) AS page
$$;

CREATE FUNCTION app.ai_manager_month_cost(p_property_id uuid, p_at timestamptz) RETURNS bigint
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
    SELECT coalesce(sum(message.cost_micro_usd), 0)::bigint
    FROM app.properties AS property
    JOIN app.ai_manager_messages AS message ON message.property_id = property.id
    WHERE property.id = p_property_id
      AND message.occurred_at >= timezone(property.timezone_name,
          date_trunc('month', timezone(property.timezone_name, coalesce(p_at, statement_timestamp()))))
      AND message.occurred_at < timezone(property.timezone_name,
          date_trunc('month', timezone(property.timezone_name, coalesce(p_at, statement_timestamp())))
          + interval '1 month')
$$;
"""


def upgrade() -> None:
    op.execute(SQL)
    for signature in APP_FUNCTIONS:
        op.execute(f"REVOKE ALL ON FUNCTION {signature} FROM PUBLIC")
        op.execute(f"GRANT EXECUTE ON FUNCTION {signature} TO prm_runtime")


def downgrade() -> None:
    raise RuntimeError("AI Manager migration 20270823_449 is forward-only")
