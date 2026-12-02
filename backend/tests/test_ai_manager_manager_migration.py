"""PostgreSQL tests for AI Manager upgrade step 1: the Manager joins the AI Manager bot
(migration 20270916_473, DL-288).

Owner (AI staff thread, AI Manager upgrade phases 1 to 5 agreed 28 and 29 Nov 2026): the Manager
uses the AI Manager bot too, with the Manager's own rights. The Owner picks the Manager's app
user and Telegram account; the Manager picks Khmer or English. The AI cost limit is $30.00.
"""

from __future__ import annotations

from datetime import time
from pathlib import Path
from typing import Any, cast
from uuid import UUID, uuid4

import psycopg
from alembic.config import Config
from alembic.script import ScriptDirectory

from test_default_role_bundles_migration import SEED_QUERY
from test_migrations import _run_alembic, _temporary_migration_database
from test_parking_spaces_migration import Db, connection, migrated_database_url, refusal, setup
from test_role_bundle_migration import add_account, add_bundle, assign, the_property

__all__ = ["connection", "migrated_database_url"]

REVISION = "20270916_473"
SETTINGS = "SELECT app.ai_manager_settings(%s)"
SAVE_SETTINGS = "SELECT app.set_ai_manager_settings(%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s)"
SET_MANAGER = "SELECT app.set_ai_manager_manager(%s, %s, %s, %s, %s, %s)"
SET_REVIEW = "SELECT app.set_ai_manager_review(%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s)"
LANGUAGE = "SELECT app.record_ai_manager_language(%s, %s, %s)"
RECORD = "SELECT app.record_ai_manager_chat_message(%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s)"
OWNER_ACCOUNT = 123456789
MANAGER_ACCOUNT = 515151
HELD = (
    "SELECT bundle.name, array_agg(held.capability_id ORDER BY held.capability_id) "
    "FROM app.role_bundles AS bundle "
    "JOIN app.role_bundle_capabilities AS held ON held.role_bundle_id = bundle.role_bundle_id "
    "AND held.version = bundle.version "
    "WHERE held.capability_id IN ('ai_office.view', 'staff_tasks.give') "
    "GROUP BY bundle.name ORDER BY bundle.name"
)


def _one(connection: Db, statement: str, values: tuple[object, ...]) -> Any:
    row = connection.execute(statement, values).fetchone()
    assert row is not None
    return row[0]


def _settings(connection: Db, prop: UUID) -> dict[str, Any]:
    return cast(dict[str, Any], _one(connection, SETTINGS, (prop,)))


def _turn_on(connection: Db, prop: UUID, actor: UUID) -> dict[str, Any]:
    version = int(_settings(connection, prop)["version"])
    values = (
        prop,
        actor,
        version,
        True,
        OWNER_ACCOUNT,
        time(7, 30),
        50000,
        time(22, 0),
        time(6, 0),
        3000,
        "Owner set up the AI Manager",
    )
    return cast(dict[str, Any], _one(connection, SAVE_SETTINGS, values))


def _a_manager(connection: Db, prop: UUID, *rights: str) -> UUID:
    """A Manager-class app user holding the given rights (AI office by default) at `prop`."""
    manager = add_account(connection, "manager")
    bundle = add_bundle(connection, prop, rights or ("ai_office.view",))
    assign(connection, manager, bundle, prop)
    return manager


def test_migration_is_the_single_head_and_forward_only() -> None:
    scripts = ScriptDirectory.from_config(Config(str(Path(__file__).parents[1] / "alembic.ini")))
    assert scripts.get_heads() == ["20271003_483"]  # step 2 (DL-289) follows 473
    revision = scripts.get_revision(REVISION)
    assert revision is not None and revision.down_revision == "20270915_472"
    source = Path(str(revision.path)).read_text(encoding="utf-8")
    assert "forward-only" in source and "DROP TABLE" not in source


def test_the_two_rights_are_shown_under_administration(connection: Db) -> None:
    assert connection.execute(
        "SELECT capability_id, family, grant_path FROM app.capabilities "
        "WHERE capability_id IN ('ai_office.view', 'staff_tasks.give') ORDER BY capability_id"
    ).fetchall() == [
        ("ai_office.view", "ai_office", "bundle"),
        ("staff_tasks.give", "staff_tasks", "bundle"),
    ]
    assert connection.execute(
        "SELECT permission.permission_code, permission.group_code, permission.name_en, "
        "map.capability_id FROM app.permissions AS permission "
        "JOIN app.permission_capabilities AS map "
        "ON map.permission_code = permission.permission_code "
        "WHERE permission.permission_code IN ('AI_OFFICE', 'STAFF_TASKS') "
        "ORDER BY permission.permission_code"
    ).fetchall() == [
        ("AI_OFFICE", "ADMIN", "AI office", "ai_office.view"),
        ("STAFF_TASKS", "ADMIN", "Give tasks", "staff_tasks.give"),
    ]


def test_the_owner_sets_the_manager_who_gets_a_hello_in_the_managers_chat(
    connection: Db,
) -> None:
    owner, prop = setup(connection)
    saved = _turn_on(connection, prop, owner)
    manager = _a_manager(connection, prop)
    stranger = add_account(connection, "staff")
    version = int(saved["version"])

    choices = _one(connection, "SELECT app.ai_manager_manager_choices(%s)", (prop,))
    assert {"actor_id": str(manager), "name": "Bundle Test"} in choices
    assert str(stranger) not in {choice["actor_id"] for choice in choices}
    assert refusal(connection, SET_MANAGER, (prop, owner, version, manager, None, "Dara")) == (
        "22023",
        "",
    )
    assert refusal(
        connection, SET_MANAGER, (prop, owner, version, stranger, MANAGER_ACCOUNT, "Dara")
    ) == ("22023", "NOT_A_MANAGER")
    assert refusal(
        connection, SET_MANAGER, (prop, owner, version, manager, OWNER_ACCOUNT, "Dara")
    ) == ("22023", "OWNER_ACCOUNT")
    assert refusal(
        connection, SET_MANAGER, (prop, owner, version + 1, manager, MANAGER_ACCOUNT, "Dara")
    ) == ("40001", "VERSION_CHANGED")
    assert refusal(
        connection, SET_MANAGER, (prop, owner, version, manager, MANAGER_ACCOUNT, "  ")
    ) == ("22023", "")

    after = _one(
        connection, SET_MANAGER, (prop, owner, version, manager, MANAGER_ACCOUNT, "Dara asks")
    )
    assert after["manager_actor_id"] == str(manager)
    assert after["manager_name"] == "Bundle Test"
    assert after["manager_telegram_user_id"] == MANAGER_ACCOUNT
    assert after["manager_language"] is None
    assert after["version"] == version + 1
    hello = connection.execute(
        "SELECT kind, chat_role, telegram_user_id, body FROM app.ai_manager_messages "
        "WHERE property_id = %s AND kind = 'HELLO'",
        (prop,),
    ).fetchall()
    assert len(hello) == 1 and hello[0][:3] == ("HELLO", "MANAGER", MANAGER_ACCOUNT)
    assert "Pick your language" in str(hello[0][3])
    waiting = _one(
        connection, "SELECT app.ai_manager_undelivered(%s, now() - interval '1 hour')", (prop,)
    )
    assert [(item["kind"], item["chat_role"], item["telegram_user_id"]) for item in waiting] == [
        ("HELLO", "MANAGER", MANAGER_ACCOUNT)
    ]
    audit = connection.execute(
        "SELECT reason, authorization_reference, previous_state ->> 'manager_telegram_user_id', "
        "resulting_state ->> 'manager_telegram_user_id' FROM app.audit_events "
        "WHERE action = 'ai_manager.manager.updated' AND entity_id = %s",
        (prop,),
    ).fetchall()
    assert audit == [("Dara asks", "ai_manager.manage", None, str(MANAGER_ACCOUNT))]

    # The same account again: no second hello. The Owner's account cannot become the Manager's.
    _one(connection, SET_MANAGER, (prop, owner, version + 1, manager, MANAGER_ACCOUNT, "Again"))
    assert (
        _one(
            connection,
            "SELECT count(*) FROM app.ai_manager_messages "
            "WHERE property_id = %s AND kind = 'HELLO'",
            (prop,),
        )
        == 1
    )
    typed_managers_number = (
        prop,
        owner,
        version + 2,
        True,
        MANAGER_ACCOUNT,
        time(7, 30),
        50000,
        time(22, 0),
        time(6, 0),
        3000,
        "Typed the Manager's number",
    )
    assert refusal(connection, SAVE_SETTINGS, typed_managers_number) == ("22023", "OUT_OF_RANGE")

    cleared = _one(connection, SET_MANAGER, (prop, owner, version + 2, None, None, "Dara left"))
    assert cleared["manager_actor_id"] is None and cleared["manager_telegram_user_id"] is None


def test_only_the_managers_language_tap_is_saved_and_the_newest_counts(connection: Db) -> None:
    owner, prop = setup(connection)
    version = int(_turn_on(connection, prop, owner)["version"])
    manager = _a_manager(connection, prop)
    _one(connection, SET_MANAGER, (prop, owner, version, manager, MANAGER_ACCOUNT, "Dara"))

    assert _one(connection, LANGUAGE, (prop, 999, "km")) == {"saved": False}
    assert refusal(connection, LANGUAGE, (prop, MANAGER_ACCOUNT, "zh")) == ("22023", "")
    assert _one(connection, LANGUAGE, (prop, MANAGER_ACCOUNT, "en"))["saved"] is True
    assert _settings(connection, prop)["manager_language"] == "en"
    assert _one(connection, LANGUAGE, (prop, MANAGER_ACCOUNT, "km"))["saved"] is True
    assert _settings(connection, prop)["manager_language"] == "km"
    assert refusal(
        connection,
        "UPDATE app.ai_manager_languages SET language = 'en' WHERE property_id = %s",
        (prop,),
    )[0] in {"55000", "P0001", "42501"}


def test_a_reply_stays_in_its_questions_chat_and_the_readers_give_the_chat(
    connection: Db,
) -> None:
    owner, prop = setup(connection)
    _turn_on(connection, prop, owner)
    question = uuid4()
    asked = _one(
        connection,
        RECORD,
        (
            question,
            prop,
            "QUESTION",
            "MANAGER",
            MANAGER_ACCOUNT,
            None,
            "Free rooms?",
            None,
            0,
            0,
            0,
            None,
        ),
    )
    assert asked["chat_role"] == "MANAGER"
    unanswered = _one(
        connection, "SELECT app.ai_manager_unanswered(%s, now() - interval '1 hour')", (prop,)
    )
    assert [(item["id"], item["chat_role"]) for item in unanswered] == [(str(question), "MANAGER")]
    # An answer put in the Owner's chat does not find its question there.
    assert refusal(
        connection,
        RECORD,
        (uuid4(), prop, "ANSWER", "OWNER", OWNER_ACCOUNT, question, "3 rooms", None, 0, 0, 0, None),
    ) == ("P0002", "")
    reply = uuid4()
    values = (
        reply,
        prop,
        "ANSWER",
        "MANAGER",
        MANAGER_ACCOUNT,
        question,
        "3 rooms are free.",
        ["free_units"],
        900,
        120,
        6000,
        "claude-opus-5-5",
    )
    assert _one(connection, RECORD, values)["chat_role"] == "MANAGER"
    assert _one(connection, RECORD, values)["id"] == str(reply)  # a retry answers again
    changed = (reply, prop, "ANSWER", "OWNER", *values[4:])
    assert refusal(connection, RECORD, changed) == ("23505", "")
    history = _one(connection, "SELECT app.ai_manager_history(%s, 10, NULL)", (prop,))
    assert {(item["kind"], item["chat_role"]) for item in history} >= {
        ("QUESTION", "MANAGER"),
        ("ANSWER", "MANAGER"),
    }
    # Older messages are the Owner's.
    older = _one(
        connection,
        "SELECT app.record_ai_manager_message(%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s)",
        (uuid4(), prop, "QUESTION", OWNER_ACCOUNT, None, "Unpaid?", [], 0, 0, 0, None),
    )
    assert connection.execute(
        "SELECT chat_role FROM app.ai_manager_messages WHERE id = %s", (older["id"],)
    ).fetchone() == ("OWNER",)


def test_the_review_time_and_the_numbers_are_saved_in_range_and_audited(connection: Db) -> None:
    owner, prop = setup(connection)
    settings = _settings(connection, prop)
    assert settings["day_review_time"] == "18:00" and settings["urgent_repair_minutes"] == 60
    assert (settings["repair_urgent_days"], settings["repair_normal_days"]) == (1, 3)
    assert (settings["repeat_problem_count"], settings["repeat_problem_days"]) == (3, 30)
    assert (settings["meter_late_days"], settings["late_count_per_week"]) == (1, 2)
    assert settings["expense_wait_days"] == 2
    version = int(settings["version"])

    def values(**change: object) -> tuple[object, ...]:
        numbers: dict[str, object] = {
            "time": time(18, 30),
            "urgent": 45,
            "urgent_days": 2,
            "normal_days": 4,
            "repeat": 3,
            "repeat_days": 30,
            "meter": 1,
            "late": 2,
            "expense": 3,
        } | change
        return (prop, owner, version, *numbers.values(), "Reviews at 18:30")

    assert refusal(connection, SET_REVIEW, values(urgent=10)) == ("22023", "OUT_OF_RANGE")
    assert refusal(connection, SET_REVIEW, values(repeat=1)) == ("22023", "OUT_OF_RANGE")
    saved = _one(connection, SET_REVIEW, values())
    assert saved["day_review_time"] == "18:30" and saved["urgent_repair_minutes"] == 45
    assert saved["expense_wait_days"] == 3 and saved["version"] == version + 1
    assert connection.execute(
        "SELECT reason, resulting_state ->> 'day_review_time' FROM app.audit_events "
        "WHERE action = 'ai_manager.review.updated' AND entity_id = %s",
        (prop,),
    ).fetchall() == [("Reviews at 18:30", "18:30")]


def test_existing_owner_and_manager_roles_get_the_rights_and_the_old_limit_is_raised() -> None:
    with _temporary_migration_database("prm_ai_manager_473") as url:
        assert _run_alembic("upgrade", "20270915_472").returncode == 0
        with psycopg.connect(url) as connection:
            property_id = the_property(connection)
            owner = add_account(connection, "owner")
            connection.execute(SEED_QUERY, (property_id,))
            _one(
                connection,
                SAVE_SETTINGS,
                (
                    property_id,
                    owner,
                    0,
                    False,
                    None,
                    time(7, 30),
                    50000,
                    time(22, 0),
                    time(6, 0),
                    2000,
                    "Owner tried the AI Manager",
                ),
            )
            manager_bundle = connection.execute(
                "SELECT manager_bundle_id FROM app.default_role_bundles WHERE property_id = %s",
                (property_id,),
            ).fetchone()
            assert manager_bundle is not None
            manager = add_account(connection, "manager")
            assign(connection, manager, manager_bundle[0], property_id)
            connection.commit()
            assert connection.execute(HELD).fetchall() == []
        upgraded = _run_alembic("upgrade", REVISION)
        assert upgraded.returncode == 0, upgraded.stderr
        with psycopg.connect(url) as connection:
            both = ["ai_office.view", "staff_tasks.give"]
            assert connection.execute(HELD).fetchall() == [("Manager", both), ("Owner", both)]
            assert connection.execute(
                "SELECT reason FROM app.audit_events WHERE action = 'identity.role_bundle.updated' "
                "ORDER BY occurred_at DESC LIMIT 1"
            ).fetchone() == (
                "Owner 2026-11-29: AI office and Give tasks for the Owner and the Manager (DL-288)",
            )
            settings = _settings(connection, property_id)
            assert settings["monthly_limit_usd_cents"] == 3000 and settings["version"] == 2
            assert connection.execute(
                "SELECT previous_state ->> 'monthly_limit_usd_cents', "
                "resulting_state ->> 'monthly_limit_usd_cents' FROM app.audit_events "
                "WHERE action = 'ai_manager.settings.updated' AND entity_id = %s "
                "ORDER BY occurred_at DESC LIMIT 1",
                (property_id,),
            ).fetchone() == ("2000", "3000")
            # The Manager may be the Manager in the bot; the Owner never is.
            may = "SELECT app.ai_manager_may_be_manager(%s, %s)"
            assert _one(connection, may, (manager, property_id)) is True
            assert _one(connection, may, (owner, property_id)) is False
