"""PostgreSQL tests for AI Manager upgrade step 3: suggestion cards and staff tasks
(migration 20270920_475, DL-289).

Owner (AI staff thread, AI Manager upgrade phases 1 to 5 agreed 28 and 29 Nov 2026): after each
review the AI Manager sends up to 5 suggestion cards with Give task, Change and Not now; the first
tap wins. Give task sends the task to the employee in the Staff bot in Khmer, with Done and
Cannot do; Cannot do asks "Why?" and the note goes at once to the person who gave the task. A
task still open on its due day gets one reminder at 09:00. Not now: the same thing is not
suggested again for 3 days unless it gets more urgent. A card nobody taps closes at the end of
the next day.
"""

from __future__ import annotations

import json
from datetime import date, datetime, time, timedelta
from pathlib import Path
from typing import Any, cast
from uuid import UUID, uuid4

from alembic.config import Config
from alembic.script import ScriptDirectory

from test_ai_manager_manager_migration import (
    MANAGER_ACCOUNT,
    OWNER_ACCOUNT,
    SET_MANAGER,
    _a_manager,
    _turn_on,
)
from test_ai_manager_reviews_migration import _employee, _link, _now, _today, _unit, _zone
from test_default_role_bundles_migration import SEED_QUERY
from test_parking_spaces_migration import Db, connection, migrated_database_url, refusal, setup
from test_role_bundle_migration import add_account, assign

__all__ = ["connection", "migrated_database_url"]

REVISION = "20270920_475"
SUGGEST = "SELECT app.ai_manager_suggest(%s, %s, %s::jsonb, %s)"
RECORD_CARD = "SELECT app.record_ai_manager_card(%s, %s, %s, %s, %s, %s, %s)"
CARD = "SELECT app.ai_manager_card(%s, %s, %s, %s)"
CHANGE = "SELECT app.ai_manager_change_card(%s, %s, %s, %s, %s, %s)"
DECIDE = "SELECT app.ai_manager_decide(%s, %s, %s, %s, %s)"
CLOSING = "SELECT app.ai_manager_closing_cards(%s, %s)"
CLOSED = "SELECT app.ai_manager_card_closed(%s, %s)"
WORK_TAP = "SELECT app.telegram_staff_work_tap(%s, %s, %s, %s, %s, %s, %s)"
WORK_NOTE = "SELECT app.telegram_staff_work_note(%s, %s, %s, %s, %s, %s, %s, %s)"
REMINDERS = "SELECT app.staff_task_reminders(%s, %s, %s)"
TASK_FACTS = "SELECT app.ai_manager_task_facts(%s, %s, %s, %s, %s)"
STAFF_TASKS = "SELECT app.ai_manager_staff_tasks(%s, %s, %s, %s)"
UNDELIVERED = "SELECT app.ai_manager_undelivered(%s, %s)"
WORKER, OTHER = 620001, 620002
TABLES = (
    "ai_manager_suggestions",
    "ai_manager_cards",
    "ai_manager_card_closings",
    "ai_manager_suggestion_changes",
    "staff_tasks",
    "staff_task_events",
    "ai_manager_suggestion_decisions",
)


def _one(connection: Db, statement: str, values: tuple[object, ...]) -> Any:
    row = connection.execute(statement, values).fetchone()
    assert row is not None
    return row[0]


def _owner(connection: Db, prop: UUID) -> UUID:
    """An app user with the seeded Owner role: AI office, Give tasks and Telegram rights."""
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


def _work_day(today: date) -> date:
    """Today, or tomorrow when today is Sunday (the sample cleaners' usual day off)."""
    return today if today.isoweekday() != 7 else today + timedelta(days=1)


def _item(key: str, rank: int = 2, **change: Any) -> dict[str, Any]:
    return {
        "key": key,
        "kind": "REPAIR_OPEN",
        "area": "REPAIRS",
        "rank": rank,
        "text_en": "The water leak is open for 3 days.",
        "text_km": "ទឹកលេចនៅបើក ៣ ថ្ងៃ។",
        "title_en": "Fix the water leak",
        "title_km": "ជួសជុលទឹកលេច",
        "employee_id": None,
        "due_on": None,
        "unit": None,
    } | change


def _suggest(
    connection: Db, prop: UUID, actor: UUID, *items: dict[str, Any], source: str = "REVIEW"
) -> dict[str, Any]:
    return cast(
        dict[str, Any], _one(connection, SUGGEST, (prop, source, json.dumps(list(items)), actor))
    )


def _key() -> str:
    return f"repair:PR{uuid4().int % 10**8:08d}"


def _people(connection: Db, owner: UUID, prop: UUID, today: date) -> tuple[UUID, UUID]:
    """A cleaner linked to the Staff bot (WORKER) and one who is not linked."""
    linked = _employee(connection, owner, prop, "Sample Worker", today)
    _link(connection, owner, prop, linked, WORKER)
    loose = _employee(connection, owner, prop, "Sample Loose", today)
    return linked, loose


def _card(connection: Db, prop: UUID, suggestion: str, role: str, account: int, lang: str) -> UUID:
    message = uuid4()
    saved = _one(
        connection,
        RECORD_CARD,
        (message, prop, suggestion, role, account, lang, f"Card for {role}"),
    )
    assert saved == {"saved": True}
    return message


def _outbox(connection: Db, chat: int) -> list[tuple[Any, ...]]:
    return connection.execute(
        "SELECT id, text_code, language, details, buttons, keyboard, dedupe_key "
        "FROM app.telegram_outbox WHERE bot_code = 'STAFF' AND chat_id = %s "
        "AND text_code LIKE 'staff.work_%%' ORDER BY created_at, id",
        (chat,),
    ).fetchall()


def _events(connection: Db, task: str) -> list[tuple[Any, ...]]:
    return connection.execute(
        "SELECT event, note FROM app.staff_task_events WHERE task_id = %s "
        "ORDER BY occurred_at, event",
        (task,),
    ).fetchall()


def test_tasks_migration_follows_474_and_is_forward_only(connection: Db) -> None:
    scripts = ScriptDirectory.from_config(Config(str(Path(__file__).parents[1] / "alembic.ini")))
    assert scripts.get_heads() == ["20271001_481"]  # step 4 (DL-290) follows 475
    revision = scripts.get_revision(REVISION)
    assert revision is not None and revision.down_revision == "20270918_474"
    source = Path(str(revision.path)).read_text(encoding="utf-8")
    assert "forward-only" in source and "DROP " not in source
    for table in TABLES:
        assert connection.execute(
            "SELECT has_table_privilege('prm_runtime', %s, 'SELECT'), "
            "has_table_privilege('prm_runtime', %s, 'INSERT'), "
            "has_table_privilege('prm_runtime', %s, 'UPDATE')",
            (f"app.{table}", f"app.{table}", f"app.{table}"),
        ).fetchone() == (True, False, False)
    for name in ("ai_manager_decide", "telegram_staff_work_tap", "staff_task_reminders"):
        assert _one(
            connection,
            "SELECT bool_and(has_function_privilege('prm_runtime', oid, 'EXECUTE')) "
            "FROM pg_proc WHERE proname = %s",
            (name,),
        )
    for name in ("staff_task_create", "ai_manager_card_info", "ai_office_free_on"):
        assert not _one(
            connection,
            "SELECT bool_or(has_function_privilege('prm_runtime', oid, 'EXECUTE')) "
            "FROM pg_proc WHERE proname = %s",
            (name,),
        )


def test_suggestions_skip_a_waiting_card_an_open_task_and_not_now_for_three_days(
    connection: Db,
) -> None:
    _actor, prop = setup(connection)
    owner = _owner(connection, prop)
    today = _today(connection, prop)
    unit, unit_number = _unit(connection, owner, prop)
    urgent, normal = _key(), _key()

    made = _suggest(connection, prop, owner, _item(urgent, 0, unit=unit_number), _item(normal, 3))
    assert made["skipped"] == 0 and [found["key"] for found in made["made"]] == [urgent, normal]
    first, second = made["made"]
    assert second["number"] == first["number"] + 1
    rows = connection.execute(
        "SELECT item_key, due_on, closes_on, unit_id, source FROM app.ai_manager_suggestions "
        "WHERE id IN (%s, %s) ORDER BY suggestion_number",
        (first["suggestion_id"], second["suggestion_id"]),
    ).fetchall()
    # Urgent (rank 0 or 1) is due today, the rest tomorrow; a card closes the next day.
    assert rows == [
        (urgent, today, today + timedelta(days=1), unit, "REVIEW"),
        (normal, today + timedelta(days=1), today + timedelta(days=1), None, "REVIEW"),
    ]

    # Not again while its card waits.
    assert _suggest(connection, prop, owner, _item(urgent, 0)) == {"made": [], "skipped": 1}
    # Not now: not again for 3 days at the same urgency, but again when more urgent.
    decided = _one(connection, DECIDE, (prop, second["number"], "NOT_NOW", "OWNER", owner))
    assert decided["result"] == "NOT_NOW"
    assert decided["card"]["decision"]["decision"] == "NOT_NOW"
    assert decided["card"]["decision"]["chat_role"] == "OWNER"
    assert _suggest(connection, prop, owner, _item(normal, 3))["skipped"] == 1
    assert _suggest(connection, prop, owner, _item(normal, 5))["skipped"] == 1
    again = _suggest(connection, prop, owner, _item(normal, 1), source="WARNING")
    assert [found["key"] for found in again["made"]] == [normal]
    audit = connection.execute(
        "SELECT authorization_reference, resulting_state ->> 'item_key' FROM app.audit_events "
        "WHERE action = 'ai_manager.suggestion.not_now' AND entity_id = %s",
        (second["suggestion_id"],),
    ).fetchall()
    assert audit == [("staff_tasks.give", normal)]

    # Checks: at most 10, a due day within 7 days, an employee of this Property, the AI office.
    eleven = [_item(_key()) for _ in range(11)]
    assert refusal(connection, SUGGEST, (prop, "REVIEW", json.dumps(eleven), owner)) == (
        "22023",
        "NOT_VALID",
    )
    late = _item(_key(), due_on=str(today + timedelta(days=8)))
    assert refusal(connection, SUGGEST, (prop, "REVIEW", json.dumps([late]), owner)) == (
        "22023",
        "OUT_OF_RANGE",
    )
    stranger = _item(_key(), employee_id=str(uuid4()))
    assert refusal(connection, SUGGEST, (prop, "REVIEW", json.dumps([stranger]), owner)) == (
        "22023",
        "NOT_FOUND",
    )
    assert refusal(connection, SUGGEST, (prop, "OTHER", json.dumps([]), owner)) == (
        "22023",
        "NOT_VALID",
    )
    nobody = add_account(connection, "staff")
    assert refusal(connection, SUGGEST, (prop, "REVIEW", json.dumps([]), nobody))[0] == "42501"


def test_give_task_the_first_tap_wins_and_the_task_goes_to_the_staff_bot_in_khmer(
    connection: Db,
) -> None:
    actor, prop = setup(connection)
    owner = _owner(connection, prop)
    _turn_on(connection, prop, actor)
    today = _today(connection, prop)
    day = _work_day(today)
    worker, loose = _people(connection, owner, prop, today)
    unit, unit_number = _unit(connection, owner, prop)
    key, nobody_key, loose_key = _key(), _key(), _key()
    made = _suggest(
        connection,
        prop,
        owner,
        _item(key, 2, employee_id=str(worker), due_on=str(day), unit=unit_number),
        _item(nobody_key, 2),
        _item(loose_key, 2, employee_id=str(loose), due_on=str(day)),
    )["made"]
    given, nobody, loose_one = (found["number"] for found in made)
    since = _now(connection) - timedelta(minutes=1)
    owner_card = _card(connection, prop, made[0]["suggestion_id"], "OWNER", OWNER_ACCOUNT, "en")
    manager_card = _card(
        connection, prop, made[0]["suggestion_id"], "MANAGER", MANAGER_ACCOUNT, "km"
    )
    assert _one(
        connection,
        RECORD_CARD,
        (owner_card, prop, made[0]["suggestion_id"], "OWNER", OWNER_ACCOUNT, "en", "Again"),
    ) == {"saved": False}
    waiting = {item["id"]: item for item in _one(connection, UNDELIVERED, (prop, since))}
    assert waiting[str(owner_card)]["kind"] == "SUGGESTION"
    assert waiting[str(owner_card)]["suggestion_number"] == given
    assert waiting[str(manager_card)]["language"] == "km"

    card = _one(connection, CARD, (prop, given, "MANAGER", owner))
    assert card["found"] is True and card["number"] == given and card["unit"] == unit_number
    assert card["chosen"]["employee_id"] == str(worker)
    assert card["chosen"]["name_en"] == "Sample Worker" and card["chosen"]["job"] == "Cleaner"
    assert card["chosen"]["due_on"] == day.isoformat() and card["chosen"]["changed"] is False
    assert card["decision"] is None
    assert {(c["chat_role"], c["language"]) for c in card["cards"]} == {
        ("MANAGER", "km"),
        ("OWNER", "en"),
    }
    assert _one(connection, CARD, (prop, 99999999, "OWNER", owner))["found"] is False

    result = _one(connection, DECIDE, (prop, given, "GIVEN", "OWNER", owner))
    assert result["result"] == "GIVEN"
    task = result["card"]["decision"]["task"]
    assert task["employee_id"] == str(worker) and task["due_on"] == day.isoformat()
    assert task["number"].startswith("T-") and len(task["number"]) >= 6
    row = connection.execute(
        "SELECT title_km, title_en, unit_id, item_key, given_role, given_by, suggestion_id "
        "FROM app.staff_tasks WHERE id = %s",
        (task["task_id"],),
    ).fetchone()
    assert row == (
        "ជួសជុលទឹកលេច",
        "Fix the water leak",
        unit,
        key,
        "OWNER",
        owner,
        UUID(made[0]["suggestion_id"]),
    )
    [(outbox_id, code, language, details, buttons, keyboard, dedupe)] = _outbox(connection, WORKER)
    assert (code, language, keyboard, dedupe) == (
        "staff.work_new",
        "km",
        None,
        f"task:{task['task_id']}",
    )
    assert details == {
        "number": task["number"],
        "title": "ជួសជុលទឹកលេច",
        "where": unit_number,
        "due": day.strftime("%d/%m/%Y"),
    }
    assert [[button["callback_data"] for button in line] for line in buttons] == [
        [f"tk:done:{task['task_id']}"],
        [f"tk:cant:{task['task_id']}"],
    ]
    assert _events(connection, task["task_id"]) == [("SENT", None)]
    assert (
        _one(
            connection,
            "SELECT outbox_id FROM app.staff_task_events WHERE task_id = %s",
            (task["task_id"],),
        )
        == outbox_id
    )
    assert connection.execute(
        "SELECT authorization_reference FROM app.audit_events "
        "WHERE action = 'staff_task.given' AND entity_id = %s",
        (task["task_id"],),
    ).fetchall() == [("staff_tasks.give",)]

    # The first tap wins: the Manager's card now says who decided, and is not sent any more.
    late = _one(connection, DECIDE, (prop, given, "NOT_NOW", "MANAGER", owner))
    assert late["result"] == "ALREADY"
    assert late["card"]["decision"]["decision"] == "GIVEN"
    assert late["card"]["decision"]["chat_role"] == "OWNER"
    assert late["card"]["decision"]["decided_by"] == str(owner)
    still = {item["id"] for item in _one(connection, UNDELIVERED, (prop, since))}
    assert str(owner_card) not in still and str(manager_card) not in still
    # The same line is not suggested again while its task is open.
    assert _suggest(connection, prop, owner, _item(key, 0))["skipped"] == 1

    # Nobody chosen, or a person who cannot take it that day: no task, the card stays open.
    assert _one(connection, DECIDE, (prop, nobody, "GIVEN", "OWNER", owner))["result"] == (
        "NO_PERSON"
    )
    assert _one(connection, DECIDE, (prop, loose_one, "GIVEN", "OWNER", owner))["result"] == (
        "NOT_FREE"
    )
    assert _one(connection, DECIDE, (prop, 99999999, "GIVEN", "OWNER", owner)) == {
        "result": "NOT_FOUND"
    }
    assert refusal(connection, DECIDE, (prop, nobody, "MAYBE", "OWNER", owner)) == (
        "22023",
        "NOT_VALID",
    )
    viewer = _a_manager(connection, prop)  # AI office only, no Give tasks
    assert refusal(connection, DECIDE, (prop, nobody, "GIVEN", "MANAGER", viewer))[0] == "42501"


def test_change_picks_another_free_person_or_day_in_one_chat(connection: Db) -> None:
    _actor, prop = setup(connection)
    owner = _owner(connection, prop)
    today = _today(connection, prop)
    day = _work_day(today)
    worker, loose = _people(connection, owner, prop, today)
    [made] = _suggest(connection, prop, owner, _item(_key(), 3, employee_id=str(loose)))["made"]
    number = made["number"]

    assert _one(connection, CHANGE, (prop, number, "MANAGER", loose, day, owner))["result"] == (
        "NOT_FREE"
    )
    changed = _one(connection, CHANGE, (prop, number, "MANAGER", worker, day, owner))
    assert changed["result"] == "CHANGED"
    assert changed["card"]["chosen"]["employee_id"] == str(worker)
    assert changed["card"]["chosen"]["changed"] is True
    # The Owner's card keeps the AI's choice; only the Manager's chat changed.
    owner_view = _one(connection, CARD, (prop, number, "OWNER", owner))["chosen"]
    assert owner_view["employee_id"] == str(loose) and owner_view["changed"] is False
    for wrong in (today - timedelta(days=1), today + timedelta(days=8)):
        assert refusal(connection, CHANGE, (prop, number, "MANAGER", worker, wrong, owner)) == (
            "22023",
            "OUT_OF_RANGE",
        )
    assert refusal(connection, CHANGE, (prop, number, "GUEST", worker, day, owner)) == (
        "22023",
        "NOT_VALID",
    )
    assert _one(connection, CHANGE, (prop, 99999999, "MANAGER", worker, day, owner)) == {
        "result": "NOT_FOUND"
    }

    # Give task from the Manager's chat uses the Manager's change.
    given = _one(connection, DECIDE, (prop, number, "GIVEN", "MANAGER", owner))
    assert given["result"] == "GIVEN"
    assert given["card"]["decision"]["task"]["employee_id"] == str(worker)
    assert given["card"]["decision"]["task"]["due_on"] == day.isoformat()
    assert _one(connection, CHANGE, (prop, number, "OWNER", worker, day, owner))["result"] == (
        "DECIDED"
    )


def test_a_card_nobody_taps_closes_and_a_decided_card_is_edited_once(connection: Db) -> None:
    _actor, prop = setup(connection)
    owner = _owner(connection, prop)
    today = _today(connection, prop)
    number = _one(
        connection,
        "SELECT coalesce(max(suggestion_number), 0) + 1 FROM app.ai_manager_suggestions "
        "WHERE property_id = %s",
        (prop,),
    )
    stale: list[UUID] = []
    for step in range(2):  # made two days ago: closed at the end of yesterday
        stale.append(
            _one(
                connection,
                "INSERT INTO app.ai_manager_suggestions (property_id, suggestion_number, source, "
                "item_key, kind, area, rank, text_en, text_km, title_en, title_km, due_on, "
                "closes_on, created_by) VALUES (%s, %s, 'REVIEW', %s, 'REPAIR_OPEN', 'REPAIRS', "
                "2, 'Old', 'ចាស់', 'Old task', 'ការងារចាស់', %s, %s, %s) RETURNING id",
                (
                    prop,
                    number + step,
                    _key(),
                    today - timedelta(days=1),
                    today - timedelta(days=1),
                    owner,
                ),
            )
        )
    sent = _card(connection, prop, str(stale[0]), "OWNER", OWNER_ACCOUNT, "en")
    _card(connection, prop, str(stale[0]), "MANAGER", MANAGER_ACCOUNT, "km")  # never sent
    connection.execute(
        "SELECT app.record_ai_manager_delivery(%s, 'SENT', 4242, NULL)", (sent,)
    ).fetchone()

    # A tap on a card that closed: recorded as Not decided.
    closed = _one(connection, DECIDE, (prop, number + 1, "GIVEN", "OWNER", owner))
    assert closed["result"] == "CLOSED"
    assert closed["card"]["decision"]["decision"] == "NOT_DECIDED"
    assert closed["card"]["decision"]["decided_by"] is None

    closing = _one(connection, CLOSING, (prop, owner))
    mine = [card for card in closing if card["suggestion_id"] == str(stale[0])]
    assert len(mine) == 1  # only the card that was sent can be edited
    assert mine[0]["message_id"] == str(sent) and mine[0]["telegram_message_id"] == 4242
    assert mine[0]["telegram_user_id"] == OWNER_ACCOUNT and mine[0]["language"] == "en"
    assert mine[0]["decision"]["decision"] == "NOT_DECIDED"
    assert _one(connection, CLOSED, (sent, "EDITED")) is True
    assert _one(connection, CLOSED, (sent, "EDITED")) is False
    assert str(sent) not in {
        card["message_id"] for card in _one(connection, CLOSING, (prop, owner))
    }
    assert refusal(connection, CLOSED, (sent, "LOST")) == ("22023", "NOT_VALID")
    assert _one(connection, CARD, (prop, number, "OWNER", owner))["cards"][1]["closed"] is True


def test_done_cannot_do_and_the_why_note_go_to_the_person_who_gave_the_task(
    connection: Db,
) -> None:
    actor, prop = setup(connection)
    owner = _owner(connection, prop)
    service = _service(connection, prop, owner)
    saved = _turn_on(connection, prop, actor)
    manager = _a_manager(connection, prop)
    _one(
        connection,
        SET_MANAGER,
        (prop, actor, int(saved["version"]), manager, MANAGER_ACCOUNT, "Dara is the Manager"),
    )
    today = _today(connection, prop)
    day = _work_day(today)
    worker, _loose = _people(connection, owner, prop, today)
    other = _employee(connection, owner, prop, "Sample Other", today)
    _link(connection, owner, prop, other, OTHER)
    made = _suggest(
        connection,
        prop,
        owner,
        *(_item(_key(), 2, employee_id=str(worker), due_on=str(day)) for _ in range(3)),
    )["made"]
    tasks = [
        _one(connection, DECIDE, (prop, found["number"], "GIVEN", role, owner))["card"]["decision"][
            "task"
        ]
        for found, role in zip(made, ("OWNER", "MANAGER", "OWNER"), strict=True)
    ]
    first, second, third = (str(task["task_id"]) for task in tasks)

    def tap(user: int, data: str, inbound: str | None = None) -> dict[str, Any]:
        values = (prop, inbound or uuid4().hex, user, user, data, service, owner)
        return cast(dict[str, Any], _one(connection, WORK_TAP, values))

    def note(reply_to: int, text: str, user: int = WORKER) -> dict[str, Any]:
        values = (prop, uuid4().hex, user, user, reply_to, text, service, owner)
        return cast(dict[str, Any], _one(connection, WORK_NOTE, values))

    assert tap(OTHER, f"tk:done:{first}")["result"] == "NOT_YOURS"
    assert tap(WORKER, "hk:done:" + first) == {"result": "NOT_A_TASK"}
    assert tap(WORKER, f"tk:done:{uuid4()}")["result"] == "NOT_YOURS"
    done = tap(WORKER, f"tk:done:{third}")
    assert done == {"result": "DONE", "task_id": third}
    assert _events(connection, third) == [("SENT", None), ("DONE", None)]
    assert tap(WORKER, f"tk:cant:{third}")["result"] == "CLOSED"

    inbound = uuid4().hex
    asked = tap(WORKER, f"tk:cant:{first}", inbound)
    assert asked == {"result": "ASKED_WHY", "task_id": first}
    assert tap(WORKER, f"tk:cant:{first}", inbound)["result"] == "ASKED_WHY"  # the same tap again
    codes = [(row[1], row[5]) for row in _outbox(connection, WORKER)]
    assert codes.count(("staff.work_why", "force_reply")) == 1
    assert ("staff.work_done", None) in codes
    assert [code for code, _ in _outbox_codes(connection, OTHER)] == ["staff.work_not_yours"]
    why = _one(
        connection,
        "SELECT outbox_id FROM app.staff_task_events WHERE task_id = %s AND event = 'WHY_ASKED'",
        (first,),
    )
    connection.execute(
        "INSERT INTO app.telegram_outbox_attempts (outbox_id, attempt_number, outcome, "
        "telegram_message_id, created_by) VALUES (%s, 1, 'SENT', 8801, %s)",
        (why, service),
    )

    # The note must reply to the "Why?" message of this task, in this chat.
    assert note(8800, "No spare part") == {"result": "NOT_A_NOTE"}
    assert note(0, "No spare part") == {"result": "NOT_A_NOTE"}
    assert note(8801, "No spare part", user=OTHER)["result"] == "NOT_A_NOTE"  # another chat
    assert note(8801, "   ")["result"] == "ASKED_AGAIN"
    noted = note(8801, "  No   spare part,\nthe shop opens Monday ")
    assert noted == {"result": "NOTED", "task_id": first}
    assert _events(connection, first)[-1] == (
        "CANNOT_DO",
        "No spare part, the shop opens Monday",
    )
    assert note(8801, "Again")["result"] == "CLOSED"
    assert tap(WORKER, f"tk:done:{first}")["result"] == "CLOSED"
    owner_note = connection.execute(
        "SELECT kind, chat_role, telegram_user_id, body FROM app.ai_manager_messages "
        "WHERE id = md5('ai-manager-task-note:' || %s)::uuid",
        (first,),
    ).fetchone()
    assert owner_note == (
        "TASK_NOTE",
        "OWNER",
        OWNER_ACCOUNT,
        f"{tasks[0]['number']} Sample Worker cannot do: Fix the water leak. "
        "Note: No spare part, the shop opens Monday",
    )
    audit = connection.execute(
        "SELECT action FROM app.audit_events WHERE entity_id IN (%s, %s) "
        "AND action IN ('staff_task.done', 'staff_task.cannot_do') ORDER BY action",
        (first, third),
    ).fetchall()
    assert audit == [("staff_task.cannot_do",), ("staff_task.done",)]

    # A task the Manager gave: the note goes to the Manager in Khmer (no language picked yet).
    tap(WORKER, f"tk:cant:{second}")
    why = _one(
        connection,
        "SELECT outbox_id FROM app.staff_task_events WHERE task_id = %s AND event = 'WHY_ASKED'",
        (second,),
    )
    connection.execute(
        "INSERT INTO app.telegram_outbox_attempts (outbox_id, attempt_number, outcome, "
        "telegram_message_id, created_by) VALUES (%s, 1, 'SENT', 8802, %s)",
        (why, service),
    )
    assert note(8802, "ឈឺ")["result"] == "NOTED"
    manager_note = connection.execute(
        "SELECT chat_role, telegram_user_id, body FROM app.ai_manager_messages "
        "WHERE id = md5('ai-manager-task-note:' || %s)::uuid",
        (second,),
    ).fetchone()
    assert manager_note == (
        "MANAGER",
        MANAGER_ACCOUNT,
        f"{tasks[1]['number']} គំរូ មិនអាចធ្វើបាន៖ ជួសជុលទឹកលេច។ ចំណាំ៖ ឈឺ",
    )
    since = _now(connection) - timedelta(minutes=1)
    kinds = {item["id"]: item["kind"] for item in _one(connection, UNDELIVERED, (prop, since))}
    assert "TASK_NOTE" in kinds.values()

    # Only the bot service records taps.
    values = (prop, uuid4().hex, WORKER, WORKER, f"tk:done:{second}", owner, owner)
    assert refusal(connection, WORK_TAP, values)[0] == "42501"


def _outbox_codes(connection: Db, chat: int) -> list[tuple[str, Any]]:
    return [(row[1], row[5]) for row in _outbox(connection, chat)]


def test_a_task_open_on_its_due_day_gets_one_reminder_from_nine(connection: Db) -> None:
    _actor, prop = setup(connection)
    owner = _owner(connection, prop)
    service = _service(connection, prop, owner)
    today = _today(connection, prop)
    worker, _loose = _people(connection, owner, prop, today)
    number = _one(
        connection,
        "SELECT coalesce(max(task_number), 0) + 1 FROM app.staff_tasks WHERE property_id = %s",
        (prop,),
    )
    yesterday = _now(connection) - timedelta(days=1)
    task = _one(
        connection,
        "INSERT INTO app.staff_tasks (property_id, task_number, title_km, title_en, employee_id, "
        "due_on, given_by, given_role, created_at) VALUES (%s, %s, 'សម្អាតជណ្ដើរ', "
        "'Clean the stairs', %s, %s, %s, 'OFFICE', %s) RETURNING id",
        (prop, number, worker, today, owner, yesterday),
    )
    local = _now(connection).astimezone(_zone(connection, prop)).time()
    if time(8, 59) <= local < time(9, 1) or time(21, 59) <= local < time(22, 1):
        return  # too close to the edge of the 09:00 to 22:00 window to tell
    expected = 1 if time(9, 0) <= local < time(22, 0) else 0
    assert _one(connection, REMINDERS, (prop, service, owner)) == expected
    assert _one(connection, REMINDERS, (prop, service, owner)) == 0
    reminders = [row for row in _outbox(connection, WORKER) if row[1] == "staff.work_reminder"]
    assert len(reminders) == expected
    if expected:
        assert reminders[0][6] == f"task-reminder:{task}"
        assert reminders[0][3] == {"number": f"T-{number:04d}", "title": "សម្អាតជណ្ដើរ"}
        assert _events(connection, str(task)) == [("REMINDER_SENT", None)]


def test_task_facts_and_the_tasks_list_for_the_reviews_and_the_ai(connection: Db) -> None:
    _actor, prop = setup(connection)
    owner = _owner(connection, prop)
    today = _today(connection, prop)
    worker, _loose = _people(connection, owner, prop, today)
    unit, unit_number = _unit(connection, owner, prop)
    number = _one(
        connection,
        "SELECT coalesce(max(task_number), 0) + 1 FROM app.staff_tasks WHERE property_id = %s",
        (prop,),
    )
    two_days_ago = _now(connection) - timedelta(days=2)
    connection.execute(
        "INSERT INTO app.staff_tasks (property_id, task_number, title_km, title_en, unit_id, "
        "employee_id, due_on, given_by, given_role, created_at) VALUES (%s, %s, 'លាបថ្នាំ', "
        "'Paint the door', %s, %s, %s, %s, 'OFFICE', %s)",
        (prop, number, unit, worker, today - timedelta(days=1), owner, two_days_ago),
    )
    now = _now(connection)
    label = f"T-{number:04d}"
    facts = _one(connection, TASK_FACTS, (owner, prop, [prop], now, today))
    [late] = [item for item in facts["items"] if item["key"] == f"task:{label}"]
    assert late == {
        "key": f"task:{label}",
        "kind": "TASK_LATE",
        "area": "TASKS",
        "rank": 3,
        "since": (today - timedelta(days=1)).isoformat(),
        "number": label,
        "title": "Paint the door",
        "unit": unit_number,
        "employee": "Sample Worker",
        "due": (today - timedelta(days=1)).isoformat(),
        "days_late": 1,
    }
    assert facts["team"]["TASKS"]["open_now"] >= 1 and facts["team"]["TASKS"]["late_now"] >= 1
    listed = _one(connection, STAFF_TASKS, (owner, prop, [prop], now))
    [mine] = [line for line in listed if line["number"] == label]
    assert mine["status"] == "LATE" and mine["ai_suggested"] is False
    assert mine["employee"] == "Sample Worker" and mine["unit"] == unit_number
    for day in (today + timedelta(days=1), today - timedelta(days=367)):
        assert refusal(connection, TASK_FACTS, (owner, prop, [prop], now, day)) == (
            "22023",
            "OUT_OF_RANGE",
        )
    assert refusal(connection, STAFF_TASKS, (owner, prop, [uuid4()], now))[0] == "42501"
    assert datetime.fromisoformat(mine["given_at"]) < now
