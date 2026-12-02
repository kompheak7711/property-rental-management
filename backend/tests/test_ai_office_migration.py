"""PostgreSQL tests for AI Manager upgrade step 6: the AI office page and New task
(migration 20270926_478, DL-291).

Owner (AI staff thread, AI Manager upgrade phases 1 to 5 agreed 28 and 29 Nov 2026): the AI
office page is for the Owner and the Manager (right "AI office"), one day at a time. It shows each
AI staff's work and its cost this month against its limit, the suggestions with what happened and
who decided, the staff tasks, the questions to employees and the FAQ suggestions; only the bot's
own buttons change anything. New task (flow 5): the title and details as written, an employee
linked to the Staff bot and not on leave that day, the due day and the Unit or Problem report; the
employee gets it in the Staff bot as a task from a card, without the "AI suggested" mark. Staff
cannot open the page, and the Manager sees only what the Manager's rights open.
"""

from __future__ import annotations

from datetime import timedelta
from pathlib import Path
from typing import Any, cast
from uuid import UUID, uuid4

from alembic.config import Config
from alembic.script import ScriptDirectory

from test_ai_manager_faq_migration import _answered, _user
from test_ai_manager_faq_migration import _item as _faq_item
from test_ai_manager_faq_migration import _suggest as _suggest_faq
from test_ai_manager_manager_migration import _a_manager, _turn_on
from test_ai_manager_questions_migration import (
    _cleaning,
    _handover,
    _office,
    _outbox,
    _repair,
    _worker,
)
from test_ai_manager_reviews_migration import _now, _today, _unit
from test_ai_manager_tasks_migration import _item, _suggest
from test_default_role_bundles_migration import SEED_QUERY
from test_parking_spaces_migration import Db, connection, migrated_database_url, refusal, setup
from test_role_bundle_migration import add_account, assign

__all__ = ["connection", "migrated_database_url"]

REVISION = "20270926_478"
GIVE = "SELECT app.give_staff_task(%s, %s, %s, %s, %s, %s, %s, %s, %s)"
CHOICES = "SELECT app.ai_office_task_choices(%s, %s, %s, %s)"
DAY = "SELECT app.ai_office_day(%s, %s, %s, %s)"
CHANGE = "SELECT app.ai_manager_change_card(%s, %s, %s, %s, %s, %s)"
DECIDE = "SELECT app.ai_manager_decide(%s, %s, %s, %s, %s)"
FAQ_DECIDE = "SELECT app.ai_manager_faq_decide(%s, %s, %s, %s, %s)"
# Every review area (AREA_RIGHTS in ai_manager_tools.py): what the Owner's rights open.
ALL_AREAS = [
    "REPAIRS",
    "CLEANING",
    "CHECKS",
    "ATTENDANCE",
    "EXPENSES",
    "AI_STAFF",
    "METERS",
    "BOOKS",
    "TASKS",
    "QUESTIONS",
]
# A Manager who holds only "AI office": the areas that right opens.
OFFICE_AREAS = ["TASKS", "QUESTIONS"]
DARA_CHAT, SREY_CHAT = 640001, 640002


def _one(connection: Db, statement: str, values: tuple[object, ...]) -> Any:
    row = connection.execute(statement, values).fetchone()
    assert row is not None
    return row[0]


def _roles(connection: Db, prop: UUID) -> tuple[UUID, UUID]:
    """An app user with the seeded Owner role and one with the seeded Staff role."""
    bundles = connection.execute(SEED_QUERY, (prop,)).fetchone()
    assert bundles is not None
    owner = add_account(connection, "owner")
    assign(connection, owner, UUID(str(bundles[0])), prop)
    staff = add_account(connection, "staff")
    assign(connection, staff, UUID(str(bundles[2])), prop)
    return owner, staff


def _name(connection: Db, actor: UUID) -> str:
    return str(
        _one(connection, "SELECT display_name FROM app.user_accounts WHERE actor_id = %s", (actor,))
    )


def _report_id(connection: Db, number: str) -> UUID:
    return UUID(
        str(
            _one(
                connection, "SELECT id FROM app.problem_reports WHERE report_number = %s", (number,)
            )
        )
    )


def _by(rows: list[dict[str, Any]], key: str, value: object) -> dict[str, Any]:
    found = [row for row in rows if row.get(key) == value]
    assert len(found) == 1, (key, value, rows)
    return found[0]


def _day(connection: Db, actor: UUID, prop: UUID, day: object, areas: list[str]) -> dict[str, Any]:
    return cast(dict[str, Any], _one(connection, DAY, (actor, prop, day, areas)))


def test_ai_office_migration_follows_477_and_is_forward_only(connection: Db) -> None:
    scripts = ScriptDirectory.from_config(Config(str(Path(__file__).parents[1] / "alembic.ini")))
    assert scripts.get_heads() == ["20271002_482"]  # All reports in one place (DL-292) follows
    revision = scripts.get_revision(REVISION)
    assert revision is not None and revision.down_revision == "20270924_477"
    source = Path(str(revision.path)).read_text(encoding="utf-8")
    assert "forward-only" in source and "DROP " not in source
    for name in ("give_staff_task", "ai_office_task_choices", "ai_office_day"):
        assert _one(
            connection,
            "SELECT bool_and(has_function_privilege('prm_runtime', oid, 'EXECUTE')) "
            "FROM pg_proc WHERE proname = %s",
            (name,),
        )
    for name in ("ai_office_holds", "staff_task_send", "staff_task_create"):
        assert not _one(
            connection,
            "SELECT bool_or(has_function_privilege('prm_runtime', oid, 'EXECUTE')) "
            "FROM pg_proc WHERE proname = %s",
            (name,),
        )
    assert connection.execute(
        "SELECT has_table_privilege('prm_runtime', 'app.staff_tasks', 'SELECT'), "
        "has_table_privilege('prm_runtime', 'app.staff_tasks', 'UPDATE'), "
        "(SELECT count(*) FROM information_schema.columns WHERE table_schema = 'app' "
        "AND table_name = 'staff_tasks' AND column_name IN ('details', 'request_id'))"
    ).fetchone() == (True, False, 2)


def test_new_task_goes_to_the_staff_bot_as_written_and_one_tap_gives_one_task(
    connection: Db,
) -> None:
    actor, prop = setup(connection)
    owner, _staff = _roles(connection, prop)
    today = _today(connection, prop)
    dara = _worker(connection, owner, prop, ("Sample Dara", "ដារា"), "TECHNICIAN", DARA_CHAT, today)
    unit, unit_number = _unit(connection, owner, prop)
    request = uuid4()

    given = _one(
        connection,
        GIVE,
        (
            prop,
            owner,
            request,
            dara,
            today,
            unit,
            None,
            "  ប្ដូរសោទ្វារ ",
            " Bring the new lock from the store. ",
        ),
    )
    assert given["result"] == "GIVEN" and given["number"].startswith("T-")
    row = connection.execute(
        "SELECT title_km, title_en, details, unit_id, item_key, given_role, given_by, "
        "suggestion_id, request_id FROM app.staff_tasks WHERE id = %s",
        (given["task_id"],),
    ).fetchone()
    # Written once and sent as written: the same words in both title columns, no translation.
    assert row == (
        "ប្ដូរសោទ្វារ",
        "ប្ដូរសោទ្វារ",
        "Bring the new lock from the store.",
        unit,
        None,
        "OFFICE",
        owner,
        None,
        request,
    )
    [sent] = _outbox(connection, DARA_CHAT, "staff.work_%")
    assert sent["code"] == "staff.work_new_details" and sent["keyboard"] is None
    assert sent["dedupe"] == f"task:{given['task_id']}"
    assert sent["details"] == {
        "number": given["number"],
        "title": "ប្ដូរសោទ្វារ",
        "where": unit_number,
        "due": today.strftime("%d/%m/%Y"),
        "details": "Bring the new lock from the store.",
    }
    assert [[button["callback_data"] for button in line] for line in sent["buttons"]] == [
        [f"tk:done:{given['task_id']}"],
        [f"tk:cant:{given['task_id']}"],
    ]
    assert connection.execute(
        "SELECT event, employee_id FROM app.staff_task_events WHERE task_id = %s",
        (given["task_id"],),
    ).fetchall() == [("SENT", dara)]
    assert (
        _one(
            connection,
            "SELECT resulting_state ->> 'given_role' FROM app.audit_events "
            "WHERE action = 'staff_task.given' AND entity_id = %s AND actor_id = %s",
            (given["task_id"], owner),
        )
        == "OFFICE"
    )

    # The same tap sent twice gives the same task and one Staff bot message.
    again = _one(connection, GIVE, (prop, owner, request, dara, today, unit, None, "Other", None))
    assert again == {"result": "ALREADY", "task_id": given["task_id"], "number": given["number"]}
    assert len(_outbox(connection, DARA_CHAT, "staff.work_%")) == 1

    # About a Problem report: the review's key, so the AI does not suggest it while it is open.
    report = _repair(connection, actor, prop, unit, "Somebody Else")
    second = _one(
        connection,
        GIVE,
        (prop, owner, uuid4(), dara, today, None, _report_id(connection, report), "Leak", ""),
    )
    assert connection.execute(
        "SELECT item_key, unit_id, details FROM app.staff_tasks WHERE id = %s",
        (second["task_id"],),
    ).fetchone() == (f"repair:{report}", unit, None)
    later = _outbox(connection, DARA_CHAT, "staff.work_%")[-1]
    assert later["code"] == "staff.work_new" and later["details"]["where"] == unit_number
    assert "details" not in later["details"]
    assert _suggest(connection, prop, owner, _item(f"repair:{report}"))["skipped"] == 1


def test_new_task_refuses_staff_a_busy_employee_a_far_day_and_a_bad_form(connection: Db) -> None:
    actor, prop = setup(connection)
    owner, staff = _roles(connection, prop)
    today = _today(connection, prop)
    dara = _worker(connection, owner, prop, ("Sample Dara", "ដារា"), "TECHNICIAN", DARA_CHAT, today)
    loose = _worker(connection, owner, prop, ("Sample Loose", "គំរូ"), "CLEANER", None, today)
    unit, _number = _unit(connection, owner, prop)
    report = _report_id(connection, _repair(connection, actor, prop, unit, "Somebody Else"))

    def give(person: UUID, *form: object, request: UUID | None = None) -> tuple[str, str]:
        return refusal(connection, GIVE, (prop, person, request or uuid4(), *form))

    assert give(staff, dara, today, None, None, "Fix", None)[0] == "42501"
    # Tomorrow is the sample employee's usual day off; the loose one is not linked.
    assert give(owner, dara, today + timedelta(days=1), None, None, "Fix", None) == (
        "22023",
        "NOT_FREE",
    )
    assert give(owner, loose, today, None, None, "Fix", None) == ("22023", "NOT_FREE")
    assert give(owner, dara, today + timedelta(days=8), None, None, "Fix", None) == (
        "22023",
        "OUT_OF_RANGE",
    )
    assert give(owner, dara, today - timedelta(days=1), None, None, "Fix", None) == (
        "22023",
        "OUT_OF_RANGE",
    )
    assert give(owner, dara, today, unit, report, "Fix", None) == ("22023", "NOT_VALID")
    assert give(owner, dara, today, None, None, "   ", None) == ("22023", "NOT_VALID")
    assert give(owner, dara, today, None, None, "x" * 101, None) == ("22023", "NOT_VALID")
    assert give(owner, dara, today, None, None, "Fix", "d" * 1001) == ("22023", "NOT_VALID")
    assert give(owner, dara, today, uuid4(), None, "Fix", None) == ("22023", "NOT_FOUND")
    assert give(owner, dara, today, None, uuid4(), "Fix", None) == ("22023", "NOT_FOUND")
    # A request id is one person's tap: another person cannot reuse it.
    manager = _a_manager(connection, prop, "ai_office.view", "staff_tasks.give")
    used = uuid4()
    _one(connection, GIVE, (prop, owner, used, dara, today, None, None, "Fix", None))
    assert give(manager, dara, today, None, None, "Fix", None, request=used) == (
        "22023",
        "NOT_VALID",
    )


def test_task_choices_are_free_linked_employees_units_and_open_repairs(connection: Db) -> None:
    actor, prop = setup(connection)
    owner, staff = _roles(connection, prop)
    today = _today(connection, prop)
    dara = _worker(connection, owner, prop, ("Sample Dara", "ដារា"), "TECHNICIAN", DARA_CHAT, today)
    loose = _worker(connection, owner, prop, ("Sample Loose", "គំរូ"), "CLEANER", None, today)
    unit, unit_number = _unit(connection, owner, prop)
    report = _repair(connection, actor, prop, unit, "Somebody Else")

    choices = _one(connection, CHOICES, (owner, prop, today, ALL_AREAS))
    assert choices["day"] == today.isoformat() and choices["today"] == today.isoformat()
    # No day: today.
    assert _one(connection, CHOICES, (owner, prop, None, ALL_AREAS))["day"] == today.isoformat()
    people = {person["employee_id"]: person for person in choices["people"]}
    assert str(dara) in people and str(loose) not in people
    assert people[str(dara)]["name"] == "Sample Dara" and people[str(dara)]["job"] == "Technician"
    assert _by(choices["units"], "number", unit_number)["unit_id"] == str(unit)
    repair = _by(choices["problem_reports"], "number", report)
    assert repair["unit"] == unit_number and repair["urgent"] is False
    # On the employee's day off nobody of these two can take it; repairs need the REPAIRS area.
    tomorrow = _one(connection, CHOICES, (owner, prop, today + timedelta(days=1), ["TASKS"]))
    assert str(dara) not in {person["employee_id"] for person in tomorrow["people"]}
    assert tomorrow["problem_reports"] == []
    assert refusal(connection, CHOICES, (owner, prop, today - timedelta(days=1), ALL_AREAS)) == (
        "22023",
        "OUT_OF_RANGE",
    )
    assert refusal(connection, CHOICES, (staff, prop, today, ALL_AREAS))[0] == "42501"


def test_the_day_page_shows_the_work_by_the_readers_rights(connection: Db) -> None:
    actor, prop = setup(connection)
    owner, staff = _roles(connection, prop)
    _turn_on(connection, prop, actor)
    today = _today(connection, prop)
    _office(connection, prop, actor, open_now=True)
    dara = _worker(connection, owner, prop, ("Sample Dara", "ដារា"), "TECHNICIAN", DARA_CHAT, today)
    srey = _worker(connection, owner, prop, ("Sample Srey", "ស្រី"), "CLEANER", SREY_CHAT, today)
    unit, unit_number = _unit(connection, owner, prop)
    report = _repair(connection, actor, prop, unit, "Somebody Else")
    before = _day(connection, owner, prop, today, ALL_AREAS)

    # Two suggestions: one given from the page after Change, one still waiting.
    given_key, waiting_key = f"repair:{report}", f"cleaning:{uuid4().hex[:12]}"
    made = _suggest(
        connection,
        prop,
        owner,
        _item(given_key, 1, unit=unit_number),
        _item(
            waiting_key,
            2,
            kind="CLEANING_NOT_DONE",
            area="CLEANING",
            employee_id=str(srey),
            due_on=str(today),
        ),
    )["made"]
    given_number, waiting_number = (found["number"] for found in made)
    assert (
        _one(connection, CHANGE, (prop, given_number, "OFFICE", dara, today, owner))["result"]
        == "CHANGED"
    )
    decided = _one(connection, DECIDE, (prop, given_number, "GIVEN", "OFFICE", owner))
    assert decided["result"] == "GIVEN"
    by_card = decided["card"]["decision"]["task"]["number"]
    # A task given by hand.
    by_hand = _one(
        connection,
        GIVE,
        (prop, owner, uuid4(), srey, today, unit, None, "Clean the balcony", "Use the hose."),
    )["number"]
    # A question to an employee, answered Yes, about a cleaning in the Unit.
    cleaning = _cleaning(connection, prop, unit, today, srey, actor, "CHANGE_OVER")
    outbox = _one(
        connection,
        "INSERT INTO app.telegram_outbox (property_id, bot_code, chat_id, text_code, language, "
        "created_by) VALUES (%s, 'STAFF', %s, 'staff.ask', 'km', %s) RETURNING id",
        (prop, SREY_CHAT, owner),
    )
    question = _one(
        connection,
        "INSERT INTO app.ai_manager_questions (property_id, item_key, area, employee_id, "
        "asked_on, body_en, body_km, outbox_id, created_by) VALUES (%s, %s, 'CLEANING', %s, %s, "
        "'Was it cleaned?', 'សម្អាតហើយឬនៅ?', %s, %s) RETURNING id",
        (prop, f"cleaning:{cleaning}", srey, today, outbox, owner),
    )
    connection.execute(
        "INSERT INTO app.ai_manager_question_events (question_id, event, answer, recorded_by) "
        "VALUES (%s, 'ANSWERED', 'YES', %s)",
        (question, owner),
    )
    # A Front desk hand-over sent to Srey in the Staff bot.
    contact = _handover(connection, prop, actor, _now(connection), "Is breakfast free?")
    handover_box = _one(
        connection,
        "INSERT INTO app.telegram_outbox (property_id, bot_code, chat_id, text_code, language, "
        "created_by) VALUES (%s, 'STAFF', %s, 'staff.handover', 'km', %s) RETURNING id",
        (prop, SREY_CHAT, owner),
    )
    connection.execute(
        "INSERT INTO app.front_desk_handover_sends (contact_message_id, recipient, employee_id, "
        "outbox_id) VALUES (%s, 'STAFF', %s, %s)",
        (contact, srey, handover_box),
    )
    # Two FAQ suggestions: one added from the page, one waiting.
    faqs = _suggest_faq(
        connection,
        prop,
        owner,
        _faq_item(_answered(connection, prop, owner, _user(), "Wing?", "Yes.")),
        _faq_item(
            _answered(connection, prop, owner, _user(), "Pets?", "No pets."),
            question_en="Can I keep a pet?",
            answer_en="Please ask the office first.",
        ),
    )["made"]
    added, waiting_faq = (found["number"] for found in faqs)
    assert _one(connection, FAQ_DECIDE, (prop, added, "ADD", "OFFICE", owner))["result"] == "ADDED"

    page = _day(connection, owner, prop, today, ALL_AREAS)
    assert page["day"] == today.isoformat() and page["today"] == today.isoformat()
    assert _day(connection, owner, prop, None, ALL_AREAS)["day"] == today.isoformat()
    assert page["can_give"] is True and page["can_faq"] is True
    assert [card["staff"] for card in page["staff"]] == [
        "AI_MANAGER",
        "TENANT_HELPER",
        "FRONT_DESK_AI",
        "ACCOUNTANT_AI",
    ]
    for card in page["staff"]:
        assert card["history"] is True and card["month_cost_micro_usd"] is not None
        assert card["monthly_limit_usd_cents"] is not None
    manager_card, _helper, desk, accountant = page["staff"]
    old_manager, _old_helper, old_desk, _old_accountant = before["staff"]
    assert manager_card["monthly_limit_usd_cents"] == 3000
    assert manager_card["counts"]["suggestions"] == old_manager["counts"]["suggestions"] + 2
    assert manager_card["counts"]["questions"] == old_manager["counts"]["questions"] + 1
    assert manager_card["counts"]["faq"] == old_manager["counts"]["faq"] + 2
    assert desk["counts"]["handovers"] == old_desk["counts"]["handovers"] + 1
    assert set(accountant["counts"]) == {"bills_read", "bills_not_read", "books"}

    given = _by(page["suggestions"], "number", given_number)
    assert given["decision"] == "GIVEN" and given["chat_role"] == "OFFICE"
    assert given["decided_by"] == _name(connection, owner) and given["open"] is False
    assert given["task"]["number"] == by_card and given["task"]["employee"] == "Sample Dara"
    assert given["problem_report"] == report and given["unit"] == unit_number
    assert given["problem_report_id"] == str(_report_id(connection, report))
    waiting = _by(page["suggestions"], "number", waiting_number)
    assert waiting["decision"] is None and waiting["open"] is True
    assert waiting["employee"] == "Sample Srey" and waiting["employee_km"] == "ស្រី"
    assert waiting["due_on"] == today.isoformat() and waiting["area"] == "CLEANING"

    from_card = _by(page["tasks"], "number", by_card)
    assert from_card["ai_suggested"] is True and from_card["given_role"] == "OFFICE"
    assert from_card["problem_report"] == report and from_card["status"] == "OPEN"
    hand = _by(page["tasks"], "number", by_hand)
    assert hand["ai_suggested"] is False and hand["details"] == "Use the hose."
    assert hand["title_en"] == "Clean the balcony" and hand["unit_id"] == str(unit)
    assert hand["employee"] == "Sample Srey" and hand["given_by"] == _name(connection, owner)

    asked = _by(page["questions"], "question_en", "Was it cleaned?")
    assert asked["status"] == "ANSWERED" and asked["answer"] == "YES"
    assert asked["unit"] == unit_number and asked["unit_id"] == str(unit)
    sent = _by(page["handovers"], "summary", "Asks if parking is free")
    assert sent["sent_to"] == ["Sample Srey"] and sent["status"] == "WAITING"
    assert sent["source"] == "Front desk AI" and sent["to_manager"] is False

    added_line = _by(page["faq"], "number", added)
    assert added_line["decision"] == "ADDED" and added_line["faq_number"] is not None
    assert added_line["decided_by"] == _name(connection, owner)
    assert _by(page["faq"], "number", waiting_faq)["open"] is True

    # A Manager with only "AI office": tasks, but no repairs, cleaning, hand-overs, FAQ or costs.
    manager = _a_manager(connection, prop, "ai_office.view")
    seen = _day(connection, manager, prop, today, OFFICE_AREAS)
    assert seen["can_give"] is False and seen["can_faq"] is False and seen["faq"] is None
    assert seen["handovers"] == []
    for card in seen["staff"]:
        assert card["history"] is False and card["month_cost_micro_usd"] is None
        assert card["monthly_limit_usd_cents"] is None
    assert seen["staff"][3]["counts"]["books"] is None
    numbers = {line["number"] for line in seen["suggestions"]}
    assert given_number not in numbers and waiting_number not in numbers
    assert "Was it cleaned?" not in {line["question_en"] for line in seen["questions"]}
    assert {by_card, by_hand} <= {line["number"] for line in seen["tasks"]}

    # Yesterday's page: today's work is not on it, and open tasks show only on today's page.
    yesterday = _day(connection, owner, prop, today - timedelta(days=1), ALL_AREAS)
    assert waiting_number not in {line["number"] for line in yesterday["suggestions"]}
    assert by_hand not in {line["number"] for line in yesterday["tasks"]}
    # Staff cannot open the page; a day after today or over a year ago is refused.
    assert refusal(connection, DAY, (staff, prop, today, ALL_AREAS))[0] == "42501"
    assert refusal(connection, DAY, (owner, prop, today + timedelta(days=1), ALL_AREAS)) == (
        "22023",
        "OUT_OF_RANGE",
    )
    assert refusal(connection, DAY, (owner, prop, today - timedelta(days=367), ALL_AREAS)) == (
        "22023",
        "OUT_OF_RANGE",
    )
