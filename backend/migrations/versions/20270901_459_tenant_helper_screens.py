# ruff: noqa: E501
"""Tenant helper step 6: the two rights, the history marks and the Contact office mark (DL-274).

Owner (AI staff thread, phases 1 to 5 agreed 24 Nov 2026):
- Settings, Tenant helper tab: the Owner only (right `tenant_helper.manage`).
- Administration, Tenant helper history: the Owner and the Manager (right
  `tenant_helper.history`). Every AI chat, newest first, with the marks "Problem report filled"
  (and whether the tenant tapped Send) and "Passed to office" (with the reason). A filter by Unit.
- The Contact office inbox shows a message the AI passed on marked "From Tenant helper", with the
  reason and a one-line summary.

1. Two bundle rights, shown under Administration in Users and access. The Owner role of every
   Property gets both; the Manager role gets `tenant_helper.history`; a new Property's Manager
   role leaves `tenant_helper.manage` out.
2. `app.tenant_helper_history` now also gives the filled report of a question and the summary of
   a hand-over (keys added; nothing removed).
3. `app.tenant_helper_history_units(property)`: the Units that have Tenant helper chats.
4. `app.telegram_contact_page` now also gives the "From Tenant helper" mark of a message.

Technical shape by Claude under the owner's 2026-10-23 22:30 rule. Additive, forward-only.
"""

from collections.abc import Sequence

from alembic import op
from sqlalchemy import text

revision: str = "20270901_459"
down_revision: str | None = "20270831_458"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

PROVENANCE = "tenant-helper-step-6"
MANAGE = "tenant_helper.manage"
HISTORY = "tenant_helper.history"
CAPABILITIES = (
    (MANAGE, "See and change the Tenant helper settings"),
    (HISTORY, "Read the Tenant helper history"),
)
PERMISSIONS = (
    ("TENANT_HELPER", "Tenant helper (settings)", "ជំនួយការ AI អ្នកជួល (ការកំណត់)", MANAGE),
    ("TENANT_HELPER_HISTORY", "Tenant helper history", "ប្រវត្តិជំនួយការ AI អ្នកជួល", HISTORY),
)
REASON = "Owner 2026-11-24: Tenant helper settings for the Owner, its history for the Owner and Manager (DL-274)"
SEED = "app.seed_default_role_bundles(uuid)"
MANAGER_BEFORE = "'hr.payroll.pay', 'ai_manager.manage']::text[]"
MANAGER_AFTER = "'hr.payroll.pay', 'ai_manager.manage', 'tenant_helper.manage']::text[]"
CONTACT_PAGE = "app.telegram_contact_page(uuid,uuid)"
CONTACT_FIELD_BEFORE = "'message', message.message, 'received_at', message.received_at,"
CONTACT_FIELD_AFTER = (
    "'message', message.message, 'received_at', message.received_at,\n"
    "                'helper', CASE WHEN helper.contact_message_id IS NULL THEN NULL ELSE\n"
    "                    jsonb_build_object('reason', helper.reason, 'summary', helper.summary) END,"
)
CONTACT_JOIN_BEFORE = (
    "LEFT JOIN app.telegram_contact_answers AS answer ON answer.message_id = message.id"
)
CONTACT_JOIN_AFTER = (
    "LEFT JOIN app.telegram_contact_answers AS answer ON answer.message_id = message.id\n"
    "            LEFT JOIN app.tenant_helper_handovers AS helper\n"
    "              ON helper.contact_message_id = message.id"
)
APP_FUNCTIONS = ("app.tenant_helper_history_units(uuid)",)

SQL = r"""
CREATE OR REPLACE FUNCTION app.tenant_helper_history(
    p_property_id uuid, p_unit_id uuid, p_limit integer, p_before timestamptz)
RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
    SELECT coalesce(jsonb_agg(jsonb_build_object(
            'id', page.id, 'occurred_at', page.occurred_at, 'kind', page.kind,
            'reply_to', page.reply_to, 'unit_id', page.unit_id, 'unit_number', page.unit_number,
            'tenant_name', page.legal_name, 'language', page.language, 'body', page.body,
            'reason', page.reason, 'tools_used', to_jsonb(page.tools_used),
            'input_tokens', page.input_tokens, 'output_tokens', page.output_tokens,
            'cost_micro_usd', page.cost_micro_usd, 'model', page.model,
            'summary', page.summary, 'report', page.report)
        ORDER BY page.occurred_at DESC, page.id DESC), '[]'::jsonb)
    FROM (
        SELECT message.*, link.unit_id, unit.unit_number, customer.legal_name,
            handover.summary,
            CASE WHEN draft.question_id IS NULL THEN NULL ELSE jsonb_build_object(
                'kind', draft.kind, 'type_name_en', kind.name_en, 'type_name_kh', kind.name_kh,
                'urgent', draft.urgent, 'description', draft.description,
                'filled_at', draft.created_at,
                'sent', sent.question_id IS NOT NULL,
                'report_number', report.report_number,
                -- Not sent within 30 minutes: the filled report is not used.
                'expired', sent.question_id IS NULL
                    AND draft.created_at <= statement_timestamp() - interval '30 minutes')
            END AS report
        FROM app.tenant_helper_messages AS message
        JOIN app.tenant_telegram_links AS link ON link.id = message.link_id
        JOIN app.units AS unit ON unit.id = link.unit_id
        JOIN app.customers AS customer ON customer.id = link.customer_id
        LEFT JOIN app.tenant_helper_handovers AS handover ON handover.helper_message_id = message.id
        LEFT JOIN app.tenant_helper_report_drafts AS draft ON draft.question_id = message.id
        LEFT JOIN app.problem_types AS kind ON kind.id = draft.problem_type_id
        LEFT JOIN app.tenant_helper_report_sends AS sent ON sent.question_id = draft.question_id
        LEFT JOIN app.problem_reports AS report ON report.id = sent.report_id
        WHERE message.property_id = p_property_id
          AND (p_unit_id IS NULL OR link.unit_id = p_unit_id)
          AND (p_before IS NULL OR message.occurred_at < p_before)
        ORDER BY message.occurred_at DESC, message.id DESC
        LIMIT least(greatest(coalesce(p_limit, 50), 1), 200)
    ) AS page
$$;
COMMENT ON FUNCTION app.tenant_helper_history(uuid, uuid, integer, timestamptz) IS
    'Tenant helper (DL-272, DL-274): the history page, newest first, with the filled report of a question and the summary of a hand-over';

CREATE FUNCTION app.tenant_helper_history_units(p_property_id uuid)
RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
    SELECT coalesce(jsonb_agg(jsonb_build_object('unit_id', found.id,
            'unit_number', found.unit_number) ORDER BY found.unit_number, found.id), '[]'::jsonb)
    FROM (
        SELECT DISTINCT unit.id, unit.unit_number
        FROM app.tenant_helper_messages AS message
        JOIN app.tenant_telegram_links AS link ON link.id = message.link_id
        JOIN app.units AS unit ON unit.id = link.unit_id
        WHERE message.property_id = p_property_id
    ) AS found
$$;
COMMENT ON FUNCTION app.tenant_helper_history_units(uuid) IS
    'Tenant helper (DL-274): the Units that have Tenant helper chats, for the history page filter';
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
            f"provenance) VALUES ({_text(name)}, 'tenant_helper', {_text(description)}, "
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


def downgrade() -> None:
    raise RuntimeError("Tenant helper migration 20270901_459 is forward-only")
