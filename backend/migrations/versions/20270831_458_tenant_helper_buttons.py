# ruff: noqa: E501
"""Tenant helper step 5: the report the AI fills, Pay with ABA QR and a copy of a sent document (DL-272).

Owner (AI staff thread, phases 1 to 5 agreed 24 Nov 2026):
- When a tenant writes about a problem, the AI fills the usual Problem report (Unit or Building
  problem, the type, urgent or not, a short description). The bot shows it with Send and Change;
  only the tenant's Send makes the report, through the normal form, so the UP or BP number and
  the urgent alert work as today. A filled report not sent within 30 minutes is not used.
- Pay with ABA QR (no AI): the business's own ABA QR code from Settings with the amount and the
  Invoice number to type; with no QR saved, "Please pay at the office".
- An Invoice or Receipt already sent on Telegram is sent again as the same message (an Invoice
  as its PDF).

1. `app.tenant_helper_report_drafts` (append-only): the report the AI filled for one question.
2. `app.tenant_helper_report_sends` (append-only): the report the tenant then sent from it.
3. `app.tenant_helper_copies` (append-only): an outbox message that is a copy of an earlier one.
4. `app.tenant_helper_problem_types(property, actor)`: the problem types the AI may pick.
5. `app.tenant_helper_fill_report(...)`: saves the AI's filled report once per question.
6. `app.tenant_helper_report_sent(...)`: links a report the tenant sent to the filled one.
7. `app.tenant_helper_send_copy(...)`: queues a copy of an Invoice or Receipt the person got.
8. `app.tenant_helper_pay(...)`: what Pay with ABA QR shows for one of the person's Invoices.
9. `app.aba_invoice_for_outbox` now also finds the Invoice of a copy, so it goes as the PDF.

Technical shape by Claude under the owner's 2026-10-23 22:30 rule. Additive, forward-only.
"""

from collections.abc import Sequence

from alembic import op

revision: str = "20270831_458"
down_revision: str | None = "20270830_457"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

APP_FUNCTIONS = (
    "app.tenant_helper_problem_types(uuid,uuid)",
    "app.tenant_helper_fill_report(uuid,uuid,uuid,text,text,boolean,text)",
    "app.tenant_helper_report_sent(uuid,uuid,uuid,bigint,uuid)",
    "app.tenant_helper_send_copy(uuid,uuid,uuid,text)",
    "app.tenant_helper_pay(uuid,uuid,bigint,text)",
)

SQL = r"""
CREATE TABLE app.tenant_helper_report_drafts (
    question_id uuid PRIMARY KEY REFERENCES app.tenant_helper_messages(id) ON DELETE RESTRICT,
    property_id uuid NOT NULL REFERENCES app.properties(id) ON DELETE RESTRICT,
    telegram_user_id bigint NOT NULL CHECK (telegram_user_id > 0),
    kind text NOT NULL CHECK (kind IN ('UNIT', 'BUILDING')),
    problem_type_id uuid NOT NULL REFERENCES app.problem_types(id) ON DELETE RESTRICT,
    urgent boolean NOT NULL,
    description text NOT NULL CHECK (char_length(btrim(description)) BETWEEN 1 AND 300),
    created_at timestamptz NOT NULL DEFAULT statement_timestamp() CHECK (isfinite(created_at))
);
COMMENT ON TABLE app.tenant_helper_report_drafts IS
    'Tenant helper (DL-272): the Problem report the AI filled for one question; only the tenant''s Send makes the report; append-only';
CREATE TRIGGER tenant_helper_report_drafts_append_only BEFORE UPDATE OR DELETE ON app.tenant_helper_report_drafts
    FOR EACH ROW EXECUTE FUNCTION app.reject_tenant_helper_append_only();
CREATE TRIGGER tenant_helper_report_drafts_reject_truncate BEFORE TRUNCATE ON app.tenant_helper_report_drafts
    FOR EACH STATEMENT EXECUTE FUNCTION app.reject_tenant_helper_append_only();

CREATE TABLE app.tenant_helper_report_sends (
    question_id uuid PRIMARY KEY
        REFERENCES app.tenant_helper_report_drafts(question_id) ON DELETE RESTRICT,
    report_id uuid NOT NULL UNIQUE REFERENCES app.problem_reports(id) ON DELETE RESTRICT,
    created_at timestamptz NOT NULL DEFAULT statement_timestamp() CHECK (isfinite(created_at))
);
COMMENT ON TABLE app.tenant_helper_report_sends IS
    'Tenant helper (DL-272): the report the tenant sent from a report the AI filled; append-only';
CREATE TRIGGER tenant_helper_report_sends_append_only BEFORE UPDATE OR DELETE ON app.tenant_helper_report_sends
    FOR EACH ROW EXECUTE FUNCTION app.reject_tenant_helper_append_only();
CREATE TRIGGER tenant_helper_report_sends_reject_truncate BEFORE TRUNCATE ON app.tenant_helper_report_sends
    FOR EACH STATEMENT EXECUTE FUNCTION app.reject_tenant_helper_append_only();

CREATE TABLE app.tenant_helper_copies (
    outbox_id uuid PRIMARY KEY REFERENCES app.telegram_outbox(id) ON DELETE RESTRICT,
    original_outbox_id uuid NOT NULL REFERENCES app.telegram_outbox(id) ON DELETE RESTRICT,
    question_id uuid NOT NULL REFERENCES app.tenant_helper_messages(id) ON DELETE RESTRICT,
    created_at timestamptz NOT NULL DEFAULT statement_timestamp() CHECK (isfinite(created_at)),
    CHECK (outbox_id <> original_outbox_id)
);
COMMENT ON TABLE app.tenant_helper_copies IS
    'Tenant helper (DL-272): a Telegram message that is a copy of an Invoice or Receipt the person got before; append-only';
CREATE TRIGGER tenant_helper_copies_append_only BEFORE UPDATE OR DELETE ON app.tenant_helper_copies
    FOR EACH ROW EXECUTE FUNCTION app.reject_tenant_helper_append_only();
CREATE TRIGGER tenant_helper_copies_reject_truncate BEFORE TRUNCATE ON app.tenant_helper_copies
    FOR EACH STATEMENT EXECUTE FUNCTION app.reject_tenant_helper_append_only();

REVOKE ALL ON TABLE app.tenant_helper_report_drafts, app.tenant_helper_report_sends,
    app.tenant_helper_copies FROM PUBLIC, prm_runtime, prm_bootstrap;
GRANT SELECT ON TABLE app.tenant_helper_report_drafts, app.tenant_helper_report_sends,
    app.tenant_helper_copies TO prm_runtime;

CREATE FUNCTION app.tenant_helper_problem_types(p_property uuid, p_actor uuid)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
BEGIN
    PERFORM app.require_telegram_right(p_actor, 'telegram.operate', p_property);
    RETURN (SELECT coalesce(jsonb_agg(jsonb_build_object('code', kind.code,
            'name_en', kind.name_en, 'name_kh', kind.name_kh,
            'always_urgent', kind.always_urgent) ORDER BY kind.sort_order), '[]'::jsonb)
        FROM app.problem_types AS kind WHERE kind.active);
END $$;
COMMENT ON FUNCTION app.tenant_helper_problem_types(uuid, uuid) IS
    'Tenant helper (DL-272): the problem types in use, for the report the AI fills';

CREATE FUNCTION app.tenant_helper_fill_report(
    p_property uuid, p_actor uuid, p_question uuid, p_kind text, p_type text, p_urgent boolean,
    p_description text)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
    v_question app.tenant_helper_messages%ROWTYPE;
    v_type app.problem_types%ROWTYPE;
    v_words text := left(btrim(COALESCE(p_description, '')), 300);
BEGIN
    PERFORM app.require_telegram_right(p_actor, 'telegram.operate', p_property);
    SELECT * INTO v_question FROM app.tenant_helper_messages AS question
    WHERE question.id = p_question AND question.property_id = p_property
      AND question.kind = 'QUESTION';
    IF NOT FOUND THEN
        RAISE EXCEPTION 'The question was not found' USING ERRCODE = 'P0002';
    END IF;
    IF (app.tenant_active_link(p_property, v_question.telegram_user_id)).id
        IS DISTINCT FROM v_question.link_id THEN
        RETURN jsonb_build_object('result', 'NOT_LINKED');
    END IF;
    SELECT * INTO v_type FROM app.problem_types AS kind WHERE kind.code = p_type AND kind.active;
    IF NOT FOUND OR p_kind IS NULL OR p_kind NOT IN ('UNIT', 'BUILDING') OR v_words = ''
        OR p_urgent IS NULL THEN
        RETURN jsonb_build_object('result', 'INVALID');
    END IF;
    -- A safety type is always urgent, as on the form (fire, gas, electric shock, flooding).
    INSERT INTO app.tenant_helper_report_drafts (question_id, property_id, telegram_user_id, kind,
        problem_type_id, urgent, description)
    VALUES (p_question, p_property, v_question.telegram_user_id, p_kind, v_type.id,
        p_urgent OR v_type.always_urgent, v_words)
    ON CONFLICT (question_id) DO NOTHING;
    RETURN (SELECT jsonb_build_object('result', 'SAVED', 'question_id', draft.question_id,
            'kind', draft.kind, 'type', kind.code, 'type_name_en', kind.name_en,
            'type_name_kh', kind.name_kh, 'urgent', draft.urgent,
            'description', draft.description)
        FROM app.tenant_helper_report_drafts AS draft
        JOIN app.problem_types AS kind ON kind.id = draft.problem_type_id
        WHERE draft.question_id = p_question);
END $$;
COMMENT ON FUNCTION app.tenant_helper_fill_report(uuid, uuid, uuid, text, text, boolean, text) IS
    'Tenant helper (DL-272): saves the Problem report the AI filled, once per question; it makes no report';

CREATE FUNCTION app.tenant_helper_report_sent(
    p_property uuid, p_actor uuid, p_question uuid, p_user bigint, p_report uuid)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
    v_draft app.tenant_helper_report_drafts%ROWTYPE;
BEGIN
    PERFORM app.require_telegram_right(p_actor, 'telegram.operate', p_property);
    SELECT * INTO v_draft FROM app.tenant_helper_report_drafts AS draft
    WHERE draft.question_id = p_question AND draft.property_id = p_property
      AND draft.telegram_user_id = p_user;
    IF NOT FOUND OR NOT EXISTS (SELECT 1 FROM app.problem_reports AS report
                                WHERE report.id = p_report AND report.property_id = p_property) THEN
        RETURN jsonb_build_object('result', 'NOT_FOUND');
    END IF;
    -- A filled report not sent within 30 minutes is not used (owner, Flow 3); the report the
    -- tenant made is still a normal report.
    IF statement_timestamp() - v_draft.created_at > interval '30 minutes' THEN
        RETURN jsonb_build_object('result', 'TOO_LATE');
    END IF;
    INSERT INTO app.tenant_helper_report_sends (question_id, report_id)
    VALUES (p_question, p_report)
    ON CONFLICT DO NOTHING;
    RETURN jsonb_build_object('result', 'SENT');
END $$;
COMMENT ON FUNCTION app.tenant_helper_report_sent(uuid, uuid, uuid, bigint, uuid) IS
    'Tenant helper (DL-272): the tenant sent the report the AI filled (within 30 minutes)';

CREATE FUNCTION app.tenant_helper_send_copy(
    p_property uuid, p_actor uuid, p_question uuid, p_number text)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
    v_question app.tenant_helper_messages%ROWTYPE;
    v_original app.telegram_outbox%ROWTYPE;
    v_original_id uuid;
    v_document uuid;
    v_queued uuid;
BEGIN
    PERFORM app.require_telegram_right(p_actor, 'telegram.operate', p_property);
    SELECT * INTO v_question FROM app.tenant_helper_messages AS question
    WHERE question.id = p_question AND question.property_id = p_property
      AND question.kind = 'QUESTION';
    IF NOT FOUND THEN
        RAISE EXCEPTION 'The question was not found' USING ERRCODE = 'P0002';
    END IF;
    IF (app.tenant_active_link(p_property, v_question.telegram_user_id)).id
        IS DISTINCT FROM v_question.link_id THEN
        RETURN jsonb_build_object('result', 'NOT_LINKED');
    END IF;
    -- Only what was sent to this person on Telegram: the Invoice when it was issued (not Void),
    -- or the Receipt.
    SELECT notice.outbox_id, notice.invoice_id INTO v_original_id, v_document
    FROM app.telegram_invoice_notices AS notice
    JOIN app.invoices AS invoice ON invoice.id = notice.invoice_id
    WHERE notice.property_id = p_property AND notice.kind = 'ISSUED'
      AND notice.telegram_user_id = v_question.telegram_user_id
      AND invoice.invoice_number = btrim(p_number) AND invoice.status <> 'VOID';
    IF v_original_id IS NULL THEN
        SELECT notice.outbox_id, notice.receipt_id INTO v_original_id, v_document
        FROM app.telegram_receipt_notices AS notice
        JOIN app.receipts AS receipt ON receipt.id = notice.receipt_id
        WHERE notice.property_id = p_property
          AND notice.telegram_user_id = v_question.telegram_user_id
          AND receipt.receipt_number = btrim(p_number);
    END IF;
    SELECT * INTO v_original FROM app.telegram_outbox AS outbox WHERE outbox.id = v_original_id;
    IF v_original.id IS NULL THEN
        RETURN jsonb_build_object('result', 'NOT_FOUND');
    END IF;
    SELECT once.o_id INTO v_queued
    FROM app.telegram_queue_once(p_property, v_original.bot_code, v_original.chat_id,
        v_original.text_code, v_question.language, v_original.details, NULL, NULL,
        'helper-copy:' || p_question || ':' || v_document, p_actor) AS once;
    INSERT INTO app.tenant_helper_copies (outbox_id, original_outbox_id, question_id)
    VALUES (v_queued, v_original.id, p_question)
    ON CONFLICT DO NOTHING;
    RETURN jsonb_build_object('result', 'QUEUED', 'document', btrim(p_number));
END $$;
COMMENT ON FUNCTION app.tenant_helper_send_copy(uuid, uuid, uuid, text) IS
    'Tenant helper (DL-272): sends again an Invoice or Receipt the person got on Telegram, once per question';

CREATE FUNCTION app.tenant_helper_pay(
    p_property uuid, p_actor uuid, p_user bigint, p_number text)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
    v_link app.tenant_telegram_links%ROWTYPE;
    v_invoice app.invoices%ROWTYPE;
    v_owed bigint;
BEGIN
    PERFORM app.require_telegram_right(p_actor, 'telegram.operate', p_property);
    v_link := app.tenant_active_link(p_property, p_user);
    IF v_link.id IS NULL THEN
        RETURN jsonb_build_object('result', 'NOT_LINKED');
    END IF;
    SELECT * INTO v_invoice FROM app.tenant_helper_link_invoices(p_property, v_link) AS invoice
    WHERE invoice.invoice_number = btrim(p_number) AND invoice.status IN ('UNPAID', 'PARTIALLY_PAID');
    v_owed := CASE WHEN v_invoice.id IS NULL THEN 0
        ELSE app.tenant_helper_invoice_owed(v_invoice.id) END;
    IF v_owed <= 0 THEN
        RETURN jsonb_build_object('result', 'NOT_OWED', 'invoice', btrim(p_number));
    END IF;
    RETURN jsonb_build_object('result', 'OK', 'invoice', v_invoice.invoice_number,
        'owed_usd_cents', v_owed,
        'qr', app.invoice_qr_picture_details(p_property) IS NOT NULL);
END $$;
COMMENT ON FUNCTION app.tenant_helper_pay(uuid, uuid, bigint, text) IS
    'Tenant helper (DL-272): Pay with ABA QR for one of the person''s unpaid Invoices: the amount, and whether a QR is saved';

-- 9. A copy of an Invoice message is sent as the same PDF: the Invoice is the original's.
CREATE OR REPLACE FUNCTION app.aba_invoice_for_outbox(p_property uuid, p_outbox uuid, p_actor uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
    v_outbox uuid := COALESCE((SELECT copy.original_outbox_id FROM app.tenant_helper_copies AS copy
                               WHERE copy.outbox_id = p_outbox), p_outbox);
    v_found jsonb := app.aba_invoice_for_outbox_main(p_property, v_outbox, p_actor);
BEGIN
    IF v_found IS NULL THEN
        RETURN NULL;
    END IF;
    RETURN v_found || jsonb_build_object('building', (
        SELECT app.unit_building_heading(lease.unit_id)
        FROM app.invoices AS invoice
        JOIN app.leases AS lease ON lease.id = invoice.lease_id
        WHERE invoice.id = (v_found ->> 'invoice_id')::uuid));
END $$;
"""


def upgrade() -> None:
    op.execute(SQL)
    for signature in APP_FUNCTIONS:
        op.execute(f"REVOKE ALL ON FUNCTION {signature} FROM PUBLIC")
        op.execute(f"GRANT EXECUTE ON FUNCTION {signature} TO prm_runtime")


def downgrade() -> None:
    raise RuntimeError("Tenant helper migration 20270831_458 is forward-only")
