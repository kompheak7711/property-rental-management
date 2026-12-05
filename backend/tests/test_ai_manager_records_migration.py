"""PostgreSQL tests for the AI Manager settings and saved messages (migration 20270823_449, DL-261).

Owner (AI staff thread, 22 Nov 2026): the AI Manager is the Owner's private, read-only Telegram
bot. Its settings are saved with a reason and audited; every message is kept and never changed;
the month's AI cost is the sum of the saved messages.
"""

from __future__ import annotations

from datetime import datetime, time
from pathlib import Path
from typing import Any, cast
from uuid import UUID, uuid4

import psycopg
import pytest
from alembic.config import Config
from alembic.script import ScriptDirectory

from test_parking_spaces_migration import Db, connection, migrated_database_url, setup

__all__ = ["connection", "migrated_database_url"]

REVISION = "20270823_449"
SETTINGS = "SELECT app.ai_manager_settings(%s)"
SAVE = "SELECT app.set_ai_manager_settings(%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s)"
RECORD = "SELECT app.record_ai_manager_message(%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s)"
HISTORY = "SELECT app.ai_manager_history(%s, %s, %s)"
COST = "SELECT app.ai_manager_month_cost(%s, %s)"
OWNER_ACCOUNT = 123456789


def _one(connection: Db, statement: str, values: tuple[object, ...]) -> Any:
    row = connection.execute(statement, values).fetchone()
    assert row is not None
    return row[0]


def _refusal(connection: Db, statement: str, values: tuple[object, ...]) -> tuple[str, str]:
    connection.execute("SAVEPOINT refusal")
    try:
        connection.execute(statement, values)
    except psycopg.Error as error:
        connection.execute("ROLLBACK TO SAVEPOINT refusal")
        return str(error.sqlstate), str(error.diag.message_hint or "")
    raise AssertionError("the statement was not refused")


def _save(
    connection: Db,
    prop: UUID,
    actor: UUID,
    version: int,
    *,
    enabled: bool = True,
    account: int | None = OWNER_ACCOUNT,
    limit: int = 2000,
    reason: str = "Owner set up the AI Manager",
) -> dict[str, Any]:
    values = (
        prop,
        actor,
        version,
        enabled,
        account,
        time(7, 30),
        50000,
        time(22, 0),
        time(6, 0),
        limit,
        reason,
    )
    return cast(dict[str, Any], _one(connection, SAVE, values))


def _record(
    connection: Db,
    prop: UUID,
    kind: str,
    body: str,
    *,
    message_id: UUID | None = None,
    reply_to: UUID | None = None,
    cost: int = 0,
    model: str | None = None,
) -> dict[str, Any]:
    values = (
        message_id or uuid4(),
        prop,
        kind,
        OWNER_ACCOUNT,
        reply_to,
        body,
        ["unpaid_rent"] if cost else [],
        1200 if cost else 0,
        300 if cost else 0,
        cost,
        model,
    )
    return cast(dict[str, Any], _one(connection, RECORD, values))


def test_migration_is_the_single_head_and_forward_only() -> None:
    scripts = ScriptDirectory.from_config(Config(str(Path(__file__).parents[1] / "alembic.ini")))
    assert scripts.get_heads() == ["20271011_497"]  # AI Manager step 5 follows 451
    revision = scripts.get_revision(REVISION)
    assert revision is not None and revision.down_revision == "20270822_447"


def test_settings_start_off_with_the_owner_defaults(connection: Db) -> None:
    _actor, prop = setup(connection)
    settings = _one(connection, SETTINGS, (prop,))
    assert settings["enabled"] is False
    assert settings["owner_telegram_user_id"] is None
    assert settings["report_time"] == "07:30"
    assert settings["big_payment_usd_cents"] == 50000
    assert (settings["quiet_from"], settings["quiet_until"]) == ("22:00", "06:00")
    # AI Manager upgrade (DL-288, migration 20270916_473): the starting limit is $30.00.
    assert settings["monthly_limit_usd_cents"] == 3000
    assert settings["version"] == 0


def test_saving_settings_is_versioned_and_audited(connection: Db) -> None:
    actor, prop = setup(connection)
    first = _save(connection, prop, actor, 0)
    assert first["enabled"] is True and first["version"] == 1
    assert first["owner_telegram_user_id"] == OWNER_ACCOUNT
    second = _save(connection, prop, actor, 1, limit=5000, reason="Raise the AI limit")
    assert second["version"] == 2 and second["monthly_limit_usd_cents"] == 5000
    audit = connection.execute(
        "SELECT reason, authorization_reference, previous_state ->> 'monthly_limit_usd_cents', "
        "resulting_state ->> 'monthly_limit_usd_cents' FROM app.audit_events "
        "WHERE action = 'ai_manager.settings.updated' AND entity_id = %s "
        "ORDER BY occurred_at DESC, reason LIMIT 1",
        (prop,),
    ).fetchone()
    assert audit == ("Raise the AI limit", "ai_manager.manage", "2000", "5000")
    assert _refusal(connection, SAVE, _values(prop, actor, 1)) == ("40001", "VERSION_CHANGED")


def _values(prop: UUID, actor: UUID, version: int, **change: object) -> tuple[object, ...]:
    values: dict[str, object] = {
        "enabled": True,
        "account": OWNER_ACCOUNT,
        "big": 50000,
        "limit": 2000,
        "reason": "Owner set up the AI Manager",
    }
    values.update(change)
    return (
        prop,
        actor,
        version,
        values["enabled"],
        values["account"],
        time(7, 30),
        values["big"],
        time(22, 0),
        time(6, 0),
        values["limit"],
        values["reason"],
    )


def test_settings_refuse_on_without_an_account_and_bad_values(connection: Db) -> None:
    actor, prop = setup(connection)
    assert _refusal(connection, SAVE, _values(prop, actor, 0, account=None)) == (
        "22023",
        "OWNER_ACCOUNT_NEEDED",
    )
    assert _refusal(connection, SAVE, _values(prop, actor, 0, big=0)) == ("22023", "OUT_OF_RANGE")
    assert _refusal(connection, SAVE, _values(prop, actor, 0, limit=-1)) == (
        "22023",
        "OUT_OF_RANGE",
    )
    assert _refusal(connection, SAVE, _values(prop, actor, 0, reason="  "))[0] == "22023"
    assert _refusal(connection, SAVE, _values(uuid4(), actor, 0))[0] == "P0002"
    # Off with no account is fine: the Owner may save the other values first.
    saved = _save(connection, prop, actor, 0, enabled=False, account=None)
    assert saved["enabled"] is False and saved["version"] == 1


def test_messages_are_kept_once_and_never_changed(connection: Db) -> None:
    _actor, prop = setup(connection)
    question_id = uuid4()
    question = _record(connection, prop, "QUESTION", "Who has not paid?", message_id=question_id)
    again = _record(connection, prop, "QUESTION", "Who has not paid?", message_id=question_id)
    assert again == question
    assert _refusal(
        connection,
        RECORD,
        (question_id, prop, "QUESTION", None, None, "Other text", [], 0, 0, 0, None),
    )[0] == ("23505")
    answer = _record(
        connection,
        prop,
        "ANSWER",
        "5 Units have not paid.",
        reply_to=question_id,
        cost=34000,
        model="claude-opus-5-5",
    )
    assert answer["cost_micro_usd"] == 34000
    assert _refusal(
        connection, "UPDATE app.ai_manager_messages SET body = 'x' WHERE id = %s", (question_id,)
    )[0] == ("55000")
    assert _refusal(
        connection, "DELETE FROM app.ai_manager_messages WHERE id = %s", (question_id,)
    )[0] == ("55000")
    # A cost needs the model; a question cannot reply to anything; the reply must exist.
    assert _refusal(
        connection,
        RECORD,
        (uuid4(), prop, "ANSWER", None, None, "Text", [], 1, 1, 10, None),
    ) == ("22023", "OUT_OF_RANGE")
    assert _refusal(
        connection,
        RECORD,
        (uuid4(), prop, "QUESTION", None, question_id, "Text", [], 0, 0, 0, None),
    ) == ("22023", "OUT_OF_RANGE")
    assert _refusal(
        connection,
        RECORD,
        (uuid4(), prop, "ANSWER", None, uuid4(), "Text", [], 0, 0, 0, None),
    )[0] == ("P0002")
    assert _refusal(
        connection,
        RECORD,
        (uuid4(), prop, "GOSSIP", None, None, "Text", [], 0, 0, 0, None),
    ) == ("22023", "OUT_OF_RANGE")


def test_history_is_newest_first_and_month_cost_adds_up(connection: Db) -> None:
    _actor, prop = setup(connection)
    start = cast(int, _one(connection, COST, (prop, None)))
    question = uuid4()
    _record(connection, prop, "QUESTION", "Free Units in December?", message_id=question)
    _record(
        connection,
        prop,
        "ANSWER",
        "3 Units are free.",
        reply_to=question,
        cost=25000,
        model="claude-opus-5-5",
    )
    _record(connection, prop, "MORNING_REPORT", "Good morning.")
    assert _one(connection, COST, (prop, None)) == start + 25000
    # Last month's cost is not this month's.
    assert _one(connection, COST, (prop, datetime(2020, 1, 15))) == 0
    page = cast(list[dict[str, Any]], _one(connection, HISTORY, (prop, 2, None)))
    assert len(page) == 2
    assert page[0]["occurred_at"] >= page[1]["occurred_at"]
    bodies = {row["body"] for row in _one(connection, HISTORY, (prop, 200, None))}
    assert {"Free Units in December?", "3 Units are free.", "Good morning."} <= bodies
    assert _one(connection, HISTORY, (uuid4(), 10, None)) == []


def test_the_app_reads_and_calls_but_never_writes_the_tables(connection: Db) -> None:
    for table in ("app.ai_manager_settings", "app.ai_manager_messages"):
        privileges = connection.execute(
            "SELECT has_table_privilege('prm_runtime', %s, 'SELECT'), "
            "has_table_privilege('prm_runtime', %s, 'INSERT'), "
            "has_table_privilege('prm_runtime', %s, 'UPDATE'), "
            "has_table_privilege('prm_runtime', %s, 'DELETE')",
            (table, table, table, table),
        ).fetchone()
        assert privileges == (True, False, False, False)
    functions = connection.execute(
        "SELECT p.oid::regprocedure::text, has_function_privilege('prm_runtime', p.oid, "
        "'EXECUTE'), has_function_privilege('public', p.oid, 'EXECUTE') FROM pg_proc AS p "
        "JOIN pg_namespace AS n ON n.oid = p.pronamespace "
        "WHERE n.nspname = 'app' AND p.proname LIKE 'ai\\_manager%%' "
        "AND p.proname NOT LIKE 'ai\\_manager\\_tool\\_%%' "
        "AND p.proname NOT IN ('ai_manager_unanswered', 'ai_manager_undelivered', "
        "'ai_manager_card_info', 'ai_manager_question_buttons', 'ai_manager_questions_rules', "
        "'ai_manager_faq_text_problem', 'ai_manager_faq_card_info', 'ai_manager_report_message') "
        "OR n.nspname = 'app' AND p.proname IN ('set_ai_manager_settings', "
        "'record_ai_manager_message')"
    ).fetchall()
    # AI Manager upgrade (DL-288) added `ai_manager_may_be_manager` and
    # `ai_manager_manager_choices`: read-only, for the app alone like the rest. Step 2 (DL-289)
    # added `ai_manager_review_facts`, `ai_manager_task_candidates` and
    # `ai_manager_office_minutes`, also read-only and for the app alone. Step 3 (DL-289) added
    # 8 for the suggestion cards and staff tasks (`ai_manager_card_info` is internal: no login).
    # Step 4 (DL-290) added `ai_manager_ask_employees` and `ai_manager_question_facts`; the
    # question buttons and the questions' trigger function are internal: no login. Step 5
    # (DL-290) added 6 for the FAQ suggestions; the FAQ text check and the FAQ card's words are
    # internal: no login. All reports in one place (DL-293) added `ai_manager_report_message`,
    # internal too: no login.
    assert len(functions) == 26
    assert all(row[1] is True and row[2] is False for row in functions)
    for internal in (
        "app.ai_manager_card_info(uuid,text)",
        "app.ai_manager_question_buttons(uuid)",
        "app.ai_manager_questions_rules()",
        "app.ai_manager_faq_text_problem(uuid,text)",
        "app.ai_manager_faq_card_info(uuid,text)",
        "app.ai_manager_report_message(uuid)",
    ):
        assert connection.execute(
            "SELECT has_function_privilege('prm_runtime', %s, 'EXECUTE'), "
            "has_function_privilege('public', %s, 'EXECUTE')",
            (internal, internal),
        ).fetchone() == (False, False)


@pytest.mark.parametrize("kind", ["ANSWER", "LIMIT", "NOTICE"])
def test_only_answers_reply_to_a_question(connection: Db, kind: str) -> None:
    _actor, prop = setup(connection)
    question = uuid4()
    _record(connection, prop, "QUESTION", "How many parking spaces are free?", message_id=question)
    saved = _record(connection, prop, kind, f"{kind} text", reply_to=question)
    assert saved["kind"] == kind
