"""PostgreSQL tests for the Front desk AI records (migration 20270905_461, DL-278).

Owner (Front desk AI thread, 24 Nov 2026): the Front desk AI is AI inside the Customer bot for new
customers. Its settings are saved with a reason and audited; every question and reply is kept and
never changed, until the nightly delete removes chats older than the kept months (12). One office
days setting (Monday to Saturday, 7:00 to 11:00 and 13:00 to 17:00) is shared with the Tenant
helper. Chinese and Korean become allowed chat languages for the Customer bot.
"""

from __future__ import annotations

from datetime import UTC, datetime, time, timedelta
from pathlib import Path
from typing import Any, cast
from uuid import UUID, uuid4
from zoneinfo import ZoneInfo

import psycopg
import pytest
from alembic.config import Config
from alembic.script import ScriptDirectory

from test_parking_spaces_migration import Db, connection, migrated_database_url, setup

__all__ = ["connection", "migrated_database_url"]

REVISION = "20270905_461"
SETTINGS = "SELECT app.front_desk_ai_settings(%s)"
SAVE = "SELECT app.set_front_desk_ai_settings(%s, %s, %s, %s, %s, %s, %s, %s, %s)"
RECORD = "SELECT app.record_front_desk_ai_message(" + ", ".join(["%s"] * 15) + ")"
HISTORY = "SELECT app.front_desk_ai_history(%s, %s, %s, %s)"
CHAT = "SELECT app.front_desk_ai_chat(%s, %s, %s)"
COST = "SELECT app.front_desk_ai_month_cost(%s, %s)"
TODAY = "SELECT app.front_desk_ai_answers_today(%s, %s, %s)"
PURGE = "SELECT app.purge_front_desk_ai_messages(%s, %s)"
DAYS = "SELECT app.office_days(%s)"
SAVE_DAYS = "SELECT app.set_office_days(%s, %s, %s, %s::smallint[], %s, %s, %s, %s, %s)"
OPEN = "SELECT app.office_open_at(%s, %s)"
MODEL = "claude-opus-5-5"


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


def _values(
    prop: UUID,
    kind: str,
    person: int,
    body: str,
    *,
    message_id: UUID | None = None,
    reply_to: UUID | None = None,
    reason: str | None = None,
    language: str = "en",
    cost: int = 0,
    model: str | None = None,
) -> tuple[object, ...]:
    return (
        message_id or uuid4(),
        prop,
        kind,
        person,
        person,
        "Lina",
        language,
        reply_to,
        body,
        reason,
        ["free_types"] if cost else [],
        900 if cost else 0,
        200 if cost else 0,
        cost,
        model,
    )


def _record(connection: Db, *values: Any, **options: Any) -> dict[str, Any]:
    return cast(dict[str, Any], _one(connection, RECORD, _values(*values, **options)))


def _timezone(connection: Db, prop: UUID) -> ZoneInfo:
    name = _one(connection, "SELECT timezone_name FROM app.properties WHERE id = %s", (prop,))
    return ZoneInfo(cast(str, name))


def test_front_desk_ai_records_migration_is_the_single_head() -> None:
    scripts = ScriptDirectory.from_config(Config(str(Path(__file__).parents[1] / "alembic.ini")))
    assert scripts.get_heads() == ["20270918_474"]
    revision = scripts.get_revision(REVISION)
    assert revision is not None and revision.down_revision == "20270901_459"
    with pytest.raises(RuntimeError, match="forward-only"):
        revision.module.downgrade()


def test_front_desk_ai_settings_start_off_with_the_owner_defaults(connection: Db) -> None:
    _actor, prop = setup(connection)
    settings = _one(connection, SETTINGS, (prop,))
    assert settings["enabled"] is False
    assert settings["monthly_limit_usd_cents"] == 2000
    assert settings["daily_answers_per_person"] == 15
    assert (settings["memory_days"], settings["keep_months"]) == (7, 12)
    assert settings["version"] == 0


def test_front_desk_ai_settings_are_versioned_and_audited(connection: Db) -> None:
    actor, prop = setup(connection)
    first = _one(connection, SAVE, (prop, actor, 0, True, 2000, 15, 7, 12, "Start the AI"))
    assert first["enabled"] is True and first["version"] == 1
    second = _one(connection, SAVE, (prop, actor, 1, True, 3500, 20, 10, 24, "More answers"))
    assert (second["version"], second["monthly_limit_usd_cents"]) == (2, 3500)
    assert (second["daily_answers_per_person"], second["memory_days"]) == (20, 10)
    assert second["keep_months"] == 24
    audit = connection.execute(
        "SELECT reason, authorization_reference, previous_state ->> 'monthly_limit_usd_cents', "
        "resulting_state ->> 'monthly_limit_usd_cents' FROM app.audit_events "
        "WHERE action = 'front_desk_ai.settings.updated' AND entity_id = %s "
        "ORDER BY occurred_at DESC, reason LIMIT 1",
        (prop,),
    ).fetchone()
    assert audit == ("More answers", "front_desk_ai.manage", "2000", "3500")
    assert _refusal(connection, SAVE, (prop, actor, 1, False, 2000, 15, 7, 12, "Old page")) == (
        "40001",
        "VERSION_CHANGED",
    )


@pytest.mark.parametrize(
    ("limit", "daily", "memory", "keep", "reason"),
    [
        (-1, 15, 7, 12, "Bad limit"),
        (100001, 15, 7, 12, "Too high"),
        (2000, 0, 7, 12, "No answers"),
        (2000, 201, 7, 12, "Too many"),
        (2000, 15, 0, 12, "No memory"),
        (2000, 15, 31, 12, "Long memory"),
        (2000, 15, 7, 0, "Keep nothing"),
        (2000, 15, 7, 61, "Keep too long"),
        (2000, 15, 7, 12, "   "),
    ],
)
def test_front_desk_ai_settings_refuse_bad_values(
    connection: Db, limit: int, daily: int, memory: int, keep: int, reason: str
) -> None:
    actor, prop = setup(connection)
    values = (prop, actor, 0, True, limit, daily, memory, keep, reason)
    assert _refusal(connection, SAVE, values)[0] == "22023"
    no_property = (uuid4(), actor, 0, True, 2000, 15, 7, 12, "No Property")
    assert _refusal(connection, SAVE, no_property)[0] == "P0002"


def test_front_desk_ai_messages_are_kept_once_and_never_changed(connection: Db) -> None:
    _actor, prop = setup(connection)
    question_id = uuid4()
    question = _record(
        connection, prop, "QUESTION", 8810001, "Where are you?", message_id=question_id
    )
    again = _record(connection, prop, "QUESTION", 8810001, "Where are you?", message_id=question_id)
    assert again == question
    reused = _values(prop, "QUESTION", 8810001, "Other words", message_id=question_id)
    assert _refusal(connection, RECORD, reused)[0] == "23505"
    answer = _record(
        connection,
        prop,
        "ANSWER",
        8810001,
        "We are in Tuol Sangke.",
        reply_to=question_id,
        cost=41000,
        model=MODEL,
    )
    assert answer["cost_micro_usd"] == 41000
    for statement in (
        "UPDATE app.front_desk_ai_messages SET body = 'x' WHERE id = %s",
        "DELETE FROM app.front_desk_ai_messages WHERE id = %s",
    ):
        assert _refusal(connection, statement, (question_id,))[0] == "55000"


def test_front_desk_ai_message_shape_is_checked(connection: Db) -> None:
    _actor, prop = setup(connection)
    question = uuid4()
    _record(connection, prop, "QUESTION", 8810002, "20% off?", message_id=question)
    refused = {
        "no question": _values(prop, "ANSWER", 8810002, "Text"),
        "question replies": _values(prop, "QUESTION", 8810002, "Text", reply_to=question),
        "no reason": _values(prop, "HANDOFF", 8810002, "Asked", reply_to=question),
        "reason on answer": _values(
            prop, "ANSWER", 8810002, "Text", reply_to=question, reason="DISCOUNT"
        ),
        "unknown reason": _values(
            prop, "HANDOFF", 8810002, "Text", reply_to=question, reason="GOSSIP"
        ),
        "cost without model": _values(prop, "ANSWER", 8810002, "Text", reply_to=question, cost=10),
        "unknown kind": _values(prop, "GOSSIP", 8810002, "Text", reply_to=question),
        "unknown language": _values(prop, "QUESTION", 8810002, "Bonjour", language="fr"),
    }
    for name, values in refused.items():
        assert _refusal(connection, RECORD, values) == ("22023", "OUT_OF_RANGE"), name
    # A reply must answer a question of the same person, in the same Property.
    assert _refusal(
        connection, RECORD, _values(prop, "ANSWER", 8810003, "Text", reply_to=question)
    )[0] == ("P0002")
    assert _refusal(connection, RECORD, _values(uuid4(), "QUESTION", 8810002, "Hi"))[0] == ("P0002")
    for language in ("km", "zh", "ko"):
        _record(connection, prop, "QUESTION", 8810002, "Question", language=language)
    handed = _record(
        connection,
        prop,
        "HANDOFF",
        8810002,
        "I have asked our front desk.",
        reply_to=question,
        reason="DISCOUNT",
        cost=12000,
        model=MODEL,
    )
    assert handed["kind"] == "HANDOFF"


def test_front_desk_ai_history_chat_month_cost_and_answers_today(connection: Db) -> None:
    _actor, prop = setup(connection)
    start = cast(int, _one(connection, COST, (prop, None)))
    asked = uuid4()
    _record(connection, prop, "QUESTION", 8810004, "How much is a room?", message_id=asked)
    _record(
        connection,
        prop,
        "ANSWER",
        8810004,
        "From $269 a month.",
        reply_to=asked,
        cost=30000,
        model=MODEL,
    )
    # A limit message is made without the AI: no model, so it is not one of the day's answers.
    _record(connection, prop, "LIMIT", 8810004, "Please use the menu.", reply_to=asked)
    _record(connection, prop, "QUESTION", 8810005, "有房间吗", language="zh")
    assert _one(connection, COST, (prop, None)) == start + 30000
    assert _one(connection, COST, (prop, datetime(2020, 1, 15, tzinfo=UTC))) == 0
    assert _one(connection, TODAY, (prop, 8810004, None)) == 1
    assert _one(connection, TODAY, (prop, 8810005, None)) == 0
    chat = cast(list[dict[str, Any]], _one(connection, CHAT, (prop, 8810004, None)))
    assert [row["body"] for row in chat] == [
        "How much is a room?",
        "From $269 a month.",
        "Please use the menu.",
    ]
    # The memory is the last 7 days only.
    later = datetime.now(UTC) + timedelta(days=8)
    assert _one(connection, CHAT, (prop, 8810004, later)) == []
    page = cast(list[dict[str, Any]], _one(connection, HISTORY, (prop, None, 200, None)))
    assert {"How much is a room?", "有房间吗"} <= {row["body"] for row in page}
    assert [row["occurred_at"] for row in page] == sorted(
        (row["occurred_at"] for row in page), reverse=True
    )
    chinese = cast(list[dict[str, Any]], _one(connection, HISTORY, (prop, "zh", 200, None)))
    assert [row["body"] for row in chinese] == ["有房间吗"]
    assert len(_one(connection, HISTORY, (prop, None, 1, None))) == 1
    assert _one(connection, HISTORY, (uuid4(), None, 10, None)) == []


def test_old_chats_are_deleted_whole_after_the_kept_months(connection: Db) -> None:
    _actor, prop = setup(connection)
    old_question = uuid4()
    long_ago = datetime.now(UTC) - timedelta(days=400)
    connection.execute(
        "INSERT INTO app.front_desk_ai_messages (id, property_id, occurred_at, kind, "
        "telegram_user_id, chat_id, language, body) VALUES (%s, %s, %s, 'QUESTION', 8810006, "
        "8810006, 'en', 'Old question')",
        (old_question, prop, long_ago),
    )
    # The answer came a little later but belongs to the old chat, so it goes with it.
    connection.execute(
        "INSERT INTO app.front_desk_ai_messages (id, property_id, occurred_at, kind, "
        "telegram_user_id, chat_id, language, reply_to, body) VALUES (%s, %s, %s, 'ANSWER', "
        "8810006, 8810006, 'en', %s, 'Old answer')",
        (uuid4(), prop, long_ago + timedelta(minutes=1), old_question),
    )
    kept = uuid4()
    _record(connection, prop, "QUESTION", 8810006, "New question", message_id=kept)
    assert _one(connection, PURGE, (prop, None)) == 2
    bodies = connection.execute(
        "SELECT body FROM app.front_desk_ai_messages WHERE property_id = %s", (prop,)
    ).fetchall()
    assert bodies == [("New question",)]
    assert _one(connection, PURGE, (prop, None)) == 0
    # After the purge the rows are protected again.
    assert _refusal(connection, "DELETE FROM app.front_desk_ai_messages WHERE id = %s", (kept,))[
        0
    ] == ("55000")


def test_office_days_default_to_monday_to_saturday(connection: Db) -> None:
    _actor, prop = setup(connection)
    days = _one(connection, DAYS, (prop,))
    assert days["open_weekdays"] == [1, 2, 3, 4, 5, 6]
    assert (days["morning_opens"], days["morning_closes"]) == ("07:00", "11:00")
    assert (days["afternoon_opens"], days["afternoon_closes"]) == ("13:00", "17:00")
    assert days["version"] == 0


def test_office_days_are_versioned_audited_and_checked(connection: Db) -> None:
    actor, prop = setup(connection)
    hours = (time(7), time(11), time(13), time(17))
    saved = _one(connection, SAVE_DAYS, (prop, actor, 0, [6, 1, 2, 2, 3], *hours, "Short week"))
    assert saved["open_weekdays"] == [1, 2, 3, 6] and saved["version"] == 1
    audit = _one(
        connection,
        "SELECT resulting_state -> 'open_weekdays' FROM app.audit_events "
        "WHERE action = 'office_days.updated' AND entity_id = %s",
        (prop,),
    )
    assert audit == [1, 2, 3, 6]
    assert _refusal(connection, SAVE_DAYS, (prop, actor, 0, [1], *hours, "Old page")) == (
        "40001",
        "VERSION_CHANGED",
    )
    bad = {
        "day 8": ([1, 8], hours),
        "no days": ([], hours),
        "hours out of order": ([1], (time(11), time(7), time(13), time(17))),
        "lunch overlaps": ([1], (time(7), time(14), time(13), time(17))),
    }
    for name, (weekdays, times) in bad.items():
        refusal = _refusal(connection, SAVE_DAYS, (prop, actor, 1, weekdays, *times, "Bad"))
        assert refusal[0] == "22023", name


def test_office_open_at_says_open_now_and_the_next_opening(connection: Db) -> None:
    _actor, prop = setup(connection)
    zone = _timezone(connection, prop)

    def at(day: int, hour: int, minute: int = 0) -> dict[str, Any]:
        moment = datetime(2026, 11, day, hour, minute, tzinfo=zone)
        return cast(dict[str, Any], _one(connection, OPEN, (prop, moment)))

    # Tuesday 24 Nov 2026.
    assert at(24, 9)["open"] is True
    lunch = at(24, 12)
    assert lunch["open"] is False and lunch["next_opens_local"] == "2026-11-24T13:00"
    evening = at(24, 18)
    assert evening["open"] is False and evening["next_opens_local"] == "2026-11-25T07:00"
    assert at(24, 11)["open"] is False and at(24, 16, 59)["open"] is True
    # Saturday evening: closed on Sunday, so the office next opens on Monday.
    weekend = at(28, 18)
    assert weekend["next_opens_local"] == "2026-11-30T07:00"
    assert weekend["next_opens_weekday"] == 1
    assert at(29, 9)["open"] is False


def test_customer_bot_tables_and_functions_allow_chinese_and_korean(connection: Db) -> None:
    for table in (
        "telegram_accounts",
        "telegram_outbox",
        "telegram_language_choices",
        "telegram_contact_messages",
        "visit_requests",
    ):
        definition = _one(
            connection,
            "SELECT pg_get_constraintdef(oid) FROM pg_constraint WHERE conname = %s",
            (f"{table}_language_check",),
        )
        assert all(f"'{code}'" in definition for code in ("km", "en", "zh", "ko")), table
    # The Tenant helper keeps Khmer and English only (the Tenant bot is not changed).
    tenant = _one(
        connection,
        "SELECT pg_get_constraintdef(oid) FROM pg_constraint "
        "WHERE conname = 'tenant_helper_messages_language_check'",
        (),
    )
    assert "'zh'" not in tenant
    for function in (
        "app.telegram_choose_language(uuid,text,bigint,text,uuid)",
        "app.telegram_contact_add(uuid,uuid,text,bigint,bigint,text,text,text,uuid)",
        "app.telegram_visit_request_add(uuid,uuid,bigint,bigint,text,jsonb,uuid)",
        "app.telegram_bot_reply(uuid,text,bigint,bigint,text,jsonb,text,jsonb,uuid,text)",
    ):
        source, runtime = connection.execute(
            "SELECT prosrc, has_function_privilege('prm_runtime', oid, 'EXECUTE') FROM pg_proc "
            "WHERE oid = CAST(%s AS regprocedure)",
            (function,),
        ).fetchone() or ("", False)
        assert "'km', 'en', 'zh', 'ko'" in str(source), function
        assert runtime is True, function


def test_the_app_never_writes_the_front_desk_ai_tables(connection: Db) -> None:
    for table in ("app.front_desk_ai_settings", "app.front_desk_ai_messages", "app.office_days"):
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
        "WHERE n.nspname = 'app' AND p.proname IN ('front_desk_ai_settings', "
        "'set_front_desk_ai_settings', 'record_front_desk_ai_message', 'front_desk_ai_history', "
        "'front_desk_ai_chat', 'front_desk_ai_month_cost', 'front_desk_ai_answers_today', "
        "'purge_front_desk_ai_messages', 'office_days', 'set_office_days', 'office_open_at')"
    ).fetchall()
    assert len(functions) == 11
    assert all(row[1] is True and row[2] is False for row in functions)
