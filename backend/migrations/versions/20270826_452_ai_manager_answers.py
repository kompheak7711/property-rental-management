# ruff: noqa: E501
"""AI Manager step 5: answering the Owner's questions and sending them (DL-265).

The office app answers each Owner's question with the Claude API (step 5) and sends its own
messages to the Owner's Telegram (the answers now, the morning report and warnings in step 6).

1. `app.ai_manager_deliveries` (append-only): one row per try to send a saved message to the
   Owner's Telegram: SENT with Telegram's message number, or FAILED with a fixed error code.
2. `app.record_ai_manager_delivery(message, outcome, telegram_message_id, error_code)`: saves one
   try; a message already SENT is never sent again.
3. `app.ai_manager_unanswered(property, since)`: the Owner's questions since a time with no
   answer, limit or notice yet, oldest first (so a question collected just before the app
   stopped is still answered when it starts again).
4. `app.ai_manager_undelivered(property, since)`: the app's messages to the Owner (answers,
   limits, notices, morning reports, warnings) since a time that are not SENT yet and failed
   fewer than 5 times, oldest first.

Technical shape by Claude under the owner's 2026-10-23 22:30 rule. Additive, forward-only.
"""

from collections.abc import Sequence

from alembic import op

revision: str = "20270826_452"
down_revision: str | None = "20270825_451"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

APP_FUNCTIONS = (
    "app.record_ai_manager_delivery(uuid,text,bigint,text)",
    "app.ai_manager_unanswered(uuid,timestamp with time zone)",
    "app.ai_manager_undelivered(uuid,timestamp with time zone)",
)

SQL = r"""
CREATE TABLE app.ai_manager_deliveries (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    message_id uuid NOT NULL REFERENCES app.ai_manager_messages(id) ON DELETE RESTRICT,
    attempted_at timestamptz NOT NULL DEFAULT statement_timestamp() CHECK (isfinite(attempted_at)),
    outcome text NOT NULL CHECK (outcome IN ('SENT', 'FAILED')),
    telegram_message_id bigint CHECK (telegram_message_id > 0),
    error_code text CHECK (error_code ~ '^[a-z0-9_]{1,60}$'),
    CONSTRAINT ai_manager_delivery_shape CHECK (
        (outcome = 'SENT' AND telegram_message_id IS NOT NULL AND error_code IS NULL)
        OR (outcome = 'FAILED' AND telegram_message_id IS NULL AND error_code IS NOT NULL))
);
CREATE UNIQUE INDEX ai_manager_deliveries_sent_once ON app.ai_manager_deliveries (message_id)
    WHERE outcome = 'SENT';
CREATE INDEX ai_manager_deliveries_message ON app.ai_manager_deliveries (message_id);
COMMENT ON TABLE app.ai_manager_deliveries IS
    'AI Manager (DL-265): each try to send a saved message to the Owner''s Telegram; append-only';
CREATE TRIGGER ai_manager_deliveries_append_only BEFORE UPDATE OR DELETE ON app.ai_manager_deliveries
    FOR EACH ROW EXECUTE FUNCTION app.reject_ai_manager_append_only();
CREATE TRIGGER ai_manager_deliveries_reject_truncate BEFORE TRUNCATE ON app.ai_manager_deliveries
    FOR EACH STATEMENT EXECUTE FUNCTION app.reject_ai_manager_append_only();
REVOKE ALL ON TABLE app.ai_manager_deliveries FROM PUBLIC, prm_runtime, prm_bootstrap;
GRANT SELECT ON TABLE app.ai_manager_deliveries TO prm_runtime;

CREATE FUNCTION app.record_ai_manager_delivery(
    p_message_id uuid, p_outcome text, p_telegram_message_id bigint, p_error_code text)
RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
    v_kind text;
BEGIN
    SELECT message.kind INTO v_kind FROM app.ai_manager_messages AS message
    WHERE message.id = p_message_id;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'AI Manager message was not found' USING ERRCODE = 'P0002';
    END IF;
    IF v_kind IN ('QUESTION', 'BLOCKED') THEN
        RAISE EXCEPTION 'Only the app''s own messages are sent' USING ERRCODE = '22023';
    END IF;
    PERFORM pg_advisory_xact_lock(hashtextextended(p_message_id::text, 452));
    IF EXISTS (SELECT 1 FROM app.ai_manager_deliveries AS delivery
               WHERE delivery.message_id = p_message_id AND delivery.outcome = 'SENT') THEN
        RETURN 'ALREADY_SENT';
    END IF;
    BEGIN
        INSERT INTO app.ai_manager_deliveries (message_id, outcome, telegram_message_id, error_code)
        VALUES (p_message_id, p_outcome, p_telegram_message_id, p_error_code);
    EXCEPTION WHEN check_violation OR not_null_violation THEN
        RAISE EXCEPTION 'AI Manager delivery is invalid' USING ERRCODE = '22023';
    END;
    RETURN p_outcome;
END $$;
COMMENT ON FUNCTION app.record_ai_manager_delivery(uuid, text, bigint, text) IS
    'AI Manager (DL-265): saves one try to send a message to the Owner''s Telegram';

CREATE FUNCTION app.ai_manager_unanswered(p_property_id uuid, p_since timestamptz)
RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
    SELECT coalesce(jsonb_agg(jsonb_build_object(
            'id', asked.id, 'occurred_at', asked.occurred_at,
            'telegram_user_id', asked.telegram_user_id, 'body', asked.body)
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
COMMENT ON FUNCTION app.ai_manager_unanswered(uuid, timestamptz) IS
    'AI Manager (DL-265): the Owner''s questions since a time with no reply yet, oldest first';

CREATE FUNCTION app.ai_manager_undelivered(p_property_id uuid, p_since timestamptz)
RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
    SELECT coalesce(jsonb_agg(jsonb_build_object(
            'id', waiting.id, 'occurred_at', waiting.occurred_at, 'kind', waiting.kind,
            'reply_to', waiting.reply_to, 'body', waiting.body)
        ORDER BY waiting.occurred_at, waiting.id), '[]'::jsonb)
    FROM (
        SELECT message.* FROM app.ai_manager_messages AS message
        WHERE message.property_id = p_property_id
          AND message.kind IN ('ANSWER', 'LIMIT', 'NOTICE', 'MORNING_REPORT', 'WARNING')
          AND message.occurred_at >= p_since
          AND NOT EXISTS (SELECT 1 FROM app.ai_manager_deliveries AS delivery
                          WHERE delivery.message_id = message.id AND delivery.outcome = 'SENT')
          AND (SELECT count(*) FROM app.ai_manager_deliveries AS delivery
               WHERE delivery.message_id = message.id AND delivery.outcome = 'FAILED') < 5
        ORDER BY message.occurred_at, message.id
        LIMIT 20
    ) AS waiting
$$;
COMMENT ON FUNCTION app.ai_manager_undelivered(uuid, timestamptz) IS
    'AI Manager (DL-265): the app''s messages to the Owner not sent yet (fewer than 5 failed tries), oldest first';
"""


def upgrade() -> None:
    op.execute(SQL)
    for signature in APP_FUNCTIONS:
        op.execute(f"REVOKE ALL ON FUNCTION {signature} FROM PUBLIC")
        op.execute(f"GRANT EXECUTE ON FUNCTION {signature} TO prm_runtime")


def downgrade() -> None:
    raise RuntimeError("AI Manager migration 20270826_452 is forward-only")
