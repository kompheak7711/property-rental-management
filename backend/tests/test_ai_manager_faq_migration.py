"""PostgreSQL tests for AI Manager upgrade step 5: memory of office replies and FAQ suggestions
(migration 20270924_477, DL-290).

Owner (AI staff thread, AI Manager upgrade phases 1 to 5 agreed 28 and 29 Nov 2026; phase 5
answer 1 = B): the Tenant helper and the Front desk AI read what the office told the same person
in the last 7 days. When an office reply answers a general question, the next review may carry an
FAQ suggestion in Khmer and English with Add to FAQ and No; the first tap wins and Add to FAQ makes
a normal FAQ entry all AI staff use at once, also when the Manager taps it. The app refuses a
suggestion with a Unit number, a name, a phone number or an amount.
"""

from __future__ import annotations

import json
from datetime import timedelta
from pathlib import Path
from typing import Any, cast
from uuid import UUID, uuid4

from alembic.config import Config
from alembic.script import ScriptDirectory

from test_ai_manager_manager_migration import MANAGER_ACCOUNT, OWNER_ACCOUNT, _a_manager, _turn_on
from test_ai_manager_reviews_migration import _now, _today
from test_customer_migration import insert_customer
from test_default_role_bundles_migration import SEED_QUERY
from test_hr_employees_migration import ADD, NEW_ITEMS, id_document
from test_parking_spaces_migration import Db, connection, migrated_database_url, refusal, setup
from test_role_bundle_migration import add_account, assign
from test_unit_migration import insert_unit

__all__ = ["connection", "migrated_database_url"]

REVISION = "20270924_477"
OFFICE_REPLIES = "SELECT app.telegram_office_replies(%s, %s, %s, %s, %s)"
RECENT = "SELECT app.tenant_helper_recent(%s, %s, %s, %s)"
ANSWER = "SELECT app.telegram_contact_answer(%s, %s, %s, %s, %s)"
PROBLEM = "SELECT app.ai_manager_faq_text_problem(%s, %s)"
CANDIDATES = "SELECT app.ai_manager_faq_candidates(%s, %s, %s)"
SUGGEST = "SELECT app.ai_manager_suggest_faq(%s, %s::jsonb, %s)"
RECORD_CARD = "SELECT app.record_ai_manager_faq_card(%s, %s, %s, %s, %s, %s, %s)"
CARD = "SELECT app.ai_manager_faq_card(%s, %s, %s, %s)"
DECIDE = "SELECT app.ai_manager_faq_decide(%s, %s, %s, %s, %s)"
CLOSING = "SELECT app.ai_manager_faq_closing_cards(%s, %s)"
CLOSED = "SELECT app.ai_manager_faq_card_closed(%s, %s)"
UNDELIVERED = "SELECT app.ai_manager_undelivered(%s, %s)"
FOR_BOT = "SELECT app.telegram_faq_for_bot(%s, %s, %s)"
TABLES = (
    "ai_manager_faq_suggestions",
    "ai_manager_faq_cards",
    "ai_manager_faq_card_closings",
    "ai_manager_faq_decisions",
)
WING = {
    "for_bots": "BOTH",
    "question_en": "Can I pay by Wing?",
    "question_km": "តើខ្ញុំអាចបង់ប្រាក់តាម Wing បានទេ?",
    "answer_en": "Yes. You can pay by Wing or ABA at the front desk.",
    "answer_km": "បាន។ អ្នកអាចបង់តាម Wing ឬ ABA នៅតុទទួលភ្ញៀវ។",
}


def _one(connection: Db, statement: str, values: tuple[object, ...]) -> Any:
    row = connection.execute(statement, values).fetchone()
    assert row is not None
    return row[0]


def _owner(connection: Db, prop: UUID) -> UUID:
    """An app user with the seeded Owner role: Telegram, Contact office, FAQ and AI office."""
    bundles = connection.execute(SEED_QUERY, (prop,)).fetchone()
    assert bundles is not None
    owner = add_account(connection, "owner")
    assign(connection, owner, UUID(str(bundles[0])), prop)
    return owner


def _user() -> int:
    """A Telegram account of its own for each test (the database is shared)."""
    return 700_000_000 + uuid4().int % 100_000_000


def _contact(
    connection: Db,
    prop: UUID,
    actor: UUID,
    user: int,
    words: str,
    *,
    bot: str = "TENANT",
    sender: str | None = None,
) -> UUID:
    """A message to Contact office from one Telegram account."""
    inbound = _one(
        connection,
        "INSERT INTO app.telegram_inbound_events (property_id, relay_item_id, bot_code, kind, "
        "chat_id, received_at, created_by) VALUES (%s, %s, %s, 'message', %s, "
        "statement_timestamp(), %s) RETURNING id",
        (prop, f"item-{uuid4().hex[:20]}", bot, user, actor),
    )
    return UUID(
        str(
            _one(
                connection,
                "INSERT INTO app.telegram_contact_messages (property_id, inbound_event_id, "
                "bot_code, telegram_user_id, chat_id, language, sender_name, message, "
                "created_by) VALUES (%s, %s, %s, %s, %s, 'en', %s, %s, %s) RETURNING id",
                (prop, inbound, bot, user, user, sender, words, actor),
            )
        )
    )


def _answered(
    connection: Db,
    prop: UUID,
    owner: UUID,
    user: int,
    words: str,
    answer: str,
    *,
    how: str = "TELEGRAM",
    bot: str = "TENANT",
) -> UUID:
    message = _contact(connection, prop, owner, user, words, bot=bot)
    connection.execute(ANSWER, (prop, message, how, answer, owner)).fetchone()
    return message


def _item(contact: UUID, **change: str) -> dict[str, str]:
    return {"contact_message_id": str(contact)} | WING | change


def _suggest(connection: Db, prop: UUID, owner: UUID, *items: dict[str, str]) -> dict[str, Any]:
    return cast(dict[str, Any], _one(connection, SUGGEST, (prop, json.dumps(list(items)), owner)))


def _card(connection: Db, prop: UUID, suggestion: str, role: str, account: int, lang: str) -> UUID:
    message = uuid4()
    saved = _one(
        connection, RECORD_CARD, (message, prop, suggestion, role, account, lang, f"FAQ {role}")
    )
    assert saved == {"saved": True}
    return message


def test_faq_migration_follows_476_and_is_forward_only(connection: Db) -> None:
    scripts = ScriptDirectory.from_config(Config(str(Path(__file__).parents[1] / "alembic.ini")))
    assert scripts.get_heads() == ["20271013_499"]  # step 6 (DL-291) follows 477
    revision = scripts.get_revision(REVISION)
    assert revision is not None and revision.down_revision == "20270922_476"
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
        "telegram_office_replies",
        "ai_manager_faq_candidates",
        "ai_manager_suggest_faq",
        "record_ai_manager_faq_card",
        "ai_manager_faq_card",
        "ai_manager_faq_decide",
        "ai_manager_faq_closing_cards",
        "ai_manager_faq_card_closed",
    ):
        assert _one(
            connection,
            "SELECT bool_and(has_function_privilege('prm_runtime', oid, 'EXECUTE')) "
            "FROM pg_proc WHERE proname = %s",
            (name,),
        ), name
    for name in ("ai_manager_faq_text_problem", "ai_manager_faq_card_info"):
        assert not _one(
            connection,
            "SELECT bool_or(has_function_privilege('prm_runtime', oid, 'EXECUTE') "
            "OR has_function_privilege('public', oid, 'EXECUTE')) FROM pg_proc "
            "WHERE proname = %s",
            (name,),
        ), name


def test_office_replies_are_the_newest_five_telegram_answers_of_the_last_seven_days(
    connection: Db,
) -> None:
    _actor, prop = setup(connection)
    owner = _owner(connection, prop)
    user, other = _user(), _user()
    for number in range(6):
        _answered(connection, prop, owner, user, f"Question {number}", f"Answer {number}")
    _answered(connection, prop, owner, user, "Called us", "Told by phone", how="PHONE")
    _answered(connection, prop, owner, user, "As a new customer", "Welcome", bot="CUSTOMER")
    _answered(connection, prop, owner, other, "Someone else", "Not for this person")
    now = _now(connection) + timedelta(minutes=1)

    replies = _one(connection, OFFICE_REPLIES, (prop, owner, "TENANT", user, now))
    # The newest 5, oldest first; a phone call's note is not a reply the person read.
    assert [(reply["question"], reply["answer"]) for reply in replies] == [
        (f"Question {number}", f"Answer {number}") for number in range(1, 6)
    ]
    assert all(reply["answered_at"] for reply in replies)
    customer = _one(connection, OFFICE_REPLIES, (prop, owner, "CUSTOMER", user, now))
    assert [reply["answer"] for reply in customer] == ["Welcome"]
    # Older than 7 days: forgotten.
    later = now + timedelta(days=7, minutes=1)
    assert _one(connection, OFFICE_REPLIES, (prop, owner, "TENANT", user, later)) == []
    assert refusal(connection, OFFICE_REPLIES, (prop, owner, "STAFF", user, now)) == (
        "22023",
        "NOT_VALID",
    )
    stranger = add_account(connection, "staff")
    assert refusal(connection, OFFICE_REPLIES, (prop, stranger, "TENANT", user, now))[0] == "42501"
    assert "LIMIT 5" in _one(
        connection,
        "SELECT pg_get_functiondef('app.tenant_helper_recent(uuid,uuid,bigint,timestamptz)'"
        "::regprocedure)",
        (),
    )


def test_the_faq_text_check_refuses_a_phone_an_amount_a_unit_or_a_name(connection: Db) -> None:
    actor, prop = setup(connection)
    owner = _owner(connection, prop)
    today = _today(connection, prop)
    room = f"Q{uuid4().int % 9000 + 1000}"
    insert_unit(connection, actor_id=actor, property_id=prop, unit_number=room)
    job = _one(connection, "SELECT id FROM app.job_titles WHERE code = 'CLEANER'", ())
    form = {
        "name_en": "Sample Chanthou",
        "name_km": "ចាន់ធូ គំរូ",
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
    _one(connection, ADD, (prop, json.dumps(form), owner))
    insert_customer(connection, actor, legal_name="Mekong Trading Co")
    _contact(connection, prop, owner, _user(), "Hello", sender="Walk-in Guest")

    def problem(text: str) -> str | None:
        return cast(str | None, _one(connection, PROBLEM, (prop, text)))

    for fine in (
        WING["question_en"],
        WING["answer_km"],
        "Check-out is at 12:00 on 01/12.",
        "Can my guest stay for one night?",
        f"Ask at extension {room[1:]}0.",
    ):
        assert problem(fine) is None, fine
    for text, found in (
        ("Call 012 345 678.", "PHONE"),
        ("Call 012-345-678 or 012.345.678.", "PHONE"),
        ("WhatsApp +855 12 345.", "PHONE"),
        ("ទូរស័ព្ទ ០១២៣៤៥៦៧៨", "PHONE"),
        ("Rent is $250 a month.", "AMOUNT"),
        ("Parking costs 10 USD.", "AMOUNT"),
        ("The fee is 40000 riel.", "AMOUNT"),
        ("ថ្លៃ ១០០ ដុល្លារ", "AMOUNT"),
        (f"Unit {room} has a balcony.", "UNIT"),
        (f"Room {room[1:]} is quiet.", "UNIT"),
        ("Ask Chanthou at the desk.", "NAME"),
        ("សួរ ចាន់ធូ គំរូ", "NAME"),
        ("Mekong Trading Co pays by bank.", "NAME"),
        ("The walk-in guest asked.", "NAME"),
    ):
        assert problem(text) == found, text


def test_candidates_are_new_telegram_answers_and_each_suggestion_is_checked(
    connection: Db,
) -> None:
    _actor, prop = setup(connection)
    owner = _owner(connection, prop)
    since = _now(connection) - timedelta(minutes=1)
    general = _answered(connection, prop, owner, _user(), "Wing?", "Yes, Wing or ABA.")
    phone_in = _answered(connection, prop, owner, _user(), "Who to call?", "Call the desk.")
    by_phone = _answered(connection, prop, owner, _user(), "Called", "Told", how="PHONE")

    found = {
        row["contact_message_id"]: row for row in _one(connection, CANDIDATES, (owner, prop, since))
    }
    assert found[str(general)] == {
        "contact_message_id": str(general),
        "bot": "TENANT",
        "question": "Wing?",
        "answer": "Yes, Wing or ABA.",
    }
    assert str(phone_in) in found and str(by_phone) not in found
    stranger = add_account(connection, "staff")
    assert refusal(connection, CANDIDATES, (stranger, prop, since))[0] == "42501"

    made = _suggest(
        connection,
        prop,
        owner,
        _item(general),
        _item(phone_in, answer_en="Call 012 345 678."),
        _item(by_phone),
    )
    assert made["skipped"] == 1  # answered by phone: not an office reply in Telegram
    assert made["refused"] == [{"contact_message_id": str(phone_in), "problem": "PHONE"}]
    [first] = made["made"]
    assert first["contact_message_id"] == str(general)
    row = connection.execute(
        "SELECT for_bots, question_en, answer_km, closes_on, created_by "
        "FROM app.ai_manager_faq_suggestions WHERE id = %s",
        (first["faq_suggestion_id"],),
    ).fetchone()
    assert row == (
        "BOTH",
        WING["question_en"],
        WING["answer_km"],
        _today(connection, prop) + timedelta(days=1),
        owner,
    )
    # One suggestion per reply, a reply of this Property only; the next one gets the next number.
    again = _suggest(connection, prop, owner, _item(general), _item(uuid4()), _item(phone_in))
    assert again["skipped"] == 2 and [m["number"] for m in again["made"]] == [first["number"] + 1]
    left = {row["contact_message_id"] for row in _one(connection, CANDIDATES, (owner, prop, since))}
    assert str(general) not in left and str(phone_in) not in left

    four = [_item(uuid4()) for _ in range(4)]
    assert refusal(connection, SUGGEST, (prop, json.dumps(four), owner)) == (
        "22023",
        "OUT_OF_RANGE",
    )
    long_question = [_item(uuid4(), question_en="x" * 161)]
    assert refusal(connection, SUGGEST, (prop, json.dumps(long_question), owner)) == (
        "22023",
        "NOT_VALID",
    )
    assert refusal(connection, SUGGEST, (prop, json.dumps([_item(general)]), stranger))[0] == (
        "42501"
    )


def test_add_to_faq_makes_an_approved_entry_and_the_first_tap_wins(connection: Db) -> None:
    actor, prop = setup(connection)
    owner = _owner(connection, prop)
    _turn_on(connection, prop, actor)
    manager = _a_manager(connection, prop, "ai_office.view", "telegram.faq")
    no_right = _a_manager(connection, prop, "ai_office.view")
    since = _now(connection) - timedelta(minutes=1)
    added_from = _answered(connection, prop, owner, _user(), "Wing?", "Yes.")
    said_no = _answered(connection, prop, owner, _user(), "Pets?", "No pets.")
    made = _suggest(
        connection,
        prop,
        owner,
        _item(added_from, for_bots="TENANT"),
        _item(said_no, question_en="Can I keep a pet?", answer_en="Please ask first."),
    )["made"]
    adding, refusing = made
    owner_card = _card(connection, prop, adding["faq_suggestion_id"], "OWNER", OWNER_ACCOUNT, "en")
    manager_card = _card(
        connection, prop, adding["faq_suggestion_id"], "MANAGER", MANAGER_ACCOUNT, "km"
    )
    assert _one(
        connection,
        RECORD_CARD,
        (owner_card, prop, adding["faq_suggestion_id"], "OWNER", OWNER_ACCOUNT, "en", "Again"),
    ) == {"saved": False}
    waiting = {item["id"]: item for item in _one(connection, UNDELIVERED, (prop, since))}
    assert waiting[str(owner_card)]["kind"] == "FAQ_SUGGESTION"
    assert waiting[str(owner_card)]["faq_number"] == adding["number"]
    assert waiting[str(manager_card)]["language"] == "km"

    card = _one(connection, CARD, (prop, adding["number"], "MANAGER", owner))
    assert card["found"] is True and card["for_bots"] == "TENANT"
    assert card["question_km"] == WING["question_km"] and card["decision"] is None
    assert {(c["chat_role"], c["language"]) for c in card["cards"]} == {
        ("MANAGER", "km"),
        ("OWNER", "en"),
    }
    assert _one(connection, CARD, (prop, 99999999, "OWNER", owner))["found"] is False

    # Only with the FAQ right.
    assert refusal(connection, DECIDE, (prop, adding["number"], "ADD", "MANAGER", no_right))[0] == (
        "42501"
    )
    # The Manager's Add to FAQ makes an approved FAQ entry at once (owner answer B).
    added = _one(connection, DECIDE, (prop, adding["number"], "ADD", "MANAGER", manager))
    assert added["result"] == "ADDED"
    decision = added["card"]["decision"]
    assert decision["decision"] == "ADDED" and decision["chat_role"] == "MANAGER"
    assert decision["decided_by"] == str(manager)
    shown = {entry["number"]: entry for entry in _one(connection, FOR_BOT, (prop, "TENANT", owner))}
    assert shown[decision["faq_number"]]["answer_km"] == WING["answer_km"]
    assert decision["faq_number"] not in {
        entry["number"] for entry in _one(connection, FOR_BOT, (prop, "CUSTOMER", owner))
    }
    # The first tap wins; a decided card is not sent any more.
    late = _one(connection, DECIDE, (prop, adding["number"], "NO", "OWNER", owner))
    assert late["result"] == "ALREADY" and late["card"]["decision"]["decision"] == "ADDED"
    left = {item["id"] for item in _one(connection, UNDELIVERED, (prop, since))}
    assert str(owner_card) not in left and str(manager_card) not in left
    audit = connection.execute(
        "SELECT authorization_reference, resulting_state ->> 'chat_role' FROM app.audit_events "
        "WHERE action = 'ai_manager.faq.added' AND entity_id = %s",
        (adding["faq_suggestion_id"],),
    ).fetchall()
    assert audit == [("telegram.faq", "MANAGER")]

    # No: nothing goes into the FAQ.
    questions = _one(
        connection,
        "SELECT count(*) FROM app.telegram_faq_questions WHERE property_id = %s",
        (prop,),
    )
    said = _one(connection, DECIDE, (prop, refusing["number"], "NO", "OWNER", owner))
    assert said["result"] == "NO" and said["card"]["decision"]["faq_number"] is None
    assert questions == _one(
        connection,
        "SELECT count(*) FROM app.telegram_faq_questions WHERE property_id = %s",
        (prop,),
    )
    assert _one(connection, DECIDE, (prop, 99999999, "ADD", "OWNER", owner)) == {
        "result": "NOT_FOUND"
    }
    assert refusal(connection, DECIDE, (prop, refusing["number"], "MAYBE", "OWNER", owner)) == (
        "22023",
        "NOT_VALID",
    )


def test_a_suggestion_nobody_taps_closes_and_a_full_faq_is_refused(connection: Db) -> None:
    _actor, prop = setup(connection)
    owner = _owner(connection, prop)
    today = _today(connection, prop)
    number = _one(
        connection,
        "SELECT coalesce(max(suggestion_number), 0) + 1 FROM app.ai_manager_faq_suggestions "
        "WHERE property_id = %s",
        (prop,),
    )
    stale: list[str] = []
    for step in range(2):  # made two days ago: closed at the end of yesterday
        contact = _answered(connection, prop, owner, _user(), f"Old {step}", "Old answer")
        stale.append(
            str(
                _one(
                    connection,
                    "INSERT INTO app.ai_manager_faq_suggestions (property_id, suggestion_number, "
                    "contact_message_id, for_bots, question_en, question_km, answer_en, "
                    "answer_km, closes_on, created_by) VALUES (%s, %s, %s, 'BOTH', 'Old?', "
                    "'ចាស់?', 'Old.', 'ចាស់។', %s, %s) RETURNING id",
                    (prop, number + step, contact, today - timedelta(days=1), owner),
                )
            )
        )
    sent = _card(connection, prop, stale[0], "OWNER", OWNER_ACCOUNT, "en")
    _card(connection, prop, stale[0], "MANAGER", MANAGER_ACCOUNT, "km")  # never sent
    connection.execute(
        "SELECT app.record_ai_manager_delivery(%s, 'SENT', 4343, NULL)", (sent,)
    ).fetchone()
    assert _one(connection, CLOSED, (sent, "EDITED")) is False  # not decided yet

    # A tap on a card that closed: recorded as Not decided.
    closed = _one(connection, DECIDE, (prop, number + 1, "ADD", "OWNER", owner))
    assert closed["result"] == "CLOSED"
    assert closed["card"]["decision"]["decision"] == "NOT_DECIDED"
    assert closed["card"]["decision"]["decided_by"] is None

    closing = _one(connection, CLOSING, (prop, owner))
    mine = [card for card in closing if card["faq_suggestion_id"] == stale[0]]
    assert len(mine) == 1  # only the card that was sent can be edited
    assert mine[0]["message_id"] == str(sent) and mine[0]["telegram_message_id"] == 4343
    assert mine[0]["telegram_user_id"] == OWNER_ACCOUNT and mine[0]["language"] == "en"
    assert mine[0]["decision"]["decision"] == "NOT_DECIDED" and mine[0]["body"] == "FAQ OWNER"
    assert _one(connection, CLOSED, (sent, "EDITED")) is True
    assert _one(connection, CLOSED, (sent, "EDITED")) is False
    assert str(sent) not in {
        card["message_id"] for card in _one(connection, CLOSING, (prop, owner))
    }
    assert refusal(connection, CLOSED, (sent, "LOST")) == ("22023", "NOT_VALID")

    # The FAQ holds at most 999 questions.
    contact = _answered(connection, prop, owner, _user(), "Wing?", "Yes.")
    [fresh] = _suggest(connection, prop, owner, _item(contact))["made"]
    connection.execute(
        "INSERT INTO app.telegram_faq_questions (property_id, question_number, created_by) "
        "SELECT %s, number, %s FROM generate_series((SELECT coalesce(max(question_number), 0) + 1 "
        "FROM app.telegram_faq_questions WHERE property_id = %s), 999) AS number",
        (prop, owner, prop),
    )
    assert refusal(connection, DECIDE, (prop, fresh["number"], "ADD", "OWNER", owner)) == (
        "22023",
        "OUT_OF_RANGE",
    )
