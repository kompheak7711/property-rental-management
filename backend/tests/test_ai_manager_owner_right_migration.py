"""PostgreSQL tests for the Owner-only AI Manager right (migration 20270825_451, DL-263).

Owner (AI staff thread, 21 Nov 2026): only the Owner sees and changes the AI Manager settings
and reads its history.
"""

from __future__ import annotations

from pathlib import Path

import psycopg
from alembic.config import Config
from alembic.script import ScriptDirectory

from test_default_role_bundles_migration import SEED_QUERY
from test_migrations import _run_alembic, _temporary_migration_database
from test_parking_spaces_migration import migrated_database_url
from test_role_bundle_migration import add_account, the_property

__all__ = ["migrated_database_url"]

REVISION = "20270825_451"
HELD = (
    "SELECT bundle.name FROM app.role_bundles AS bundle "
    "JOIN app.role_bundle_capabilities AS held ON held.role_bundle_id = bundle.role_bundle_id "
    "AND held.version = bundle.version WHERE held.capability_id = 'ai_manager.manage' "
    "ORDER BY bundle.name"
)


def test_migration_is_the_single_head_and_forward_only() -> None:
    scripts = ScriptDirectory.from_config(Config(str(Path(__file__).parents[1] / "alembic.ini")))
    assert scripts.get_heads() == ["20270912_469"]  # AI Manager step 5 follows 451
    revision = scripts.get_revision(REVISION)
    assert revision is not None and revision.down_revision == "20270824_450"


def test_the_right_is_in_the_catalog_and_shown_under_administration(
    migrated_database_url: str,
) -> None:
    with psycopg.connect(migrated_database_url) as connection:
        assert connection.execute(
            "SELECT family, grant_path, provenance FROM app.capabilities "
            "WHERE capability_id = 'ai_manager.manage'"
        ).fetchone() == ("ai_manager", "bundle", "ai-manager-step-3")
        assert connection.execute(
            "SELECT permission.group_code, permission.name_en, map.capability_id "
            "FROM app.permissions AS permission JOIN app.permission_capabilities AS map "
            "ON map.permission_code = permission.permission_code "
            "WHERE permission.permission_code = 'AI_MANAGER'"
        ).fetchall() == [("ADMIN", "AI Manager (settings and history)", "ai_manager.manage")]


def test_existing_owner_role_gets_it_and_the_manager_and_staff_roles_do_not() -> None:
    with _temporary_migration_database("prm_ai_right") as url:
        assert _run_alembic("upgrade", "20270824_450").returncode == 0
        with psycopg.connect(url) as connection:
            property_id = the_property(connection)
            add_account(connection, "owner")
            connection.execute(SEED_QUERY, (property_id,))
            connection.commit()
            assert connection.execute(HELD).fetchall() == []
        upgraded = _run_alembic("upgrade", REVISION)
        assert upgraded.returncode == 0, upgraded.stderr
        with psycopg.connect(url) as connection:
            assert connection.execute(HELD).fetchall() == [("Owner",)]
            audit = connection.execute(
                "SELECT reason, resulting_state -> 'capabilities_added' FROM app.audit_events "
                "WHERE action = 'identity.role_bundle.updated' ORDER BY occurred_at DESC LIMIT 1"
            ).fetchone()
            assert audit == (
                "Owner 2026-11-21: the AI Manager is for the Owner only (DL-263)",
                ["ai_manager.manage"],
            )
            # A Property set up later seeds its Manager role without it: see
            # test_default_role_bundles_migration (MANAGER_DEFAULT_BUNDLE_CAPABILITIES).
