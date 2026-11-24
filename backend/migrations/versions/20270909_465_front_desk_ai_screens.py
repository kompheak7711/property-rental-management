# ruff: noqa: E501
"""Front desk AI step 6: the two rights, the Contact office and Visit request marks (DL-280).

Owner (Front desk AI thread, phases 1 to 5 agreed 24 Nov 2026):
- Settings, Front desk AI tab (the AI on or off, the limits, the shared office days and the
  photos of each Unit type): the Owner only (right `front_desk_ai.manage`).
- Administration, Front desk AI history: the Owner and the Manager (right
  `front_desk_ai.history`).
- Contact office shows a message the AI passed on marked "From Front desk AI" with the reason, a
  short summary, the customer's words in English and Khmer and the AI's draft reply; the front
  desk edits and sends the draft, or discards it. Not answered within 2 working hours: late.
- Visit requests shows an inquiry the AI filled marked "Filled by Front desk AI", with the
  short-stay dates, guests, price shown and the call note in English and Khmer.

1. Two bundle rights under Administration in Users and access. The Owner role of every Property
   gets both; the Manager role gets `front_desk_ai.history`; a new Property's Manager role
   leaves `front_desk_ai.manage` out.
2. `app.front_desk_ai_draft_discards` and `app.front_desk_ai_discard_draft(property, actor,
   message, reason)` (right `telegram.contact`): the draft is no longer shown; who and when are
   kept. Sending uses the Contact office answer as before.
3. `app.telegram_contact_page` now also gives the "From Front desk AI" mark of a message.
4. `app.visit_request_card` now also gives the "Filled by Front desk AI" mark of an inquiry.

Technical shape by Claude under the owner's 2026-10-23 22:30 rule. Additive, forward-only.
"""

from collections.abc import Sequence

from alembic import op
from sqlalchemy import text

revision: str = "20270909_465"
down_revision: str | None = "20270908_464"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

PROVENANCE = "front-desk-ai-step-6"
MANAGE = "front_desk_ai.manage"
HISTORY = "front_desk_ai.history"
CAPABILITIES = (
    (MANAGE, "See and change the Front desk AI settings, office days and photos"),
    (HISTORY, "Read the Front desk AI history"),
)
PERMISSIONS = (
    ("FRONT_DESK_AI", "Front desk AI (settings)", "AI ផ្នែកទទួលភ្ញៀវ (ការកំណត់)", MANAGE),
    ("FRONT_DESK_AI_HISTORY", "Front desk AI history", "ប្រវត្តិ AI ផ្នែកទទួលភ្ញៀវ", HISTORY),
)
REASON = "Owner 2026-11-24: Front desk AI settings for the Owner, its history for the Owner and Manager (DL-280)"
SEED = "app.seed_default_role_bundles(uuid)"
MANAGER_BEFORE = "'ai_manager.manage', 'tenant_helper.manage']::text[]"
MANAGER_AFTER = "'ai_manager.manage', 'tenant_helper.manage', 'front_desk_ai.manage']::text[]"
CONTACT_PAGE = "app.telegram_contact_page(uuid,uuid)"
CONTACT_FIELD_BEFORE = "'message', message.message, 'received_at', message.received_at,"
CONTACT_FIELD_AFTER = (
    "'message', message.message, 'received_at', message.received_at,\n"
    "                'front_desk', CASE WHEN desk.contact_message_id IS NULL THEN NULL ELSE\n"
    "                    jsonb_build_object('reason', desk.reason, 'summary', desk.summary,\n"
    "                        'message_en', desk.message_en, 'message_km', desk.message_km,\n"
    "                        'draft', CASE WHEN discard.contact_message_id IS NULL THEN desk.draft END,\n"
    "                        'draft_discarded', discard.contact_message_id IS NOT NULL,\n"
    "                        'late', answer.message_id IS NULL AND app.visit_working_minutes(\n"
    "                            message.received_at, clock_timestamp(),\n"
    "                            (SELECT property.timezone_name FROM app.properties AS property\n"
    "                             WHERE property.id = message.property_id)) > 120) END,"
)
CONTACT_JOIN_BEFORE = (
    "LEFT JOIN app.telegram_contact_answers AS answer ON answer.message_id = message.id"
)
CONTACT_JOIN_AFTER = (
    "LEFT JOIN app.telegram_contact_answers AS answer ON answer.message_id = message.id\n"
    "            LEFT JOIN app.front_desk_ai_handovers AS desk\n"
    "              ON desk.contact_message_id = message.id\n"
    "            LEFT JOIN app.front_desk_ai_draft_discards AS discard\n"
    "              ON discard.contact_message_id = message.id"
)
CARD = "app.visit_request_card(app.visit_requests,uuid)"
CARD_BEFORE = "'removed', p_request.removed_at IS NOT NULL,"
CARD_AFTER = (
    "'removed', p_request.removed_at IS NOT NULL,\n"
    "            'front_desk', (SELECT jsonb_build_object('kind', mark.kind,\n"
    "                    'check_in_on', mark.check_in_on, 'check_out_on', mark.check_out_on,\n"
    "                    'guest_count', mark.guest_count,\n"
    "                    'price_shown_usd_cents', mark.price_shown_usd_cents,\n"
    "                    'call_note_en', mark.call_note_en, 'call_note_km', mark.call_note_km)\n"
    "                FROM app.front_desk_ai_requests AS mark\n"
    "                WHERE mark.visit_request_id = p_request.id),"
)
APP_FUNCTIONS = ("app.front_desk_ai_discard_draft(uuid,uuid,uuid,text)",)

SQL = r"""
CREATE TABLE app.front_desk_ai_draft_discards (
    contact_message_id uuid PRIMARY KEY
        REFERENCES app.front_desk_ai_handovers(contact_message_id) ON DELETE CASCADE,
    reason text NOT NULL CHECK (char_length(btrim(reason)) BETWEEN 1 AND 500),
    discarded_at timestamptz NOT NULL DEFAULT statement_timestamp() CHECK (isfinite(discarded_at)),
    discarded_by uuid NOT NULL REFERENCES app.actor_identities(actor_id) ON DELETE RESTRICT
);
COMMENT ON TABLE app.front_desk_ai_draft_discards IS
    'Front desk AI (DL-280): a draft reply the front desk discarded, with who and when; never changed';
CREATE TRIGGER front_desk_ai_draft_discards_keep BEFORE UPDATE ON app.front_desk_ai_draft_discards
    FOR EACH ROW EXECUTE FUNCTION app.reject_front_desk_ai_request_change();
CREATE TRIGGER front_desk_ai_draft_discards_reject_truncate BEFORE TRUNCATE ON app.front_desk_ai_draft_discards
    FOR EACH STATEMENT EXECUTE FUNCTION app.reject_front_desk_ai_request_change();
REVOKE ALL ON TABLE app.front_desk_ai_draft_discards FROM PUBLIC, prm_runtime, prm_bootstrap;
GRANT SELECT ON TABLE app.front_desk_ai_draft_discards TO prm_runtime;

CREATE FUNCTION app.front_desk_ai_discard_draft(p_property uuid, p_actor uuid, p_message uuid,
    p_reason text)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
    v_reason text := btrim(coalesce(p_reason, ''));
    v_draft text;
BEGIN
    PERFORM app.require_telegram_right(p_actor, 'telegram.contact', p_property);
    IF char_length(v_reason) NOT BETWEEN 1 AND 500 THEN
        RAISE EXCEPTION 'A reason is required' USING ERRCODE = '22023';
    END IF;
    SELECT desk.draft INTO v_draft FROM app.front_desk_ai_handovers AS desk
    JOIN app.telegram_contact_messages AS message ON message.id = desk.contact_message_id
    WHERE desk.contact_message_id = p_message AND message.property_id = p_property
    FOR UPDATE OF desk;
    IF NOT FOUND OR v_draft IS NULL THEN
        RAISE EXCEPTION 'The draft was not found' USING ERRCODE = 'P0002';
    END IF;
    INSERT INTO app.front_desk_ai_draft_discards (contact_message_id, reason, discarded_by)
    VALUES (p_message, v_reason, p_actor)
    ON CONFLICT (contact_message_id) DO NOTHING;
    INSERT INTO app.audit_events(id, occurred_at, business_date, actor_id, action, entity_type,
        entity_id, reason, authorization_reference, property_id, previous_state, resulting_state,
        correlation_id, source, outcome, authorization_evidence)
    SELECT gen_random_uuid(), statement_timestamp(),
        timezone(property.timezone_name, statement_timestamp())::date, p_actor,
        'front_desk_ai.draft.discarded', 'telegram_contact_message', p_message, v_reason,
        'telegram.contact', p_property, NULL, jsonb_build_object('draft_discarded', true),
        gen_random_uuid(), 'API', 'SUCCEEDED', jsonb_build_object('capability', 'telegram.contact')
    FROM app.properties AS property WHERE property.id = p_property;
    RETURN jsonb_build_object('result', 'DISCARDED', 'id', p_message);
END $$;
COMMENT ON FUNCTION app.front_desk_ai_discard_draft(uuid, uuid, uuid, text) IS
    'Front desk AI (DL-280): the front desk discards the AI''s draft reply on a Contact office message; audited';
"""


def _text(value: str) -> str:
    return "'" + value.replace("'", "''") + "'"


def _array(names: Sequence[str]) -> str:
    return "ARRAY[" + ", ".join(_text(name) for name in names) + "]::text[]"


def _patch(signature: str, changes: Sequence[tuple[str, str]]) -> None:
    definition = str(
        op.get_bind()
        .execute(
            text("SELECT pg_catalog.pg_get_functiondef(CAST(:signature AS regprocedure))"),
            {"signature": signature},
        )
        .scalar_one()
    )
    for before, after in changes:
        if definition.count(before) != 1:
            raise RuntimeError(f"{signature} does not have the expected text")
        definition = definition.replace(before, after)
    op.execute(text(definition))


def upgrade() -> None:
    for name, description in CAPABILITIES:
        op.execute(
            "INSERT INTO app.capabilities (capability_id, family, description, grant_path, "
            f"provenance) VALUES ({_text(name)}, 'front_desk_ai', {_text(description)}, "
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
    # New Properties: the Owner role takes every catalog right; the Manager role leaves the
    # settings right out and takes the history right.
    _patch(SEED, ((MANAGER_BEFORE, MANAGER_AFTER),))
    owner = _array((MANAGE, HISTORY))
    manager = _array((HISTORY,))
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
                    CASE bundle.role_bundle_id
                        WHEN seeded.owner_bundle_id THEN {owner}
                        ELSE {manager}
                    END AS added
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
    op.execute(SQL)
    for signature in APP_FUNCTIONS:
        op.execute(f"REVOKE ALL ON FUNCTION {signature} FROM PUBLIC")
        op.execute(f"GRANT EXECUTE ON FUNCTION {signature} TO prm_runtime")
    _patch(
        CONTACT_PAGE,
        ((CONTACT_FIELD_BEFORE, CONTACT_FIELD_AFTER), (CONTACT_JOIN_BEFORE, CONTACT_JOIN_AFTER)),
    )
    _patch(CARD, ((CARD_BEFORE, CARD_AFTER),))


def downgrade() -> None:
    raise RuntimeError("Front desk AI migration 20270909_465 is forward-only")
