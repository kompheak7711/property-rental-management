"""The Tenant helper rights, the history marks and the Contact office mark (migration
20270901_459, DL-274).

Owner (AI staff thread, 24 Nov 2026, Flow 7): only the Owner changes the Tenant helper settings;
the Owner and the Manager read the Tenant helper history, with the marks "Problem report filled"
(sent or not) and "Passed to office" (with the reason). The Contact office inbox marks a message
the AI passed on "From Tenant helper", with the reason and a one-line summary.
"""

from __future__ import annotations

import uuid
from pathlib import Path
from typing import Any

import psycopg
import pytest
from alembic.config import Config
from alembic.script import ScriptDirectory

from test_default_role_bundles_migration import SEED_QUERY
from test_migrations import _run_alembic, _temporary_migration_database
from test_move_in_migration import migrated_database_url as migrated_database_url
from test_role_bundle_migration import add_account, the_property
from test_telegram_base_migration import TelegramDatabase, run
from test_telegram_base_migration import telegram_database as telegram_database
from test_telegram_tenant_problem_report_migration import ids, send_form
from test_tenant_helper_answer_migration import HAND_OVER, _ask
from test_tenant_helper_read_migration import TENANT
from test_tenant_helper_read_migration import people as people

REVISION = "20270901_459"
HISTORY = "SELECT app.tenant_helper_history(%s, %s, %s, %s)"
UNITS = "SELECT app.tenant_helper_history_units(%s)"
FILL = "SELECT app.tenant_helper_fill_report(%s, %s, %s, %s, %s, %s, %s)"
SENT = "SELECT app.tenant_helper_report_sent(%s, %s, %s, %s, %s)"
HELD = (
    "SELECT bundle.name, held.capability_id FROM app.role_bundles AS bundle "
    "JOIN app.role_bundle_capabilities AS held ON held.role_bundle_id = bundle.role_bundle_id "
    "AND held.version = bundle.version WHERE held.capability_id LIKE 'tenant_helper.%' "
    "ORDER BY bundle.name, held.capability_id"
)


def test_tenant_helper_screens_migration_follows_458_and_is_forward_only() -> None:
    scripts = ScriptDirectory.from_config(Config(str(Path(__file__).parents[1] / "alembic.ini")))
    migration = scripts.get_revision(REVISION)
    assert migration is not None and migration.down_revision == "20270831_458"
    assert scripts.get_heads() == ["20270913_470"]
    with pytest.raises(RuntimeError, match="forward-only"):
        migration.module.downgrade()


def test_the_two_rights_are_in_the_catalog_and_shown_under_administration(
    migrated_database_url: str,
) -> None:
    with psycopg.connect(migrated_database_url) as connection:
        assert connection.execute(
            "SELECT capability_id, family, grant_path, provenance FROM app.capabilities "
            "WHERE family = 'tenant_helper' ORDER BY capability_id"
        ).fetchall() == [
            ("tenant_helper.history", "tenant_helper", "bundle", "tenant-helper-step-6"),
            ("tenant_helper.manage", "tenant_helper", "bundle", "tenant-helper-step-6"),
        ]
        assert connection.execute(
            "SELECT permission.permission_code, permission.group_code, permission.name_en, "
            "map.capability_id FROM app.permissions AS permission "
            "JOIN app.permission_capabilities AS map "
            "ON map.permission_code = permission.permission_code "
            "WHERE permission.permission_code LIKE 'TENANT_HELPER%' "
            "ORDER BY permission.permission_code"
        ).fetchall() == [
            ("TENANT_HELPER", "ADMIN", "Tenant helper (settings)", "tenant_helper.manage"),
            (
                "TENANT_HELPER_HISTORY",
                "ADMIN",
                "Tenant helper history",
                "tenant_helper.history",
            ),
        ]


def test_the_owner_role_gets_both_rights_and_the_manager_role_the_history_only() -> None:
    with _temporary_migration_database("prm_helper_rights") as url:
        assert _run_alembic("upgrade", "20270831_458").returncode == 0
        with psycopg.connect(url) as connection:
            property_id = the_property(connection)
            add_account(connection, "owner")
            connection.execute(SEED_QUERY, (property_id,))
            connection.commit()
            assert connection.execute(HELD).fetchall() == []
        upgraded = _run_alembic("upgrade", REVISION)
        assert upgraded.returncode == 0, upgraded.stderr
        with psycopg.connect(url) as connection:
            assert connection.execute(HELD).fetchall() == [
                ("Manager", "tenant_helper.history"),
                ("Owner", "tenant_helper.history"),
                ("Owner", "tenant_helper.manage"),
            ]
            reasons = connection.execute(
                "SELECT DISTINCT reason FROM app.audit_events "
                "WHERE action = 'identity.role_bundle.updated' AND reason LIKE '%DL-274%'"
            ).fetchall()
            assert reasons == [
                (
                    "Owner 2026-11-24: Tenant helper settings for the Owner, its history for "
                    "the Owner and Manager (DL-274)",
                )
            ]
            # A Property set up later seeds its Manager role with the history only: see
            # test_default_role_bundles_migration (MANAGER_DEFAULT_BUNDLE_CAPABILITIES).


def test_the_history_shows_the_filled_report_and_the_hand_over_marks(
    telegram_database: TelegramDatabase, people: dict[str, Any]
) -> None:
    db = telegram_database
    question, _saved = _ask(db, TENANT, "The light in my bathroom is broken")
    run(
        db.runtime_url,
        FILL,
        db.property_id,
        db.owner,
        question,
        "UNIT",
        "ELECTRICITY",
        False,
        "Light",
    )
    form = {
        "kind": "UNIT",
        "problem_type_id": ids(db)["ELECTRICITY"],
        "description": "Light",
        "danger": False,
        "urgent": False,
        "may_enter": True,
        "best_time": "ANY",
    }
    report = send_form(db, TENANT, f"item-{uuid.uuid4().hex[:20]}", form)
    run(db.runtime_url, SENT, db.property_id, db.owner, question, TENANT, report["report_id"])
    waiting, _saved = _ask(db, TENANT, "The fan makes a noise")
    run(db.runtime_url, FILL, db.property_id, db.owner, waiting, "UNIT", "OTHER", False, "Fan")
    angry, _saved = _ask(db, TENANT, "I want my money back now")
    reply = uuid.uuid4()
    run(
        db.runtime_url,
        HAND_OVER,
        db.property_id,
        db.owner,
        reply,
        angry,
        "MONEY_DISPUTE",
        "Wants money back.",
        "I have passed your message to our office.",
        [],
        100,
        20,
        1000,
        "claude-opus-5-5",
    )
    unit = people["lease"]
    with psycopg.connect(db.owner_url) as connection:
        unit_row = connection.execute(
            "SELECT unit_id FROM app.leases WHERE id = %s", (unit,)
        ).fetchone()
    assert unit_row is not None
    items = run(db.runtime_url, HISTORY, db.property_id, unit_row[0], 50, None)
    by_id = {item["id"]: item for item in items}
    sent = by_id[str(question)]["report"]
    assert sent["sent"] is True and sent["expired"] is False
    assert sent["report_number"] and sent["kind"] == "UNIT" and sent["type_name_en"]
    assert by_id[str(waiting)]["report"]["sent"] is False
    assert by_id[str(waiting)]["report"]["report_number"] is None
    assert by_id[str(angry)]["report"] is None
    handoff = by_id[str(reply)]
    assert handoff["reason"] == "MONEY_DISPUTE" and handoff["summary"] == "Wants money back."
    assert by_id[str(question)]["summary"] is None
    units = run(db.runtime_url, UNITS, db.property_id)
    assert {"unit_id": str(unit_row[0]), "unit_number": "TH205"} in units
    # The Contact office inbox marks the message the AI passed on.
    page = run(db.runtime_url, "SELECT app.telegram_contact_page(%s, %s)", db.property_id, db.owner)
    marked = [item for item in page["waiting"] if item["message"] == "I want my money back now"]
    assert marked and marked[0]["helper"] == {
        "reason": "MONEY_DISPUTE",
        "summary": "Wants money back.",
    }
    assert all(
        item["helper"] is None
        for item in page["waiting"] + page["answered"]
        if item["message"] != "I want my money back now"
    )


def test_the_history_units_function_is_for_the_app_only(
    telegram_database: TelegramDatabase,
) -> None:
    with psycopg.connect(telegram_database.owner_url) as connection:
        row = connection.execute(
            "SELECT has_function_privilege('prm_runtime', p.oid, 'EXECUTE'), "
            "has_function_privilege('public', p.oid, 'EXECUTE') FROM pg_proc AS p "
            "JOIN pg_namespace AS n ON n.oid = p.pronamespace "
            "WHERE n.nspname = 'app' AND p.proname = 'tenant_helper_history_units'"
        ).fetchone()
    assert row == (True, False)
