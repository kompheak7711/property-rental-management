# ruff: noqa: E501
"""Front desk AI step 4: the questions, the hand-overs and the request card (DL-278).

Owner (Front desk AI thread, phases 1 to 5 agreed 24 Nov 2026): a new customer's own words in
the Customer bot become a question for the AI. The AI answers from facts only, or passes the
message to the front desk: the Contact office inbox, marked "From Front desk AI" with the reason
and a short summary. It may fill an inquiry for the customer (the customer still shares the
phone and taps Send); a short-stay inquiry keeps the dates, the guests and the price shown.
A linked tenant is told to use the Tenant bot; nothing is saved for them.

1. `app.front_desk_ai_handovers` (append-only; removed only with its AI reply by the 12-month
   clean-up): the mark on a Contact office message: the hand-over reply, reason and summary.
2. `app.front_desk_ai_requests` (never changed; removed with its inquiry): the kind of an
   inquiry the AI filled (VISIT or SHORT_STAY) with the short-stay dates, guests and price shown.
3. `app.front_desk_ai_ask(property, actor, inbound, user, chat, sender, words)`: saves a question
   from the Customer bot message the office collected; its id is that message's id. TENANT when
   the person is a linked tenant (nothing is saved).
4. `app.front_desk_ai_unanswered(property, actor, since)`: the questions with no reply yet.
5. `app.front_desk_ai_hand_over(...)`: saves the hand-over reply, the Contact office message (the
   customer's own words) and the mark (with the AI's draft reply and the words in English and
   Khmer), at once; a retry answers again.
6. `app.front_desk_ai_mark_request(property, actor, inbound, kind, check in, check out, guests,
   price, note in English, note in Khmer)`: marks the inquiry saved from that Customer bot
   message as one the AI filled, with the call note, once.

Technical shape by Claude under the owner's 2026-10-23 22:30 rule. Additive, forward-only.
"""

from collections.abc import Sequence

from alembic import op

revision: str = "20270907_463"
down_revision: str | None = "20270906_462"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

APP_FUNCTIONS = (
    "app.front_desk_ai_ask(uuid,uuid,uuid,bigint,bigint,text,text)",
    "app.front_desk_ai_unanswered(uuid,uuid,timestamp with time zone)",
    "app.front_desk_ai_hand_over(uuid,uuid,uuid,uuid,text,text,text,text[],integer,integer,bigint,text,text,text,text)",
    "app.front_desk_ai_mark_request(uuid,uuid,uuid,text,date,date,integer,bigint,text,text)",
)

SQL = r"""
CREATE TABLE app.front_desk_ai_handovers (
    contact_message_id uuid PRIMARY KEY
        REFERENCES app.telegram_contact_messages(id) ON DELETE RESTRICT,
    ai_message_id uuid NOT NULL UNIQUE
        REFERENCES app.front_desk_ai_messages(id) ON DELETE CASCADE,
    reason text NOT NULL CHECK (reason IN ('NOT_KNOWN', 'DISCOUNT', 'COMPLAINT', 'LEGAL',
        'GROUP_DEAL', 'ANGRY', 'ASKED_FOR_PERSON', 'TOO_OLD')),
    summary text NOT NULL CHECK (char_length(btrim(summary)) BETWEEN 1 AND 300),
    -- The AI's draft reply in the customer's language (a person edits and sends it, or not),
    -- and the customer's words in English and Khmer for the front desk (owner, 24 Nov 2026).
    draft text CHECK (char_length(btrim(draft)) BETWEEN 1 AND 600),
    message_en text CHECK (char_length(btrim(message_en)) BETWEEN 1 AND 1000),
    message_km text CHECK (char_length(btrim(message_km)) BETWEEN 1 AND 1000),
    created_at timestamptz NOT NULL DEFAULT statement_timestamp() CHECK (isfinite(created_at))
);
COMMENT ON TABLE app.front_desk_ai_handovers IS
    'Front desk AI (DL-278): the "From Front desk AI" mark on a Contact office message, with the reason, a short summary, a draft reply and the words in English and Khmer; append-only';
CREATE TRIGGER front_desk_ai_handovers_append_only BEFORE UPDATE OR DELETE ON app.front_desk_ai_handovers
    FOR EACH ROW EXECUTE FUNCTION app.reject_front_desk_ai_change();
CREATE TRIGGER front_desk_ai_handovers_reject_truncate BEFORE TRUNCATE ON app.front_desk_ai_handovers
    FOR EACH STATEMENT EXECUTE FUNCTION app.reject_front_desk_ai_change();
REVOKE ALL ON TABLE app.front_desk_ai_handovers FROM PUBLIC, prm_runtime, prm_bootstrap;
GRANT SELECT ON TABLE app.front_desk_ai_handovers TO prm_runtime;

-- An inquiry the AI filled is removed with the inquiry (old inquiries are removed, DL-171).
CREATE FUNCTION app.reject_front_desk_ai_request_change() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
    RAISE EXCEPTION 'A Front desk AI request mark is never changed' USING ERRCODE = '55000';
END $$;
REVOKE ALL ON FUNCTION app.reject_front_desk_ai_request_change() FROM PUBLIC;

CREATE TABLE app.front_desk_ai_requests (
    visit_request_id uuid PRIMARY KEY REFERENCES app.visit_requests(id) ON DELETE CASCADE,
    kind text NOT NULL CHECK (kind IN ('VISIT', 'SHORT_STAY')),
    check_in_on date,
    check_out_on date,
    guest_count smallint CHECK (guest_count BETWEEN 1 AND 20),
    price_shown_usd_cents bigint CHECK (price_shown_usd_cents >= 0),
    -- The call note for the front desk: what the customer wants, in English and in Khmer.
    call_note_en text CHECK (char_length(btrim(call_note_en)) BETWEEN 1 AND 500),
    call_note_km text CHECK (char_length(btrim(call_note_km)) BETWEEN 1 AND 500),
    created_at timestamptz NOT NULL DEFAULT statement_timestamp() CHECK (isfinite(created_at)),
    CONSTRAINT front_desk_ai_requests_shape CHECK (
        (kind = 'VISIT' AND check_in_on IS NULL AND check_out_on IS NULL
            AND guest_count IS NULL AND price_shown_usd_cents IS NULL)
        OR (kind = 'SHORT_STAY' AND check_in_on IS NOT NULL AND check_out_on > check_in_on))
);
COMMENT ON TABLE app.front_desk_ai_requests IS
    'Front desk AI (DL-278): an inquiry the AI filled: VISIT, or SHORT_STAY with the dates, guests and price shown; never changed';
CREATE TRIGGER front_desk_ai_requests_never_changed BEFORE UPDATE ON app.front_desk_ai_requests
    FOR EACH ROW EXECUTE FUNCTION app.reject_front_desk_ai_request_change();
CREATE TRIGGER front_desk_ai_requests_reject_truncate BEFORE TRUNCATE ON app.front_desk_ai_requests
    FOR EACH STATEMENT EXECUTE FUNCTION app.reject_front_desk_ai_request_change();
REVOKE ALL ON TABLE app.front_desk_ai_requests FROM PUBLIC, prm_runtime, prm_bootstrap;
GRANT SELECT ON TABLE app.front_desk_ai_requests TO prm_runtime;

CREATE FUNCTION app.front_desk_ai_ask(
    p_property uuid, p_actor uuid, p_inbound uuid, p_user bigint, p_chat bigint,
    p_sender_name text, p_words text)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
    v_person jsonb;
    v_words text := left(btrim(COALESCE(p_words, '')), 4000);
    v_saved jsonb;
BEGIN
    PERFORM app.require_telegram_right(p_actor, 'telegram.operate', p_property);
    IF v_words = '' OR p_user IS NULL OR p_user <= 0 OR p_chat IS NULL THEN
        RAISE EXCEPTION 'The question is empty' USING ERRCODE = '22023', HINT = 'OUT_OF_RANGE';
    END IF;
    PERFORM 1 FROM app.telegram_inbound_events AS event
    WHERE event.id = p_inbound AND event.property_id = p_property AND event.bot_code = 'CUSTOMER';
    IF NOT FOUND THEN
        RAISE EXCEPTION 'The Telegram message was not found' USING ERRCODE = 'P0002';
    END IF;
    v_person := app.front_desk_ai_person(p_property, p_user, p_actor);
    IF v_person ->> 'result' = 'TENANT' THEN
        RETURN jsonb_build_object('result', 'TENANT', 'language', v_person ->> 'language');
    END IF;
    v_saved := app.record_front_desk_ai_message(p_inbound, p_property, 'QUESTION', p_user, p_chat,
        left(p_sender_name, 120), v_person ->> 'language', NULL, v_words, NULL, NULL, 0, 0, 0, NULL);
    RETURN jsonb_build_object('result', 'SAVED', 'id', v_saved -> 'id',
        'language', v_person ->> 'language');
END $$;
COMMENT ON FUNCTION app.front_desk_ai_ask(uuid, uuid, uuid, bigint, bigint, text, text) IS
    'Front desk AI (DL-278): saves a new customer''s own words as a question; its id is the Telegram message''s; a linked tenant is TENANT';

CREATE FUNCTION app.front_desk_ai_unanswered(p_property uuid, p_actor uuid, p_since timestamptz)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
BEGIN
    PERFORM app.require_telegram_right(p_actor, 'telegram.operate', p_property);
    RETURN (
        SELECT coalesce(jsonb_agg(jsonb_build_object(
                'id', waiting.id, 'telegram_user_id', waiting.telegram_user_id,
                'chat_id', waiting.chat_id, 'language', waiting.language, 'body', waiting.body,
                'occurred_at', waiting.occurred_at, 'asked_at', waiting.asked_at,
                'first', waiting.first)
            ORDER BY waiting.asked_at, waiting.id), '[]'::jsonb)
        FROM (
            SELECT question.*, coalesce(event.received_at, question.occurred_at) AS asked_at,
                NOT EXISTS (SELECT 1 FROM app.front_desk_ai_messages AS before
                    WHERE before.property_id = p_property
                      AND before.telegram_user_id = question.telegram_user_id
                      AND before.kind = 'ANSWER') AS first
            FROM app.front_desk_ai_messages AS question
            LEFT JOIN app.telegram_inbound_events AS event ON event.id = question.id
            WHERE question.property_id = p_property AND question.kind = 'QUESTION'
              AND question.occurred_at >= p_since
              AND NOT EXISTS (SELECT 1 FROM app.front_desk_ai_messages AS reply
                              WHERE reply.reply_to = question.id)
            ORDER BY question.occurred_at, question.id
            LIMIT 20
        ) AS waiting
    );
END $$;
COMMENT ON FUNCTION app.front_desk_ai_unanswered(uuid, uuid, timestamptz) IS
    'Front desk AI (DL-278): the questions with no reply yet, oldest first, at most 20';

CREATE FUNCTION app.front_desk_ai_hand_over(
    p_property uuid, p_actor uuid, p_id uuid, p_question uuid, p_reason text, p_summary text,
    p_body text, p_tools_used text[], p_input_tokens integer, p_output_tokens integer,
    p_cost_micro_usd bigint, p_model text, p_draft text, p_message_en text, p_message_km text)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
    v_question app.front_desk_ai_messages%ROWTYPE;
    v_reply jsonb;
    v_contact jsonb;
    v_contact_id uuid;
    v_summary text := left(btrim(COALESCE(p_summary, '')), 300);
BEGIN
    PERFORM app.require_telegram_right(p_actor, 'telegram.operate', p_property);
    SELECT * INTO v_question FROM app.front_desk_ai_messages AS question
    WHERE question.id = p_question AND question.property_id = p_property
      AND question.kind = 'QUESTION';
    IF NOT FOUND THEN
        RAISE EXCEPTION 'The question was not found' USING ERRCODE = 'P0002';
    END IF;
    IF v_summary = '' THEN
        RAISE EXCEPTION 'The summary is empty' USING ERRCODE = '22023', HINT = 'OUT_OF_RANGE';
    END IF;
    v_reply := app.record_front_desk_ai_message(p_id, p_property, 'HANDOFF',
        v_question.telegram_user_id, v_question.chat_id, NULL, v_question.language, v_question.id,
        p_body, p_reason, p_tools_used, p_input_tokens, p_output_tokens, p_cost_micro_usd, p_model);
    -- The front desk sees the customer's own words in Contact office, as if they had used its
    -- button.
    v_contact := app.telegram_contact_add(p_property, v_question.id, 'CUSTOMER',
        v_question.telegram_user_id, v_question.chat_id, v_question.language,
        v_question.sender_name, left(v_question.body, 1000), p_actor);
    v_contact_id := (v_contact ->> 'id')::uuid;
    IF v_contact_id IS NOT NULL THEN
        INSERT INTO app.front_desk_ai_handovers (contact_message_id, ai_message_id, reason, summary,
            draft, message_en, message_km)
        VALUES (v_contact_id, p_id, p_reason, v_summary,
            NULLIF(left(btrim(COALESCE(p_draft, '')), 600), ''),
            NULLIF(left(btrim(COALESCE(p_message_en, '')), 1000), ''),
            NULLIF(left(btrim(COALESCE(p_message_km, '')), 1000), ''))
        ON CONFLICT DO NOTHING;
    END IF;
    RETURN jsonb_build_object('id', v_reply -> 'id', 'contact_message_id', v_contact_id,
        'contact', v_contact ->> 'result');
END $$;
COMMENT ON FUNCTION app.front_desk_ai_hand_over(uuid, uuid, uuid, uuid, text, text, text, text[], integer, integer, bigint, text, text, text, text) IS
    'Front desk AI (DL-278): passes a question to the front desk: the reply, the Contact office message and the "From Front desk AI" mark, at once';

CREATE FUNCTION app.front_desk_ai_mark_request(
    p_property uuid, p_actor uuid, p_inbound uuid, p_kind text, p_check_in date,
    p_check_out date, p_guests integer, p_price_usd_cents bigint, p_note_en text, p_note_km text)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
    v_request uuid;
BEGIN
    PERFORM app.require_telegram_right(p_actor, 'telegram.operate', p_property);
    -- The inquiry the Customer bot saved from this message (a repeat that joined one is its own row).
    SELECT request.id INTO v_request FROM app.visit_requests AS request
    WHERE request.inbound_event_id = p_inbound AND request.property_id = p_property;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'The inquiry was not found' USING ERRCODE = 'P0002';
    END IF;
    BEGIN
        INSERT INTO app.front_desk_ai_requests (visit_request_id, kind, check_in_on, check_out_on,
            guest_count, price_shown_usd_cents, call_note_en, call_note_km)
        VALUES (v_request, p_kind, p_check_in, p_check_out, p_guests, p_price_usd_cents,
            NULLIF(left(btrim(COALESCE(p_note_en, '')), 500), ''),
            NULLIF(left(btrim(COALESCE(p_note_km, '')), 500), ''))
        ON CONFLICT (visit_request_id) DO NOTHING;
    EXCEPTION WHEN check_violation THEN
        RAISE EXCEPTION 'The request card is not valid' USING ERRCODE = '22023', HINT = 'OUT_OF_RANGE';
    END;
    RETURN jsonb_build_object('result', 'MARKED', 'visit_request_id', v_request);
END $$;
COMMENT ON FUNCTION app.front_desk_ai_mark_request(uuid, uuid, uuid, text, date, date, integer, bigint, text, text) IS
    'Front desk AI (DL-278): marks an inquiry the AI filled (VISIT, or SHORT_STAY with dates, guests and price shown) with its call note in English and Khmer, once';
"""


def upgrade() -> None:
    op.execute(SQL)
    for signature in APP_FUNCTIONS:
        op.execute(f"REVOKE ALL ON FUNCTION {signature} FROM PUBLIC")
        op.execute(f"GRANT EXECUTE ON FUNCTION {signature} TO prm_runtime")


def downgrade() -> None:
    raise RuntimeError("Front desk AI migration 20270907_463 is forward-only")
