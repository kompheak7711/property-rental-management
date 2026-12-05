"""PostgreSQL tests for All reports in one place, step 1: every report saved once, and the
Reports list on the AI office page (migration 20270928_479, DL-292).

Owner (30 Nov 2026): "I work as manager, I need to read all report. and all reports from telegram
are in different chat box." Agreed: one Telegram group with five topics (step 2) and a Reports list
on the AI office page that picks a day, filters by topic and searches all days. The Manager and
anyone else with the AI office right see only the topics their rights allow; reports are never
edited or removed; customers' own words are never copied.
"""

from __future__ import annotations

import importlib.util
from datetime import timedelta
from pathlib import Path
from typing import Any, cast
from uuid import UUID, uuid4

from alembic.config import Config
from alembic.script import ScriptDirectory

from test_ai_manager_manager_migration import MANAGER_ACCOUNT, SET_MANAGER, _a_manager, _turn_on
from test_ai_manager_questions_migration import _handover, _worker
from test_ai_manager_reviews_migration import _now, _today, _unit
from test_ai_manager_tasks_migration import _service
from test_ai_office_migration import GIVE, _roles
from test_parking_spaces_migration import Db, connection, migrated_database_url, refusal, setup

__all__ = ["connection", "migrated_database_url"]

REVISION = "20270928_479"
SAVE = "SELECT app.save_report_feed_item(%s, %s, %s, %s, %s, %s, %s, %s)"
NOT_DONE = "SELECT app.report_feed_tasks_not_done(%s, %s)"
READ = "SELECT app.ai_office_reports(%s, %s, %s, %s, %s)"
WORK_TAP = "SELECT app.telegram_staff_work_tap(%s, %s, %s, %s, %s, %s, %s)"
ANSWER = "SELECT app.telegram_contact_answer(%s, %s, %s, %s, %s)"
DARA_CHAT = 660001
ROW = (
    "SELECT topic, kind, body_en, body_km, reader, right_needed, work_date "
    "FROM app.report_feed_items WHERE property_id = %s AND source_key = %s"
)


def _one(connection: Db, statement: str, values: tuple[object, ...]) -> Any:
    row = connection.execute(statement, values).fetchone()
    assert row is not None
    return row[0]


def _row(connection: Db, prop: UUID, source: str) -> tuple[Any, ...] | None:
    return connection.execute(ROW, (prop, source)).fetchone()


def _save(connection: Db, prop: UUID, source: str, topic: str, kind: str, **words: Any) -> Any:
    return _one(
        connection,
        SAVE,
        (
            prop,
            source,
            topic,
            kind,
            words.get("en"),
            words.get("km"),
            words.get("reader"),
            words.get("right"),
        ),
    )


def _read(
    connection: Db,
    actor: UUID,
    prop: UUID,
    day: object = None,
    topic: str | None = None,
    search: str | None = None,
) -> dict[str, Any]:
    return cast(dict[str, Any], _one(connection, READ, (actor, prop, day, topic, search)))


def _bodies(found: dict[str, Any]) -> list[str]:
    return [str(item["body_en"] or item["body_km"]) for item in found["items"]]


def test_report_feed_migration_follows_478_and_is_forward_only(connection: Db) -> None:
    scripts = ScriptDirectory.from_config(Config(str(Path(__file__).parents[1] / "alembic.ini")))
    assert scripts.get_heads() == ["20271011_496"]  # step 2 (DL-293) follows
    revision = scripts.get_revision(REVISION)
    assert revision is not None and revision.down_revision == "20270926_478"
    source = Path(str(revision.path)).read_text(encoding="utf-8")
    assert "forward-only" in source and "DROP " not in source
    for name in ("save_report_feed_item", "report_feed_tasks_not_done", "ai_office_reports"):
        assert _one(
            connection,
            "SELECT bool_and(has_function_privilege('prm_runtime', oid, 'EXECUTE')) "
            "FROM pg_proc WHERE proname = %s",
            (name,),
        )
    for name in (
        "report_feed_put",
        "report_feed_task_event",
        "report_feed_staff_summary",
        "report_feed_handover",
        "report_feed_handover_answer",
        "report_feed_copy",
    ):
        assert not _one(
            connection,
            "SELECT bool_or(has_function_privilege('prm_runtime', oid, 'EXECUTE')) "
            "FROM pg_proc WHERE proname = %s",
            (name,),
        )
    assert connection.execute(
        "SELECT has_table_privilege('prm_runtime', 'app.report_feed_items', 'SELECT'), "
        "has_table_privilege('prm_runtime', 'app.report_feed_items', 'INSERT'), "
        "has_table_privilege('prm_runtime', 'app.report_feed_items', 'UPDATE')"
    ).fetchone() == (True, False, False)


def test_a_report_is_saved_once_with_its_topic_and_never_changed(connection: Db) -> None:
    _actor, prop = setup(connection)
    today = _today(connection, prop)
    key = f"ai-manager:{uuid4()}"
    first = _save(
        connection,
        prop,
        key,
        "MONEY",
        "BIG_PAYMENT",
        en="Big payment received: $600.00",
        right="payments.read",
    )
    assert first is not None
    # The same report again (a retry of the office job) is not saved twice.
    assert _save(connection, prop, key, "MONEY", "BIG_PAYMENT", en="Other words") is None
    assert _row(connection, prop, key) == (
        "MONEY",
        "BIG_PAYMENT",
        "Big payment received: $600.00",
        None,
        None,
        "payments.read",
        today,
    )
    # Only the AI Manager's own kinds and keys; a kind in the wrong topic; no words; no Property.
    for source, topic, kind, words in (
        (f"ai-manager:{uuid4()}", "TASKS", "TASK_DONE", {"en": "Done"}),
        (f"task-event:{uuid4()}", "MONEY", "BIG_PAYMENT", {"en": "Paid"}),
        (f"ai-manager:{uuid4()}", "MONEY", "URGENT_PROBLEM", {"en": "Leak"}),
        (f"ai-manager:{uuid4()}", "URGENT", "URGENT_PROBLEM", {"en": "  ", "km": None}),
        (f"ai-manager:{uuid4()}", "DAILY", "MORNING_REPORT", {"en": "Hi", "reader": "STAFF"}),
    ):
        assert refusal(
            connection,
            SAVE,
            (
                prop,
                source,
                topic,
                kind,
                words.get("en"),
                words.get("km"),
                words.get("reader"),
                None,
            ),
        ) == ("22023", "NOT_VALID")
    assert refusal(
        connection,
        SAVE,
        (uuid4(), f"ai-manager:{uuid4()}", "URGENT", "URGENT_PROBLEM", "x", None, None, None),
    ) == ("22023", "NOT_FOUND")
    # Append-only.
    assert refusal(
        connection,
        "UPDATE app.report_feed_items SET body_en = 'changed' WHERE id = %s",
        (first,),
    ) == ("55000", "")
    assert refusal(connection, "DELETE FROM app.report_feed_items WHERE id = %s", (first,)) == (
        "55000",
        "",
    )


def test_tasks_are_copied_when_given_done_or_cannot_do_and_late_ones_once_a_day(
    connection: Db,
) -> None:
    _actor, prop = setup(connection)
    owner, _staff = _roles(connection, prop)
    service = _service(connection, prop, owner)
    today = _today(connection, prop)
    dara = _worker(connection, owner, prop, ("Sample Dara", "ដារា"), "TECHNICIAN", DARA_CHAT, today)
    unit, unit_number = _unit(connection, owner, prop)
    given = [
        _one(connection, GIVE, (prop, owner, uuid4(), dara, today, unit, None, title, None))
        for title in ("Fix the door lock", "Paint the wall", "Change the bulb")
    ]
    lock, wall, bulb = given

    sent = connection.execute(
        "SELECT item.topic, item.kind, item.body_en, item.body_km, item.right_needed "
        "FROM app.report_feed_items AS item JOIN app.staff_task_events AS event "
        "ON item.source_key = 'task-event:' || event.id "
        "WHERE event.task_id = %s AND event.event = 'SENT'",
        (lock["task_id"],),
    ).fetchone()
    assert sent is not None
    topic, kind, body_en, body_km, right = (str(value) if value else None for value in sent)
    assert body_en is not None and body_km is not None
    assert (topic, kind, right) == ("TASKS", "TASK_GIVEN", None)
    assert body_en.startswith(f"Task {lock['number']} given to Sample Dara: Fix the door lock\n")
    assert f"Where: {unit_number}. Due: {today.strftime('%d/%m/%Y')}." in body_en
    assert body_en.endswith(".") and "(AI suggestion)" not in body_en
    assert body_km.startswith(f"ការងារ {lock['number']} បានប្រគល់ឱ្យ ដារា៖ ")

    tapped = _one(
        connection,
        WORK_TAP,
        (prop, uuid4().hex, DARA_CHAT, DARA_CHAT, f"tk:done:{lock['task_id']}", service, owner),
    )
    assert tapped["result"] == "DONE"
    connection.execute(
        "INSERT INTO app.staff_task_events (task_id, event, note, employee_id, recorded_by) "
        "VALUES (%s, 'CANNOT_DO', 'No paint in the store', %s, %s)",
        (wall["task_id"], dara, service),
    )
    ended = {
        str(kind): str(body)
        for kind, body in connection.execute(
            "SELECT item.kind, item.body_en FROM app.report_feed_items AS item "
            "JOIN app.staff_task_events AS event ON item.source_key = 'task-event:' || event.id "
            "WHERE event.task_id = ANY(%s) AND event.event IN ('DONE', 'CANNOT_DO')",
            ([lock["task_id"], wall["task_id"]],),
        ).fetchall()
    }
    assert ended == {
        "TASK_DONE": f"Task {lock['number']} done: Fix the door lock. By Sample Dara.",
        "TASK_CANNOT_DO": (
            f"Task {wall['number']} cannot be done: Paint the wall.\n"
            "Sample Dara says: No paint in the store"
        ),
    }

    # At the day review time: the tasks still open on their due day, once.
    assert _one(connection, NOT_DONE, (prop, today)) is True
    late = _row(connection, prop, f"tasks-not-done:{today.isoformat()}")
    assert late is not None and late[:2] == ("TASKS", "TASKS_NOT_DONE")
    assert f"- {bulb['number']} Change the bulb · Sample Dara · due " in late[2]
    assert lock["number"] not in late[2] and wall["number"] not in late[2]
    assert f"- {bulb['number']} Change the bulb · ដារា · ថ្ងៃកំណត់ " in late[3]
    assert _one(connection, NOT_DONE, (prop, today)) is False
    # A day before they were due: they are not on that day's report.
    earlier = today - timedelta(days=30)
    _one(connection, NOT_DONE, (prop, earlier))
    that_day = _row(connection, prop, f"tasks-not-done:{earlier.isoformat()}")
    assert that_day is None or bulb["number"] not in that_day[2]
    assert refusal(connection, NOT_DONE, (prop, None)) == ("22023", "NOT_VALID")


def test_the_staff_summary_and_the_hand_overs_are_copied_without_the_customers_words(
    connection: Db,
) -> None:
    actor, prop = setup(connection)
    owner, _staff = _roles(connection, prop)
    day = _today(connection, prop) - timedelta(days=400)
    connection.execute(
        "INSERT INTO app.staff_summary_runs (property_id, work_date, details, messages, "
        "created_by) VALUES (%s, %s, %s::jsonb, 2, %s)",
        (prop, day, '{"date": "01/01/2025", "list": "🧹 សម្អាត៖ 2/2"}', actor),
    )
    summary = _row(connection, prop, f"staff-summary:{day.isoformat()}")
    assert summary is not None
    assert summary[:6] == (
        "DAILY",
        "STAFF_SUMMARY",
        None,
        "📋 សង្ខេបប្រចាំថ្ងៃ 01/01/2025\n\n🧹 សម្អាត៖ 2/2",
        None,
        "hr.employees.read",
    )

    contact = _handover(connection, prop, actor, _now(connection), "My secret words")
    passed = _row(connection, prop, f"handover:{contact}")
    assert passed is not None and passed[:2] == ("AI_STAFF", "HANDOVER")
    assert passed[2] == (
        "Front desk AI passed a question to the office.\n"
        "From: Walk-in Guest · new customer\nAI summary: Asks if parking is free"
    )
    assert "ពី៖ Walk-in Guest · អតិថិជនថ្មី" in passed[3]
    assert "My secret words" not in passed[2] + passed[3]
    assert passed[5] == "telegram.contact"

    # The answer is copied at the end of the transaction (the bots save who answered after the
    # answer itself); here at once.
    connection.execute("SET CONSTRAINTS ALL IMMEDIATE")
    _one(connection, ANSWER, (prop, contact, "PHONE", "Yes, it is free.", owner))
    answered = _row(connection, prop, f"handover-answer:{contact}")
    assert answered is not None and answered[:2] == ("AI_STAFF", "HANDOVER_ANSWERED")
    assert answered[2].startswith("Answered by ")
    assert answered[2].endswith(": the question from Walk-in Guest · new customer (Front desk AI).")
    assert "Yes, it is free." not in answered[2] + answered[3]


def test_the_backfill_copies_the_reports_saved_before(connection: Db) -> None:
    _actor, prop = setup(connection)
    record = (
        "INSERT INTO app.ai_manager_messages (id, property_id, kind, chat_role, body) "
        "VALUES (%s, %s, %s, %s, %s)"
    )
    old = {
        "review": (uuid4(), "DAY_REVIEW", "OWNER", "Day review Mon 30 Nov 2026"),
        "manager": (uuid4(), "DAY_REVIEW", "MANAGER", "ការពិនិត្យប្រចាំថ្ងៃ 30/11/2026"),
        "payment": (uuid4(), "WARNING", "OWNER", "Big payment received: $900.00 by Cash"),
        "repair": (uuid4(), "WARNING", "OWNER", "Urgent repair nobody has taken: UP-1 leak"),
        "repair_copy": (uuid4(), "WARNING", "MANAGER", "Urgent repair nobody has taken: UP-1"),
        "cost": (uuid4(), "WARNING", "OWNER", "The Tenant helper has used this month's limit"),
        "note": (
            uuid4(),
            "NOTICE",
            "OWNER",
            "October 2026 is closed. Month note from the Accountant AI:\n\nOK",
        ),
        "refusal": (uuid4(), "NOTICE", "OWNER", "The AI is busy. Ask again later."),
        "answer": (uuid4(), "ANSWER", "OWNER", "You have 3 empty Units."),
    }
    for message_id, kind, role, body in old.values():
        connection.execute(record, (message_id, prop, kind, role, body))
    path = Path(__file__).parents[1] / "migrations" / "versions" / "20270928_479_report_feed.py"
    spec = importlib.util.spec_from_file_location("report_feed_migration", path)
    assert spec is not None and spec.loader is not None
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    connection.execute(module.BACKFILL)  # the same copy the migration made, once per report

    def copied(name: str) -> tuple[Any, ...] | None:
        found = _row(connection, prop, f"ai-manager:{old[name][0]}")
        return None if found is None else found[:6]

    assert copied("review") == ("DAILY", "DAY_REVIEW", old["review"][3], None, "OWNER", None)
    assert copied("manager") == ("DAILY", "DAY_REVIEW", None, old["manager"][3], "MANAGER", None)
    assert copied("payment") == (
        "MONEY",
        "BIG_PAYMENT",
        old["payment"][3],
        None,
        None,
        "payments.read",
    )
    assert copied("repair") == (
        "URGENT",
        "REPAIR_NOT_TAKEN",
        old["repair"][3],
        None,
        None,
        "problem_reports.read",
    )
    assert copied("cost") == ("AI_STAFF", "AI_COST", old["cost"][3], None, "OWNER", None)
    assert copied("note") == ("MONEY", "MONTH_NOTE", old["note"][3], None, None, "ledger.read")
    # The Manager's copy of a warning, other notices and answers are not reports.
    assert copied("repair_copy") is None and copied("refusal") is None
    assert copied("answer") is None


def test_the_reports_list_by_day_topic_search_and_the_readers_rights(connection: Db) -> None:
    actor, prop = setup(connection)
    owner, staff = _roles(connection, prop)
    saved = _turn_on(connection, prop, actor)
    manager = _a_manager(connection, prop, "ai_office.view", "problem_reports.read")
    _one(
        connection,
        SET_MANAGER,
        (prop, actor, int(saved["version"]), manager, MANAGER_ACCOUNT, "The Manager"),
    )
    other = _a_manager(connection, prop, "ai_office.view")
    today = _today(connection, prop)
    mark = uuid4().hex[:10]
    before = _read(connection, owner, prop)

    _save(
        connection,
        prop,
        f"ai-manager:{uuid4()}",
        "DAILY",
        "DAY_REVIEW",
        en=f"Owner review {mark}",
        km=f"ការពិនិត្យ {mark}",
        reader="OWNER",
    )
    _save(
        connection,
        prop,
        f"ai-manager:{uuid4()}",
        "DAILY",
        "DAY_REVIEW",
        km=f"Manager review {mark}",
        reader="MANAGER",
    )
    _save(
        connection,
        prop,
        f"ai-manager:{uuid4()}",
        "MONEY",
        "BIG_PAYMENT",
        en=f"Big payment {mark} 100% paid",
        right="payments.read",
    )
    _save(
        connection,
        prop,
        f"ai-manager:{uuid4()}",
        "URGENT",
        "URGENT_PROBLEM",
        en=f"Urgent problem {mark}",
        right="problem_reports.read",
    )
    _save(
        connection,
        prop,
        f"ai-manager:{uuid4()}",
        "AI_STAFF",
        "AI_COST",
        en=f"Cost {mark}",
        reader="OWNER",
    )

    seen = _read(connection, owner, prop)
    assert seen["day"] == today.isoformat() and seen["today"] == today.isoformat()
    assert seen["search"] is None and seen["topic"] is None
    mine = [body for body in _bodies(seen) if mark in body]
    # Newest first; the Owner reads the Owner's copy, not the Manager's.
    assert mine == [
        f"Cost {mark}",
        f"Urgent problem {mark}",
        f"Big payment {mark} 100% paid",
        f"Owner review {mark}",
    ]
    for topic, more in (("DAILY", 1), ("MONEY", 1), ("URGENT", 1), ("AI_STAFF", 1)):
        assert seen["counts"].get(topic, 0) == before["counts"].get(topic, 0) + more
    item = next(item for item in seen["items"] if item["body_en"] == f"Owner review {mark}")
    assert item["body_km"] == f"ការពិនិត្យ {mark}" and item["reader"] == "OWNER"
    assert item["topic"] == "DAILY" and item["kind"] == "DAY_REVIEW" and len(item["time"]) == 5

    money = _read(connection, owner, prop, today, "MONEY")
    assert {item["topic"] for item in money["items"]} <= {"MONEY"}
    assert money["counts"] == seen["counts"]  # the counts are of every topic

    # The Manager: the own copy and repairs, no Owner copy, no money, no AI cost.
    by_manager = [body for body in _bodies(_read(connection, manager, prop)) if mark in body]
    assert by_manager == [f"Urgent problem {mark}", f"Manager review {mark}"]
    # Someone else with "AI office" only: none of these.
    assert not [body for body in _bodies(_read(connection, other, prop)) if mark in body]

    # Search: all days, the words in either language, % is a plain letter.
    found = _read(connection, owner, prop, None, None, f"  {mark} ")
    assert found["day"] is None and found["search"] == mark and found["counts"] == {}
    assert len([body for body in _bodies(found) if mark in body]) == 4
    assert _bodies(_read(connection, owner, prop, None, None, f"{mark} 100%")) == [
        f"Big payment {mark} 100% paid"
    ]
    assert _bodies(_read(connection, owner, prop, None, None, f"{mark[:4]}_{mark[5:]}")) == []
    assert _bodies(_read(connection, owner, prop, None, None, f"ការពិនិត្យ {mark}")) == [
        f"Owner review {mark}"
    ]

    # Yesterday: none of today's; staff cannot read; bad days, topics and searches are refused.
    assert not [
        body
        for body in _bodies(_read(connection, owner, prop, today - timedelta(days=1)))
        if mark in body
    ]
    assert refusal(connection, READ, (staff, prop, None, None, None))[0] == "42501"
    for values, hint in (
        ((owner, prop, today + timedelta(days=1), None, None), "OUT_OF_RANGE"),
        ((owner, prop, today - timedelta(days=367), None, None), "OUT_OF_RANGE"),
        ((owner, prop, None, "SERVER", None), "NOT_VALID"),
        ((owner, prop, None, None, "a"), "NOT_VALID"),
        ((owner, prop, None, None, "a" * 101), "NOT_VALID"),
    ):
        assert refusal(connection, READ, values) == ("22023", hint)
