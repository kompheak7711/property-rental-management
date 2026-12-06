"""PostgreSQL tests for All reports in one place, step 2: the Reports group in Telegram and no
double reports in private chats (migrations 20270930_480 and 20271001_481, DL-293).

Owner (30 Nov 2026): "Yes, set the bots to send their reports to one Topics group." Agreed: the
Owner and the Manager only; only the AI Manager bot posts, each report in its topic, in one
language; only the Owner's own Telegram account links a group; reports go to the group only for
a person in it, and each skipped private message is recorded; a broken link sends the reports
back to private chats; the Owner turns it off or on and forgets it in Settings.
"""

from __future__ import annotations

from pathlib import Path
from typing import Any, cast
from uuid import UUID, uuid4

import pytest
from alembic.config import Config
from alembic.script import ScriptDirectory
from psycopg import Error

from test_ai_manager_manager_migration import (
    MANAGER_ACCOUNT,
    OWNER_ACCOUNT,
    SET_MANAGER,
    _a_manager,
    _turn_on,
)
from test_ai_office_migration import _roles
from test_parking_spaces_migration import Db, connection, migrated_database_url, refusal, setup

__all__ = ["connection", "migrated_database_url"]

GROUP = -1001234567890
OTHER_GROUP = -1009876543210
STRANGER = 777001
CARETAKER_CHAT = 660011
TOPICS = ("DAILY", "URGENT", "MONEY", "TASKS", "AI_STAFF")
STATE = "SELECT app.reports_group_state(%s)"
LINK = "SELECT app.reports_group_link(%s, %s, %s, %s, %s, %s)"
TOPIC = "SELECT app.reports_group_topic_made(%s, %s, %s, %s)"
DUE = "SELECT app.reports_group_due(%s, %s, %s)"
POSTED = "SELECT app.reports_group_posted(%s, %s, %s, %s, %s, %s, %s)"
BROKEN = "SELECT app.reports_group_broken(%s, %s, %s)"
MEMBER = "SELECT app.reports_group_member(%s, %s, %s, %s, %s)"
CHECKED = "SELECT app.reports_group_members_checked(%s, %s, %s, %s, %s)"
CARD = "SELECT app.reports_group_card(%s, %s)"
SET = "SELECT app.set_reports_group(%s, %s, %s, %s, %s)"
FORGET = "SELECT app.forget_reports_group(%s, %s, %s)"
# The internal put (any kind, as the copies of step 1 save them).
SAVE = "SELECT app.report_feed_put(%s, %s, %s, %s, statement_timestamp(), %s, %s, %s, %s)"
UNDELIVERED = "SELECT app.ai_manager_undelivered(%s, statement_timestamp() - interval '1 day')"
SKIP = "SELECT app.skip_ai_manager_delivery_in_group(%s, %s)"
IN = "SELECT app.reports_group_member_in(%s, %s)"


def _one(connection: Db, statement: str, values: tuple[object, ...]) -> Any:
    row = connection.execute(statement, values).fetchone()
    assert row is not None
    return row[0]


def _state(connection: Db, prop: UUID) -> dict[str, Any]:
    return cast(dict[str, Any], _one(connection, STATE, (prop,)))


def _card(connection: Db, actor: UUID, prop: UUID) -> dict[str, Any]:
    return cast(dict[str, Any], _one(connection, CARD, (actor, prop)))


def _due(connection: Db, prop: UUID, urgent_only: bool = False) -> list[dict[str, Any]]:
    return cast(list[dict[str, Any]], _one(connection, DUE, (prop, urgent_only, 20)))


def _link(connection: Db, prop: UUID, chat: int = GROUP) -> str:
    return str(_one(connection, LINK, (prop, chat, "CHETANA Reports", OWNER_ACCOUNT, True, True)))


def _save(connection: Db, prop: UUID, topic: str, kind: str, **words: Any) -> UUID:
    found = _one(
        connection,
        SAVE,
        (
            prop,
            words.get("source", f"ai-manager:{uuid4()}"),
            topic,
            kind,
            words.get("en"),
            words.get("km"),
            words.get("reader"),
            words.get("right"),
        ),
    )
    return UUID(str(found))


def _events(connection: Db, prop: UUID) -> list[tuple[Any, ...]]:
    return connection.execute(
        "SELECT event, telegram_user_id, detail FROM app.reports_group_events "
        "WHERE property_id = %s ORDER BY id",
        (prop,),
    ).fetchall()


def _with_manager(connection: Db, prop: UUID, actor: UUID) -> UUID:
    saved = _turn_on(connection, prop, actor)
    manager = _a_manager(connection, prop, "ai_office.view")
    _one(
        connection,
        SET_MANAGER,
        (prop, actor, int(saved["version"]), manager, MANAGER_ACCOUNT, "Sopheap"),
    )
    return manager


def test_the_two_migrations_follow_479_and_are_forward_only(connection: Db) -> None:
    scripts = ScriptDirectory.from_config(Config(str(Path(__file__).parents[1] / "alembic.ini")))
    assert scripts.get_heads() == ["20271013_499"]
    for revision_id, down in (("20270930_480", "20270928_479"), ("20271001_481", "20270930_480")):
        revision = scripts.get_revision(revision_id)
        assert revision is not None and revision.down_revision == down
        source = Path(str(revision.path)).read_text(encoding="utf-8")
        assert "forward-only" in source and "DROP " not in source
        with pytest.raises(RuntimeError, match="forward-only"):
            revision.module.downgrade()
    for name in (
        "reports_group_state",
        "reports_group_link",
        "reports_group_topic_made",
        "reports_group_due",
        "reports_group_posted",
        "reports_group_broken",
        "reports_group_member",
        "reports_group_members_checked",
        "reports_group_card",
        "set_reports_group",
        "forget_reports_group",
        "skip_ai_manager_delivery_in_group",
    ):
        assert _one(
            connection,
            "SELECT bool_and(has_function_privilege('prm_runtime', oid, 'EXECUTE')) "
            "FROM pg_proc WHERE proname = %s",
            (name,),
        ), name
    for name in (
        "reports_group_member_in",
        "reports_group_card_of",
        "ai_manager_report_message",
        "reports_group_skip_staff_message",
    ):
        assert not _one(
            connection,
            "SELECT bool_or(has_function_privilege('prm_runtime', oid, 'EXECUTE')) "
            "FROM pg_proc WHERE proname = %s",
            (name,),
        ), name
    for table in (
        "reports_group_settings",
        "reports_group_topics",
        "reports_group_posts",
        "reports_group_events",
        "reports_group_member_checks",
        "reports_group_skips",
    ):
        assert connection.execute(
            "SELECT has_table_privilege('prm_runtime', %s, 'SELECT'), "
            "has_table_privilege('prm_runtime', %s, 'INSERT'), "
            "has_table_privilege('prm_runtime', %s, 'UPDATE')",
            (f"app.{table}", f"app.{table}", f"app.{table}"),
        ).fetchone() == (True, False, False), table


def test_only_the_owners_account_links_a_group_with_topics_and_an_admin_bot(
    connection: Db,
) -> None:
    actor, prop = setup(connection)
    assert _state(connection, prop)["state"] == "NONE"
    # The AI Manager is off: nothing is linked.
    assert _one(connection, LINK, (prop, GROUP, "Reports", OWNER_ACCOUNT, True, True)) == "OFF"
    _turn_on(connection, prop, actor)
    assert _one(connection, LINK, (prop, GROUP, "Reports", STRANGER, True, True)) == "NOT_OWNER"
    assert _one(connection, LINK, (prop, GROUP, "Reports", OWNER_ACCOUNT, False, True)) == (
        "NO_TOPICS"
    )
    assert _one(connection, LINK, (prop, GROUP, "Reports", OWNER_ACCOUNT, True, False)) == (
        "NOT_ADMIN"
    )
    assert _state(connection, prop)["state"] == "NONE"
    assert _link(connection, prop) == "LINKED"
    state = _state(connection, prop)
    assert (state["state"], state["active"], state["chat_id"], state["title"]) == (
        "LINKED",
        True,
        GROUP,
        "CHETANA Reports",
    )
    assert (state["language"], state["topics"], state["check_due"]) == ("en", {}, True)
    assert [event[:3] for event in _events(connection, prop)][-4:] == [
        ("LINK_REFUSED", STRANGER, "NOT_OWNER"),
        ("LINK_REFUSED", OWNER_ACCOUNT, "NO_TOPICS"),
        ("LINK_REFUSED", OWNER_ACCOUNT, "NOT_ADMIN"),
        ("LINKED", OWNER_ACCOUNT, None),
    ]
    for number, topic in enumerate(TOPICS, start=2):
        assert _one(connection, TOPIC, (prop, GROUP, topic, number)) is True
    # A deleted topic is made again: the newest one is used.
    assert _one(connection, TOPIC, (prop, GROUP, "URGENT", 40)) is True
    assert _state(connection, prop)["topics"] == {
        "DAILY": 2,
        "URGENT": 40,
        "MONEY": 4,
        "TASKS": 5,
        "AI_STAFF": 6,
    }
    # A topic for another group is not saved.
    assert _one(connection, TOPIC, (prop, OTHER_GROUP, "DAILY", 9)) is False
    assert refusal(connection, TOPIC, (prop, GROUP, "SERVER", 9)) == ("22023", "NOT_VALID")
    assert refusal(connection, LINK, (prop, 5, "Reports", OWNER_ACCOUNT, True, True)) == (
        "22023",
        "NOT_VALID",
    )


def test_reports_are_posted_once_in_their_topic_in_the_groups_language(connection: Db) -> None:
    actor, prop = setup(connection)
    owner, _staff = _roles(connection, prop)
    _turn_on(connection, prop, actor)
    before = _save(connection, prop, "DAILY", "MORNING_REPORT", en="Before the link")
    assert _link(connection, prop) == "LINKED"
    for number, topic in enumerate(TOPICS, start=2):
        _one(connection, TOPIC, (prop, GROUP, topic, number))
    review = _save(
        connection,
        prop,
        "DAILY",
        "DAY_REVIEW",
        en="Day review",
        km="ការពិនិត្យប្រចាំថ្ងៃ",
        reader="OWNER",
    )
    _save(connection, prop, "DAILY", "DAY_REVIEW", km="ច្បាប់ចម្លងរបស់អ្នកគ្រប់គ្រង", reader="MANAGER")
    urgent = _save(
        connection,
        prop,
        "URGENT",
        "URGENT_PROBLEM",
        en="Urgent problem UP-7",
        right="problem_reports.read",
    )
    summary = _save(
        connection, prop, "DAILY", "STAFF_SUMMARY", km="សង្ខេបបុគ្គលិក", source="staff-summary:1"
    )
    due = _due(connection, prop)
    assert [item["id"] for item in due] == [str(review), str(urgent), str(summary)]
    assert str(before) not in [item["id"] for item in due]  # made before the link
    assert [(item["topic"], item["thread_id"], item["body"]) for item in due] == [
        ("DAILY", 2, "Day review"),
        ("URGENT", 3, "Urgent problem UP-7"),
        ("DAILY", 2, "សង្ខេបបុគ្គលិក"),  # Khmer only: posted in Khmer
    ]
    # The quiet hours: Urgent only.
    assert [item["id"] for item in _due(connection, prop, urgent_only=True)] == [str(urgent)]
    assert _one(connection, POSTED, (prop, review, GROUP, 2, "SENT", 501, None)) == "SENT"
    assert _one(connection, POSTED, (prop, review, GROUP, 2, "SENT", 502, None)) == ("ALREADY_SENT")
    for _ in range(5):
        _one(connection, POSTED, (prop, urgent, GROUP, 3, "FAILED", None, "telegram_429"))
    assert [item["id"] for item in _due(connection, prop)] == [str(summary)]
    assert refusal(connection, POSTED, (prop, summary, GROUP, 2, "SENT", None, None)) == (
        "22023",
        "NOT_VALID",
    )
    # The group's language: Khmer, or the other one when only that exists.
    version = int(_card(connection, owner, prop)["version"])
    _one(connection, SET, (owner, prop, True, "km", version))
    late = _save(connection, prop, "MONEY", "BIG_PAYMENT", en="Big payment received: $900")
    assert [(item["id"], item["body"]) for item in _due(connection, prop)] == [
        (str(summary), "សង្ខេបបុគ្គលិក"),
        (str(late), "Big payment received: $900"),
    ]
    # Turned off: nothing is posted; turned on: only the reports made from then on.
    version = int(_card(connection, owner, prop)["version"])
    _one(connection, SET, (owner, prop, False, "km", version))
    assert _due(connection, prop) == []
    assert _state(connection, prop)["active"] is False
    _one(connection, SET, (owner, prop, True, "km", version + 1))
    assert _due(connection, prop) == []
    fresh = _save(connection, prop, "TASKS", "TASK_DONE", en="Done: clean U101", km="រួច")
    assert [(item["id"], item["body"]) for item in _due(connection, prop)] == [(str(fresh), "រួច")]


def test_the_owners_card_turns_it_off_or_on_and_forgets_it_with_a_version(
    connection: Db,
) -> None:
    actor, prop = setup(connection)
    owner, staff = _roles(connection, prop)
    _turn_on(connection, prop, actor)
    for statement, values in (
        (CARD, (staff, prop)),
        (SET, (staff, prop, False, "en", 1)),
        (FORGET, (staff, prop, 1)),
    ):
        assert refusal(connection, statement, values)[0] == "42501"
    card = _card(connection, owner, prop)
    assert (card["state"], card["version"], card["ai_manager_on"]) == ("NOT_LINKED", 0, True)
    assert refusal(connection, SET, (owner, prop, False, "en", 0)) == ("22023", "NOT_LINKED")
    _link(connection, prop)
    card = _card(connection, owner, prop)
    assert (card["state"], card["enabled"], card["title"], card["language"]) == (
        "LINKED",
        True,
        "CHETANA Reports",
        "en",
    )
    assert (card["linked_by_owner"], card["check"], card["joined"], card["last_post"]) == (
        True,
        None,
        [],
        None,
    )
    version = int(card["version"])
    assert refusal(connection, SET, (owner, prop, False, "en", version + 7)) == (
        "40001",
        "VERSION_CHANGED",
    )
    assert refusal(connection, SET, (owner, prop, False, "fr", version)) == ("22023", "NOT_VALID")
    card = cast(dict[str, Any], _one(connection, SET, (owner, prop, False, "en", version)))
    assert (card["enabled"], card["version"]) == (False, version + 1)
    assert _events(connection, prop)[-1][0] == "TURNED_OFF"
    assert connection.execute(
        "SELECT actor_id, reason, resulting_state ->> 'enabled' FROM app.audit_events "
        "WHERE action = 'reports_group.updated' AND property_id = %s "
        "ORDER BY occurred_at DESC LIMIT 1",
        (prop,),
    ).fetchone() == (owner, "Reports group turned off", "false")
    # The same values again change nothing.
    assert _one(connection, SET, (owner, prop, False, "en", version + 1))["version"] == version + 1
    card = cast(dict[str, Any], _one(connection, FORGET, (owner, prop, version + 1)))
    assert (card["state"], card["version"]) == ("NOT_LINKED", version + 2)
    assert _events(connection, prop)[-1][0] == "FORGOTTEN"
    assert _state(connection, prop)["active"] is False
    assert refusal(connection, FORGET, (owner, prop, version + 2)) == ("22023", "NOT_LINKED")
    # A new /link links a group again.
    assert _link(connection, prop, OTHER_GROUP) == "LINKED"
    assert _card(connection, owner, prop)["state"] == "LINKED"


def test_joins_leaves_member_checks_and_a_broken_link(connection: Db) -> None:
    actor, prop = setup(connection)
    owner, _staff = _roles(connection, prop)
    _with_manager(connection, prop, actor)
    _link(connection, prop)
    assert _one(connection, IN, (prop, OWNER_ACCOUNT)) is False  # not checked yet
    assert _one(connection, MEMBER, (prop, GROUP, "JOINED", STRANGER, "Rithy")) == {
        "saved": True,
        "role": "OTHER",
    }
    assert _one(connection, MEMBER, (prop, GROUP, "JOINED", MANAGER_ACCOUNT, "Sopheap")) == {
        "saved": True,
        "role": "MANAGER",
    }
    assert _one(connection, MEMBER, (prop, OTHER_GROUP, "JOINED", STRANGER, "Rithy")) == {
        "saved": False
    }
    assert _one(connection, CHECKED, (prop, GROUP, True, True, 1)) is True
    card = _card(connection, owner, prop)
    assert [person["name"] for person in card["joined"]] == ["Rithy"]
    assert (card["check"]["owner_in"], card["check"]["manager_in"], card["check"]["others"]) == (
        True,
        True,
        1,
    )
    # The Manager's name is the Manager's app account name.
    assert card["manager_set"] is True and card["manager_name"]
    assert _state(connection, prop)["check_due"] is False
    assert _one(connection, IN, (prop, OWNER_ACCOUNT)) is True
    assert _one(connection, IN, (prop, MANAGER_ACCOUNT)) is True
    assert _one(connection, IN, (prop, STRANGER)) is False
    _one(connection, MEMBER, (prop, GROUP, "LEFT", STRANGER, "Rithy"))
    _one(connection, CHECKED, (prop, GROUP, True, False, 0))
    card = _card(connection, owner, prop)
    assert card["joined"] == []
    assert _one(connection, IN, (prop, MANAGER_ACCOUNT)) is False  # the Manager left
    # The bot was removed: the link is broken once, and the reports go back to private chats.
    assert _one(connection, BROKEN, (prop, GROUP, "bot_removed")) is True
    assert _one(connection, BROKEN, (prop, GROUP, "bot_removed")) is False
    card = _card(connection, owner, prop)
    assert (card["state"], card["broken_reason"]) == ("BROKEN", "bot_removed")
    assert card["broken_at"] is not None
    assert _one(connection, IN, (prop, OWNER_ACCOUNT)) is False
    assert _state(connection, prop)["active"] is False
    assert _one(connection, MEMBER, (prop, GROUP, "JOINED", STRANGER, "Rithy")) == {"saved": False}
    assert refusal(connection, SET, (owner, prop, False, "en", int(card["version"]))) == (
        "22023",
        "NOT_LINKED",
    )
    assert [event[0] for event in _events(connection, prop)][-5:] == [
        "LINKED",
        "JOINED",
        "JOINED",
        "LEFT",
        "BROKEN",
    ]
    assert _events(connection, prop)[-1][:3] == ("BROKEN", None, "bot_removed")


def test_the_logs_are_append_only(connection: Db) -> None:
    actor, prop = setup(connection)
    _turn_on(connection, prop, actor)
    _link(connection, prop)
    for statement in (
        "UPDATE app.reports_group_events SET detail = 'x' WHERE property_id = %s",
        "DELETE FROM app.reports_group_events WHERE property_id = %s",
    ):
        connection.execute("SAVEPOINT change")
        with pytest.raises(Error):
            connection.execute(statement, (prop,))
        connection.execute("ROLLBACK TO SAVEPOINT change")


def _message(connection: Db, prop: UUID, kind: str, role: str, body: str) -> UUID:
    message = uuid4()
    connection.execute(
        "INSERT INTO app.ai_manager_messages (id, property_id, kind, chat_role, body) "
        "VALUES (%s, %s, %s, %s, %s)",
        (message, prop, kind, role, body),
    )
    return message


def test_a_report_to_a_person_in_the_group_is_recorded_not_sent_privately(
    connection: Db,
) -> None:
    actor, prop = setup(connection)
    _with_manager(connection, prop, actor)
    _link(connection, prop)
    _one(connection, CHECKED, (prop, GROUP, True, True, 0))
    report = _message(connection, prop, "MORNING_REPORT", "OWNER", "Good morning")
    _save(
        connection,
        prop,
        "DAILY",
        "MORNING_REPORT",
        en="Good morning",
        source=f"ai-manager:{report}",
    )
    answer = _message(connection, prop, "ANSWER", "OWNER", "You have 3 empty Units.")
    copy = _message(connection, prop, "WARNING", "MANAGER", "Urgent repair nobody has taken: UP-1")
    waiting = {
        item["id"]: item["in_group"]
        for item in cast(list[dict[str, Any]], _one(connection, UNDELIVERED, (prop,)))
    }
    assert (waiting[str(report)], waiting[str(answer)], waiting[str(copy)]) == (True, False, True)
    assert _one(connection, SKIP, (prop, report)) is True
    assert _one(connection, SKIP, (prop, report)) is True  # once only
    assert _one(connection, SKIP, (prop, answer)) is False
    assert _one(connection, SKIP, (prop, copy)) is True
    waiting = {
        item["id"]: item["in_group"]
        for item in cast(list[dict[str, Any]], _one(connection, UNDELIVERED, (prop,)))
    }
    assert str(report) not in waiting and str(copy) not in waiting
    assert waiting[str(answer)] is False
    assert connection.execute(
        "SELECT bot_code, telegram_user_id, chat_id FROM app.reports_group_skips "
        "WHERE ai_message_id = %s",
        (report,),
    ).fetchall() == [("MANAGER", OWNER_ACCOUNT, GROUP)]
    # The Owner left the group: the next report goes privately again.
    _one(connection, CHECKED, (prop, GROUP, False, True, 0))
    later = _message(connection, prop, "DAY_REVIEW", "OWNER", "Day review")
    _save(connection, prop, "DAILY", "DAY_REVIEW", en="Day review", source=f"ai-manager:{later}")
    waiting = {
        item["id"]: item["in_group"]
        for item in cast(list[dict[str, Any]], _one(connection, UNDELIVERED, (prop,)))
    }
    assert waiting[str(later)] is False
    assert _one(connection, SKIP, (prop, later)) is False


def test_the_staff_summary_and_urgent_alert_skip_only_people_in_the_group(connection: Db) -> None:
    actor, prop = setup(connection)
    _with_manager(connection, prop, actor)
    _link(connection, prop)
    _one(connection, CHECKED, (prop, GROUP, True, False, 0))
    queue = (
        "INSERT INTO app.telegram_outbox (property_id, bot_code, chat_id, text_code, language, "
        "created_by) VALUES (%s, 'STAFF', %s, %s, 'km', %s) RETURNING id"
    )

    def queued(chat: int, text_code: str) -> bool:
        return connection.execute(queue, (prop, chat, text_code, actor)).fetchone() is not None

    assert queued(OWNER_ACCOUNT, "staff.daily_summary") is False
    assert queued(OWNER_ACCOUNT, "staff.urgent") is False
    assert queued(MANAGER_ACCOUNT, "staff.daily_summary") is True  # not in the group
    assert queued(CARETAKER_CHAT, "staff.urgent") is True  # caretakers: as today
    assert queued(OWNER_ACCOUNT, "staff.ask") is True  # not a report
    assert connection.execute(
        "SELECT bot_code, telegram_user_id, text_code FROM app.reports_group_skips "
        "WHERE property_id = %s AND bot_code = 'STAFF' ORDER BY id",
        (prop,),
    ).fetchall() == [
        ("STAFF", OWNER_ACCOUNT, "staff.daily_summary"),
        ("STAFF", OWNER_ACCOUNT, "staff.urgent"),
    ]
    # Turned off: the Staff bot sends them as today.
    connection.execute(
        "UPDATE app.reports_group_settings SET enabled = false WHERE property_id = %s", (prop,)
    )
    assert queued(OWNER_ACCOUNT, "staff.daily_summary") is True
