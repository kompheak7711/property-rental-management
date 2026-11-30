# ruff: noqa: E501
"""All reports in one place, step 2: no double reports in private chats (DL-293).

Owner (30 Nov 2026, question 2, "All recommended"): "When you are in the group, should reports
still come to your private chats too? Recommendation: no, the group only." Phase 3 (agreed
"Ok"): while the Reports group is on and a person (the Owner or the Manager) is in it, the AI
Manager bot does not send that person the report messages, and the Staff bot does not send them
the 18:00 staff summary or the urgent alert. Each skipped message is recorded as "in the Reports
group", so nothing goes missing silently. Cards, FAQ cards, answers, hand-overs and the bot's
warnings about the group still go privately; caretakers still get urgent alerts as today.

1. `app.reports_group_skips` (append-only): one row per private message not sent because the
   person reads it in the Reports group: the AI Manager message, or the Staff bot text.
2. `app.ai_manager_undelivered` gives each waiting message `in_group` (a report, and the person
   it goes to is in the group now) and leaves out the messages already skipped;
   `app.skip_ai_manager_delivery_in_group` records the skip (the office job calls it instead of
   sending).
3. A Staff bot 18:00 summary or urgent alert to the Owner's or the Manager's account while that
   person is in the group is recorded as skipped and not queued (a trigger on the Staff bot
   queue). A skip check that fails never stops the message: it is then sent as today.

A report message is an AI Manager message with a Reports list item of its own (DL-292: the
reports, warnings and month notes) or the Manager's copy of a warning (the list keeps the
Owner's copy). "In the group" follows the newest member check (hourly, and at once after a join
or a leave). Technical shape by Claude under the owner's 2026-10-23 22:30 rule. Additive,
forward-only; no money record changes.
"""

from collections.abc import Sequence

from alembic import op
from sqlalchemy import text

revision: str = "20271001_481"
down_revision: str | None = "20270930_480"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

SKIP = "app.skip_ai_manager_delivery_in_group(uuid,uuid)"
INTERNAL_FUNCTIONS = (
    "app.ai_manager_report_message(uuid)",
    "app.reports_group_skip_staff_message()",
)

SCHEMA = r"""
CREATE TABLE app.reports_group_skips (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    property_id uuid NOT NULL REFERENCES app.properties(id) ON DELETE RESTRICT,
    chat_id bigint NOT NULL CHECK (chat_id < 0),
    bot_code text NOT NULL CHECK (bot_code IN ('MANAGER', 'STAFF')),
    telegram_user_id bigint NOT NULL CHECK (telegram_user_id > 0),
    ai_message_id uuid REFERENCES app.ai_manager_messages(id) ON DELETE RESTRICT,
    text_code text CHECK (text_code IN ('staff.daily_summary', 'staff.urgent')),
    skipped_at timestamptz NOT NULL DEFAULT statement_timestamp(),
    CONSTRAINT reports_group_skips_shape CHECK (
        (bot_code = 'MANAGER' AND ai_message_id IS NOT NULL AND text_code IS NULL)
        OR (bot_code = 'STAFF' AND ai_message_id IS NULL AND text_code IS NOT NULL))
);
CREATE UNIQUE INDEX reports_group_skips_message_once ON app.reports_group_skips (ai_message_id)
    WHERE ai_message_id IS NOT NULL;
CREATE INDEX reports_group_skips_newest ON app.reports_group_skips (property_id, skipped_at DESC);
COMMENT ON TABLE app.reports_group_skips IS
    'All reports in one place (DL-293): each private report message not sent because the person reads it in the Reports group (an AI Manager message, or the Staff bot 18:00 summary or urgent alert); append-only';
CREATE TRIGGER reports_group_skips_append_only BEFORE UPDATE OR DELETE ON app.reports_group_skips
    FOR EACH ROW EXECUTE FUNCTION app.reject_ai_office_change();
CREATE TRIGGER reports_group_skips_reject_truncate BEFORE TRUNCATE ON app.reports_group_skips
    FOR EACH STATEMENT EXECUTE FUNCTION app.reject_ai_office_change();
"""

FUNCTIONS = r"""
-- Internal: whether an AI Manager message is a report (it then goes to the group).
CREATE FUNCTION app.ai_manager_report_message(p_message uuid)
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
    SELECT EXISTS (
        SELECT 1 FROM app.ai_manager_messages AS message
        WHERE message.id = p_message
          AND ((message.kind = 'WARNING' AND message.chat_role = 'MANAGER')
               OR EXISTS (SELECT 1 FROM app.report_feed_items AS item
                          WHERE item.property_id = message.property_id
                            AND item.source_key = 'ai-manager:' || message.id::text)))
$$;

-- The office job: a report message to a person in the group is recorded, not sent.
CREATE FUNCTION app.skip_ai_manager_delivery_in_group(p_property uuid, p_message uuid)
RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
    v_message app.ai_manager_messages%ROWTYPE;
    v_ai jsonb := app.ai_manager_settings(p_property);
    v_person bigint;
    v_chat bigint;
BEGIN
    SELECT * INTO v_message FROM app.ai_manager_messages AS message
    WHERE message.id = p_message AND message.property_id = p_property;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'AI Manager message was not found' USING ERRCODE = 'P0002';
    END IF;
    v_person := CASE WHEN v_message.chat_role = 'MANAGER'
        THEN (v_ai ->> 'manager_telegram_user_id')::bigint
        ELSE (v_ai ->> 'owner_telegram_user_id')::bigint END;
    IF v_person IS NULL OR NOT app.ai_manager_report_message(p_message)
        OR NOT app.reports_group_member_in(p_property, v_person) THEN
        RETURN false;
    END IF;
    PERFORM pg_advisory_xact_lock(hashtextextended(p_message::text, 452));
    IF EXISTS (SELECT 1 FROM app.ai_manager_deliveries AS delivery
               WHERE delivery.message_id = p_message AND delivery.outcome = 'SENT') THEN
        RETURN false;
    END IF;
    SELECT saved.chat_id INTO v_chat FROM app.reports_group_settings AS saved
    WHERE saved.property_id = p_property;
    INSERT INTO app.reports_group_skips (property_id, chat_id, bot_code, telegram_user_id,
        ai_message_id)
    VALUES (p_property, v_chat, 'MANAGER', v_person, p_message)
    ON CONFLICT (ai_message_id) WHERE ai_message_id IS NOT NULL DO NOTHING;
    RETURN true;
END $$;
COMMENT ON FUNCTION app.skip_ai_manager_delivery_in_group(uuid, uuid) IS
    'All reports in one place (DL-293): a report message to the Owner or the Manager while that person is in the Reports group is recorded as skipped (true) instead of being sent; anything else is false and is sent as before';

-- A Staff bot 18:00 summary or urgent alert to a person in the group is recorded, not queued.
CREATE FUNCTION app.reports_group_skip_staff_message()
RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
    v_chat bigint;
BEGIN
    BEGIN
        IF NOT app.reports_group_member_in(NEW.property_id, NEW.chat_id) THEN
            RETURN NEW;
        END IF;
        SELECT saved.chat_id INTO v_chat FROM app.reports_group_settings AS saved
        WHERE saved.property_id = NEW.property_id;
        INSERT INTO app.reports_group_skips (property_id, chat_id, bot_code, telegram_user_id,
            text_code)
        VALUES (NEW.property_id, v_chat, 'STAFF', NEW.chat_id, NEW.text_code);
    EXCEPTION WHEN OTHERS THEN
        -- A skip check that fails never stops the message: it is sent as today.
        RAISE WARNING 'reports_group_skip_staff_message failed: %', SQLSTATE;
        RETURN NEW;
    END;
    RETURN NULL;
END $$;

CREATE TRIGGER telegram_outbox_reports_group_skip BEFORE INSERT ON app.telegram_outbox
    FOR EACH ROW WHEN (NEW.bot_code = 'STAFF'
        AND NEW.text_code IN ('staff.daily_summary', 'staff.urgent'))
    EXECUTE FUNCTION app.reports_group_skip_staff_message();

-- 477 plus `in_group`, and without the messages already skipped.
CREATE OR REPLACE FUNCTION app.ai_manager_undelivered(p_property_id uuid, p_since timestamptz)
RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
    WITH ai AS (SELECT app.ai_manager_settings(p_property_id) AS settings)
    SELECT coalesce(jsonb_agg(jsonb_build_object(
            'id', waiting.id, 'occurred_at', waiting.occurred_at, 'kind', waiting.kind,
            'reply_to', waiting.reply_to, 'body', waiting.body,
            'chat_role', waiting.chat_role, 'telegram_user_id', waiting.telegram_user_id,
            'suggestion_number', waiting.suggestion_number, 'language', waiting.language,
            'contact_message_id', waiting.contact_message_id,
            'reply_box', waiting.reply_box, 'draft_id', waiting.draft_id,
            'faq_number', waiting.faq_number,
            'in_group', coalesce(app.reports_group_member_in(p_property_id,
                CASE WHEN waiting.chat_role = 'MANAGER'
                    THEN (ai.settings ->> 'manager_telegram_user_id')::bigint
                    ELSE (ai.settings ->> 'owner_telegram_user_id')::bigint END)
                AND app.ai_manager_report_message(waiting.id), false))
        ORDER BY waiting.occurred_at, waiting.id), '[]'::jsonb)
    FROM ai CROSS JOIN (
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
          -- DL-293: a report the person read in the Reports group is not sent privately.
          AND NOT EXISTS (SELECT 1 FROM app.reports_group_skips AS skipped
                          WHERE skipped.ai_message_id = message.id)
        ORDER BY message.occurred_at, message.id
        LIMIT 20
    ) AS waiting
$$;
"""


def upgrade() -> None:
    op.execute(SCHEMA)
    op.execute(text(FUNCTIONS))
    op.execute("REVOKE ALL ON TABLE app.reports_group_skips FROM PUBLIC, prm_runtime, prm_bootstrap")
    op.execute("GRANT SELECT ON TABLE app.reports_group_skips TO prm_runtime")
    for signature in INTERNAL_FUNCTIONS:
        op.execute(f"REVOKE ALL ON FUNCTION {signature} FROM PUBLIC")
    op.execute(f"REVOKE ALL ON FUNCTION {SKIP} FROM PUBLIC")
    op.execute(f"GRANT EXECUTE ON FUNCTION {SKIP} TO prm_runtime")


def downgrade() -> None:
    raise RuntimeError("All reports in one place migration 20271001_481 is forward-only")
