"""All reports in one place, step 2: the Reports group in Telegram (DL-293).

Owner (30 Nov 2026, "Gather all bot reports in one place"): "Yes, set the bots to send their
reports to one Topics group." Agreed the same day: one private group with Topics (the Owner and
the Manager); only the AI Manager bot posts there, each report in its topic, in the group's one
language; no buttons in the group; only Urgent posts in the quiet hours.

The pull job runs this with the AI Manager bot on every run (every 10 seconds):
- a group item (the relay never answers in a group and keeps every item for the office):
  "/link" from the Owner's own account in a group with Topics, where the bot may manage topics,
  links it, and the bot makes the five topics and posts "Linked" in each; else the bot says in the
  group what is missing. A join or a leave in the linked group is saved, and someone else who
  joins is named to the Owner in the private chat at once. The bot removed marks the link broken
  and the Owner is told. Every other group message is ignored, as before.
- the reports due are posted, each in its topic (a deleted topic is made again); Telegram
  refusing the group (the bot removed, the group deleted, no rights, Topics off) marks the link
  broken, and the reports go to private chats again;
- once an hour (and at once after a join or a leave) the member check: the Owner in the group,
  the Manager in the group, how many others.
"""

from __future__ import annotations

import json
import re
from collections.abc import Callable
from dataclasses import dataclass, replace
from typing import Any, Final, Protocol, cast
from uuid import UUID, uuid4, uuid5

import psycopg

from property_rental.ai_manager_bot import TryAgain

TOPICS: Final = ("DAILY", "URGENT", "MONEY", "TASKS", "AI_STAFF")
TOPIC_NAMES: Final[dict[str, dict[str, str]]] = {
    "en": {
        "DAILY": "Daily reports",
        "URGENT": "Urgent",
        "MONEY": "Money",
        "TASKS": "Tasks",
        "AI_STAFF": "AI staff",
    },
    "km": {
        "DAILY": "របាយការណ៍ប្រចាំថ្ងៃ",
        "URGENT": "បន្ទាន់",
        "MONEY": "ប្រាក់",
        "TASKS": "ការងារ",
        "AI_STAFF": "បុគ្គលិក AI",
    },
}
# Telegram's topic colours, as the mock-up's labels: Daily reports blue, Urgent red, Money green,
# Tasks orange; Telegram has no grey, so AI staff is violet.
TOPIC_COLORS: Final = {
    "DAILY": 0x6FB9F0,
    "URGENT": 0xFB6F5F,
    "MONEY": 0x8EEE98,
    "TASKS": 0xFFD67E,
    "AI_STAFF": 0xCB86DB,
}
GROUP_TYPES: Final = frozenset({"group", "supergroup"})
LINK: Final = re.compile(r"^/link(@[A-Za-z0-9_]{1,64})?\s*$")
MEMBER_STATES: Final = frozenset({"creator", "administrator", "member"})
TEXT_MAX: Final = 4096
POST_LIMIT: Final = 20
NAMESPACE: Final = UUID("7b0f3c52-4be4-4f0e-9a41-2b7a6f0e9d93")

# In the group, the words of the group's language; a refused /link in both (no language yet).
GROUP_WORDS: Final[dict[str, dict[str, str]]] = {
    "en": {
        "linked": "Linked. The AI Manager bot posts the {topic} reports here.",
        "NOT_OWNER": "Only the Owner's own Telegram account can link this group.",
        "NO_TOPICS": "Turn on Topics first: tap the group's name, Edit, Topics. Then send /link "
        "again.",
        "NOT_ADMIN": 'Make the bot an admin with "Manage topics" first: tap the group\'s name, '
        "Edit, Administrators, Add Admin. Then send /link again.",
        "OFF": "The AI Manager is off. Turn it on in the app first: Settings, AI staff, "
        "AI Manager. Then send /link again.",
    },
    "km": {
        "linked": "បានភ្ជាប់។ បូត AI Manager នឹងបង្ហោះរបាយការណ៍ {topic} នៅទីនេះ។",
        "NOT_OWNER": "មានតែគណនី Telegram ផ្ទាល់របស់ម្ចាស់ទេ ដែលអាចភ្ជាប់ក្រុមនេះបាន។",
        "NO_TOPICS": "សូមបើក Topics ជាមុនសិន: ចុចឈ្មោះក្រុម, Edit, Topics។ បន្ទាប់មកផ្ញើ /link ម្តងទៀត។",
        "NOT_ADMIN": 'សូមដាក់បូតជា admin ដែលមាន "Manage topics" ជាមុនសិន: ចុចឈ្មោះក្រុម, Edit, '
        "Administrators, Add Admin។ បន្ទាប់មកផ្ញើ /link ម្តងទៀត។",
        "OFF": "AI Manager កំពុងបិទ។ សូមបើកវាក្នុងកម្មវិធីជាមុនសិន: Settings, AI staff, "
        "AI Manager។ បន្ទាប់មកផ្ញើ /link ម្តងទៀត។",
    },
}
# To the Owner in the private AI Manager chat (the Owner's chat is in English).
OWNER_WORDS: Final[dict[str, str]] = {
    "joined": "{name} joined the Reports group. If you did not add this person, remove them in "
    "Telegram: open the group, tap its name, tap {name}, Remove from group.",
    "broken": "The Reports group {title} is not linked any more: {why}. Reports go to your "
    "private chats again. No report is lost: all are in the Reports list on the AI office page. "
    'To link again: add the AI Manager bot back as an admin with "Manage topics", then send '
    "/link in the group.",
    "bot_removed": "the bot was removed from the group",
    "group_deleted": "the group was deleted",
    "no_rights": 'the bot is not an admin with "Manage topics" any more',
    "topics_off": "Topics was turned off",
}

# A Telegram Bot API call: the method and its body; (HTTP status, answer). It raises OSError when
# Telegram cannot be reached.
Call = Callable[[str, dict[str, object]], tuple[int, bytes]]
# A private notice to the Owner: its id (so it is saved once) and its words.
Notify = Callable[[str, str], None]


class ReportsGroupStore(Protocol):
    def state(self) -> dict[str, Any]: ...

    def link(self, chat: int, title: str, user: int, is_forum: bool, can_manage: bool) -> str: ...

    def topic_made(self, chat: int, topic: str, thread: int) -> bool: ...

    def due(self, urgent_only: bool, limit: int) -> list[dict[str, Any]]: ...

    def posted(
        self,
        item: str,
        chat: int,
        thread: int | None,
        outcome: str,
        message_id: int | None,
        error_code: str | None,
    ) -> str: ...

    def broken(self, chat: int, reason: str) -> bool: ...

    def member(self, chat: int, event: str, user: int, name: str | None) -> dict[str, Any]: ...

    def members_checked(self, chat: int, owner_in: bool, manager_in: bool, others: int) -> bool: ...


@dataclass(frozen=True, slots=True)
class PostgresReportsGroupStore:
    """Reads and saves through the bot job functions of migration 20270930_480."""

    database_url: str
    property_id: UUID

    def _one(self, statement: str, values: tuple[object, ...]) -> Any:
        with psycopg.connect(self.database_url, connect_timeout=5) as connection:
            row = connection.execute(statement, values).fetchone()
        return None if row is None else row[0]

    def state(self) -> dict[str, Any]:
        found = self._one("SELECT app.reports_group_state(%s)", (self.property_id,))
        return cast(dict[str, Any], found) if isinstance(found, dict) else {}

    def link(self, chat: int, title: str, user: int, is_forum: bool, can_manage: bool) -> str:
        return str(
            self._one(
                "SELECT app.reports_group_link(%s, %s, %s, %s, %s, %s)",
                (self.property_id, chat, title, user, is_forum, can_manage),
            )
        )

    def topic_made(self, chat: int, topic: str, thread: int) -> bool:
        return bool(
            self._one(
                "SELECT app.reports_group_topic_made(%s, %s, %s, %s)",
                (self.property_id, chat, topic, thread),
            )
        )

    def due(self, urgent_only: bool, limit: int) -> list[dict[str, Any]]:
        found = self._one(
            "SELECT app.reports_group_due(%s, %s, %s)", (self.property_id, urgent_only, limit)
        )
        return cast(list[dict[str, Any]], found) if isinstance(found, list) else []

    def posted(
        self,
        item: str,
        chat: int,
        thread: int | None,
        outcome: str,
        message_id: int | None,
        error_code: str | None,
    ) -> str:
        return str(
            self._one(
                "SELECT app.reports_group_posted(%s, %s, %s, %s, %s, %s, %s)",
                (self.property_id, item, chat, thread, outcome, message_id, error_code),
            )
        )

    def broken(self, chat: int, reason: str) -> bool:
        return bool(
            self._one(
                "SELECT app.reports_group_broken(%s, %s, %s)", (self.property_id, chat, reason)
            )
        )

    def member(self, chat: int, event: str, user: int, name: str | None) -> dict[str, Any]:
        found = self._one(
            "SELECT app.reports_group_member(%s, %s, %s, %s, %s)",
            (self.property_id, chat, event, user, name),
        )
        return cast(dict[str, Any], found) if isinstance(found, dict) else {}

    def members_checked(self, chat: int, owner_in: bool, manager_in: bool, others: int) -> bool:
        return bool(
            self._one(
                "SELECT app.reports_group_members_checked(%s, %s, %s, %s, %s)",
                (self.property_id, chat, owner_in, manager_in, others),
            )
        )


@dataclass(frozen=True)
class GroupItem:
    """One item from a group: /link, a join, a leave, the bot removed, or anything else."""

    kind: str  # LINK, JOINED, LEFT, BOT_LEFT, OTHER
    chat_id: int
    title: str
    user_id: int | None = None
    is_forum: bool = False
    thread_id: int | None = None
    message_id: int | None = None
    people: tuple[tuple[int, str | None, bool], ...] = ()


@dataclass
class PostResult:
    posted: int = 0
    failed: int = 0
    topics: int = 0
    broken: bool = False


def bot_id(token: str | None) -> int | None:
    """The bot's own Telegram account: the number before the colon of its key."""
    if not token or ":" not in token:
        return None
    number = token.split(":", 1)[0]
    return int(number) if number.isdigit() else None


def _whole(value: object) -> int | None:
    return value if isinstance(value, int) and not isinstance(value, bool) else None


def _name(person: dict[str, Any]) -> str | None:
    words = " ".join(
        str(part).strip()
        for part in (person.get("first_name"), person.get("last_name"))
        if isinstance(part, str) and part.strip()
    )
    if not words and isinstance(person.get("username"), str):
        words = "@" + str(person["username"])
    return words[:200] or None


def _person(value: object) -> tuple[int, str | None, bool] | None:
    if not isinstance(value, dict):
        return None
    user = _whole(value.get("id"))
    if user is None or user <= 0:
        return None
    return user, _name(value), value.get("is_bot") is True


def group_item(plain: dict[str, Any]) -> GroupItem | None:
    """What a relay item from a group is, or None when it is not from a group."""
    payload = plain.get("payload")
    if not isinstance(payload, dict):
        return None
    changed = payload.get("my_chat_member")
    if isinstance(changed, dict):
        chat = changed.get("chat")
        if not isinstance(chat, dict) or chat.get("type") not in GROUP_TYPES:
            return None
        chat_id = _whole(chat.get("id"))
        if chat_id is None:
            return None
        new = changed.get("new_chat_member")
        status = new.get("status") if isinstance(new, dict) else None
        return GroupItem(
            kind="BOT_LEFT" if status in ("left", "kicked") else "OTHER",
            chat_id=chat_id,
            title=str(chat.get("title") or ""),
        )
    message = payload.get("message")
    if not isinstance(message, dict):
        return None
    chat = message.get("chat")
    if not isinstance(chat, dict) or chat.get("type") not in GROUP_TYPES:
        return None
    chat_id = _whole(chat.get("id"))
    if chat_id is None:
        return None
    base = GroupItem(
        kind="OTHER",
        chat_id=chat_id,
        title=str(chat.get("title") or ""),
        is_forum=chat.get("is_forum") is True,
        thread_id=_whole(message.get("message_thread_id"))
        if message.get("is_topic_message") is True
        else None,
        message_id=_whole(message.get("message_id")),
    )
    sender = message.get("from")
    user = _whole(sender.get("id")) if isinstance(sender, dict) else None
    text = message.get("text")
    if isinstance(text, str) and LINK.fullmatch(text.strip()):
        return replace(base, kind="LINK", user_id=user)
    joined = message.get("new_chat_members")
    if isinstance(joined, list):
        people = tuple(found for found in (_person(each) for each in joined) if found)
        return replace(base, kind="JOINED", people=people)
    left = _person(message.get("left_chat_member"))
    if left is not None:
        return replace(base, kind="LEFT", people=(left,))
    return base


def _answer(status: int, body: bytes) -> tuple[bool, Any, str]:
    """Whether Telegram did it, its result and its description (lower case)."""
    try:
        document = json.loads(body) if body else {}
    except ValueError:
        document = {}
    if not isinstance(document, dict):
        document = {}
    ok = status == 200 and document.get("ok") is True
    return ok, document.get("result"), str(document.get("description") or "").lower()


def broken_reason(status: int, description: str) -> str | None:
    """Why Telegram refuses the group for good, or None for a refusal worth trying again."""
    if "chat not found" in description or "group chat was deleted" in description:
        return "group_deleted"
    if "upgraded to a supergroup" in description:
        return "group_deleted"
    if "not a forum" in description or "topics are disabled" in description:
        return "topics_off"
    if (
        "not enough rights" in description
        or "chat_admin_required" in description
        or "administrator rights" in description
    ):
        return "no_rights"
    if status == 403:
        return "bot_removed"
    return None


def topic_gone(description: str) -> bool:
    return "thread not found" in description or "topic_deleted" in description


class ReportsGroup:
    """The Reports group, with the AI Manager bot's key (DL-293)."""

    def __init__(
        self,
        *,
        store: ReportsGroupStore,
        call: Call,
        own_id: int | None,
        notify: Notify,
        log: Callable[[str], None] = lambda line: print(line, flush=True),
    ) -> None:
        self._store = store
        self._call = call
        self._own_id = own_id
        self._notify = notify
        self._log = log

    # A group item -------------------------------------------------------------------------

    def handle(self, plain: dict[str, Any], owner: int | None, manager: int | None) -> bool:
        """A group item: True (done: confirm it); False when it is not from a group. It raises
        psycopg errors and TryAgain, and the item is then tried again on the next run."""
        item = group_item(plain)
        if item is None:
            return False
        if item.kind == "LINK" and item.user_id is not None:
            self._link(item)
        elif item.kind in ("JOINED", "LEFT"):
            self._members(item, owner, manager)
        elif item.kind == "BOT_LEFT":
            state = self._store.state()
            self._break(item.chat_id, "bot_removed", str(state.get("title") or item.title))
        return True

    def _link(self, item: GroupItem) -> None:
        assert item.user_id is not None
        can_manage = self._can_manage(item.chat_id)
        result = self._store.link(item.chat_id, item.title, item.user_id, item.is_forum, can_manage)
        if result != "LINKED":
            words = "\n\n".join(GROUP_WORDS[language][result] for language in ("en", "km"))
            self._send(item.chat_id, words, item.thread_id)
            self._log(f"reports_group:link_refused:{result.lower()}")
            return
        state = self._store.state()
        made = self._make_topics(state, announce=True)
        self._log(f"reports_group:linked:topics={made}")

    def _can_manage(self, chat: int) -> bool:
        """Whether the bot is an admin who may manage topics; TryAgain when Telegram is away."""
        if self._own_id is None:
            return False
        try:
            status, body = self._call("getChatMember", {"chat_id": chat, "user_id": self._own_id})
        except OSError as error:
            raise TryAgain("telegram_unreachable") from error
        ok, found, _ = _answer(status, body)
        if not ok:
            if status in (400, 403):
                return False
            raise TryAgain(f"telegram_{status}")
        if not isinstance(found, dict):
            return False
        return found.get("status") == "creator" or (
            found.get("status") == "administrator" and found.get("can_manage_topics") is True
        )

    def _members(self, item: GroupItem, owner: int | None, manager: int | None) -> None:
        state = self._store.state()
        if state.get("state") != "LINKED" or state.get("chat_id") != item.chat_id:
            return
        saved_any = False
        for user, name, is_bot in item.people:
            if is_bot and user == self._own_id:
                continue
            saved = self._store.member(item.chat_id, item.kind, user, name)
            saved_any = saved_any or saved.get("saved") is True
            if (
                item.kind == "JOINED"
                and saved.get("saved") is True
                and saved.get("role") == "OTHER"
            ):
                key = f"reports-group-joined/{item.chat_id}/{user}/{item.message_id}"
                shown = name or f"Telegram {user}"
                self._notify(str(uuid5(NAMESPACE, key)), OWNER_WORDS["joined"].format(name=shown))
        if saved_any:
            self.check_members(owner, manager, force=True)

    # Topics, posts and member checks ---------------------------------------------------------

    def _send(self, chat: int, text: str, thread: int | None = None) -> tuple[int, bytes]:
        body: dict[str, object] = {"chat_id": chat, "text": text}
        if thread is not None:
            body["message_thread_id"] = thread
        try:
            return self._call("sendMessage", body)
        except OSError:
            return 0, b""

    def _break(self, chat: int, reason: str, title: str) -> bool:
        if not self._store.broken(chat, reason):
            return False
        self._log(f"reports_group:broken:{reason}")
        self._notify(
            str(uuid4()),
            OWNER_WORDS["broken"].format(
                title=title or "group", why=OWNER_WORDS.get(reason, OWNER_WORDS["bot_removed"])
            ),
        )
        return True

    def _new_topic(self, state: dict[str, Any], topic: str) -> int | None:
        chat = int(state["chat_id"])
        language = "km" if state.get("language") == "km" else "en"
        try:
            status, body = self._call(
                "createForumTopic",
                {
                    "chat_id": chat,
                    "name": TOPIC_NAMES[language][topic],
                    "icon_color": TOPIC_COLORS[topic],
                },
            )
        except OSError:
            self._log("reports_group:topic_not_made:telegram_unreachable")
            return None
        ok, found, description = _answer(status, body)
        thread = _whole(found.get("message_thread_id")) if ok and isinstance(found, dict) else None
        if thread is not None and thread > 0:
            self._store.topic_made(chat, topic, thread)
            return thread
        reason = broken_reason(status, description)
        if reason is not None:
            self._break(chat, reason, str(state.get("title") or ""))
        else:
            self._log(f"reports_group:topic_not_made:telegram_{status}")
        return None

    def _make_topics(self, state: dict[str, Any], *, announce: bool) -> int:
        made = 0
        known = state.get("topics") if isinstance(state.get("topics"), dict) else {}
        language = "km" if state.get("language") == "km" else "en"
        for topic in TOPICS:
            if isinstance(known, dict) and topic in known:
                continue
            thread = self._new_topic(state, topic)
            if thread is None:
                break
            made += 1
            if announce:
                words = GROUP_WORDS[language]["linked"]
                self._send(
                    int(state["chat_id"]),
                    words.format(topic=TOPIC_NAMES[language][topic]),
                    thread,
                )
        return made

    def post(self, *, quiet: bool) -> PostResult:
        """Post the reports due, each in its topic; in the quiet hours Urgent only."""
        result = PostResult()
        state = self._store.state()
        if state.get("active") is not True or not isinstance(state.get("chat_id"), int):
            return result
        chat = int(state["chat_id"])
        topics: dict[str, int] = {
            str(key): int(value)
            for key, value in (state.get("topics") or {}).items()
            if isinstance(value, int)
        }
        for item in self._store.due(quiet, POST_LIMIT):
            topic = str(item.get("topic"))
            thread = topics.get(topic)
            if thread is None:
                thread = self._new_topic(state, topic)
                if thread is None:
                    result.broken = self._store.state().get("active") is not True
                    break
                result.topics += 1
                topics[topic] = thread
            text = str(item.get("body") or "")
            if len(text) > TEXT_MAX:
                text = text[: TEXT_MAX - 1].rstrip() + "…"
            status, body = self._send(chat, text, thread)
            ok, sent, description = _answer(status, body)
            message_id = _whole(sent.get("message_id")) if ok and isinstance(sent, dict) else None
            item_id = str(item["id"])
            if message_id is not None and message_id > 0:
                self._store.posted(item_id, chat, thread, "SENT", message_id, None)
                result.posted += 1
                continue
            result.failed += 1
            if topic_gone(description):
                # The topic was deleted: make it again; the report goes on the next run.
                self._store.posted(item_id, chat, thread, "FAILED", None, "topic_deleted")
                topics.pop(topic, None)
                again = self._new_topic(state, topic)
                if again is not None:
                    result.topics += 1
                    topics[topic] = again
                continue
            reason = broken_reason(status, description)
            code = reason or ("telegram_unreachable" if status == 0 else f"telegram_{status}")
            self._store.posted(item_id, chat, thread, "FAILED", None, code)
            if reason is not None:
                result.broken = self._break(chat, reason, str(state.get("title") or ""))
                break
            if status in (0, 429):
                break  # Telegram is away or busy: the rest waits for the next run
        if result.posted or result.failed:
            self._log(
                f"reports_group:posted={result.posted},failed={result.failed},"
                f"topics={result.topics}" + (",broken" if result.broken else "")
            )
        return result

    def _is_member(self, state: dict[str, Any], user: int | None) -> bool | None:
        """Whether a person is in the group; None when Telegram did not say."""
        if user is None:
            return False
        chat = int(state["chat_id"])
        try:
            status, body = self._call("getChatMember", {"chat_id": chat, "user_id": user})
        except OSError:
            return None
        ok, found, description = _answer(status, body)
        if ok and isinstance(found, dict):
            return found.get("status") in MEMBER_STATES or (
                found.get("status") == "restricted" and found.get("is_member") is True
            )
        reason = broken_reason(status, description)
        if reason is not None:
            self._break(chat, reason, str(state.get("title") or ""))
            return None
        if status == 400 and ("user not found" in description or "participant" in description):
            return False
        return None

    def check_members(self, owner: int | None, manager: int | None, *, force: bool = False) -> bool:
        """The member check, when it is due (hourly) or forced (after a join or a leave)."""
        state = self._store.state()
        if state.get("state") != "LINKED" or not isinstance(state.get("chat_id"), int):
            return False
        if not force and state.get("check_due") is not True:
            return False
        owner_in = self._is_member(state, owner)
        manager_in = self._is_member(state, manager) if owner_in is not None else None
        if owner_in is None or manager_in is None:
            return False
        try:
            status, body = self._call("getChatMemberCount", {"chat_id": int(state["chat_id"])})
        except OSError:
            return False
        ok, count, _ = _answer(status, body)
        if not ok or _whole(count) is None:
            return False
        others = max(0, int(count) - 1 - int(owner_in) - int(manager_in))
        return self._store.members_checked(int(state["chat_id"]), owner_in, manager_in, others)
