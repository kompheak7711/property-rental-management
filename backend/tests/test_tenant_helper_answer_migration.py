"""The Tenant helper's questions, answers and hand-overs (migration 20270830_457, DL-272, DL-273).

Owner (AI staff thread, 24 Nov 2026): a linked tenant's own words become a question; the AI
answers it, or passes it to the office in Contact office, marked "From Tenant helper" with the
reason and a one-line summary. Everything is kept and never changed.
"""

from __future__ import annotations

import uuid
from typing import Any

import psycopg
import pytest
from alembic.config import Config
from alembic.script import ScriptDirectory

from test_move_in_migration import migrated_database_url as migrated_database_url
from test_telegram_base_migration import RECORD as RECORD_ITEM
from test_telegram_base_migration import TelegramDatabase, item, refused, run
from test_telegram_base_migration import telegram_database as telegram_database
from test_tenant_helper_read_migration import ENDED, OTHER, STRANGER, TENANT
from test_tenant_helper_read_migration import people as people

REVISION = "20270830_457"
ASK = "SELECT app.tenant_helper_ask(%s, %s, %s, %s, %s)"
UNANSWERED = "SELECT app.tenant_helper_unanswered(%s, %s, %s)"
RECENT = "SELECT app.tenant_helper_recent(%s, %s, %s, %s)"
HAND_OVER = "SELECT app.tenant_helper_hand_over(%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s)"
RECORD = (
    "SELECT app.record_tenant_helper_message(%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, "
    "%s, %s)"
)
SINCE = "2020-01-01T00:00:00+00:00"


def _inbound(
    db: TelegramDatabase, user: int, text: str, at: str = "2026-11-24T02:00:00+00:00"
) -> str:
    relay_id = f"item-{uuid.uuid4().hex[:20]}"
    saved = run(
        db.runtime_url,
        RECORD_ITEM,
        db.property_id,
        item(
            relay_id,
            None,
            telegram_user_id=user,
            chat_id=user,
            received_at=at,
            payload={"message": {"text": text}},
        ),
        db.owner,
    )
    return str(saved["inbound_id"])


def _ask(
    db: TelegramDatabase, user: int, text: str, at: str = "2026-11-24T02:00:00+00:00"
) -> tuple[str, dict[str, Any]]:
    inbound = _inbound(db, user, text, at)
    return inbound, run(db.runtime_url, ASK, db.property_id, db.owner, inbound, user, text)


def _waiting(db: TelegramDatabase) -> dict[str, dict[str, Any]]:
    found = run(db.runtime_url, UNANSWERED, db.property_id, db.owner, SINCE)
    return {entry["id"]: entry for entry in found}


def test_tenant_helper_answer_migration_follows_456_and_is_forward_only() -> None:
    scripts = ScriptDirectory.from_config(Config("alembic.ini"))
    migration = scripts.get_revision(REVISION)
    assert migration is not None and migration.down_revision == "20270829_456"
    assert scripts.get_heads() == ["20271002_482"]
    with pytest.raises(RuntimeError, match="forward-only"):
        migration.module.downgrade()


def test_tenant_helper_saves_a_question_once_for_a_linked_person_only(
    telegram_database: TelegramDatabase, people: dict[str, Any]
) -> None:
    db = telegram_database
    inbound, saved = _ask(db, TENANT, "  How much do I owe?  ")
    assert saved == {"result": "SAVED", "id": inbound, "person": "LINKED"}
    again = run(
        db.runtime_url, ASK, db.property_id, db.owner, inbound, TENANT, "How much do I owe?"
    )
    assert again == saved
    waiting = _waiting(db)[inbound]
    assert waiting["body"] == "How much do I owe?" and waiting["language"] == "km"
    assert waiting["telegram_user_id"] == TENANT and waiting["first"] is True
    # When the relay received it, not when the office collected it.
    assert waiting["asked_at"].startswith("2026-11-24T02:00:00")
    # A person whose Lease ended: kept, so the office gets it; a stranger: nothing kept.
    _ended, ended = _ask(db, ENDED, "Can I get my Deposit back?")
    assert ended["result"] == "SAVED" and ended["person"] == "ENDED"
    stranger_inbound, stranger = _ask(db, STRANGER, "hello")
    assert stranger == {"result": "NOT_LINKED"} and stranger_inbound not in _waiting(db)
    # Not a message of this Property's Tenant bot, empty words, or a staff account: refused.
    refused(db.runtime_url, "P0002", ASK, db.property_id, db.owner, uuid.uuid4(), TENANT, "Hi")
    refused(db.runtime_url, "22023", ASK, db.property_id, db.owner, inbound, TENANT, "   ")
    refused(db.runtime_url, "42501", ASK, db.property_id, db.staff, inbound, TENANT, "Hi")


def test_tenant_helper_answer_leaves_the_waiting_list_and_is_kept_for_a_follow_up(
    telegram_database: TelegramDatabase, people: dict[str, Any]
) -> None:
    db = telegram_database
    question, _saved = _ask(db, OTHER, "When does my Lease end?")
    link = _waiting(db)[question]["link_id"]
    run(
        db.runtime_url,
        RECORD,
        uuid.uuid4(),
        db.property_id,
        "ANSWER",
        link,
        OTHER,
        "en",
        question,
        "Your Lease ends on 30/09/2027.",
        None,
        ["my_stay"],
        1200,
        80,
        6000,
        "claude-opus-5-5",
    )
    assert question not in _waiting(db)
    follow_up, _saved = _ask(db, OTHER, "And my Rent?")
    assert _waiting(db)[follow_up]["first"] is False
    recent = run(db.runtime_url, RECENT, db.property_id, db.owner, OTHER, SINCE)
    assert recent == [
        {"question": "When does my Lease end?", "answer": "Your Lease ends on 30/09/2027."}
    ]
    assert run(db.runtime_url, RECENT, db.property_id, db.owner, STRANGER, SINCE) == []


def test_tenant_helper_hands_a_question_to_the_office_once_with_its_mark(
    telegram_database: TelegramDatabase, people: dict[str, Any]
) -> None:
    db = telegram_database
    question, _saved = _ask(db, TENANT, "Why is my bill so high? This is wrong!")
    reply = uuid.uuid4()
    values = (
        db.property_id,
        db.owner,
        reply,
        question,
        "MONEY_DISPUTE",
        "Thinks the bill is too high.",
        "I have passed your message to our office. Our office will answer you soon.",
        ["my_money"],
        900,
        60,
        4000,
        "claude-opus-5-5",
    )
    first = run(db.runtime_url, HAND_OVER, *values)
    assert first["id"] == str(reply) and first["contact_message_id"]
    assert run(db.runtime_url, HAND_OVER, *values) == first
    assert question not in _waiting(db)
    with psycopg.connect(db.owner_url) as connection:
        contact = connection.execute(
            "SELECT message.message, message.bot_code, message.link_id IS NOT NULL, "
            "mark.reason, mark.summary, mark.helper_message_id "
            "FROM app.telegram_contact_messages AS message "
            "JOIN app.tenant_helper_handovers AS mark ON mark.contact_message_id = message.id "
            "WHERE message.inbound_event_id = %s",
            (question,),
        ).fetchone()
        assert contact == (
            "Why is my bill so high? This is wrong!",
            "TENANT",
            True,
            "MONEY_DISPUTE",
            "Thinks the bill is too high.",
            reply,
        )
        reason = connection.execute(
            "SELECT kind, reason, cost_micro_usd FROM app.tenant_helper_messages WHERE id = %s",
            (reply,),
        ).fetchone()
        assert reason == ("HANDOFF", "MONEY_DISPUTE", 4000)
    # The mark is never changed; a hand-over needs a summary and a real question.
    refused(
        db.owner_url,
        "55000",
        "UPDATE app.tenant_helper_handovers SET summary = 'x' WHERE helper_message_id = %s "
        "RETURNING 1",
        reply,
    )
    other, _saved = _ask(db, TENANT, "I want to talk to a person")
    blank = (*values[:2], uuid.uuid4(), other, "ASKED_FOR_PERSON", "  ", *values[6:])
    refused(db.runtime_url, "22023", HAND_OVER, *blank)
    missing = (*values[:2], uuid.uuid4(), uuid.uuid4(), *values[4:])
    refused(db.runtime_url, "P0002", HAND_OVER, *missing)


def test_the_app_never_writes_the_tenant_helper_handovers(
    telegram_database: TelegramDatabase,
) -> None:
    db = telegram_database
    with psycopg.connect(db.runtime_url) as connection:
        privileges = connection.execute(
            "SELECT has_table_privilege('app.tenant_helper_handovers', 'SELECT'), "
            "has_table_privilege('app.tenant_helper_handovers', 'INSERT'), "
            "has_table_privilege('app.tenant_helper_handovers', 'UPDATE'), "
            "has_table_privilege('app.tenant_helper_handovers', 'DELETE')"
        ).fetchone()
        assert privileges == (True, False, False, False)


def test_the_ai_answer_and_a_hand_over_reach_the_tenant_bot_outbox_once(
    telegram_database: TelegramDatabase, people: dict[str, Any]
) -> None:
    # The office's real store: the reply is queued once for the Tenant bot, then saved.
    from datetime import UTC, datetime

    from property_rental import tenant_helper_answer as helper
    from test_ai_manager_answer import FakeClient, _call, _response, _text

    db = telegram_database
    store = helper.PostgresTenantHelperStore(db.runtime_url, db.property_id, db.owner)
    now = datetime(2026, 11, 24, 3, 0, tzinfo=UTC)
    # The helper is off: what earlier tests left waiting gets the menu, without the AI.
    helper.answer_questions(store=store, client=lambda: None, now=now, log=lambda _line: None)
    assert _waiting(db) == {}
    with psycopg.connect(db.owner_url) as connection:
        connection.execute(
            "INSERT INTO app.tenant_helper_settings (property_id, enabled, updated_by) "
            "VALUES (%s, true, %s)",
            (db.property_id, db.owner),
        )
    asked, _saved = _ask(db, TENANT, "How much do I owe?")
    disputed, _saved = _ask(db, TENANT, "I will not pay this bill!", "2026-11-24T02:01:00+00:00")
    client = FakeClient(
        [
            _response("tool_use", [_call("my_money", {})]),
            _response("end_turn", [_text("You owe $800.00.")]),
            _response(
                "tool_use",
                [_call("hand_to_office", {"reason": "MONEY_DISPUTE", "summary": "Refuses bill"})],
            ),
        ]
    )
    result = helper.answer_questions(
        store=store, client=lambda: client, now=now, log=lambda _line: None
    )
    assert (result.answered, result.handed_over) == (1, 1)
    money = client.requests[1]["messages"][-1]["content"][0]["content"]
    assert '"total_owed_usd":"$800.00"' in money
    with psycopg.connect(db.owner_url) as connection:
        queued = connection.execute(
            "SELECT dedupe_key, text_code FROM app.telegram_outbox "
            "WHERE dedupe_key LIKE %s OR dedupe_key LIKE %s ORDER BY dedupe_key",
            (f"reply:{asked}:%", f"reply:{disputed}:%"),
        ).fetchall()
        kinds: dict[str, str] = dict(
            connection.execute(
                "SELECT reply_to::text, kind FROM app.tenant_helper_messages "
                "WHERE reply_to IN (%s, %s)",
                (asked, disputed),
            ).fetchall()
        )
    # The first AI answer this person gets starts with the hello.
    assert queued == sorted(
        [
            (f"reply:{asked}:1", "tenant.helper_hello"),
            (f"reply:{asked}:2", "tenant.helper_answer"),
            (f"reply:{disputed}:1", "tenant.helper_passed_soon"),
        ]
    )
    assert kinds == {asked: "ANSWER", disputed: "HANDOFF"}
    # Sending again changes nothing.
    again = helper.answer_questions(
        store=store, client=lambda: FakeClient([]), now=now, log=lambda _line: None
    )
    assert (again.answered, again.handed_over) == (0, 0)


def test_tenant_helper_recent_gives_the_last_five_answers_oldest_first(
    telegram_database: TelegramDatabase, people: dict[str, Any]
) -> None:
    """DL-290 (migration 20270924_477): the last 5 answers (was 3); the caller asks for 7 days."""
    db = telegram_database
    for number in range(6):
        question, _saved = _ask(
            db, ENDED, f"Question {number}?", at=f"2026-11-25T0{number}:00:00+00:00"
        )
        run(
            db.runtime_url,
            RECORD,
            uuid.uuid4(),
            db.property_id,
            "ANSWER",
            _waiting(db)[question]["link_id"],
            ENDED,
            "en",
            question,
            f"Answer {number}.",
            None,
            [],
            100,
            10,
            500,
            "claude-opus-5-5",
        )
    recent = run(db.runtime_url, RECENT, db.property_id, db.owner, ENDED, SINCE)
    assert recent == [
        {"question": f"Question {number}?", "answer": f"Answer {number}."} for number in range(1, 6)
    ]
