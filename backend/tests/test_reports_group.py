"""All reports in one place, step 2 (DL-293): the AI Manager bot links the Reports group on the
Owner's /link, makes the five topics, posts each report in its topic, makes a deleted topic
again, marks the link broken when Telegram refuses the group and tells the Owner, names someone
else who joins, and checks who is in the group."""

from __future__ import annotations

import json
from typing import Any, cast

import pytest

from property_rental import reports_group
from property_rental.ai_manager_bot import TryAgain

GROUP = -1001234567890
OWNER = 4242
MANAGER = 5151
STRANGER = 777001
BOT = 8000001


def _ok(result: object) -> tuple[int, bytes]:
    return 200, json.dumps({"ok": True, "result": result}).encode()


def _refused(status: int, description: str) -> tuple[int, bytes]:
    return status, json.dumps(
        {"ok": False, "error_code": status, "description": description}
    ).encode()


class FakeStore:
    def __init__(self) -> None:
        self.values: dict[str, Any] = {
            "state": "LINKED",
            "active": True,
            "chat_id": GROUP,
            "title": "CHETANA Reports",
            "language": "en",
            "topics": {},
            "check_due": False,
        }
        self.link_result = "LINKED"
        self.links: list[tuple[int, str, int, bool, bool]] = []
        self.topics: list[tuple[int, str, int]] = []
        self.waiting: list[dict[str, Any]] = []
        self.urgent_only: list[bool] = []
        self.posts: list[tuple[str, int, int | None, str, int | None, str | None]] = []
        self.broken_reasons: list[str] = []
        self.members: list[tuple[int, str, int, str | None]] = []
        self.checks: list[tuple[int, bool, bool, int]] = []

    def state(self) -> dict[str, Any]:
        return dict(self.values) | {"topics": dict(self.values["topics"])}

    def link(self, chat: int, title: str, user: int, is_forum: bool, can_manage: bool) -> str:
        self.links.append((chat, title, user, is_forum, can_manage))
        return self.link_result

    def topic_made(self, chat: int, topic: str, thread: int) -> bool:
        self.topics.append((chat, topic, thread))
        self.values["topics"][topic] = thread
        return True

    def due(self, urgent_only: bool, limit: int) -> list[dict[str, Any]]:
        self.urgent_only.append(urgent_only)
        sent = {post[0] for post in self.posts if post[3] == "SENT"}
        return [item for item in self.waiting if item["id"] not in sent][:limit]

    def posted(
        self,
        item: str,
        chat: int,
        thread: int | None,
        outcome: str,
        message_id: int | None,
        error_code: str | None,
    ) -> str:
        self.posts.append((item, chat, thread, outcome, message_id, error_code))
        return outcome

    def broken(self, chat: int, reason: str) -> bool:
        if self.values["state"] != "LINKED":
            return False
        self.values |= {"state": "BROKEN", "active": False}
        self.broken_reasons.append(reason)
        return True

    def member(self, chat: int, event: str, user: int, name: str | None) -> dict[str, Any]:
        self.members.append((chat, event, user, name))
        role = {OWNER: "OWNER", MANAGER: "MANAGER"}.get(user, "OTHER")
        return {"saved": True, "role": role}

    def members_checked(self, chat: int, owner_in: bool, manager_in: bool, others: int) -> bool:
        self.checks.append((chat, owner_in, manager_in, others))
        return True


class FakeTelegram:
    def __init__(self) -> None:
        self.calls: list[tuple[str, dict[str, object]]] = []
        self.answers: dict[str, list[tuple[int, bytes] | Exception]] = {}
        self.next_thread = 10
        self.next_message = 500

    def answer(self, method: str, *found: tuple[int, bytes] | Exception) -> None:
        self.answers.setdefault(method, []).extend(found)

    def __call__(self, method: str, body: dict[str, object]) -> tuple[int, bytes]:
        self.calls.append((method, body))
        waiting = self.answers.get(method)
        if waiting:
            found = waiting.pop(0)
            if isinstance(found, Exception):
                raise found
            return found
        if method == "createForumTopic":
            self.next_thread += 1
            return _ok({"message_thread_id": self.next_thread, "name": body["name"]})
        if method == "sendMessage":
            self.next_message += 1
            return _ok({"message_id": self.next_message})
        return 404, b""

    def sent(self) -> list[tuple[int | None, str]]:
        return [
            (cast("int | None", body.get("message_thread_id")), str(body["text"]))
            for method, body in self.calls
            if method == "sendMessage"
        ]


def _group(
    store: FakeStore, telegram: FakeTelegram, notices: list[tuple[str, str]]
) -> reports_group.ReportsGroup:
    return reports_group.ReportsGroup(
        store=store,
        call=telegram,
        own_id=BOT,
        notify=lambda key, words: notices.append((key, words)),
        log=lambda _: None,
    )


def _message(**fields: Any) -> dict[str, Any]:
    message = {
        "message_id": 31,
        "from": {"id": OWNER, "first_name": "Kompheak"},
        "chat": {"id": GROUP, "type": "supergroup", "title": "CHETANA Reports", "is_forum": True},
    } | fields
    return {"v": 1, "telegram_user_id": OWNER, "chat_id": GROUP, "payload": {"message": message}}


def test_a_group_item_is_a_link_a_join_a_leave_or_the_bot_removed() -> None:
    link = reports_group.group_item(_message(text="/link"))
    assert link is not None and (link.kind, link.user_id, link.is_forum) == ("LINK", OWNER, True)
    named = reports_group.group_item(_message(text="/link@ChetanaManagerBot"))
    assert named is not None and named.kind == "LINK"
    assert reports_group.group_item(_message(text="/link me please")).kind == "OTHER"  # type: ignore[union-attr]
    joined = reports_group.group_item(
        _message(
            new_chat_members=[
                {"id": STRANGER, "first_name": "Rithy", "last_name": "Sok"},
                {"id": BOT, "is_bot": True, "username": "ChetanaManagerBot"},
            ]
        )
    )
    assert joined is not None and joined.kind == "JOINED"
    assert joined.people == ((STRANGER, "Rithy Sok", False), (BOT, "@ChetanaManagerBot", True))
    left = reports_group.group_item(_message(left_chat_member={"id": MANAGER, "first_name": "S"}))
    assert left is not None and (left.kind, left.people) == ("LEFT", ((MANAGER, "S", False),))
    removed = reports_group.group_item(
        {
            "payload": {
                "my_chat_member": {
                    "chat": {"id": GROUP, "type": "supergroup", "title": "CHETANA Reports"},
                    "from": {"id": OWNER},
                    "new_chat_member": {"status": "kicked", "user": {"id": BOT}},
                }
            }
        }
    )
    assert removed is not None and removed.kind == "BOT_LEFT"
    private = _message(text="/link")
    private["payload"]["message"]["chat"] = {"id": OWNER, "type": "private"}
    assert reports_group.group_item(private) is None
    assert reports_group.bot_id("8000001:AAH-key") == BOT
    assert reports_group.bot_id(None) is None and reports_group.bot_id("nokey") is None


def test_the_owners_link_makes_the_five_topics_and_says_linked_in_each() -> None:
    store, telegram = FakeStore(), FakeTelegram()
    notices: list[tuple[str, str]] = []
    store.values |= {"state": "NONE", "active": False}
    telegram.answer("getChatMember", _ok({"status": "administrator", "can_manage_topics": True}))

    def linked(chat: int, title: str, user: int, is_forum: bool, can_manage: bool) -> str:
        store.links.append((chat, title, user, is_forum, can_manage))
        store.values |= {"state": "LINKED", "active": True}
        return "LINKED"

    store.link = linked  # type: ignore[method-assign]
    group = _group(store, telegram, notices)
    assert group.handle(_message(text="/link"), OWNER, MANAGER) is True
    assert store.links == [(GROUP, "CHETANA Reports", OWNER, True, True)]
    assert telegram.calls[0] == ("getChatMember", {"chat_id": GROUP, "user_id": BOT})
    assert [topic for _, topic, _ in store.topics] == list(reports_group.TOPICS)
    made = [body for method, body in telegram.calls if method == "createForumTopic"]
    assert [body["name"] for body in made] == [
        "Daily reports",
        "Urgent",
        "Money",
        "Tasks",
        "AI staff",
    ]
    assert made[1]["icon_color"] == 0xFB6F5F  # Urgent is red
    assert telegram.sent() == [
        (11, "Linked. The AI Manager bot posts the Daily reports reports here."),
        (12, "Linked. The AI Manager bot posts the Urgent reports here."),
        (13, "Linked. The AI Manager bot posts the Money reports here."),
        (14, "Linked. The AI Manager bot posts the Tasks reports here."),
        (15, "Linked. The AI Manager bot posts the AI staff reports here."),
    ]
    # A private message is not a group item.
    private = _message(text="hello")
    private["payload"]["message"]["chat"] = {"id": OWNER, "type": "private"}
    assert group.handle(private, OWNER, MANAGER) is False


def test_a_refused_link_says_in_the_group_what_is_missing() -> None:
    store, telegram = FakeStore(), FakeTelegram()
    notices: list[tuple[str, str]] = []
    store.link_result = "NOT_ADMIN"
    telegram.answer("getChatMember", _ok({"status": "member"}))
    group = _group(store, telegram, notices)
    assert group.handle(
        _message(text="/link", is_topic_message=True, message_thread_id=1), OWNER, None
    )
    assert store.links[0][4] is False  # the bot may not manage topics
    [(thread, words)] = telegram.sent()
    assert thread == 1
    assert words.startswith('Make the bot an admin with "Manage topics" first')
    assert "សូមដាក់បូតជា admin" in words  # in Khmer too: the group has no language yet
    assert store.topics == []
    # Telegram cannot be reached: the item is tried again on the next run.
    telegram.answer("getChatMember", OSError("offline"))
    with pytest.raises(TryAgain):
        group.handle(_message(text="/link"), OWNER, None)
    telegram.answer("getChatMember", _refused(502, "Bad Gateway"))
    with pytest.raises(TryAgain):
        group.handle(_message(text="/link"), OWNER, None)


def test_reports_are_posted_in_their_topic_and_a_deleted_topic_is_made_again() -> None:
    store, telegram = FakeStore(), FakeTelegram()
    notices: list[tuple[str, str]] = []
    store.values["topics"] = {"DAILY": 2, "URGENT": 3, "MONEY": 4, "TASKS": 5, "AI_STAFF": 6}
    store.waiting = [
        {"id": "r1", "topic": "DAILY", "body": "Day review"},
        {"id": "r2", "topic": "MONEY", "body": "Big payment received: $900"},
        {"id": "r3", "topic": "TASKS", "body": "x" * 5000},
    ]
    telegram.answer(
        "sendMessage",
        _ok({"message_id": 70}),
        _refused(400, "Bad Request: message thread not found"),
    )
    group = _group(store, telegram, notices)
    result = group.post(quiet=False)
    assert (result.posted, result.failed, result.topics, result.broken) == (2, 1, 1, False)
    assert store.urgent_only == [False]
    assert store.posts[0] == ("r1", GROUP, 2, "SENT", 70, None)
    assert store.posts[1] == ("r2", GROUP, 4, "FAILED", None, "topic_deleted")
    assert store.topics == [(GROUP, "MONEY", 11)]  # made again
    assert store.posts[2][:4] == ("r3", GROUP, 5, "SENT")
    long = telegram.sent()[-1][1]
    assert isinstance(long, str) and len(long) == reports_group.TEXT_MAX and long.endswith("…")
    # The next run posts the money report in the new topic; in the quiet hours Urgent only.
    group.post(quiet=True)
    assert store.urgent_only[-1] is True
    assert store.posts[-1][:4] == ("r2", GROUP, 11, "SENT")
    # Telegram busy: the rest waits.
    store.waiting = [
        {"id": "r4", "topic": "URGENT", "body": "Urgent problem"},
        {"id": "r5", "topic": "URGENT", "body": "Urgent problem 2"},
    ]
    telegram.answer("sendMessage", _refused(429, "Too Many Requests: retry after 5"))
    result = group.post(quiet=False)
    assert (result.posted, result.failed) == (0, 1)
    assert store.posts[-1] == ("r4", GROUP, 3, "FAILED", None, "telegram_429")
    # Off (or the AI Manager off): nothing is posted.
    store.values["active"] = False
    calls = len(telegram.calls)
    assert group.post(quiet=False).posted == 0 and len(telegram.calls) == calls


def test_telegram_refusing_the_group_breaks_the_link_and_tells_the_owner() -> None:
    store, telegram = FakeStore(), FakeTelegram()
    notices: list[tuple[str, str]] = []
    store.values["topics"] = {"URGENT": 3}
    store.waiting = [
        {"id": "r1", "topic": "URGENT", "body": "Urgent problem"},
        {"id": "r2", "topic": "URGENT", "body": "Urgent problem 2"},
    ]
    telegram.answer(
        "sendMessage", _refused(403, "Forbidden: bot was kicked from the supergroup chat")
    )
    group = _group(store, telegram, notices)
    result = group.post(quiet=False)
    assert result.broken is True and store.broken_reasons == ["bot_removed"]
    assert store.posts == [("r1", GROUP, 3, "FAILED", None, "bot_removed")]
    [(_, words)] = notices
    assert words.startswith(
        "The Reports group CHETANA Reports is not linked any more: the bot was removed"
    )
    assert "No report is lost" in words
    # A missing topic in a group where Topics was turned off.
    store, telegram = FakeStore(), FakeTelegram()
    notices = []
    store.waiting = [{"id": "r9", "topic": "DAILY", "body": "Morning"}]
    telegram.answer("createForumTopic", _refused(400, "Bad Request: the chat is not a forum"))
    result = _group(store, telegram, notices).post(quiet=False)
    assert result.broken is True and store.broken_reasons == ["topics_off"]
    assert "Topics was turned off" in notices[0][1]
    assert reports_group.broken_reason(400, "bad request: chat not found") == "group_deleted"
    assert reports_group.broken_reason(400, "bad request: not enough rights") == "no_rights"
    assert reports_group.broken_reason(400, "bad request: message is too long") is None


def test_someone_else_joining_is_named_to_the_owner_and_the_members_are_checked() -> None:
    store, telegram = FakeStore(), FakeTelegram()
    notices: list[tuple[str, str]] = []
    telegram.answer("getChatMember", _ok({"status": "creator"}), _ok({"status": "left"}))
    telegram.answer("getChatMemberCount", _ok(4))
    group = _group(store, telegram, notices)
    item = _message(
        new_chat_members=[
            {"id": STRANGER, "first_name": "Rithy"},
            {"id": BOT, "is_bot": True, "first_name": "CHETANA Manager"},
        ]
    )
    assert group.handle(item, OWNER, MANAGER) is True
    assert store.members == [(GROUP, "JOINED", STRANGER, "Rithy")]  # not the bot itself
    [(key, words)] = notices
    assert words == (
        "Rithy joined the Reports group. If you did not add this person, remove them in "
        "Telegram: open the group, tap its name, tap Rithy, Remove from group."
    )
    # The same item again saves the same notice once (the same id).
    assert key == next(iter(dict(notices)))
    # At once after the join: the Owner in, the Manager not, 2 others (4 minus the bot).
    assert store.checks == [(GROUP, True, False, 2)]
    # The Manager joining is no warning.
    store.checks, notices[:] = [], []
    telegram.answer("getChatMember", _ok({"status": "member"}), _ok({"status": "member"}))
    telegram.answer("getChatMemberCount", _ok(3))
    group.handle(_message(new_chat_members=[{"id": MANAGER, "first_name": "S"}]), OWNER, MANAGER)
    assert notices == [] and store.checks == [(GROUP, True, True, 0)]
    # A join in another group is not saved.
    store.members = []
    other = _message(new_chat_members=[{"id": STRANGER, "first_name": "Rithy"}])
    other["payload"]["message"]["chat"]["id"] = -100777
    group.handle(other, OWNER, MANAGER)
    assert store.members == []


def test_the_hourly_member_check_runs_only_when_due() -> None:
    store, telegram = FakeStore(), FakeTelegram()
    notices: list[tuple[str, str]] = []
    group = _group(store, telegram, notices)
    assert group.check_members(OWNER, MANAGER) is False and telegram.calls == []
    store.values["check_due"] = True
    telegram.answer("getChatMember", OSError("offline"))
    assert group.check_members(OWNER, MANAGER) is False and store.checks == []
    telegram.answer("getChatMember", _ok({"status": "administrator"}))
    telegram.answer("getChatMemberCount", _ok(2))
    assert group.check_members(OWNER, None) is True
    assert store.checks == [(GROUP, True, False, 0)]
    # The bot removed: the check finds out and the link is broken.
    telegram.answer("getChatMember", _refused(403, "Forbidden: bot is not a member"))
    assert group.check_members(OWNER, MANAGER) is False
    assert store.broken_reasons == ["bot_removed"] and len(notices) == 1


def test_the_bot_removed_marks_the_link_broken_once() -> None:
    store, telegram = FakeStore(), FakeTelegram()
    notices: list[tuple[str, str]] = []
    group = _group(store, telegram, notices)
    removed = {
        "payload": {
            "my_chat_member": {
                "chat": {"id": GROUP, "type": "supergroup", "title": "CHETANA Reports"},
                "new_chat_member": {"status": "left"},
            }
        }
    }
    assert group.handle(removed, OWNER, MANAGER) is True
    assert group.handle(removed, OWNER, MANAGER) is True
    assert store.broken_reasons == ["bot_removed"] and len(notices) == 1
