# ruff: noqa: E501
"""AI Manager step 3: the Owner-only right `ai_manager.manage` (DL-263).

Owner (AI staff thread, phases 1 to 4 agreed 21 Nov 2026): only the Owner sees and changes the
AI Manager settings card and reads "AI Manager history" (under Administration). The right is a
bundle right held by the Owner role only; the Manager and Staff roles do not get it, and a new
Property's Manager role leaves it out too. Shown in Users and access as "AI Manager (settings
and history)".

Technical shape by Claude under the owner's 2026-10-23 22:30 rule. Additive, forward-only.
"""

from collections.abc import Sequence

from alembic import op
from sqlalchemy import text

revision: str = "20270825_451"
down_revision: str | None = "20270824_450"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

PROVENANCE = "ai-manager-step-3"
CAPABILITY = "ai_manager.manage"
DESCRIPTION = "See and change the AI Manager settings and read its history"
PERMISSION = ("AI_MANAGER", "AI Manager (settings and history)", "អ្នកគ្រប់គ្រង AI (ការកំណត់ និងប្រវត្តិ)")
REASON = "Owner 2026-11-21: the AI Manager is for the Owner only (DL-263)"
SEED = "app.seed_default_role_bundles(uuid)"
MANAGER_BEFORE = "'hr.payroll.pay']::text[]"
MANAGER_AFTER = "'hr.payroll.pay', 'ai_manager.manage']::text[]"


def _text(value: str) -> str:
    return "'" + value.replace("'", "''") + "'"


def _patch_seed() -> None:
    definition = str(
        op.get_bind()
        .execute(
            text("SELECT pg_catalog.pg_get_functiondef(CAST(:signature AS regprocedure))"),
            {"signature": SEED},
        )
        .scalar_one()
    )
    if definition.count(MANAGER_BEFORE) != 1:
        raise RuntimeError(f"{SEED} does not have the expected text")
    op.execute(text(definition.replace(MANAGER_BEFORE, MANAGER_AFTER)))


def upgrade() -> None:
    code, name_en, name_kh = PERMISSION
    op.execute(
        "INSERT INTO app.capabilities (capability_id, family, description, grant_path, provenance) "
        f"VALUES ({_text(CAPABILITY)}, 'ai_manager', {_text(DESCRIPTION)}, 'bundle', '{PROVENANCE}')"
    )
    op.execute(
        "INSERT INTO app.permissions (permission_code, group_code, sort_order, name_en, name_kh, "
        f"provenance) SELECT {_text(code)}, 'ADMIN', max(permission.sort_order) + 1, "
        f"{_text(name_en)}, {_text(name_kh)}, '{PROVENANCE}' FROM app.permissions AS permission"
    )
    op.execute(
        "INSERT INTO app.permission_capabilities (permission_code, capability_id, provenance) "
        f"VALUES ({_text(code)}, {_text(CAPABILITY)}, '{PROVENANCE}')"
    )
    # New Properties: the Owner role takes every catalog right; the Manager role leaves this out.
    _patch_seed()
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
                SELECT v_default.role_bundle_id, v_default.version + 1, {_text(CAPABILITY)};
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
                            'capabilities_added', pg_catalog.jsonb_build_array({_text(CAPABILITY)})),
                        pg_catalog.gen_random_uuid(), 'ADMINISTRATIVE', 'SUCCEEDED'
                    );
                END IF;
            END LOOP;
        END $$;
        """
    )


def downgrade() -> None:
    raise RuntimeError("AI Manager migration 20270825_451 is forward-only")
