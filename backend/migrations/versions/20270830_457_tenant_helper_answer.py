# ruff: noqa: E501
"""Tenant helper step 4: the questions, the AI's answers and the hand-overs to the office (DL-272, DL-273).

Owner (AI staff thread, phases 1 to 5 agreed 24 Nov 2026): a linked tenant's own words become a
question for the AI. The AI answers from the app about that tenant only, or passes the message to
the office: the Contact office inbox, marked "From Tenant helper" with the reason and a one-line
summary. A question more than 12 hours old, or from a person whose Lease or stay has ended, goes
to the office without the AI.

1. `app.tenant_helper_handovers` (append-only): the mark on a Contact office message the Tenant
   helper made: the hand-over reply, the reason and the AI's one-line summary.
2. `app.tenant_helper_ask(property, actor, inbound, user, words)`: saves a question from the
   Telegram message the office collected; its id is that message's id. NOT_LINKED when the person
   has no link (nothing is saved).
3. `app.tenant_helper_unanswered(property, actor, since)`: the questions with no reply yet,
   oldest first, with when the relay received them and whether the person had an AI answer before.
4. `app.tenant_helper_recent(property, actor, user, since)`: this person's last 3 questions with
   their AI answers since a time, oldest first, for a follow-up question.
5. `app.tenant_helper_hand_over(...)`: saves the hand-over reply, the Contact office message (the
   tenant's own words) and the mark, at once; a retry answers again.

Technical shape by Claude under the owner's 2026-10-23 22:30 rule. Additive, forward-only.
"""

from collections.abc import Sequence

from alembic import op

revision: str = "20270830_457"
down_revision: str | None = "20270829_456"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

APP_FUNCTIONS = (
    "app.tenant_helper_ask(uuid,uuid,uuid,bigint,text)",
    "app.tenant_helper_unanswered(uuid,uuid,timestamp with time zone)",
    "app.tenant_helper_recent(uuid,uuid,bigint,timestamp with time zone)",
    "app.tenant_helper_hand_over(uuid,uuid,uuid,uuid,text,text,text,text[],integer,integer,bigint,text)",
)

SQL = r"""
CREATE TABLE app.tenant_helper_handovers (
    contact_message_id uuid PRIMARY KEY
        REFERENCES app.telegram_contact_messages(id) ON DELETE RESTRICT,
    helper_message_id uuid NOT NULL UNIQUE
        REFERENCES app.tenant_helper_messages(id) ON DELETE RESTRICT,
    reason text NOT NULL CHECK (reason IN ('NOT_KNOWN', 'COMPLAINT', 'MONEY_DISPUTE', 'LEGAL',
        'MOVING_OUT', 'ANGRY', 'ASKED_FOR_PERSON', 'TOO_OLD', 'LEASE_ENDED')),
    summary text NOT NULL CHECK (char_length(btrim(summary)) BETWEEN 1 AND 300),
    created_at timestamptz NOT NULL DEFAULT statement_timestamp() CHECK (isfinite(created_at))
);
COMMENT ON TABLE app.tenant_helper_handovers IS
    'Tenant helper (DL-272): the "From Tenant helper" mark on a Contact office message, with the reason and a one-line summary; append-only';
CREATE TRIGGER tenant_helper_handovers_append_only BEFORE UPDATE OR DELETE ON app.tenant_helper_handovers
    FOR EACH ROW EXECUTE FUNCTION app.reject_tenant_helper_append_only();
CREATE TRIGGER tenant_helper_handovers_reject_truncate BEFORE TRUNCATE ON app.tenant_helper_handovers
    FOR EACH STATEMENT EXECUTE FUNCTION app.reject_tenant_helper_append_only();
REVOKE ALL ON TABLE app.tenant_helper_handovers FROM PUBLIC, prm_runtime, prm_bootstrap;
GRANT SELECT ON TABLE app.tenant_helper_handovers TO prm_runtime;

CREATE FUNCTION app.tenant_helper_ask(
    p_property uuid, p_actor uuid, p_inbound uuid, p_user bigint, p_words text)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
    v_person jsonb;
    v_words text := left(btrim(COALESCE(p_words, '')), 4000);
    v_saved jsonb;
BEGIN
    PERFORM app.require_telegram_right(p_actor, 'telegram.operate', p_property);
    IF v_words = '' OR p_user IS NULL OR p_user <= 0 THEN
        RAISE EXCEPTION 'The question is empty' USING ERRCODE = '22023', HINT = 'OUT_OF_RANGE';
    END IF;
    PERFORM 1 FROM app.telegram_inbound_events AS event
    WHERE event.id = p_inbound AND event.property_id = p_property AND event.bot_code = 'TENANT';
    IF NOT FOUND THEN
        RAISE EXCEPTION 'The Telegram message was not found' USING ERRCODE = 'P0002';
    END IF;
    v_person := app.tenant_helper_person(p_property, p_user, p_actor);
    IF v_person ->> 'result' = 'NOT_LINKED' THEN
        RETURN jsonb_build_object('result', 'NOT_LINKED');
    END IF;
    v_saved := app.record_tenant_helper_message(p_inbound, p_property, 'QUESTION',
        (v_person ->> 'link_id')::uuid, p_user, v_person ->> 'language', NULL, v_words, NULL,
        NULL, 0, 0, 0, NULL);
    RETURN jsonb_build_object('result', 'SAVED', 'id', v_saved -> 'id',
        'person', v_person ->> 'result');
END $$;
COMMENT ON FUNCTION app.tenant_helper_ask(uuid, uuid, uuid, bigint, text) IS
    'Tenant helper (DL-273): saves a linked person''s own words as a question; its id is the Telegram message''s';

CREATE FUNCTION app.tenant_helper_unanswered(p_property uuid, p_actor uuid, p_since timestamptz)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
BEGIN
    PERFORM app.require_telegram_right(p_actor, 'telegram.operate', p_property);
    RETURN (
        SELECT coalesce(jsonb_agg(jsonb_build_object(
                'id', waiting.id, 'link_id', waiting.link_id,
                'telegram_user_id', waiting.telegram_user_id, 'language', waiting.language,
                'body', waiting.body, 'occurred_at', waiting.occurred_at,
                'asked_at', waiting.asked_at, 'first', waiting.first)
            ORDER BY waiting.asked_at, waiting.id), '[]'::jsonb)
        FROM (
            SELECT question.*, coalesce(event.received_at, question.occurred_at) AS asked_at,
                NOT EXISTS (SELECT 1 FROM app.tenant_helper_messages AS before
                    WHERE before.property_id = p_property
                      AND before.telegram_user_id = question.telegram_user_id
                      AND before.kind = 'ANSWER') AS first
            FROM app.tenant_helper_messages AS question
            LEFT JOIN app.telegram_inbound_events AS event ON event.id = question.id
            WHERE question.property_id = p_property AND question.kind = 'QUESTION'
              AND question.occurred_at >= p_since
              AND NOT EXISTS (SELECT 1 FROM app.tenant_helper_messages AS reply
                              WHERE reply.reply_to = question.id)
            ORDER BY question.occurred_at, question.id
            LIMIT 20
        ) AS waiting
    );
END $$;
COMMENT ON FUNCTION app.tenant_helper_unanswered(uuid, uuid, timestamptz) IS
    'Tenant helper (DL-273): the questions with no reply yet, oldest first, at most 20';

CREATE FUNCTION app.tenant_helper_recent(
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
            LIMIT 3
        ) AS pair
    );
END $$;
COMMENT ON FUNCTION app.tenant_helper_recent(uuid, uuid, bigint, timestamptz) IS
    'Tenant helper (DL-273): the person''s last 3 questions with their AI answers, oldest first';

CREATE FUNCTION app.tenant_helper_hand_over(
    p_property uuid, p_actor uuid, p_id uuid, p_question uuid, p_reason text, p_summary text,
    p_body text, p_tools_used text[], p_input_tokens integer, p_output_tokens integer,
    p_cost_micro_usd bigint, p_model text)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
    v_question app.tenant_helper_messages%ROWTYPE;
    v_reply jsonb;
    v_contact jsonb;
    v_contact_id uuid;
    v_summary text := left(btrim(COALESCE(p_summary, '')), 300);
BEGIN
    PERFORM app.require_telegram_right(p_actor, 'telegram.operate', p_property);
    SELECT * INTO v_question FROM app.tenant_helper_messages AS question
    WHERE question.id = p_question AND question.property_id = p_property
      AND question.kind = 'QUESTION';
    IF NOT FOUND THEN
        RAISE EXCEPTION 'The question was not found' USING ERRCODE = 'P0002';
    END IF;
    IF v_summary = '' THEN
        RAISE EXCEPTION 'The summary is empty' USING ERRCODE = '22023', HINT = 'OUT_OF_RANGE';
    END IF;
    v_reply := app.record_tenant_helper_message(p_id, p_property, 'HANDOFF', v_question.link_id,
        v_question.telegram_user_id, v_question.language, v_question.id, p_body, p_reason,
        p_tools_used, p_input_tokens, p_output_tokens, p_cost_micro_usd, p_model);
    -- The office sees the tenant's own words in Contact office, as if they had used its button.
    v_contact := app.telegram_contact_add(p_property, v_question.id, 'TENANT',
        v_question.telegram_user_id, v_question.telegram_user_id, v_question.language, NULL,
        left(v_question.body, 1000), p_actor);
    v_contact_id := (v_contact ->> 'id')::uuid;
    INSERT INTO app.tenant_helper_handovers (contact_message_id, helper_message_id, reason, summary)
    VALUES (v_contact_id, p_id, p_reason, v_summary)
    ON CONFLICT DO NOTHING;
    RETURN jsonb_build_object('id', v_reply -> 'id', 'contact_message_id', v_contact_id);
END $$;
COMMENT ON FUNCTION app.tenant_helper_hand_over(uuid, uuid, uuid, uuid, text, text, text, text[], integer, integer, bigint, text) IS
    'Tenant helper (DL-272): passes a question to the office: the reply, the Contact office message and the "From Tenant helper" mark, at once';
"""


def upgrade() -> None:
    op.execute(SQL)
    for signature in APP_FUNCTIONS:
        op.execute(f"REVOKE ALL ON FUNCTION {signature} FROM PUBLIC")
        op.execute(f"GRANT EXECUTE ON FUNCTION {signature} TO prm_runtime")


def downgrade() -> None:
    raise RuntimeError("Tenant helper migration 20270830_457 is forward-only")
