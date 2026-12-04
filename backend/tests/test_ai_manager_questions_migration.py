"""PostgreSQL tests for AI Manager upgrade step 4: questions to employees and the Front desk
hand-over (migration 20270922_476, DL-290).

Owner (AI staff thread, AI Manager upgrade phases 1 to 5 agreed 28 and 29 Nov 2026): the AI
Manager asks the employee who knows about a missing fact in the Staff bot, in office hours only,
at most 3 questions a day, once per thing; the answer shows in the next review and never changes
a record. A question the Tenant helper or the Front desk AI hands over also goes to the Front desk
on duty in the Staff bot with Reply; the answer is shown back with Send and Change, Send answers
through Contact office once and names the employee, and the others' messages say who answered.
With no answer after 2 office hours, the Manager gets it in the AI Manager bot.
"""

from __future__ import annotations

import json
from datetime import date, datetime, timedelta
from pathlib import Path
from typing import Any, cast
from uuid import UUID, uuid4

from alembic.config import Config
from alembic.script import ScriptDirectory

from test_ai_manager_manager_migration import (
    MANAGER_ACCOUNT,
    SET_MANAGER,
    _a_manager,
    _turn_on,
)
from test_ai_manager_reviews_migration import _link, _now, _today, _unit
from test_default_role_bundles_migration import SEED_QUERY
from test_hr_employees_migration import ADD, NEW_ITEMS, id_document
from test_parking_spaces_migration import Db, connection, migrated_database_url, refusal, setup
from test_role_bundle_migration import add_account, assign

__all__ = ["connection", "migrated_database_url"]

REVISION = "20270922_476"
ASK = "SELECT app.ai_manager_ask_employees(%s, %s)"
QUESTION_TAP = "SELECT app.telegram_staff_question_tap(%s, %s, %s, %s, %s, %s, %s)"
HANDOVER_TAP = "SELECT app.telegram_staff_handover_tap(%s, %s, %s, %s, %s, %s, %s)"
STAFF_REPLY = "SELECT app.telegram_staff_reply(%s, %s, %s, %s, %s, %s, %s, %s)"
HANDOVERS_SEND = "SELECT app.front_desk_handovers_send(%s, %s)"
CLOSING = "SELECT app.front_desk_handover_closing(%s, %s)"
CLOSED = "SELECT app.front_desk_handover_closed(%s, %s)"
MANAGER_TAP = "SELECT app.front_desk_manager_tap(%s, %s, %s, %s)"
MANAGER_REPLY = "SELECT app.front_desk_manager_reply(%s, %s, %s, %s, %s)"
QUESTION_FACTS = "SELECT app.ai_manager_question_facts(%s, %s, %s, %s, %s)"
UNDELIVERED = "SELECT app.ai_manager_undelivered(%s, %s)"
CONTACT_PAGE = "SELECT app.telegram_contact_page(%s, %s)"
CLEANER_CHAT, TECH_CHAT, DESK_ONE, DESK_TWO, STRANGER = 630001, 630002, 630003, 630004, 630005
GUEST = 777001
TABLES = (
    "ai_manager_questions",
    "ai_manager_question_events",
    "front_desk_handover_sends",
    "front_desk_reply_events",
    "front_desk_handover_closings",
)


def _one(connection: Db, statement: str, values: tuple[object, ...]) -> Any:
    row = connection.execute(statement, values).fetchone()
    assert row is not None
    return row[0]


def _owner(connection: Db, prop: UUID) -> UUID:
    """An app user with the seeded Owner role: Telegram, Contact office and AI office rights."""
    bundles = connection.execute(SEED_QUERY, (prop,)).fetchone()
    assert bundles is not None
    owner = add_account(connection, "owner")
    assign(connection, owner, UUID(str(bundles[0])), prop)
    return owner


def _service(connection: Db, prop: UUID, owner: UUID) -> UUID:
    """The Telegram bot service (any SERVICE identity stands for it here)."""
    bot = uuid4()
    connection.execute(
        "INSERT INTO app.billing_service_principals (actor_id, property_id, capability, "
        "lifecycle_state, created_by) VALUES (%s, %s, 'billing.generate', 'active', %s)",
        (bot, prop, owner),
    )
    return bot


def _office(connection: Db, prop: UUID, actor: UUID, *, open_now: bool) -> None:
    """Open all day every day, or closed all of today (open on the other days)."""
    weekday = _today(connection, prop).isoweekday()
    days = [day for day in range(1, 8) if open_now or day != weekday]
    connection.execute(
        "INSERT INTO app.office_days (property_id, open_weekdays, morning_opens, morning_closes, "
        "afternoon_opens, afternoon_closes, updated_by) "
        "VALUES (%s, %s::smallint[], '00:00', '12:00', '12:00', '23:59:59.999999', %s) "
        "ON CONFLICT (property_id) DO UPDATE SET open_weekdays = EXCLUDED.open_weekdays, "
        "morning_opens = '00:00', morning_closes = '12:00', afternoon_opens = '12:00', "
        "afternoon_closes = '23:59:59.999999'",
        (prop, days, actor),
    )


def _worker(
    connection: Db,
    owner: UUID,
    prop: UUID,
    names: tuple[str, str],
    job: str,
    chat: int | None,
    today: date,
) -> UUID:
    """An employee with the job, linked to the Staff bot, who works today."""
    job_id = _one(connection, "SELECT id FROM app.job_titles WHERE code = %s", (job,))
    form = {
        "name_en": names[0],
        "name_km": names[1],
        "job_title_id": str(job_id),
        "shift_code": "MORNING",
        # The usual day off is tomorrow, so the employee works today.
        "usual_day_off": today.isoweekday() % 7 + 1,
        "start_date": str(today - timedelta(days=60)),
        "identity": {
            "id_type": "NATIONAL_ID",
            "id_number": f"T{uuid4().hex[:12].upper()}",
            "date_of_birth": "1995-04-14",
            "home_address": "Sample street, Phnom Penh",
            "place_of_birth": "Kandal",
        },
        "id_document": id_document(),
        # DL-356: Add employee also needs these (migration 20271005_492).
        **NEW_ITEMS,
    }
    employee = UUID(str(_one(connection, ADD, (prop, json.dumps(form), owner))))
    if chat is not None:
        _link(connection, owner, prop, employee, chat)
    return employee


def _cleaning(
    connection: Db, prop: UUID, unit: UUID, day: date, cleaner: UUID, actor: UUID, kind: str
) -> UUID:
    return UUID(
        str(
            _one(
                connection,
                "INSERT INTO app.housekeeping_tasks (property_id, unit_id, task_on, kind, "
                "assigned_to, assigned_at, assigned_by, created_by) "
                "VALUES (%s, %s, %s, %s, %s, statement_timestamp(), %s, %s) RETURNING id",
                (prop, unit, day, kind, cleaner, actor, actor),
            )
        )
    )


def _repair(connection: Db, actor: UUID, prop: UUID, unit: UUID, technician: str) -> str:
    """A normal repair opened 4 days ago with a Technician's name on its visit."""
    number = f"PR{uuid4().int % 10**8:08d}"
    connection.execute(
        "INSERT INTO app.problem_reports (property_id, report_number, kind, unit_id, "
        "problem_type_id, description, urgent, source, status, technician, visit_on, "
        "visit_at, created_by, created_at) VALUES (%s, %s, 'UNIT', %s, (SELECT id FROM "
        "app.problem_types WHERE NOT always_urgent ORDER BY sort_order LIMIT 1), 'Leak', false, "
        "'PHONE', 'PLANNED', %s, current_date, '09:00', %s, "
        "statement_timestamp() - interval '4 days')",
        (prop, number, unit, technician, actor),
    )
    return number


def _sent(connection: Db, outbox: object, message_id: int, service: UUID) -> None:
    """Telegram took the message: it now has Telegram's id (as the send job saves it)."""
    connection.execute(
        "INSERT INTO app.telegram_outbox_attempts (outbox_id, attempt_number, outcome, "
        "telegram_message_id, created_by) VALUES (%s, 1, 'SENT', %s, %s)",
        (outbox, message_id, service),
    )


def _outbox(connection: Db, chat: int, like: str = "staff.%") -> list[dict[str, Any]]:
    rows = connection.execute(
        "SELECT id, text_code, details, buttons, keyboard, dedupe_key FROM app.telegram_outbox "
        "WHERE bot_code = 'STAFF' AND chat_id = %s AND text_code LIKE %s "
        "ORDER BY created_at, id",
        (chat, like),
    ).fetchall()
    return [
        dict(zip(("id", "code", "details", "buttons", "keyboard", "dedupe"), row, strict=True))
        for row in rows
    ]


def _handover(
    connection: Db, prop: UUID, actor: UUID, received: datetime, words: str = "Is parking free?"
) -> UUID:
    """A new customer's question the Front desk AI handed over to Contact office."""
    inbound = _one(
        connection,
        "INSERT INTO app.telegram_inbound_events (property_id, relay_item_id, bot_code, kind, "
        "chat_id, received_at, created_by) VALUES (%s, %s, 'CUSTOMER', 'message', %s, %s, %s) "
        "RETURNING id",
        (prop, f"item-{uuid4().hex[:20]}", GUEST, received, actor),
    )
    contact = UUID(
        str(
            _one(
                connection,
                "INSERT INTO app.telegram_contact_messages (property_id, inbound_event_id, "
                "bot_code, telegram_user_id, chat_id, language, sender_name, message, "
                "received_at, created_by) VALUES (%s, %s, 'CUSTOMER', %s, %s, 'zh', "
                "'Walk-in Guest', %s, %s, %s) RETURNING id",
                (prop, inbound, GUEST, GUEST, words, received, actor),
            )
        )
    )
    question, handoff = uuid4(), uuid4()
    for message_id, kind, reply_to, reason in (
        (question, "QUESTION", None, None),
        (handoff, "HANDOFF", question, "NOT_KNOWN"),
    ):
        connection.execute(
            "INSERT INTO app.front_desk_ai_messages (id, property_id, occurred_at, kind, "
            "telegram_user_id, chat_id, language, reply_to, body, reason) "
            "VALUES (%s, %s, %s, %s, %s, %s, 'zh', %s, %s, %s)",
            (message_id, prop, received, kind, GUEST, GUEST, reply_to, words, reason),
        )
    connection.execute(
        "INSERT INTO app.front_desk_ai_handovers (contact_message_id, ai_message_id, reason, "
        "summary, message_km, created_at) VALUES (%s, %s, 'NOT_KNOWN', "
        "'Asks if parking is free', 'តើចំណតឡានឥតគិតថ្លៃទេ?', %s)",
        (contact, handoff, received),
    )
    return contact


def test_questions_migration_follows_475_and_is_forward_only(connection: Db) -> None:
    scripts = ScriptDirectory.from_config(Config(str(Path(__file__).parents[1] / "alembic.ini")))
    assert scripts.get_heads() == ["20271005_492"]  # step 5 (DL-290) follows 476
    revision = scripts.get_revision(REVISION)
    assert revision is not None and revision.down_revision == "20270920_475"
    source = Path(str(revision.path)).read_text(encoding="utf-8")
    assert "forward-only" in source and "DROP " not in source
    for table in TABLES:
        assert connection.execute(
            "SELECT has_table_privilege('prm_runtime', %s, 'SELECT'), "
            "has_table_privilege('prm_runtime', %s, 'INSERT'), "
            "has_table_privilege('prm_runtime', %s, 'UPDATE')",
            (f"app.{table}", f"app.{table}", f"app.{table}"),
        ).fetchone() == (True, False, False)
    for name in (
        "ai_manager_ask_employees",
        "telegram_staff_question_tap",
        "telegram_staff_handover_tap",
        "telegram_staff_reply",
        "front_desk_handovers_send",
        "front_desk_manager_tap",
        "front_desk_manager_reply",
        "ai_manager_question_facts",
    ):
        assert _one(
            connection,
            "SELECT bool_and(has_function_privilege('prm_runtime', oid, 'EXECUTE')) "
            "FROM pg_proc WHERE proname = %s",
            (name,),
        ), name
    for name in ("ai_office_open", "front_desk_on_duty", "front_desk_handover_card"):
        assert not _one(
            connection,
            "SELECT bool_or(has_function_privilege('prm_runtime', oid, 'EXECUTE')) "
            "FROM pg_proc WHERE proname = %s",
            (name,),
        ), name


def test_the_review_asks_who_knows_in_office_hours_at_most_three_a_day_and_once(
    connection: Db,
) -> None:
    actor, prop = setup(connection)
    owner = _owner(connection, prop)
    today = _today(connection, prop)
    cleaner = _worker(
        connection, owner, prop, ("Sample Srey", "ស្រី"), "CLEANER", CLEANER_CHAT, today
    )
    tech = _worker(connection, owner, prop, ("Sample Dara", "ដារា"), "TECHNICIAN", TECH_CHAT, today)
    unit, unit_number = _unit(connection, owner, prop)
    yesterday, two_days, three_days = (
        _cleaning(connection, prop, unit, today - timedelta(days=days), cleaner, actor, kind)
        for days, kind in ((1, "CHANGE_OVER"), (2, "CHANGE_OVER"), (3, "CHANGE_OVER"))
    )
    _cleaning(connection, prop, unit, today - timedelta(days=3), cleaner, actor, "DAILY_CLEAN")
    _cleaning(connection, prop, unit, today - timedelta(days=5), cleaner, actor, "DAILY_CLEAN")
    repair = _repair(connection, actor, prop, unit, "sample dara")
    _repair(connection, actor, prop, unit, "Somebody Unknown")  # no employee by that name
    _office(connection, prop, actor, open_now=True)

    def questions() -> list[tuple[Any, ...]]:
        return connection.execute(
            "SELECT item_key, area, employee_id, asked_on, body_en, body_km "
            "FROM app.ai_manager_questions WHERE property_id = %s AND employee_id IN (%s, %s) "
            "ORDER BY created_at, item_key",
            (prop, cleaner, tech),
        ).fetchall()

    # Only while the AI Manager is on.
    assert _one(connection, ASK, (prop, owner)) == 0
    _turn_on(connection, prop, actor)
    # Only in office hours.
    _office(connection, prop, actor, open_now=False)
    assert _one(connection, ASK, (prop, owner)) == 0 and questions() == []
    _office(connection, prop, actor, open_now=True)

    assert _one(connection, ASK, (prop, owner)) >= 4
    asked = questions()
    mine = [row for row in asked if row[2] == cleaner]
    # At most 3 a day to one person, the oldest cleaning first; 5 days ago is too old to ask.
    assert len(mine) == 3
    keys = {row[0] for row in mine}
    assert {f"cleaning:{two_days}", f"cleaning:{three_days}"} <= keys
    assert f"cleaning:{yesterday}" not in keys
    assert all(row[1] == "CLEANING" and row[3] == today for row in mine)
    first = mine[0]
    assert first[4].startswith(f"Unit {unit_number}: cleaning on ")
    assert first[5].endswith("តើបានសម្អាតហើយឬនៅ?")
    [about_repair] = [row for row in asked if row[2] == tech]
    assert about_repair[0] == f"repair:{repair}" and about_repair[1] == "REPAIRS"
    assert about_repair[4] == f"Repair {repair} (Unit {unit_number}) is open 4 days. Is it fixed?"

    sent = _outbox(connection, CLEANER_CHAT, "staff.ask")
    assert len(sent) == 3
    found = connection.execute(
        "SELECT id, body_km FROM app.ai_manager_questions WHERE outbox_id = %s",
        (sent[0]["id"],),
    ).fetchone()
    assert found is not None
    question_id = found[0]
    assert sent[0]["details"] == {"question": found[1]}
    assert sent[0]["dedupe"] == f"ai-question:{question_id}"
    assert sent[0]["buttons"] == [
        [
            {"text": "✅ បាទ/ចាស", "callback_data": f"aq:yes:{question_id}"},
            {"text": "❌ ទេ", "callback_data": f"aq:no:{question_id}"},
        ],
        [{"text": "✍️ សរសេរចម្លើយ", "callback_data": f"aq:say:{question_id}"}],
    ]
    # Never the same thing to the same person again, and no 4th question today.
    assert _one(connection, ASK, (prop, owner)) == 0
    assert len(questions()) == len(asked)

    # The rules hold even for a direct insert.
    outbox = _one(
        connection,
        "INSERT INTO app.telegram_outbox (property_id, bot_code, chat_id, text_code, language, "
        "created_by) VALUES (%s, 'STAFF', %s, 'staff.ask', 'km', %s) RETURNING id",
        (prop, CLEANER_CHAT, owner),
    )
    insert = (
        "INSERT INTO app.ai_manager_questions (property_id, item_key, area, employee_id, "
        "asked_on, body_en, body_km, outbox_id, created_by) "
        "VALUES (%s, %s, 'CLEANING', %s, %s, 'Was it cleaned?', 'សម្អាតហើយឬនៅ?', %s, %s)"
    )
    assert (
        refusal(connection, insert, (prop, "cleaning:x1", cleaner, today, outbox, owner))[0]
        == "23514"
    )  # a 4th question today
    assert (
        refusal(
            connection,
            insert,
            (prop, "cleaning:x2", tech, today - timedelta(days=1), outbox, owner),
        )[0]
        == "23514"
    )  # asked on another day
    _office(connection, prop, actor, open_now=False)
    assert (
        refusal(connection, insert, (prop, "cleaning:x3", tech, today, outbox, owner))[0] == "23514"
    )  # outside office hours
    assert (
        refusal(
            connection,
            "UPDATE app.ai_manager_questions SET body_en = 'Changed' WHERE id = %s",
            (question_id,),
        )[0]
        == "55000"
    )
    # Only an account with the Telegram right asks.
    nobody = add_account(connection, "manager")  # no role: no rights
    assert refusal(connection, ASK, (prop, nobody))[0] == "42501"


def test_yes_no_or_written_answers_count_once_and_show_in_the_review_facts(
    connection: Db,
) -> None:
    actor, prop = setup(connection)
    owner = _owner(connection, prop)
    service = _service(connection, prop, owner)
    today = _today(connection, prop)
    cleaner = _worker(
        connection, owner, prop, ("Sample Srey", "ស្រី"), "CLEANER", CLEANER_CHAT, today
    )
    _worker(connection, owner, prop, ("Sample Other", "ផ្សេង"), "CLEANER", STRANGER, today)
    unit, _number = _unit(connection, owner, prop)
    for days in (1, 2, 3):
        _cleaning(
            connection, prop, unit, today - timedelta(days=days), cleaner, actor, "CHANGE_OVER"
        )
    _office(connection, prop, actor, open_now=True)
    _turn_on(connection, prop, actor)
    assert _one(connection, ASK, (prop, owner)) >= 3
    rows = connection.execute(
        "SELECT id, item_key FROM app.ai_manager_questions WHERE employee_id = %s "
        "ORDER BY created_at, item_key",
        (cleaner,),
    ).fetchall()
    (yes_id, yes_key), (said_id, said_key), (quiet_id, quiet_key) = rows

    def tap(user: int, data: str, inbound: str | None = None) -> dict[str, Any]:
        values = (prop, inbound or uuid4().hex, user, user, data, service, owner)
        return cast(dict[str, Any], _one(connection, QUESTION_TAP, values))

    def reply(reply_to: int, text: str, user: int = CLEANER_CHAT) -> dict[str, Any]:
        values = (prop, uuid4().hex, user, user, reply_to, text, service, owner)
        return cast(dict[str, Any], _one(connection, STAFF_REPLY, values))

    assert tap(CLEANER_CHAT, "tk:done:" + str(yes_id)) == {"result": "NOT_A_QUESTION"}
    assert tap(STRANGER, f"aq:yes:{yes_id}")["result"] == "NOT_YOURS"
    assert tap(CLEANER_CHAT, f"aq:yes:{uuid4()}")["result"] == "NOT_YOURS"
    assert tap(CLEANER_CHAT, f"aq:yes:{yes_id}") == {"result": "SAVED", "question_id": str(yes_id)}
    assert tap(CLEANER_CHAT, f"aq:no:{yes_id}")["result"] == "ANSWERED"  # the first answer counts
    codes = [row["code"] for row in _outbox(connection, CLEANER_CHAT, "staff.ask_%")]
    assert codes == ["staff.ask_not_yours", "staff.ask_thanks", "staff.ask_answered"]
    assert [row["code"] for row in _outbox(connection, STRANGER, "staff.ask_%")] == [
        "staff.ask_not_yours"
    ]

    # Write an answer: the reply box, then the typed words.
    inbound = uuid4().hex
    assert tap(CLEANER_CHAT, f"aq:say:{said_id}", inbound)["result"] == "ASKED"
    assert tap(CLEANER_CHAT, f"aq:say:{said_id}", inbound)["result"] == "ASKED"  # tried again
    [write] = _outbox(connection, CLEANER_CHAT, "staff.ask_write")
    assert write["keyboard"] == "force_reply"
    _sent(connection, write["id"], 9101, service)
    assert reply(9100, "Yes")["result"] == "NOT_A_REPLY"
    assert reply(9101, "Yes", user=STRANGER)["result"] == "NOT_A_REPLY"  # another chat
    assert reply(9101, "   ")["result"] == "ASKED_AGAIN"
    saved = reply(9101, "  Cleaned at 9,\n the towels   are missing ")
    assert saved == {"result": "SAVED", "question_id": str(said_id)}
    assert reply(9101, "Again")["result"] == "ANSWERED"
    answers = connection.execute(
        "SELECT question_id, answer, note FROM app.ai_manager_question_events "
        "WHERE event = 'ANSWERED' AND question_id IN (%s, %s, %s) ORDER BY occurred_at",
        (yes_id, said_id, quiet_id),
    ).fetchall()
    assert answers == [
        (yes_id, "YES", None),
        (said_id, "TEXT", "Cleaned at 9, the towels are missing"),
    ]
    # An answer never changes a record: the cleaning is still To do.
    assert (
        _one(
            connection,
            "SELECT count(*) FROM app.housekeeping_tasks "
            "WHERE assigned_to = %s AND status = 'TO_DO'",
            (cleaner,),
        )
        == 3
    )

    now = _now(connection)
    facts = _one(connection, QUESTION_FACTS, (owner, prop, [prop], now, today))
    assert facts["team"]["QUESTIONS"]["asked"] >= 3
    assert facts["team"]["QUESTIONS"]["answered"] >= 2
    shown = facts["answers"]
    assert shown[yes_key] | {"asked_at": None, "answered_at": None} == {
        "employee": "Sample Srey",
        "asked_at": None,
        "status": "ANSWERED",
        "answer": "YES",
        "note": None,
        "answered_at": None,
        "time": shown[yes_key]["time"],
    }
    assert shown[said_key]["note"] == "Cleaned at 9, the towels are missing"
    assert shown[quiet_key]["status"] == "WAITING"
    # No answer after 2 office hours (the office is open all day here).
    later = _one(connection, QUESTION_FACTS, (owner, prop, [prop], now + timedelta(hours=3), today))
    assert later["answers"][quiet_key]["status"] == "NO_ANSWER"
    assert later["team"]["QUESTIONS"]["no_answer"] >= 1
    # Only the bot service records the answers.
    values = (prop, uuid4().hex, CLEANER_CHAT, CLEANER_CHAT, f"aq:yes:{quiet_id}", owner, owner)
    assert refusal(connection, QUESTION_TAP, values)[0] == "42501"


def test_a_hand_over_goes_to_the_front_desk_on_duty_and_is_answered_once(
    connection: Db,
) -> None:
    actor, prop = setup(connection)
    owner = _owner(connection, prop)
    service = _service(connection, prop, owner)
    today = _today(connection, prop)
    sophea = _worker(
        connection, owner, prop, ("Sample Sophea", "សុភា"), "FRONT_DESK", DESK_ONE, today
    )
    _worker(connection, owner, prop, ("Sample Vanna", "វណ្ណា"), "FRONT_DESK", DESK_TWO, today)
    _worker(connection, owner, prop, ("Sample Cleaner", "ក្លីន"), "CLEANER", STRANGER, today)
    _office(connection, prop, actor, open_now=True)
    now = _now(connection)
    contact = _handover(connection, prop, actor, now - timedelta(minutes=5), "停车免费吗?")

    # Only while the AI Manager is on, and only in office hours.
    assert _one(connection, HANDOVERS_SEND, (prop, owner)) == 0
    _turn_on(connection, prop, actor)
    _office(connection, prop, actor, open_now=False)
    assert _one(connection, HANDOVERS_SEND, (prop, owner)) == 0
    _office(connection, prop, actor, open_now=True)

    # Nobody checked in: every linked Front desk employee gets it.
    assert _one(connection, HANDOVERS_SEND, (prop, owner)) >= 2
    [one] = _outbox(connection, DESK_ONE, "staff.handover%")
    [two] = _outbox(connection, DESK_TWO, "staff.handover%")
    assert _outbox(connection, STRANGER, "staff.handover%") == []
    assert one["code"] == "staff.handover_translated"
    assert one["details"] == {
        "source": "Front desk AI",
        "who": "Walk-in Guest · អតិថិជនថ្មី",
        "summary": "Asks if parking is free",
        "words": "停车免费吗?",
        "translated": "តើចំណតឡានឥតគិតថ្លៃទេ?",
    }
    assert one["buttons"] == [[{"text": "✍️ ឆ្លើយ", "callback_data": f"fd:say:{contact}"}]]
    assert one["dedupe"] == f"handover:{contact}:{sophea}"
    assert _one(connection, HANDOVERS_SEND, (prop, owner)) == 0  # sent once

    # Someone checked in: a later hand-over goes only to whoever is on duty.
    connection.execute(
        "INSERT INTO app.attendance_scans (employee_id, work_date, direction, method, place_id, "
        "scanned_at, needs_check, telegram_user_id, created_by) VALUES (%s, %s, 'IN', 'PHONE', "
        "(SELECT id FROM app.attendance_places ORDER BY sort_order LIMIT 1), %s, false, %s, %s)",
        (sophea, today, now - timedelta(minutes=30), DESK_ONE, service),
    )
    _handover(connection, prop, actor, now - timedelta(minutes=1), "Wifi password?")
    assert _one(connection, HANDOVERS_SEND, (prop, owner)) >= 1
    assert len(_outbox(connection, DESK_ONE, "staff.handover%")) == 2
    assert len(_outbox(connection, DESK_TWO, "staff.handover%")) == 1

    def tap(user: int, data: str, inbound: str | None = None) -> dict[str, Any]:
        values = (prop, inbound or uuid4().hex, user, user, data, service, owner)
        return cast(dict[str, Any], _one(connection, HANDOVER_TAP, values))

    def reply(reply_to: int, text: str, user: int = DESK_ONE) -> dict[str, Any]:
        values = (prop, uuid4().hex, user, user, reply_to, text, service, owner)
        return cast(dict[str, Any], _one(connection, STAFF_REPLY, values))

    assert tap(DESK_ONE, "aq:yes:" + str(contact)) == {"result": "NOT_A_HANDOVER"}
    assert tap(STRANGER, f"fd:say:{contact}")["result"] == "NOT_YOURS"
    assert tap(DESK_ONE, f"fd:say:{uuid4()}")["result"] == "NOT_YOURS"
    assert tap(DESK_ONE, f"fd:say:{contact}") == {
        "result": "ASKED",
        "contact_message_id": str(contact),
    }
    [write] = _outbox(connection, DESK_ONE, "staff.handover_write")
    assert write["keyboard"] == "force_reply"
    assert write["details"] == {"who": "Walk-in Guest · អតិថិជនថ្មី"}
    _sent(connection, write["id"], 9201, service)
    assert reply(9201, "x" * 601)["result"] == "ASKED_AGAIN"
    [too_long] = _outbox(connection, DESK_ONE, "staff.handover_too_long")
    _sent(connection, too_long["id"], 9202, service)
    first = reply(9201, "Yes, parking is free.")
    assert first["result"] == "DRAFT"
    second = reply(9202, "  Yes,   parking is free for guests. ")
    assert second["result"] == "DRAFT"
    drafts = _outbox(connection, DESK_ONE, "staff.handover_draft")
    assert [row["details"]["text"] for row in drafts] == [
        "Yes, parking is free.",
        "Yes, parking is free for guests.",
    ]
    old, new = (row["buttons"][0][0]["callback_data"] for row in drafts)
    assert drafts[1]["buttons"][0][1] == {"text": "✏️ កែ", "callback_data": f"fd:edit:{contact}"}
    assert tap(DESK_ONE, old)["result"] == "OLD_DRAFT"  # only the newest draft is sent
    assert tap(DESK_TWO, new)["result"] == "NOT_YOURS"
    sent = tap(DESK_ONE, new)
    assert sent == {"result": "SENT", "contact_message_id": str(contact)}
    # Contact office answered it once, from the office, and names Sophea.
    answer = connection.execute(
        "SELECT how, answer, answered_by FROM app.telegram_contact_answers WHERE message_id = %s",
        (contact,),
    ).fetchone()
    assert answer == ("TELEGRAM", "Yes, parking is free for guests.", owner)
    assert connection.execute(
        "SELECT text_code, details FROM app.telegram_outbox WHERE bot_code = 'CUSTOMER' "
        "AND chat_id = %s",
        (GUEST,),
    ).fetchall() == [("contact.reply", {"text": "Yes, parking is free for guests."})]
    page = _one(connection, CONTACT_PAGE, (prop, owner))
    shown = json.dumps(page, ensure_ascii=False)
    assert '"via": "STAFF_BOT"' in shown and '"by": "Sample Sophea"' in shown
    assert (
        _one(
            connection,
            "SELECT count(*) FROM app.audit_events WHERE entity_id = %s "
            "AND action = 'telegram_contact.staff_answer'",
            (contact,),
        )
        == 1
    )
    # Everybody else now hears who answered.
    assert tap(DESK_ONE, new)["result"] == "ANSWERED"
    assert tap(DESK_TWO, f"fd:say:{contact}")["result"] == "ANSWERED"
    [answered] = _outbox(connection, DESK_TWO, "staff.handover_answered")
    assert answered["details"]["name"] == "សុភា"
    assert reply(9201, "Late answer")["result"] == "ANSWERED"

    # The hand-over messages of an answered question are edited "Answered by ...".
    _sent(connection, one["id"], 9301, service)
    _sent(connection, two["id"], 9302, service)
    closing = [
        row
        for row in _one(connection, CLOSING, (prop, owner))
        if row["chat_id"] in (DESK_ONE, DESK_TWO)
    ]
    assert sorted((row["chat_id"], row["telegram_message_id"]) for row in closing) == [
        (DESK_ONE, 9301),
        (DESK_TWO, 9302),
    ]
    assert {row["answered_by"] for row in closing} == {"សុភា"}
    assert closing[0]["text_code"] == "staff.handover_translated"
    for row in closing:
        assert _one(connection, CLOSED, (row["send_id"], "EDITED")) is True
        assert _one(connection, CLOSED, (row["send_id"], "EDITED")) is False
    assert not [
        row
        for row in _one(connection, CLOSING, (prop, owner))
        if row["chat_id"] in (DESK_ONE, DESK_TWO)
    ]
    assert refusal(connection, CLOSED, (closing[0]["send_id"], "LOST"))[0] == "22023"
    # Only the bot service records the taps.
    values = (prop, uuid4().hex, DESK_ONE, DESK_ONE, f"fd:say:{contact}", owner, owner)
    assert refusal(connection, HANDOVER_TAP, values)[0] == "42501"


def test_after_two_office_hours_the_manager_answers_from_the_ai_manager_bot(
    connection: Db,
) -> None:
    actor, prop = setup(connection)
    owner = _owner(connection, prop)
    _office(connection, prop, actor, open_now=True)
    saved = _turn_on(connection, prop, actor)
    manager = _a_manager(connection, prop, "ai_office.view", "telegram.contact")
    _one(
        connection,
        SET_MANAGER,
        (prop, actor, int(saved["version"]), manager, MANAGER_ACCOUNT, "Dara is the Manager"),
    )
    now = _now(connection)
    late = _handover(connection, prop, actor, now - timedelta(hours=3), "停车免费吗?")
    fresh = _handover(connection, prop, actor, now - timedelta(minutes=10), "Wifi?")

    assert _one(connection, HANDOVERS_SEND, (prop, owner)) >= 1
    sends = connection.execute(
        "SELECT contact_message_id, ai_message_id FROM app.front_desk_handover_sends "
        "WHERE recipient = 'MANAGER' AND contact_message_id IN (%s, %s)",
        (late, fresh),
    ).fetchall()
    assert [row[0] for row in sends] == [late]  # only the one waiting 2 office hours
    message_id = sends[0][1]
    body = _one(
        connection,
        "SELECT body FROM app.ai_manager_messages WHERE id = %s AND kind = 'HANDOVER' "
        "AND chat_role = 'MANAGER' AND telegram_user_id = %s",
        (message_id, MANAGER_ACCOUNT),
    )
    assert body.startswith("គ្មាននរណាឆ្លើយសំណួរនេះ")
    assert "Walk-in Guest · អតិថិជនថ្មី (Front desk AI)" in body
    assert "«តើចំណតឡានឥតគិតថ្លៃទេ?»" in body  # the Khmer words for the Manager
    _one(connection, HANDOVERS_SEND, (prop, owner))
    assert (
        _one(
            connection,
            "SELECT count(*) FROM app.front_desk_handover_sends WHERE recipient = 'MANAGER' "
            "AND contact_message_id = %s",
            (late,),
        )
        == 1
    )  # sent once

    since = now - timedelta(hours=1)

    def waiting() -> dict[str, dict[str, Any]]:
        return {row["id"]: row for row in _one(connection, UNDELIVERED, (prop, since))}

    card = waiting()[str(message_id)]
    assert card["kind"] == "HANDOVER" and card["contact_message_id"] == str(late)
    assert card["reply_box"] is False and card["draft_id"] is None

    def delivered(message: object, telegram_id: int) -> None:
        connection.execute(
            "INSERT INTO app.ai_manager_deliveries (message_id, outcome, telegram_message_id) "
            "VALUES (%s, 'SENT', %s)",
            (message, telegram_id),
        )

    delivered(message_id, 501)

    def tap(data: str, who: UUID = manager) -> dict[str, Any]:
        return cast(dict[str, Any], _one(connection, MANAGER_TAP, (prop, data, uuid4().hex, who)))

    # Only the Manager answers here.
    assert refusal(connection, MANAGER_TAP, (prop, f"am:fd:say:{late}", "t1", owner))[0] == "42501"
    assert tap("am:give:1") == {"result": "NOT_A_HANDOVER"}
    assert tap(f"am:fd:say:{fresh}")["result"] == "NOT_YOURS"
    asked = tap(f"am:fd:say:{late}")
    assert asked == {"result": "ASKED", "contact_message_id": str(late)}
    prompts = [row for row in waiting().values() if row["reply_box"]]
    [prompt] = prompts
    assert prompt["kind"] == "NOTICE" and prompt["contact_message_id"] == str(late)
    assert prompt["body"].startswith("✍️ សូមសរសេរចម្លើយទៅ Walk-in Guest")
    delivered(prompt["id"], 502)

    def reply(reply_to: int, text: str) -> dict[str, Any]:
        values = (prop, reply_to, text, f"m{MANAGER_ACCOUNT}-{uuid4().int % 10**6}", manager)
        return cast(dict[str, Any], _one(connection, MANAGER_REPLY, values))

    assert reply(999, "Yes")["result"] == "NOT_A_REPLY"
    assert reply(502, "x" * 601)["result"] == "ASKED_AGAIN"
    draft = reply(502, "Yes, it is free.")
    assert draft == {"result": "DRAFT", "contact_message_id": str(late)}
    shown = [row for row in waiting().values() if row["draft_id"]]
    [draft_message] = shown
    assert draft_message["body"].startswith("ចម្លើយរបស់អ្នកទៅ Walk-in Guest")
    assert "Yes, it is free." in draft_message["body"]
    sent = tap(f"am:fd:send:{draft_message['draft_id']}")
    assert sent == {"result": "SENT", "contact_message_id": str(late)}
    assert connection.execute(
        "SELECT how, answer, answered_by FROM app.telegram_contact_answers WHERE message_id = %s",
        (late,),
    ).fetchone() == ("TELEGRAM", "Yes, it is free.", manager)
    assert tap(f"am:fd:send:{draft_message['draft_id']}")["result"] == "ANSWERED"
    page = json.dumps(_one(connection, CONTACT_PAGE, (prop, owner)), ensure_ascii=False)
    assert '"via": "MANAGER_BOT"' in page
    assert (
        _one(
            connection,
            "SELECT count(*) FROM app.audit_events WHERE entity_id = %s "
            "AND action = 'telegram_contact.manager_answer'",
            (late,),
        )
        == 1
    )
    notices = [
        row["body"]
        for row in waiting().values()
        if row["kind"] == "NOTICE" and not row["reply_box"] and not row["draft_id"]
    ]
    assert any(body.startswith("បានផ្ញើទៅ Walk-in Guest") for body in notices)
    assert any(body.startswith("សំណួរនេះបានឆ្លើយរួចហើយ") for body in notices)

    # A hand-over answered before it reaches the Manager is not sent.
    another = _handover(connection, prop, actor, now - timedelta(hours=4), "Breakfast?")
    _one(connection, HANDOVERS_SEND, (prop, owner))
    handed = _one(
        connection,
        "SELECT ai_message_id FROM app.front_desk_handover_sends WHERE recipient = 'MANAGER' "
        "AND contact_message_id = %s",
        (another,),
    )
    connection.execute(
        "INSERT INTO app.telegram_contact_answers (message_id, how, answer, answered_by) "
        "VALUES (%s, 'PHONE', 'Called back', %s)",
        (another, owner),
    )
    assert str(handed) not in waiting()


def test_no_hand_over_to_a_manager_who_may_not_answer_contact_office(connection: Db) -> None:
    actor, prop = setup(connection)
    owner = _owner(connection, prop)
    _office(connection, prop, actor, open_now=True)
    saved = _turn_on(connection, prop, actor)
    manager = _a_manager(connection, prop)  # AI office only, no Contact office right
    _one(
        connection,
        SET_MANAGER,
        (prop, actor, int(saved["version"]), manager, MANAGER_ACCOUNT, "Dara is the Manager"),
    )
    late = _handover(connection, prop, actor, _now(connection) - timedelta(hours=3))
    _one(connection, HANDOVERS_SEND, (prop, owner))
    assert not connection.execute(
        "SELECT 1 FROM app.front_desk_handover_sends WHERE recipient = 'MANAGER' "
        "AND contact_message_id = %s",
        (late,),
    ).fetchone()
