# ruff: noqa: E501
"""Tenant helper step 1: the Owner's settings and the saved chats (DL-272).

Owner (AI staff thread, phases 1 to 5 agreed 24 Nov 2026): the Tenant helper is AI inside the
Tenant bot. A linked tenant types a question and the AI answers from the app about that tenant
only. It never moves money and never changes a record. Every question and answer is saved, and
the Owner and the Manager read them on "Tenant helper history".

1. `app.tenant_helper_settings` (one row per Property, made at the first save): on or off, the
   monthly AI cost limit ($30.00) and the AI answers per tenant per day (20). Money in USD cents.
2. `app.tenant_helper_settings(property)`: the saved settings, or the defaults (off) when none.
3. `app.set_tenant_helper_settings(...)`: saves them with the expected version and a reason;
   audited as `tenant_helper.settings.updated`.
4. `app.tenant_helper_messages` (append-only): one row per question or reply, tied to the
   tenant's Telegram link (so to the Lease and the Unit), with the AI tokens used and the cost in
   micro-dollars (1 USD = 1,000,000), so cost is never a float. A reply passed to the office
   (HANDOFF) keeps the reason.
5. `app.record_tenant_helper_message(...)`: saves one; a retry with the same id answers again.
6. `app.tenant_helper_history(property, unit, limit, before)`: newest first, at most 200 a page,
   with the Unit and the tenant's name; the Unit filter is optional.
7. `app.tenant_helper_month_cost(property, at)`: the AI cost of the calendar month (Property time).
8. `app.tenant_helper_answers_today(property, telegram user, at)`: the AI replies this person
   had today (Property time), for the daily limit.

Technical shape by Claude under the owner's 2026-10-23 22:30 rule. Additive, forward-only. The
rights and the screens come in step 6.
"""

from collections.abc import Sequence

from alembic import op

revision: str = "20270828_455"
down_revision: str | None = "20270827_453"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

SET = "app.set_tenant_helper_settings(uuid,uuid,integer,boolean,bigint,integer,text)"
RECORD = "app.record_tenant_helper_message(uuid,uuid,text,uuid,bigint,text,uuid,text,text,text[],integer,integer,bigint,text)"
APP_FUNCTIONS = (
    "app.tenant_helper_settings(uuid)",
    SET,
    RECORD,
    "app.tenant_helper_history(uuid,uuid,integer,timestamp with time zone)",
    "app.tenant_helper_month_cost(uuid,timestamp with time zone)",
    "app.tenant_helper_answers_today(uuid,bigint,timestamp with time zone)",
)

SQL = r"""
CREATE FUNCTION app.reject_tenant_helper_append_only() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
    RAISE EXCEPTION 'Tenant helper messages are append-only' USING ERRCODE = '55000';
END $$;
REVOKE ALL ON FUNCTION app.reject_tenant_helper_append_only() FROM PUBLIC;

CREATE TABLE app.tenant_helper_settings (
    property_id uuid PRIMARY KEY REFERENCES app.properties(id) ON DELETE RESTRICT,
    enabled boolean NOT NULL DEFAULT false,
    monthly_limit_usd_cents bigint NOT NULL DEFAULT 3000
        CHECK (monthly_limit_usd_cents BETWEEN 0 AND 100000),
    daily_answers_per_tenant integer NOT NULL DEFAULT 20
        CHECK (daily_answers_per_tenant BETWEEN 1 AND 200),
    version integer NOT NULL DEFAULT 1 CHECK (version > 0),
    updated_by uuid NOT NULL REFERENCES app.user_accounts(actor_id) ON DELETE RESTRICT,
    updated_at timestamptz NOT NULL DEFAULT statement_timestamp() CHECK (isfinite(updated_at))
);
COMMENT ON TABLE app.tenant_helper_settings IS
    'Tenant helper (DL-272): the AI in the Tenant bot, on or off and its limits; changed only by app.set_tenant_helper_settings';
REVOKE ALL ON TABLE app.tenant_helper_settings FROM PUBLIC, prm_runtime, prm_bootstrap;
GRANT SELECT ON TABLE app.tenant_helper_settings TO prm_runtime;

CREATE TABLE app.tenant_helper_messages (
    id uuid PRIMARY KEY CHECK (id <> '00000000-0000-0000-0000-000000000000'::uuid),
    property_id uuid NOT NULL REFERENCES app.properties(id) ON DELETE RESTRICT,
    occurred_at timestamptz NOT NULL DEFAULT statement_timestamp() CHECK (isfinite(occurred_at)),
    kind text NOT NULL CHECK (kind IN ('QUESTION', 'ANSWER', 'HANDOFF', 'LIMIT', 'NOTICE')),
    link_id uuid NOT NULL REFERENCES app.tenant_telegram_links(id) ON DELETE RESTRICT,
    telegram_user_id bigint NOT NULL CHECK (telegram_user_id > 0),
    language text NOT NULL CHECK (language IN ('km', 'en')),
    reply_to uuid REFERENCES app.tenant_helper_messages(id) ON DELETE RESTRICT,
    body text NOT NULL CHECK (char_length(body) BETWEEN 1 AND 4000),
    reason text CHECK (reason IN ('NOT_KNOWN', 'COMPLAINT', 'MONEY_DISPUTE', 'LEGAL',
        'MOVING_OUT', 'ANGRY', 'ASKED_FOR_PERSON', 'TOO_OLD', 'LEASE_ENDED')),
    tools_used text[] NOT NULL DEFAULT '{}'::text[]
        CHECK (cardinality(tools_used) <= 20 AND array_position(tools_used, NULL) IS NULL),
    input_tokens integer NOT NULL DEFAULT 0 CHECK (input_tokens >= 0),
    output_tokens integer NOT NULL DEFAULT 0 CHECK (output_tokens >= 0),
    cost_micro_usd bigint NOT NULL DEFAULT 0 CHECK (cost_micro_usd >= 0),
    model text CHECK (model ~ '^[a-z0-9][a-z0-9.-]{1,60}$'),
    CONSTRAINT tenant_helper_cost_needs_model CHECK (cost_micro_usd = 0 OR model IS NOT NULL),
    CONSTRAINT tenant_helper_question_or_reply
        CHECK ((kind = 'QUESTION') = (reply_to IS NULL)),
    CONSTRAINT tenant_helper_reason_only_on_handoff CHECK ((kind = 'HANDOFF') = (reason IS NOT NULL)),
    CONSTRAINT tenant_helper_question_costs_nothing
        CHECK (kind <> 'QUESTION' OR (cost_micro_usd = 0 AND model IS NULL))
);
CREATE INDEX tenant_helper_messages_newest ON app.tenant_helper_messages (property_id, occurred_at DESC, id DESC);
CREATE INDEX tenant_helper_messages_person ON app.tenant_helper_messages (property_id, telegram_user_id, occurred_at DESC);
CREATE INDEX tenant_helper_messages_link ON app.tenant_helper_messages (link_id, occurred_at DESC);
COMMENT ON TABLE app.tenant_helper_messages IS
    'Tenant helper (DL-272): every tenant question and every reply in the Tenant bot, with AI tokens and cost in micro-dollars; append-only';
CREATE TRIGGER tenant_helper_messages_append_only BEFORE UPDATE OR DELETE ON app.tenant_helper_messages
    FOR EACH ROW EXECUTE FUNCTION app.reject_tenant_helper_append_only();
CREATE TRIGGER tenant_helper_messages_reject_truncate BEFORE TRUNCATE ON app.tenant_helper_messages
    FOR EACH STATEMENT EXECUTE FUNCTION app.reject_tenant_helper_append_only();
REVOKE ALL ON TABLE app.tenant_helper_messages FROM PUBLIC, prm_runtime, prm_bootstrap;
GRANT SELECT ON TABLE app.tenant_helper_messages TO prm_runtime;

CREATE FUNCTION app.tenant_helper_settings(p_property_id uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
    SELECT jsonb_build_object(
        'property_id', property.id,
        'enabled', coalesce(saved.enabled, false),
        'monthly_limit_usd_cents', coalesce(saved.monthly_limit_usd_cents, 3000),
        'daily_answers_per_tenant', coalesce(saved.daily_answers_per_tenant, 20),
        'version', coalesce(saved.version, 0),
        'updated_by', saved.updated_by,
        'updated_at', saved.updated_at)
    FROM app.properties AS property
    LEFT JOIN app.tenant_helper_settings AS saved ON saved.property_id = property.id
    WHERE property.id = p_property_id
$$;

CREATE FUNCTION app.set_tenant_helper_settings(
    p_property_id uuid, p_actor_id uuid, p_expected_version integer, p_enabled boolean,
    p_monthly_limit_usd_cents bigint, p_daily_answers_per_tenant integer, p_reason text)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
    v_timezone text;
    v_before jsonb;
    v_after jsonb;
    v_saved app.tenant_helper_settings%ROWTYPE;
    v_reason text := btrim(coalesce(p_reason, ''));
BEGIN
    IF p_property_id IS NULL OR p_actor_id IS NULL OR p_expected_version IS NULL
        OR p_enabled IS NULL OR p_monthly_limit_usd_cents IS NULL
        OR p_daily_answers_per_tenant IS NULL OR char_length(v_reason) NOT BETWEEN 1 AND 500
    THEN
        RAISE EXCEPTION 'Tenant helper settings are invalid' USING ERRCODE = '22023';
    END IF;
    SELECT property.timezone_name INTO v_timezone FROM app.properties AS property
    WHERE property.id = p_property_id;
    IF NOT FOUND THEN RAISE EXCEPTION 'Property was not found' USING ERRCODE = 'P0002'; END IF;
    -- One save at a time per Property; the first save takes the Property row lock.
    PERFORM 1 FROM app.properties WHERE id = p_property_id FOR UPDATE;
    SELECT * INTO v_saved FROM app.tenant_helper_settings WHERE property_id = p_property_id FOR UPDATE;
    IF coalesce(v_saved.version, 0) <> p_expected_version THEN
        RAISE EXCEPTION 'Tenant helper settings were changed by someone else'
            USING ERRCODE = '40001', HINT = 'VERSION_CHANGED';
    END IF;
    v_before := app.tenant_helper_settings(p_property_id);
    BEGIN
        INSERT INTO app.tenant_helper_settings AS saved (property_id, enabled,
            monthly_limit_usd_cents, daily_answers_per_tenant, version, updated_by, updated_at)
        VALUES (p_property_id, p_enabled, p_monthly_limit_usd_cents, p_daily_answers_per_tenant,
            1, p_actor_id, statement_timestamp())
        ON CONFLICT (property_id) DO UPDATE SET enabled = excluded.enabled,
            monthly_limit_usd_cents = excluded.monthly_limit_usd_cents,
            daily_answers_per_tenant = excluded.daily_answers_per_tenant,
            version = saved.version + 1, updated_by = excluded.updated_by,
            updated_at = excluded.updated_at;
    EXCEPTION WHEN check_violation THEN
        RAISE EXCEPTION 'Tenant helper settings are out of range' USING ERRCODE = '22023',
            HINT = 'OUT_OF_RANGE';
    END;
    v_after := app.tenant_helper_settings(p_property_id);
    INSERT INTO app.audit_events(id, occurred_at, business_date, actor_id, action, entity_type,
        entity_id, reason, authorization_reference, property_id, previous_state, resulting_state,
        correlation_id, source, outcome, authorization_evidence)
    VALUES (gen_random_uuid(), statement_timestamp(),
        timezone(v_timezone, statement_timestamp())::date, p_actor_id,
        'tenant_helper.settings.updated', 'tenant_helper_settings', p_property_id, v_reason,
        'tenant_helper.manage', p_property_id, v_before - 'updated_by' - 'updated_at',
        v_after - 'updated_by' - 'updated_at', gen_random_uuid(), 'API', 'SUCCEEDED',
        jsonb_build_object('capability', 'tenant_helper.manage'));
    RETURN v_after;
END $$;
COMMENT ON FUNCTION app.set_tenant_helper_settings(uuid, uuid, integer, boolean, bigint, integer, text) IS
    'Tenant helper (DL-272): saves the settings with the expected version and a reason; audited';

CREATE FUNCTION app.record_tenant_helper_message(
    p_id uuid, p_property_id uuid, p_kind text, p_link_id uuid, p_telegram_user_id bigint,
    p_language text, p_reply_to uuid, p_body text, p_reason text, p_tools_used text[],
    p_input_tokens integer, p_output_tokens integer, p_cost_micro_usd bigint, p_model text)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
    v_saved app.tenant_helper_messages%ROWTYPE;
BEGIN
    IF p_id IS NULL OR p_property_id IS NULL OR p_kind IS NULL OR p_link_id IS NULL
        OR p_telegram_user_id IS NULL OR p_language IS NULL OR p_body IS NULL
    THEN
        RAISE EXCEPTION 'Tenant helper message is invalid' USING ERRCODE = '22023';
    END IF;
    SELECT * INTO v_saved FROM app.tenant_helper_messages WHERE id = p_id;
    IF FOUND THEN
        IF v_saved.property_id <> p_property_id OR v_saved.kind <> p_kind
            OR v_saved.link_id <> p_link_id OR v_saved.body <> p_body
        THEN
            RAISE EXCEPTION 'Tenant helper message identity was reused' USING ERRCODE = '23505';
        END IF;
    ELSE
        -- The link must be this Property's and this person's; it may have ended (the reply
        -- that says so is kept too).
        IF NOT EXISTS (SELECT 1 FROM app.tenant_telegram_links AS link
                WHERE link.id = p_link_id AND link.property_id = p_property_id
                  AND link.telegram_user_id = p_telegram_user_id) THEN
            RAISE EXCEPTION 'The tenant''s Telegram link was not found' USING ERRCODE = 'P0002';
        END IF;
        IF p_reply_to IS NOT NULL AND NOT EXISTS (SELECT 1 FROM app.tenant_helper_messages AS asked
                WHERE asked.id = p_reply_to AND asked.property_id = p_property_id
                  AND asked.kind = 'QUESTION' AND asked.link_id = p_link_id) THEN
            RAISE EXCEPTION 'The question this answers was not found' USING ERRCODE = 'P0002';
        END IF;
        BEGIN
            INSERT INTO app.tenant_helper_messages (id, property_id, kind, link_id,
                telegram_user_id, language, reply_to, body, reason, tools_used, input_tokens,
                output_tokens, cost_micro_usd, model)
            VALUES (p_id, p_property_id, p_kind, p_link_id, p_telegram_user_id, p_language,
                p_reply_to, p_body, p_reason, coalesce(p_tools_used, '{}'::text[]),
                coalesce(p_input_tokens, 0), coalesce(p_output_tokens, 0),
                coalesce(p_cost_micro_usd, 0), p_model)
            RETURNING * INTO v_saved;
        EXCEPTION WHEN check_violation THEN
            RAISE EXCEPTION 'Tenant helper message is invalid' USING ERRCODE = '22023',
                HINT = 'OUT_OF_RANGE';
        END;
    END IF;
    RETURN jsonb_build_object('id', v_saved.id, 'kind', v_saved.kind,
        'occurred_at', v_saved.occurred_at, 'cost_micro_usd', v_saved.cost_micro_usd);
END $$;
COMMENT ON FUNCTION app.record_tenant_helper_message(uuid, uuid, text, uuid, bigint, text, uuid, text, text, text[], integer, integer, bigint, text) IS
    'Tenant helper (DL-272): saves one tenant question or reply; a retry with the same id answers again';

CREATE FUNCTION app.tenant_helper_history(
    p_property_id uuid, p_unit_id uuid, p_limit integer, p_before timestamptz)
RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
    SELECT coalesce(jsonb_agg(jsonb_build_object(
            'id', page.id, 'occurred_at', page.occurred_at, 'kind', page.kind,
            'reply_to', page.reply_to, 'unit_id', page.unit_id, 'unit_number', page.unit_number,
            'tenant_name', page.legal_name, 'language', page.language, 'body', page.body,
            'reason', page.reason, 'tools_used', to_jsonb(page.tools_used),
            'input_tokens', page.input_tokens, 'output_tokens', page.output_tokens,
            'cost_micro_usd', page.cost_micro_usd, 'model', page.model)
        ORDER BY page.occurred_at DESC, page.id DESC), '[]'::jsonb)
    FROM (
        SELECT message.*, link.unit_id, unit.unit_number, customer.legal_name
        FROM app.tenant_helper_messages AS message
        JOIN app.tenant_telegram_links AS link ON link.id = message.link_id
        JOIN app.units AS unit ON unit.id = link.unit_id
        JOIN app.customers AS customer ON customer.id = link.customer_id
        WHERE message.property_id = p_property_id
          AND (p_unit_id IS NULL OR link.unit_id = p_unit_id)
          AND (p_before IS NULL OR message.occurred_at < p_before)
        ORDER BY message.occurred_at DESC, message.id DESC
        LIMIT least(greatest(coalesce(p_limit, 50), 1), 200)
    ) AS page
$$;

CREATE FUNCTION app.tenant_helper_month_cost(p_property_id uuid, p_at timestamptz) RETURNS bigint
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
    SELECT coalesce(sum(message.cost_micro_usd), 0)::bigint
    FROM app.properties AS property
    JOIN app.tenant_helper_messages AS message ON message.property_id = property.id
    WHERE property.id = p_property_id
      AND message.occurred_at >= timezone(property.timezone_name,
          date_trunc('month', timezone(property.timezone_name, coalesce(p_at, statement_timestamp()))))
      AND message.occurred_at < timezone(property.timezone_name,
          date_trunc('month', timezone(property.timezone_name, coalesce(p_at, statement_timestamp())))
          + interval '1 month')
$$;

-- The daily limit counts the replies the AI wrote (a model is set) for this person today.
CREATE FUNCTION app.tenant_helper_answers_today(
    p_property_id uuid, p_telegram_user_id bigint, p_at timestamptz) RETURNS integer
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
    SELECT count(*)::integer
    FROM app.properties AS property
    JOIN app.tenant_helper_messages AS message ON message.property_id = property.id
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
"""


def upgrade() -> None:
    op.execute(SQL)
    for signature in APP_FUNCTIONS:
        op.execute(f"REVOKE ALL ON FUNCTION {signature} FROM PUBLIC")
        op.execute(f"GRANT EXECUTE ON FUNCTION {signature} TO prm_runtime")


def downgrade() -> None:
    raise RuntimeError("Tenant helper migration 20270828_455 is forward-only")
