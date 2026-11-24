# ruff: noqa: E501
"""Accountant AI step 1: settings, the two rights and the expense warning rules (DL-281).

Owner (Accountant AI thread, phases 1 to 5 agreed 24 Nov 2026): the Accountant AI reads bill
photos into the Expense forms, checks the books every night and writes a short month note. It
never sends, approves, pays, posts, closes or changes an account or a rule.

1. `app.accountant_ai_settings` (one row per Property, made at the first save): on or off and
   the monthly AI cost limit ($20.00). Money in USD cents.
2. `app.accountant_ai_settings(property)` / `app.set_accountant_ai_settings(...)`: read with
   defaults (off), save with the expected version and a reason; audited
   `accountant_ai.settings.updated`.
3. Two bundle rights. `accountant_ai.manage` ("Accountant AI (settings and history)", under
   Administration) and `accountant_ai.books_check` ("Books check", under Ledger). The Owner role
   of every Property gets both; the Manager role gets neither, and a new Property's Manager
   role leaves both out. The Owner may give "Books check" to a hired accountant's role.
4. Three Business rules under Ledger (owner 24 Nov: "all recommended"):
   - `EXPENSE_REPEAT_DAYS` 3: a bill from the same supplier for the same amount within this many
     days is a repeated bill (the same bill number is one at any time).
   - `EXPENSE_UNUSUAL_PCT` 20000 (200%) and `EXPENSE_UNUSUAL_MIN` 2000 ($20.00): an expense is
     unusual when it is more than this percent of the usual amount for its supplier or account
     AND at least this much more. The Books check (step 4) uses them.

The rights are checked by the app for the settings, like the other AI staff. Technical shape by
Claude under the owner's 2026-10-23 22:30 rule. Additive, forward-only.
"""

from collections.abc import Sequence

from alembic import op
from sqlalchemy import text

revision: str = "20270910_467"
down_revision: str | None = "20270909_465"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

PROVENANCE = "accountant-ai-step-1"
MANAGE = "accountant_ai.manage"
BOOKS_CHECK = "accountant_ai.books_check"
CAPABILITIES = (
    (MANAGE, "See and change the Accountant AI settings and read its history"),
    (BOOKS_CHECK, "See the Books check and mark a line as checked"),
)
PERMISSIONS = (
    (
        "ACCOUNTANT_AI",
        "ADMIN",
        "Accountant AI (settings and history)",
        "AI គណនេយ្យករ (ការកំណត់ និងប្រវត្តិ)",
        MANAGE,
    ),
    (
        "GL_BOOKS_CHECK",
        "LEDGER",
        "Books check",
        "ការពិនិត្យសៀវភៅបញ្ជី",
        BOOKS_CHECK,
    ),
)
REASON = "Owner 2026-11-24: Accountant AI settings and Books check for the Owner (DL-281)"
SEED = "app.seed_default_role_bundles(uuid)"
MANAGER_BEFORE = "'tenant_helper.manage', 'front_desk_ai.manage']::text[]"
MANAGER_AFTER = (
    "'tenant_helper.manage', 'front_desk_ai.manage', 'accountant_ai.manage', "
    "'accountant_ai.books_check']::text[]"
)
RANGE = "app.business_rules_program_range()"
RANGE_BEFORE = "OR (v_code = 'SS_CALENDAR_SYNC_MINUTES' AND NEW.value NOT BETWEEN 5 AND 1440)"
RULE_REASON = "Owner 2026-11-24 (Accountant AI, DL-281): repeated bill and unusual expense warnings"
# code, unit, value, lowest, highest, English, Khmer
RULES = (
    (
        "EXPENSE_REPEAT_DAYS",
        "DAYS",
        3,
        0,
        30,
        "Repeated bill warning: same supplier and amount within (days)",
        "ការព្រមានវិក្កយបត្រដដែល៖ អ្នកផ្គត់ផ្គង់ និងចំនួនដូចគ្នាក្នុងរយៈពេល (ថ្ងៃ)",
    ),
    (
        "EXPENSE_UNUSUAL_PCT",
        "PERCENT",
        20000,
        10100,
        100000,
        "Unusual expense warning: more than this percent of the usual",
        "ការព្រមានចំណាយខុសធម្មតា៖ លើសពីភាគរយនេះនៃចំនួនធម្មតា",
    ),
    (
        "EXPENSE_UNUSUAL_MIN",
        "USD_CENTS",
        2000,
        0,
        100000000,
        "Unusual expense warning: smallest amount above the usual",
        "ការព្រមានចំណាយខុសធម្មតា៖ ចំនួនតិចបំផុតលើសពីធម្មតា",
    ),
)
APP_FUNCTIONS = (
    "app.accountant_ai_settings(uuid)",
    "app.set_accountant_ai_settings(uuid,uuid,integer,boolean,bigint,text)",
)

SQL = r"""
CREATE TABLE app.accountant_ai_settings (
    property_id uuid PRIMARY KEY REFERENCES app.properties(id) ON DELETE RESTRICT,
    enabled boolean NOT NULL DEFAULT false,
    monthly_limit_usd_cents bigint NOT NULL DEFAULT 2000
        CHECK (monthly_limit_usd_cents BETWEEN 0 AND 100000),
    version integer NOT NULL DEFAULT 1 CHECK (version > 0),
    updated_by uuid NOT NULL REFERENCES app.user_accounts(actor_id) ON DELETE RESTRICT,
    updated_at timestamptz NOT NULL DEFAULT statement_timestamp() CHECK (isfinite(updated_at))
);
COMMENT ON TABLE app.accountant_ai_settings IS
    'Accountant AI (DL-281): on or off and the monthly AI cost limit; changed only by app.set_accountant_ai_settings';
REVOKE ALL ON TABLE app.accountant_ai_settings FROM PUBLIC, prm_runtime, prm_bootstrap;
GRANT SELECT ON TABLE app.accountant_ai_settings TO prm_runtime;

CREATE FUNCTION app.accountant_ai_settings(p_property_id uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
    SELECT jsonb_build_object(
        'property_id', property.id,
        'enabled', coalesce(saved.enabled, false),
        'monthly_limit_usd_cents', coalesce(saved.monthly_limit_usd_cents, 2000),
        'version', coalesce(saved.version, 0),
        'updated_by', saved.updated_by,
        'updated_at', saved.updated_at)
    FROM app.properties AS property
    LEFT JOIN app.accountant_ai_settings AS saved ON saved.property_id = property.id
    WHERE property.id = p_property_id
$$;
COMMENT ON FUNCTION app.accountant_ai_settings(uuid) IS
    'Accountant AI (DL-281): the settings of a Property, with the defaults (off, $20.00) before the first save';

CREATE FUNCTION app.set_accountant_ai_settings(
    p_property_id uuid, p_actor_id uuid, p_expected_version integer, p_enabled boolean,
    p_monthly_limit_usd_cents bigint, p_reason text)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
    v_timezone text;
    v_before jsonb;
    v_after jsonb;
    v_saved app.accountant_ai_settings%ROWTYPE;
    v_reason text := btrim(coalesce(p_reason, ''));
BEGIN
    IF p_property_id IS NULL OR p_actor_id IS NULL OR p_expected_version IS NULL
        OR p_enabled IS NULL OR p_monthly_limit_usd_cents IS NULL
        OR char_length(v_reason) NOT BETWEEN 1 AND 500
    THEN
        RAISE EXCEPTION 'Accountant AI settings are invalid' USING ERRCODE = '22023';
    END IF;
    SELECT property.timezone_name INTO v_timezone FROM app.properties AS property
    WHERE property.id = p_property_id;
    IF NOT FOUND THEN RAISE EXCEPTION 'Property was not found' USING ERRCODE = 'P0002'; END IF;
    PERFORM 1 FROM app.properties WHERE id = p_property_id FOR UPDATE;
    SELECT * INTO v_saved FROM app.accountant_ai_settings WHERE property_id = p_property_id
    FOR UPDATE;
    IF coalesce(v_saved.version, 0) <> p_expected_version THEN
        RAISE EXCEPTION 'Accountant AI settings were changed by someone else'
            USING ERRCODE = '40001', HINT = 'VERSION_CHANGED';
    END IF;
    v_before := app.accountant_ai_settings(p_property_id);
    BEGIN
        INSERT INTO app.accountant_ai_settings AS saved (property_id, enabled,
            monthly_limit_usd_cents, version, updated_by, updated_at)
        VALUES (p_property_id, p_enabled, p_monthly_limit_usd_cents, 1, p_actor_id,
            statement_timestamp())
        ON CONFLICT (property_id) DO UPDATE SET enabled = excluded.enabled,
            monthly_limit_usd_cents = excluded.monthly_limit_usd_cents,
            version = saved.version + 1, updated_by = excluded.updated_by,
            updated_at = excluded.updated_at;
    EXCEPTION WHEN check_violation THEN
        RAISE EXCEPTION 'Accountant AI settings are out of range' USING ERRCODE = '22023',
            HINT = 'OUT_OF_RANGE';
    END;
    v_after := app.accountant_ai_settings(p_property_id);
    INSERT INTO app.audit_events(id, occurred_at, business_date, actor_id, action, entity_type,
        entity_id, reason, authorization_reference, property_id, previous_state, resulting_state,
        correlation_id, source, outcome, authorization_evidence)
    VALUES (gen_random_uuid(), statement_timestamp(),
        timezone(v_timezone, statement_timestamp())::date, p_actor_id,
        'accountant_ai.settings.updated', 'accountant_ai_settings', p_property_id, v_reason,
        'accountant_ai.manage', p_property_id, v_before - 'updated_by' - 'updated_at',
        v_after - 'updated_by' - 'updated_at', gen_random_uuid(), 'API', 'SUCCEEDED',
        jsonb_build_object('capability', 'accountant_ai.manage'));
    RETURN v_after;
END $$;
COMMENT ON FUNCTION app.set_accountant_ai_settings(uuid, uuid, integer, boolean, bigint, text) IS
    'Accountant AI (DL-281): saves on or off and the monthly limit with the expected version and a reason; audited';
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
            f"provenance) VALUES ({_text(name)}, 'accountant_ai', {_text(description)}, "
            f"'bundle', '{PROVENANCE}')"
        )
    for code, group, name_en, name_kh, name in PERMISSIONS:
        op.execute(
            "INSERT INTO app.permissions (permission_code, group_code, sort_order, name_en, "
            f"name_kh, provenance) VALUES ({_text(code)}, {_text(group)}, "
            "(SELECT max(sort_order) FROM app.permissions) + 1, "
            f"{_text(name_en)}, {_text(name_kh)}, '{PROVENANCE}')"
        )
        op.execute(
            "INSERT INTO app.permission_capabilities (permission_code, capability_id, provenance) "
            f"VALUES ({_text(code)}, {_text(name)}, '{PROVENANCE}')"
        )
    # New Properties: the Owner role takes every catalog right; the Manager role leaves both out.
    _patch(SEED, ((MANAGER_BEFORE, MANAGER_AFTER),))
    owner = _array((MANAGE, BOOKS_CHECK))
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
                SELECT seeded.property_id, bundle.role_bundle_id, bundle.version
                FROM app.default_role_bundles AS seeded
                JOIN app.role_bundles AS bundle ON bundle.role_bundle_id = seeded.owner_bundle_id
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
                FROM pg_catalog.unnest({owner}) AS added;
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
                            'capabilities_added', pg_catalog.to_jsonb({owner})),
                        pg_catalog.gen_random_uuid(), 'ADMINISTRATIVE', 'SUCCEEDED'
                    );
                END IF;
            END LOOP;
        END $$;
        """
    )
    ranges = "".join(
        f"\n                OR (v_code = {_text(code)} AND NEW.value NOT BETWEEN {low} AND {high})"
        for code, _unit, _value, low, high, _en, _kh in RULES
    )
    _patch(RANGE, ((RANGE_BEFORE, RANGE_BEFORE + ranges),))
    for code, unit, value, _low, _high, en, kh in RULES:
        op.execute(
            f"""
            WITH named AS (
                INSERT INTO app.business_rule_names (code, name_en, name_kh, value_unit, area,
                    used_by_app)
                VALUES ({_text(code)}, {_text(en)}, {_text(kh)}, {_text(unit)}, 'LEDGER', true)
                RETURNING id
            )
            INSERT INTO app.business_rules (rule_name_id, value, effective_from, reason, created_by)
            SELECT named.id, {value}, DATE '2026-01-01', {_text(RULE_REASON)},
                (SELECT classification.actor_id FROM app.user_account_classes AS classification
                 WHERE classification.account_class = 'owner')
            FROM named
            """
        )
    op.execute(SQL)
    for signature in APP_FUNCTIONS:
        op.execute(f"REVOKE ALL ON FUNCTION {signature} FROM PUBLIC")
        op.execute(f"GRANT EXECUTE ON FUNCTION {signature} TO prm_runtime")


def downgrade() -> None:
    raise RuntimeError("Accountant AI migration 20270910_467 is forward-only")
