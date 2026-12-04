"""The Front desk AI's questions, hand-overs and request cards (migration 20270907_463, DL-278).

Owner (Front desk AI thread, 24 Nov 2026): a new customer's own words in the Customer bot become
a question; the AI answers it, or passes it to the front desk in Contact office, marked "From
Front desk AI" with the reason and a short summary. An inquiry the AI filled keeps the
short-stay dates, guests and price shown. A linked tenant is sent to the Tenant bot.
"""

from __future__ import annotations

import json
import uuid
from datetime import timedelta
from typing import Any

import psycopg
import pytest
from alembic.config import Config
from alembic.script import ScriptDirectory

from test_front_desk_ai_read_migration import STRANGER, TENANT
from test_front_desk_ai_read_migration import place as place
from test_move_in_migration import migrated_database_url as migrated_database_url
from test_telegram_base_migration import RECORD as RECORD_ITEM
from test_telegram_base_migration import TelegramDatabase, item, refused, run
from test_telegram_base_migration import telegram_database as telegram_database
from test_telegram_tenant_link_migration import today

REVISION = "20270907_463"
ASK = "SELECT app.front_desk_ai_ask(%s, %s, %s, %s, %s, %s, %s)"
UNANSWERED = "SELECT app.front_desk_ai_unanswered(%s, %s, %s)"
HAND_OVER = (
    "SELECT app.front_desk_ai_hand_over(%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s)"
)
MARK = "SELECT app.front_desk_ai_mark_request(%s, %s, %s, %s, %s, %s, %s, %s, %s, %s)"
INQUIRY = "SELECT app.telegram_visit_request_add(%s, %s, %s, %s, %s, %s::jsonb, %s)"
RECORD = (
    "SELECT app.record_front_desk_ai_message(%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, "
    "%s, %s, %s)"
)
SINCE = "2020-01-01T00:00:00+00:00"
CUSTOMER = 9630001
OTHER = 9630002


def _inbound(
    db: TelegramDatabase,
    user: int,
    text: str,
    at: str = "2026-11-24T02:00:00+00:00",
    phone: str | None = None,
) -> str:
    body = json.loads(
        item(
            f"item-{uuid.uuid4().hex[:20]}",
            None,
            bot="CUSTOMER",
            telegram_user_id=user,
            chat_id=user,
            received_at=at,
            account={"language": "en", "phone": phone},
            payload={"message": {"text": text}},
        )
    )
    saved = run(db.runtime_url, RECORD_ITEM, db.property_id, json.dumps(body), db.owner)
    return str(saved["inbound_id"])


def _ask(
    db: TelegramDatabase, user: int, text: str, at: str = "2026-11-24T02:00:00+00:00"
) -> tuple[str, dict[str, Any]]:
    inbound = _inbound(db, user, text, at)
    asked = run(db.runtime_url, ASK, db.property_id, db.owner, inbound, user, user, "Dara", text)
    return inbound, asked


def _waiting(db: TelegramDatabase) -> dict[str, dict[str, Any]]:
    found = run(db.runtime_url, UNANSWERED, db.property_id, db.owner, SINCE)
    return {entry["id"]: entry for entry in found}


def test_front_desk_ai_answer_migration_follows_462_and_is_forward_only() -> None:
    scripts = ScriptDirectory.from_config(Config("alembic.ini"))
    migration = scripts.get_revision(REVISION)
    assert migration is not None and migration.down_revision == "20270906_462"
    assert scripts.get_heads() == ["20271010_490"]
    with pytest.raises(RuntimeError, match="forward-only"):
        migration.module.downgrade()


def test_front_desk_ai_saves_a_new_customers_question_once(
    telegram_database: TelegramDatabase, place: dict[str, Any]
) -> None:
    db = telegram_database
    inbound, saved = _ask(db, CUSTOMER, "  Do you have a studio free?  ")
    # No language chosen in the Customer bot yet: Khmer.
    assert saved == {"result": "SAVED", "id": inbound, "language": "km"}
    again = run(
        db.runtime_url,
        ASK,
        db.property_id,
        db.owner,
        inbound,
        CUSTOMER,
        CUSTOMER,
        "Dara",
        "Do you have a studio free?",
    )
    assert again == saved
    waiting = _waiting(db)[inbound]
    assert waiting["body"] == "Do you have a studio free?" and waiting["first"] is True
    assert waiting["telegram_user_id"] == CUSTOMER and waiting["chat_id"] == CUSTOMER
    # When the relay received it, not when the office collected it.
    assert waiting["asked_at"].startswith("2026-11-24T02:00:00")
    # A linked tenant: sent to the Tenant bot, nothing kept.
    tenant_inbound, tenant = _ask(db, TENANT, "My tap is broken")
    assert tenant["result"] == "TENANT" and tenant_inbound not in _waiting(db)
    # Not a Customer bot message, empty words, or a staff account: refused.
    refused(
        db.runtime_url, "P0002", ASK, db.property_id, db.owner, uuid.uuid4(), STRANGER,
        STRANGER, None, "Hi",
    )  # fmt: skip
    refused(
        db.runtime_url, "22023", ASK, db.property_id, db.owner, inbound, CUSTOMER, CUSTOMER,
        None, "   ",
    )  # fmt: skip
    refused(
        db.runtime_url, "42501", ASK, db.property_id, db.staff, inbound, CUSTOMER, CUSTOMER,
        None, "Hi",
    )  # fmt: skip


def test_front_desk_ai_answer_leaves_the_waiting_list(
    telegram_database: TelegramDatabase, place: dict[str, Any]
) -> None:
    db = telegram_database
    question, _saved = _ask(db, OTHER, "How much is a studio?")
    run(
        db.runtime_url, RECORD, uuid.uuid4(), db.property_id, "ANSWER", OTHER, OTHER, None,
        "km", question, "A studio is from $450 a month.", None, ["facts"], 1200, 80, 6000,
        "claude-opus-5-5",
    )  # fmt: skip
    assert question not in _waiting(db)
    follow_up, _saved = _ask(db, OTHER, "And a 1 bedroom?")
    assert _waiting(db)[follow_up]["first"] is False


def test_front_desk_ai_hands_a_question_to_the_front_desk_once_with_its_mark(
    telegram_database: TelegramDatabase, place: dict[str, Any]
) -> None:
    db = telegram_database
    question, _saved = _ask(db, CUSTOMER, "Can I get 20% off for 3 rooms?")
    reply = uuid.uuid4()
    values = (
        db.property_id,
        db.owner,
        reply,
        question,
        "GROUP_DEAL",
        "Wants 3 rooms with 20% off.",
        "I have passed your message to our front desk. They will answer you soon.",
        ["facts"],
        900,
        60,
        4000,
        "claude-opus-5-5",
        "Thank you. Our front desk will call you about 3 rooms.",
        None,
        "តើខ្ញុំអាចទទួលបានការបញ្ចុះតម្លៃ 20% សម្រាប់ 3 បន្ទប់បានទេ?",
    )
    first = run(db.runtime_url, HAND_OVER, *values)
    assert first["id"] == str(reply) and first["contact_message_id"]
    assert first["contact"] == "SAVED"
    again = run(db.runtime_url, HAND_OVER, *values)
    assert again["contact_message_id"] == first["contact_message_id"]
    assert question not in _waiting(db)
    with psycopg.connect(db.owner_url) as connection:
        contact = connection.execute(
            "SELECT message.message, message.bot_code, message.sender_name, message.language, "
            "mark.reason, mark.summary, mark.ai_message_id, mark.draft, mark.message_en, "
            "mark.message_km "
            "FROM app.telegram_contact_messages AS message "
            "JOIN app.front_desk_ai_handovers AS mark ON mark.contact_message_id = message.id "
            "WHERE message.inbound_event_id = %s",
            (question,),
        ).fetchone()
        assert contact == (
            "Can I get 20% off for 3 rooms?",
            "CUSTOMER",
            "Dara",
            "km",
            "GROUP_DEAL",
            "Wants 3 rooms with 20% off.",
            reply,
            "Thank you. Our front desk will call you about 3 rooms.",
            None,
            "តើខ្ញុំអាចទទួលបានការបញ្ចុះតម្លៃ 20% សម្រាប់ 3 បន្ទប់បានទេ?",
        )
        saved = connection.execute(
            "SELECT kind, reason, cost_micro_usd FROM app.front_desk_ai_messages WHERE id = %s",
            (reply,),
        ).fetchone()
        assert saved == ("HANDOFF", "GROUP_DEAL", 4000)
    # The mark is never changed; a hand-over needs a summary, a known reason and a real question.
    refused(
        db.owner_url,
        "55000",
        "UPDATE app.front_desk_ai_handovers SET summary = 'x' WHERE ai_message_id = %s RETURNING 1",
        reply,
    )
    other, _saved = _ask(db, CUSTOMER, "I want to talk to a person")
    blank = (*values[:2], uuid.uuid4(), other, "ASKED_FOR_PERSON", "  ", *values[6:])
    refused(db.runtime_url, "22023", HAND_OVER, *blank)
    missing = (*values[:2], uuid.uuid4(), uuid.uuid4(), *values[4:])
    refused(db.runtime_url, "P0002", HAND_OVER, *missing)


def test_an_inquiry_the_ai_filled_keeps_the_short_stay_details_once(
    telegram_database: TelegramDatabase, place: dict[str, Any]
) -> None:
    db = telegram_database
    day = today(db)
    inquiry = _inbound(db, OTHER, "Send", phone="+85512863002")
    request = {
        "contact_by": "TELEGRAM",
        "name": "Dara",
        "unit_type": "STUDIO",
        "move_in": f"{day + timedelta(days=40):%Y-%m}",
        "note": "Short stay: 3 nights for 2 guests.",
    }
    added = run(
        db.runtime_url, INQUIRY, db.property_id, inquiry, OTHER, OTHER, "en",
        json.dumps(request), db.owner,
    )  # fmt: skip
    assert added["result"] in {"ADDED", "JOINED"}
    check_in, check_out = day + timedelta(days=10), day + timedelta(days=13)
    notes = ("Short stay, 2 guests.", "ស្នាក់នៅខ្លី ភ្ញៀវ 2 នាក់។")
    stay = (db.property_id, db.owner, inquiry, "SHORT_STAY", check_in, check_out, 2, 9000, *notes)
    marked = run(db.runtime_url, MARK, *stay)
    assert marked["result"] == "MARKED"
    # Once: a second mark changes nothing.
    again = (*stay[:4], check_in, check_out, 5, 1, None, None)
    assert run(db.runtime_url, MARK, *again) == marked
    with psycopg.connect(db.owner_url) as connection:
        row = connection.execute(
            "SELECT kind, check_in_on, check_out_on, guest_count, price_shown_usd_cents, "
            "call_note_en, call_note_km "
            "FROM app.front_desk_ai_requests WHERE visit_request_id = %s",
            (marked["visit_request_id"],),
        ).fetchone()
        assert row == ("SHORT_STAY", check_in, check_out, 2, 9000, *notes)
    refused(
        db.owner_url,
        "55000",
        "UPDATE app.front_desk_ai_requests SET guest_count = 3 WHERE visit_request_id = %s "
        "RETURNING 1",
        marked["visit_request_id"],
    )
    # A short stay needs dates in order; a visit has none; an unknown message: not found.
    other = _inbound(db, OTHER, "Send", phone="+85512863002")
    run(
        db.runtime_url, INQUIRY, db.property_id, other, OTHER, OTHER, "en",
        json.dumps(request), db.owner,
    )  # fmt: skip
    for wrong in (
        ("SHORT_STAY", check_out, check_in, 2, 9000, None, None),
        ("VISIT", check_in, check_out, None, None, None, None),
        ("HOTEL", None, None, None, None, None, None),
    ):
        refused(db.runtime_url, "22023", MARK, db.property_id, db.owner, other, *wrong)
    refused(
        db.runtime_url, "P0002", MARK, db.property_id, db.owner, uuid.uuid4(), "VISIT", None,
        None, None, None, None, None,
    )  # fmt: skip
    visit = run(db.runtime_url, MARK, db.property_id, db.owner, other, "VISIT", None, None, None,
                None, "Wants to visit.", None)  # fmt: skip
    assert visit["result"] == "MARKED"


def test_the_app_never_writes_the_front_desk_ai_marks(
    telegram_database: TelegramDatabase,
) -> None:
    db = telegram_database
    with psycopg.connect(db.runtime_url) as connection:
        for table in ("app.front_desk_ai_handovers", "app.front_desk_ai_requests"):
            privileges = connection.execute(
                "SELECT has_table_privilege(%s, 'SELECT'), has_table_privilege(%s, 'INSERT'), "
                "has_table_privilege(%s, 'UPDATE'), has_table_privilege(%s, 'DELETE')",
                (table, table, table, table),
            ).fetchone()
            assert privileges == (True, False, False, False), table


def test_the_ai_answer_a_card_and_a_hand_over_reach_the_customer_bot_outbox_once(
    telegram_database: TelegramDatabase, place: dict[str, Any]
) -> None:
    # The office's real store: each reply is queued once for the Customer bot, then saved.
    from datetime import UTC, datetime

    from property_rental import front_desk_ai_answer as desk
    from test_ai_manager_answer import FakeClient, _call, _response, _text

    db = telegram_database
    cards: list[tuple[int, dict[str, Any]]] = []

    class Relay:
        def set_card(self, user: int, card: dict[str, Any]) -> None:
            cards.append((user, card))

    store = desk.PostgresFrontDeskStore(
        db.runtime_url,
        db.property_id,
        db.owner,
        Relay(),  # type: ignore[arg-type]
    )
    now = datetime(2026, 11, 24, 3, 0, tzinfo=UTC)
    # The AI is off: what earlier tests left waiting gets "Please use the buttons", without it.
    desk.answer_questions(store=store, client=lambda: None, now=now, log=lambda _line: None)
    assert _waiting(db) == {}
    with psycopg.connect(db.owner_url) as connection:
        connection.execute(
            "INSERT INTO app.front_desk_ai_settings (property_id, enabled, updated_by) "
            "VALUES (%s, true, %s)",
            (db.property_id, db.owner),
        )
    day = place["day"]
    check_in, check_out = day + timedelta(days=20), day + timedelta(days=23)
    asked, _saved = _ask(db, 9630003, "A studio for 3 nights please")
    angry, _saved = _ask(db, 9630004, "Your prices are a joke!", "2026-11-24T02:01:00+00:00")
    card_call = {
        "kind": "SHORT_STAY",
        "unit_type": "STUDIO",
        "check_in": check_in.isoformat(),
        "check_out": check_out.isoformat(),
        "guests": 2,
    }
    client = FakeClient(
        [
            _response("tool_use", [_call("fill_request", card_call)]),
            _response("end_turn", [_text("Your request is ready.")]),
            _response(
                "tool_use",
                [_call("hand_to_office", {"reason": "ANGRY", "summary": "Angry about prices"})],
            ),
        ]
    )
    result = desk.answer_questions(
        store=store, client=lambda: client, now=now, log=lambda _line: None
    )
    assert (result.answered, result.cards, result.handed_over) == (1, 1, 1)
    # The price is the app's: the cheaper free Studio (FD102, $500 a month) for 3 nights.
    ((user, card),) = cards
    assert user == 9630003 and card["ai"]["kind"] == "SHORT_STAY"
    assert card["ai"]["price_usd_cents"] > 0 and "price shown $" in card["note"]
    with psycopg.connect(db.owner_url) as connection:
        queued = connection.execute(
            "SELECT dedupe_key, text_code FROM app.telegram_outbox "
            "WHERE dedupe_key LIKE %s OR dedupe_key LIKE %s ORDER BY dedupe_key",
            (f"reply:{asked}:%", f"reply:{angry}:%"),
        ).fetchall()
        step = connection.execute(
            "SELECT step, data FROM app.telegram_chat_steps "
            "WHERE bot_code = 'CUSTOMER' AND telegram_user_id = %s",
            (9630003,),
        ).fetchone()
        marks = connection.execute(
            "SELECT count(*) FROM app.front_desk_ai_handovers AS mark "
            "JOIN app.front_desk_ai_messages AS reply ON reply.id = mark.ai_message_id "
            "WHERE reply.reply_to = %s",
            (angry,),
        ).fetchone()
    queued_angry = {str(key): str(code) for key, code in queued}.get(f"reply:{angry}:1")
    assert queued_angry in {"customer.ai_passed_soon", "customer.ai_passed_later"}
    assert queued == sorted(
        [
            (f"reply:{asked}:1", "customer.ai_hello"),
            (f"reply:{asked}:2", "customer.ai_answer"),
            (f"reply:{asked}:3", "customer.ai_card"),
            # The office's real clock decides: open now, or when it opens.
            (f"reply:{angry}:1", queued_angry),
        ]
    )
    assert step is not None and step[0] == "ask.how" and step[1]["ai"] == card["ai"]
    assert marks == (1,)
    # Answering again changes nothing.
    again = desk.answer_questions(
        store=store, client=lambda: FakeClient([]), now=now, log=lambda _line: None
    )
    assert (again.answered, again.handed_over) == (0, 0)
