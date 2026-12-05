"""PostgreSQL tests for AI Manager upgrade step 2: the facts for the day reviews
(migration 20270918_474, DL-289).

Owner (AI staff thread, AI Manager upgrade phases 1 to 5 agreed 28 and 29 Nov 2026): what needs
attention is found by fixed rules in the app with the Owner's numbers, never by the AI guessing.
The AI only suggests a person from the app's own list of who can do the work that day.
"""

from __future__ import annotations

import json
from datetime import date, datetime, time, timedelta
from pathlib import Path
from typing import Any, cast
from uuid import UUID, uuid4
from zoneinfo import ZoneInfo

from alembic.config import Config
from alembic.script import ScriptDirectory

from test_default_role_bundles_migration import SEED_QUERY
from test_hr_employees_migration import ADD, NEW_ITEMS, READ, STEP, id_document
from test_parking_spaces_migration import Db, connection, migrated_database_url, refusal, setup
from test_role_bundle_migration import add_account, assign
from test_unit_migration import insert_unit

__all__ = ["connection", "migrated_database_url"]

REVISION = "20270918_474"
FACTS = "SELECT app.ai_manager_review_facts(%s, %s, %s, %s, %s)"
CANDIDATES = "SELECT app.ai_manager_task_candidates(%s, %s, %s, %s)"
MINUTES = "SELECT app.ai_manager_office_minutes(%s, %s, %s)"
ENTRY = "SELECT app.hr_attendance_entry(%s, %s::jsonb, %s, NULL)"
PLAN = "SELECT app.hr_plan_day(%s, %s::jsonb, %s, NULL)"
SET_REVIEW = "SELECT app.set_ai_manager_review(%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s)"
RECORD = "SELECT app.record_ai_manager_chat_message(%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s)"
SECRET_PHONE = "+855 12 345 678"


def _one(connection: Db, statement: str, values: tuple[object, ...]) -> Any:
    row = connection.execute(statement, values).fetchone()
    assert row is not None
    return row[0]


def _now(connection: Db) -> datetime:
    return cast(datetime, _one(connection, "SELECT clock_timestamp()", ()))


def _zone(connection: Db, prop: UUID) -> ZoneInfo:
    return ZoneInfo(
        str(_one(connection, "SELECT timezone_name FROM app.properties WHERE id = %s", (prop,)))
    )


def _today(connection: Db, prop: UUID) -> date:
    return _now(connection).astimezone(_zone(connection, prop)).date()


def _facts(connection: Db, actor: UUID, prop: UUID, at: datetime, day: date) -> dict[str, Any]:
    return cast(dict[str, Any], _one(connection, FACTS, (actor, prop, [prop], at, day)))


def _items(facts: dict[str, Any], *keys: str) -> dict[str, dict[str, Any]]:
    return {item["key"]: item for item in facts["items"] if item["key"] in keys}


def _office_hours(connection: Db, prop: UUID, actor: UUID, weekdays: list[int]) -> None:
    connection.execute(
        "INSERT INTO app.office_days (property_id, open_weekdays, updated_by) "
        "VALUES (%s, %s::smallint[], %s) ON CONFLICT (property_id) DO UPDATE SET "
        "open_weekdays = EXCLUDED.open_weekdays, morning_opens = '07:00', "
        "morning_closes = '11:00', afternoon_opens = '13:00', afternoon_closes = '17:00'",
        (prop, weekdays, actor),
    )


def _last_monday(today: date) -> date:
    """The Monday of last week: a whole office week before today, inside the 7-day window."""
    return today - timedelta(days=today.isoweekday() - 1 + 7)


def _problem(connection: Db, actor: UUID, prop: UUID, unit_id: UUID, *, urgent: bool) -> str:
    number = f"PR{uuid4().int % 10**8:08d}"
    connection.execute(
        "INSERT INTO app.problem_reports (property_id, report_number, kind, unit_id, "
        "problem_type_id, description, urgent, source, status, created_by) "
        "VALUES (%s, %s, 'UNIT', %s, (SELECT id FROM app.problem_types ORDER BY sort_order "
        "LIMIT 1), %s, %s, 'PHONE', 'RECEIVED', %s)",
        (prop, number, unit_id, f"Tenant phone {SECRET_PHONE}", urgent, actor),
    )
    return number


def _unit(connection: Db, actor: UUID, prop: UUID) -> tuple[UUID, str]:
    number = f"R{uuid4().hex[:6].upper()}"
    return (
        insert_unit(connection, actor_id=actor, property_id=prop, unit_number=number),
        number,
    )


def _employee(connection: Db, owner: UUID, prop: UUID, name: str, today: date) -> UUID:
    job = _one(connection, "SELECT id FROM app.job_titles WHERE code = 'CLEANER'", ())
    form = {
        "name_en": name,
        "name_km": "គំរូ",
        "job_title_id": str(job),
        "shift_code": "MORNING",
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
    return UUID(str(_one(connection, ADD, (prop, json.dumps(form), owner))))


def _link(connection: Db, owner: UUID, prop: UUID, employee: UUID, telegram: int) -> None:
    version = _one(connection, READ, (prop, employee, owner))["version"]
    body = {"telegram_user_id": telegram, "report_role": "CLEANER", "reason": "Test"}
    connection.execute(
        STEP, (prop, employee, version, "TELEGRAM_LINK", json.dumps(body), owner)
    ).fetchone()


def _entry(connection: Db, owner: UUID, prop: UUID, employee: UUID, day: date, **body: Any) -> None:
    entry = {"employee_id": str(employee), "work_date": str(day), "reason": "Sheet"} | body
    connection.execute(ENTRY, (prop, json.dumps(entry), owner)).fetchone()


def test_ai_manager_reviews_migration_follows_473_and_is_forward_only() -> None:
    scripts = ScriptDirectory.from_config(Config(str(Path(__file__).parents[1] / "alembic.ini")))
    assert scripts.get_heads() == ["20271011_498"]  # step 4 (DL-290) follows 475
    revision = scripts.get_revision(REVISION)
    assert revision is not None and revision.down_revision == "20270916_473"
    source = Path(str(revision.path)).read_text(encoding="utf-8")
    assert "forward-only" in source and "DROP " not in source
    body = source.split('SQL = r"""', 1)[1].split('"""', 1)[0].upper()
    for word in ("INSERT ", "UPDATE ", "DELETE ", "TRUNCATE "):
        assert word not in body  # the review reads never write
    assert body.count("STABLE SECURITY DEFINER") == 4


def test_office_minutes_count_only_the_office_days_and_hours(connection: Db) -> None:
    actor, prop = setup(connection)
    zone = _zone(connection, prop)
    monday = _last_monday(_today(connection, prop))

    def at(day: date, clock: str) -> datetime:
        return datetime.combine(day, time.fromisoformat(clock), tzinfo=zone)

    def minutes(start: datetime, end: datetime) -> int:
        return int(_one(connection, MINUTES, (prop, start, end)))

    _office_hours(connection, prop, actor, [1, 2, 3, 4, 5, 6])
    assert minutes(at(monday, "06:00"), at(monday, "12:00")) == 240
    assert minutes(at(monday, "10:00"), at(monday, "14:00")) == 120
    saturday = monday + timedelta(days=5)
    # Sunday is not an office day: Saturday 16:00 to Monday 08:00 is one hour and one hour.
    assert minutes(at(saturday, "16:00"), at(saturday + timedelta(days=2), "08:00")) == 120
    assert minutes(at(monday, "12:00"), at(monday, "10:00")) == 0
    assert int(_one(connection, MINUTES, (uuid4(), at(monday, "06:00"), at(monday, "12:00")))) == 0
    # Open every day: Sunday counts its 8 office hours too.
    _office_hours(connection, prop, actor, [1, 2, 3, 4, 5, 6, 7])
    assert minutes(at(saturday, "16:00"), at(saturday + timedelta(days=2), "08:00")) == 600


def test_repairs_open_too_long_and_the_same_problem_coming_back(connection: Db) -> None:
    actor, prop = setup(connection)
    today = _today(connection, prop)
    unit, unit_number = _unit(connection, actor, prop)
    urgent = _problem(connection, actor, prop, unit, urgent=True)
    normal = _problem(connection, actor, prop, unit, urgent=False)
    third = _problem(connection, actor, prop, unit, urgent=False)
    now = _now(connection)
    kind = _one(connection, "SELECT code FROM app.problem_types ORDER BY sort_order LIMIT 1", ())
    keys = (f"repair:{urgent}", f"repair:{normal}", f"repair:{third}")
    repeat = f"repeat:{unit_number}:{kind}"

    fresh = _facts(connection, actor, prop, now, today)
    assert _items(fresh, *keys) == {}
    assert fresh["today"] == today.isoformat() and fresh["day"] == today.isoformat()
    assert fresh["team"]["REPAIRS"]["new"] >= 3
    assert fresh["team"]["REPAIRS"]["urgent_open_now"] >= 1
    # The same problem 3 times in one Unit within 30 days.
    [again] = _items(fresh, repeat).values()
    assert again["kind"] == "REPEAT_PROBLEM" and again["area"] == "REPAIRS"
    assert again["times"] == 3 and again["numbers"] == [urgent, normal, third]
    assert SECRET_PHONE not in json.dumps(fresh)

    # An urgent repair needs attention after 1 day, a normal one after 3 days.
    one_day = _items(_facts(connection, actor, prop, now + timedelta(days=1), today), *keys)
    assert list(one_day) == [f"repair:{urgent}"]
    first = one_day[f"repair:{urgent}"]
    assert first["kind"] == "REPAIR_OPEN" and first["rank"] == 1 and first["urgent"] is True
    assert first["where"] == f"Unit {unit_number}" and first["days_open"] == 1
    three = _facts(connection, actor, prop, now + timedelta(days=3), today)
    found = [item["key"] for item in three["items"] if item["key"] in keys]
    assert found[0] == f"repair:{urgent}" and set(found) == set(keys)
    assert {three_item["rank"] for three_item in _items(three, *keys[1:]).values()} == {4}

    # The Owner's numbers decide: a normal repair after 5 days.
    owner = add_account(connection, "owner")
    version = _one(connection, "SELECT app.ai_manager_settings(%s) ->> 'version'", (prop,))
    review = (time(18, 0), 60, 1, 5, 3, 30, 1, 2, 2, "Normal repairs wait 5 days")
    _one(connection, SET_REVIEW, (prop, owner, int(version), *review))
    later = _facts(connection, actor, prop, now + timedelta(days=3), today)
    assert list(_items(later, *keys)) == [f"repair:{urgent}"]


def test_cleaning_and_expense_requests_waiting(connection: Db) -> None:
    actor, prop = setup(connection)
    today = _today(connection, prop)
    unit, unit_number = _unit(connection, actor, prop)
    tasks = {}
    for name, day in (("yesterday", 1), ("long_ago", 5), ("today", 0)):
        tasks[name] = _one(
            connection,
            "INSERT INTO app.housekeeping_tasks (property_id, unit_id, task_on, kind, created_by) "
            "VALUES (%s, %s, %s, 'CHANGE_OVER', %s) RETURNING id",
            (prop, unit, today - timedelta(days=day), actor),
        )
    connection.execute("SELECT app.gl_start_ledger(%s, 2027::smallint, %s)", (prop, actor))
    account = _one(
        connection,
        "SELECT id FROM app.gl_accounts WHERE property_id = %s AND code = '6050'",
        (prop,),
    )
    number = f"EXP{uuid4().int % 10**8:08d}"
    connection.execute(
        "INSERT INTO app.gl_expense_requests (id, property_id, request_number, request_kind, "
        "requested_by, account_id, description, reason, amount_cents, status, created_by, "
        "paid_how) VALUES (%s, %s, %s, 'REQUEST', %s, %s, 'New broom', 'Old one broke', 1250, "
        "'WAITING', %s, 'CASH')",
        (uuid4(), prop, number, actor, account, actor),
    )
    now = _now(connection)
    keys = (*(f"cleaning:{task}" for task in tasks.values()), f"expense:{number}")

    facts = _facts(connection, actor, prop, now, today)
    # A past cleaning with no answer (up to 3 days) needs attention; today's has no guest.
    [cleaning] = _items(facts, *keys).values()
    assert cleaning["key"] == f"cleaning:{tasks['yesterday']}"
    assert cleaning["kind"] == "CLEANING_NOT_DONE" and cleaning["rank"] == 2
    assert cleaning["unit"] == unit_number and cleaning["guest_arrives_today"] is False
    assert facts["team"]["CLEANING"]["tasks"] >= 1 and facts["team"]["CLEANING"]["not_done"] >= 1
    assert facts["team"]["EXPENSES"]["asked"] >= 1 and facts["team"]["EXPENSES"]["waiting_now"] >= 1

    # An expense request needs attention after 2 days; the amount stays in cents.
    later = _facts(connection, actor, prop, now + timedelta(days=2), today)
    expense = _items(later, *keys)[f"expense:{number}"]
    assert expense["kind"] == "EXPENSE_WAITING" and expense["area"] == "EXPENSES"
    assert expense["amount_usd_cents"] == 1250 and expense["days_waiting"] == 2
    assert expense["asked_by"] == "Unit Tester"
    assert f"expense:{number}" not in _items(
        _facts(connection, actor, prop, now + timedelta(days=1), today), *keys
    )


def test_a_hand_over_waits_two_office_hours_and_leaves_once_answered(connection: Db) -> None:
    actor, prop = setup(connection)
    zone = _zone(connection, prop)
    monday = _last_monday(_today(connection, prop))
    _office_hours(connection, prop, actor, [1, 2, 3, 4, 5, 6])
    received = datetime.combine(monday, time(8, 0), tzinfo=zone)
    inbound = _one(
        connection,
        "INSERT INTO app.telegram_inbound_events (property_id, relay_item_id, bot_code, kind, "
        "chat_id, received_at, created_by) VALUES (%s, %s, 'CUSTOMER', 'message', 777, %s, %s) "
        "RETURNING id",
        (prop, f"item-{uuid4().hex[:20]}", received, actor),
    )
    contact = _one(
        connection,
        "INSERT INTO app.telegram_contact_messages (property_id, inbound_event_id, bot_code, "
        "telegram_user_id, chat_id, language, sender_name, message, received_at, created_by) "
        "VALUES (%s, %s, 'CUSTOMER', 777, 777, 'en', 'Walk-in Guest', 'A discount please', %s, "
        "%s) RETURNING id",
        (prop, inbound, received, actor),
    )
    question, handoff = uuid4(), uuid4()
    for message_id, kind, reply_to, reason in (
        (question, "QUESTION", None, None),
        (handoff, "HANDOFF", question, "DISCOUNT"),
    ):
        connection.execute(
            "INSERT INTO app.front_desk_ai_messages (id, property_id, occurred_at, kind, "
            "telegram_user_id, chat_id, language, reply_to, body, reason) "
            "VALUES (%s, %s, %s, %s, 777, 777, 'en', %s, 'A discount please', %s)",
            (message_id, prop, received, kind, reply_to, reason),
        )
    connection.execute(
        "INSERT INTO app.front_desk_ai_handovers (contact_message_id, ai_message_id, reason, "
        "summary, created_at) VALUES (%s, %s, 'DISCOUNT', 'Asks for a discount', %s)",
        (contact, handoff, received),
    )
    key = f"handover:{contact}"

    def waiting(clock: str, day: date = monday) -> dict[str, dict[str, Any]]:
        moment = datetime.combine(day, time.fromisoformat(clock), tzinfo=zone)
        return _items(_facts(connection, actor, prop, moment, day), key)

    assert waiting("09:30") == {}  # 90 office minutes
    two = waiting("10:00")[key]
    assert two["kind"] == "HANDOVER_WAITING" and two["area"] == "AI_STAFF" and two["rank"] == 3
    assert two["from"] == "FRONT_DESK_AI" and two["reason"] == "DISCOUNT"
    assert two["who"] == "Walk-in Guest" and two["office_hours_waited"] == 2
    # Monday 08:00 to Tuesday 08:00: 3 + 4 + 1 office hours, not 24.
    assert waiting("08:00", monday + timedelta(days=1))[key]["office_hours_waited"] == 8
    team = _facts(
        connection, actor, prop, datetime.combine(monday, time(10, 0), tzinfo=zone), monday
    )["team"]["AI_STAFF"]
    assert team["front_desk_ai"]["handovers"] >= 1 and team["handovers_waiting"] >= 1

    connection.execute(
        "INSERT INTO app.telegram_contact_answers (message_id, how, answer, answered_by) "
        "VALUES (%s, 'PHONE', 'Called back', %s)",
        (contact, actor),
    )
    assert waiting("10:00") == {}


def test_attendance_and_who_can_do_a_task(connection: Db) -> None:
    _actor, prop = setup(connection)
    owner_bundle = connection.execute(SEED_QUERY, (prop,)).fetchone()
    assert owner_bundle is not None
    owner = add_account(connection, "owner")
    assign(connection, owner, UUID(str(owner_bundle[0])), prop)
    today = _today(connection, prop)
    absent = _employee(connection, owner, prop, "Sample Absent", today)
    late = _employee(connection, owner, prop, "Sample Late", today)
    linked = _employee(connection, owner, prop, "Sample Linked", today)
    resting = _employee(connection, owner, prop, "Sample Resting", today)
    _link(connection, owner, prop, absent, 610001)
    _link(connection, owner, prop, linked, 610002)
    _link(connection, owner, prop, resting, 610003)

    _entry(connection, owner, prop, absent, today, status="ABSENT")
    past = [today - timedelta(days=back) for back in range(1, 7)]
    worked = [day for day in past if day.isoweekday() != 7][:2]
    for day in worked:  # a cleaner's shift starts by 07:00 at the latest: 30 minutes late
        _entry(connection, owner, prop, late, day, status="WORKED", check_in="07:30")
    facts = _facts(connection, owner, prop, _now(connection), today)
    absent_key, late_key = f"absent:{absent}:{today}", f"late:{late}:{today}"
    found = _items(facts, absent_key, late_key)
    assert found[absent_key]["kind"] == "ABSENT" and found[absent_key]["rank"] == 6
    assert found[absent_key]["name"] == "Sample Absent" and found[absent_key]["job"] == "Cleaner"
    assert found[late_key]["kind"] == "LATE_OFTEN" and found[late_key]["times"] == 2
    assert "Sample Absent" in facts["team"]["ATTENDANCE"]["absent"]

    # Who can do a task: linked to the Staff bot, working, not absent and not a day off.
    names = {
        person["name"]: person
        for person in _one(connection, CANDIDATES, (owner, prop, [prop], today))
    }
    assert "Sample Late" not in names  # not linked to the Staff bot
    assert "Sample Absent" not in names  # absent today
    ahead = next(
        today + timedelta(days=step)
        for step in range(1, 8)
        if (today + timedelta(days=step)).isoweekday() != 7
    )
    connection.execute(
        PLAN,
        (
            prop,
            json.dumps({"employee_id": str(resting), "work_date": str(ahead), "reason": "Swap"}),
            owner,
        ),
    ).fetchone()
    later = {
        person["name"]: person
        for person in _one(connection, CANDIDATES, (owner, prop, [prop], ahead))
    }
    assert {"Sample Absent", "Sample Linked"} <= set(later)
    assert "Sample Resting" not in later  # a day off that day
    one = later["Sample Linked"]
    assert one == {
        "employee_id": str(linked),
        "name": "Sample Linked",
        "job_code": "CLEANER",
        "job": "Cleaner",
        "job_km": one["job_km"],
        "roles": ["CLEANER"],
    }
    assert SECRET_PHONE not in json.dumps(later)
    for day in (today - timedelta(days=2), today + timedelta(days=8)):
        assert refusal(connection, CANDIDATES, (owner, prop, [prop], day)) == (
            "22023",
            "OUT_OF_RANGE",
        )


def test_the_facts_are_for_a_person_of_the_property_and_a_day_within_a_year(
    connection: Db,
) -> None:
    actor, prop = setup(connection)
    today = _today(connection, prop)
    now = _now(connection)
    for day in (today + timedelta(days=1), today - timedelta(days=367)):
        assert refusal(connection, FACTS, (actor, prop, [prop], now, day)) == (
            "22023",
            "OUT_OF_RANGE",
        )
    for who, allowed in ((uuid4(), [prop]), (actor, [uuid4()])):
        assert refusal(connection, FACTS, (who, prop, allowed, now, today))[0] == "42501"
    yesterday = _facts(connection, actor, prop, now, today - timedelta(days=1))
    assert yesterday["day"] == (today - timedelta(days=1)).isoformat()
    assert set(yesterday["team"]) >= {
        "REPAIRS",
        "CLEANING",
        "CHECKS",
        "ATTENDANCE",
        "EXPENSES",
        "AI_STAFF",
    }


def test_the_day_review_is_delivered_like_the_morning_report(connection: Db) -> None:
    _actor, prop = setup(connection)
    review = uuid4()
    since = _now(connection)
    values = (review, prop, "DAY_REVIEW", "OWNER", 123456789, None, "Today's team work:")
    _one(connection, RECORD, (*values, None, 0, 0, 0, None))
    waiting = _one(connection, "SELECT app.ai_manager_undelivered(%s, %s)", (prop, since))
    assert {"id": str(review), "kind": "DAY_REVIEW", "chat_role": "OWNER"}.items() <= next(
        item for item in waiting if item["id"] == str(review)
    ).items()
