"""AI Manager step 4: the office side of the Owner's private Telegram bot (DL-264).

The relay answers every message at once ("Checking the app..." to the Owner, "This bot is
private." to anyone else, the account number to "/start") and keeps it sealed. The pull job
collects the Manager bot's items on their own on every run (every 10 seconds), because only the
office can answer a question; the other bots stay at 150 seconds (DL-219).

Each item is opened with the office key and saved once in the AI Manager history:
- a text from the Owner's account, while the AI Manager is on, is a QUESTION (the AI answers it
  in step 5);
- a message from any other account is a BLOCKED try; its words are not kept, only the account
  number;
- "/start", button presses and messages with no text are not saved.
The message id is the relay item id, so an item collected twice is saved once. After each run
the job sends the relay the Owner's account (the bot's access list) when it changed.

AI Manager upgrade step 1 (DL-288): the Manager uses the bot too. The relay's list holds the
Owner (OWNER) and the Manager (MANAGER) while the AI Manager is on. A text from the Manager's
account is a QUESTION in the Manager's chat; the Manager's tap on "ខ្មែរ" or "English" under the
hello message saves the Manager's language and gets a short answer in it.

AI Manager upgrade step 3 (DL-289): a tap on a suggestion card's button (Give task, Change, Not
now, a person or a day) goes to the card handler given by the pull job, before the item is
confirmed, so a tap that fails is tried again on the next run.

All reports in one place, step 2 (DL-293): an item from a group goes to the Reports group
handler given by the pull job (/link, a join or a leave, the bot removed), before anything else;
an item it cannot finish now is tried again on the next run.
"""

from __future__ import annotations

import hashlib
import json
import re
from collections.abc import Callable
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, Final, Protocol, cast
from uuid import UUID, uuid5

import psycopg

from property_rental import report_feed
from property_rental.telegram_relay_client import RelayClient, RelayError, RelayItem
from property_rental.telegram_seal import SealError, open_sealed

BOT: Final = "MANAGER"
OWNER_ROLE: Final = "OWNER"
MANAGER_ROLE: Final = "MANAGER"
LANGUAGE_TAP: Final = re.compile(r"^am:lang:(km|en)$")
# The two buttons under the hello message, as Telegram's inline keyboard rows.
LANGUAGE_BUTTONS: Final[list[list[dict[str, str]]]] = [
    [
        {"text": "ខ្មែរ", "callback_data": "am:lang:km"},
        {"text": "English", "callback_data": "am:lang:en"},
    ]
]
LANGUAGE_SAVED: Final = {
    "km": "យល់ព្រម។ ខ្ញុំនឹងសរសេរជាភាសាខ្មែរ។",
    "en": "OK. I will write to you in English.",
}
ACCESS_FILE: Final = "telegram-manager-access.sha256"
MAX_BODY: Final = 8000
START: Final = re.compile(r"^/start(\s|@|$)")


class AiManagerBotStore(Protocol):
    def settings(self) -> dict[str, Any]: ...

    def record(self, message: dict[str, Any]) -> dict[str, Any]: ...

    def record_language(self, telegram_user_id: int, language: str) -> dict[str, Any]: ...


class PostgresAiManagerBotStore:
    """Reads the settings and saves messages through the functions of migrations 20270823_449
    and 20270916_473 (each message in the Owner's or the Manager's chat)."""

    def __init__(self, database_url: str, property_id: UUID) -> None:
        self._database_url = database_url
        self._property = property_id

    def _one(self, statement: str, values: tuple[object, ...]) -> Any:
        with psycopg.connect(self._database_url, connect_timeout=5) as connection:
            row = connection.execute(statement, values).fetchone()
        return None if row is None else row[0]

    def settings(self) -> dict[str, Any]:
        found = self._one("SELECT app.ai_manager_settings(%s)", (self._property,))
        return cast(dict[str, Any], found) if isinstance(found, dict) else {}

    def record(self, message: dict[str, Any]) -> dict[str, Any]:
        """Saves one message; a report's feed item (DL-292) is saved with it, in the same
        transaction, so the Reports list never misses a report the bot sent."""
        values = (
            message["id"],
            self._property,
            message["kind"],
            message.get("chat_role") or OWNER_ROLE,
            message.get("telegram_user_id"),
            message.get("reply_to"),
            message["body"],
            message.get("tools_used"),
            message.get("input_tokens"),
            message.get("output_tokens"),
            message.get("cost_micro_usd"),
            message.get("model"),
        )
        feed = message.get("feed")
        with psycopg.connect(self._database_url, connect_timeout=5) as connection:
            row = connection.execute(
                "SELECT app.record_ai_manager_chat_message"
                "(%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s)",
                values,
            ).fetchone()
            if isinstance(feed, dict):
                connection.execute(
                    report_feed.SAVE,
                    report_feed.save_values(self._property, f"ai-manager:{message['id']}", feed),
                )
        saved = None if row is None else row[0]
        return cast(dict[str, Any], saved) if isinstance(saved, dict) else {}

    def record_language(self, telegram_user_id: int, language: str) -> dict[str, Any]:
        saved = self._one(
            "SELECT app.record_ai_manager_language(%s, %s, %s)",
            (self._property, telegram_user_id, language),
        )
        return cast(dict[str, Any], saved) if isinstance(saved, dict) else {}


@dataclass(frozen=True, slots=True)
class Question:
    """An Owner's or the Manager's question saved in this run, for the AI to answer (step 5)."""

    message_id: str
    chat_id: int
    text: str
    language: str
    chat_role: str = OWNER_ROLE


@dataclass
class CollectResult:
    received: int = 0
    questions: list[Question] = field(default_factory=list)
    blocked: int = 0
    skipped: int = 0
    refused: int = 0
    confirmed: int = 0
    languages: int = 0
    taps: int = 0
    groups: int = 0


class TryAgain(Exception):
    """An item a handler cannot finish now (Telegram away): it is not confirmed, so the relay
    keeps it and the next run tries again."""


# A card tap handler (DL-289): the opened item, the Owner's and the Manager's accounts; True when
# it was a card tap and is done, False when it is not a card tap. It raises psycopg errors.
TapHandler = Callable[[dict[str, Any], int | None, int | None], bool]
# The Reports group handler (DL-293): the opened item, the Owner's and the Manager's accounts;
# True when it was a group item and is done, False when it is not from a group. It raises psycopg
# errors and TryAgain.
GroupHandler = Callable[[dict[str, Any], int | None, int | None], bool]


def owner_account(settings: dict[str, Any]) -> int | None:
    """The Owner's Telegram account while the AI Manager is on; None while it is off."""
    account = settings.get("owner_telegram_user_id")
    if settings.get("enabled") is not True or isinstance(account, bool):
        return None
    return account if isinstance(account, int) and account > 0 else None


def manager_account(settings: dict[str, Any]) -> int | None:
    """The Manager's Telegram account while the AI Manager is on and has a Manager (DL-288)."""
    account = settings.get("manager_telegram_user_id")
    if settings.get("enabled") is not True or isinstance(account, bool):
        return None
    if not isinstance(account, int) or account <= 0 or account == owner_account(settings):
        return None
    return account


def access_list(settings: dict[str, Any]) -> list[dict[str, object]]:
    """The people the relay lets use the bot: the Owner and the Manager, while it is on."""
    users: list[dict[str, object]] = []
    owner = owner_account(settings)
    if owner is not None:
        users.append({"id": owner, "role": OWNER_ROLE})
    manager = manager_account(settings)
    if manager is not None:
        users.append({"id": manager, "role": MANAGER_ROLE})
    return users


def _int(value: object) -> int | None:
    return value if isinstance(value, int) and not isinstance(value, bool) else None


def _message_id(item: RelayItem) -> str | None:
    try:
        return str(UUID(item.item_id))
    except ValueError:
        return None


def _text(plain: dict[str, Any]) -> str | None:
    payload = plain.get("payload")
    message = payload.get("message") if isinstance(payload, dict) else None
    text = message.get("text") if isinstance(message, dict) else None
    return text.strip() if isinstance(text, str) and text.strip() else None


def language_tap(plain: dict[str, Any], manager: int | None) -> str | None:
    """The language the Manager tapped under the hello message ("am:lang:km"), or None."""
    payload = plain.get("payload")
    tap = payload.get("callback_query") if isinstance(payload, dict) else None
    if not isinstance(tap, dict) or manager is None:
        return None
    sender = tap.get("from")
    data = tap.get("data")
    if not isinstance(sender, dict) or sender.get("id") != manager or not isinstance(data, str):
        return None
    found = LANGUAGE_TAP.fullmatch(data)
    return found.group(1) if found else None


def message_for(
    item: RelayItem, plain: dict[str, Any], owner: int | None, manager: int | None = None
) -> dict[str, Any] | None:
    """What one Manager item saves in the history, or None when nothing is saved."""
    message_id = _message_id(item)
    user = _int(plain.get("telegram_user_id"))
    chat = _int(plain.get("chat_id"))
    text = _text(plain)
    if message_id is None or user is None or chat != user or text is None:
        return None
    if START.match(text):
        return None
    if owner is not None and user == owner:
        return {
            "id": message_id,
            "kind": "QUESTION",
            "chat_role": OWNER_ROLE,
            "telegram_user_id": user,
            "body": text[:MAX_BODY],
        }
    if manager is not None and user == manager:
        return {
            "id": message_id,
            "kind": "QUESTION",
            "chat_role": MANAGER_ROLE,
            "telegram_user_id": user,
            "body": text[:MAX_BODY],
        }
    # Someone else wrote to the private bot: only the account number is kept.
    return {
        "id": message_id,
        "kind": "BLOCKED",
        "telegram_user_id": user,
        "body": f"A message from Telegram account {user} was not answered.",
    }


def collect(
    *,
    client: RelayClient,
    key: Any,
    store: AiManagerBotStore,
    limit: int = 50,
    log: Callable[[str], None] = lambda line: print(line, flush=True),
    tap: TapHandler | None = None,
    group: GroupHandler | None = None,
) -> CollectResult:
    """Collect the Manager bot's items, save each once, then confirm them to the relay."""
    batch = client.pull(limit, bot=BOT)
    result = CollectResult(received=len(batch.items))
    settings = store.settings()
    owner = owner_account(settings)
    manager = manager_account(settings)
    done: list[str] = []
    for item in batch.items:
        if item.bot != BOT:
            continue  # not ours: the 150-second collection takes it
        try:
            plain = json.loads(open_sealed(key, item.sealed, item.item_id))
        except (SealError, UnicodeDecodeError, json.JSONDecodeError):
            result.refused += 1
            log("ai_manager_bot:refused:cannot_open")
            continue
        if not isinstance(plain, dict) or plain.get("v") != 1:
            result.refused += 1
            log("ai_manager_bot:refused:unknown_format")
            continue
        if group is not None:
            try:
                grouped = group(plain, owner, manager)
            except (psycopg.Error, TryAgain):
                # Not confirmed: the relay keeps it and the next run tries again.
                result.refused += 1
                log("ai_manager_bot:refused:group_not_done")
                continue
            if grouped:
                result.groups += 1
                done.append(item.item_id)
                continue
        language = language_tap(plain, manager)
        if language is not None and manager is not None:
            try:
                saved = store.record_language(manager, language)
                if saved.get("saved") is True:
                    store.record(
                        {
                            "id": str(uuid5(UUID(item.item_id), "ai-manager-language")),
                            "kind": "NOTICE",
                            "chat_role": MANAGER_ROLE,
                            "telegram_user_id": manager,
                            "body": LANGUAGE_SAVED[language],
                        }
                    )
            except (psycopg.Error, ValueError):
                result.refused += 1
                log("ai_manager_bot:refused:language_not_saved")
                continue
            result.languages += 1
            done.append(item.item_id)
            continue
        if tap is not None:
            try:
                handled = tap(plain, owner, manager)
            except psycopg.Error:
                # Not confirmed: the relay keeps it and the next run tries again.
                result.refused += 1
                log("ai_manager_bot:refused:tap_not_saved")
                continue
            if handled:
                result.taps += 1
                done.append(item.item_id)
                continue
        message = message_for(item, plain, owner, manager)
        if message is None:
            result.skipped += 1
        else:
            try:
                store.record(message)
            except psycopg.Error:
                # Not confirmed: the relay keeps it and the next run saves it.
                result.refused += 1
                log("ai_manager_bot:refused:not_saved")
                continue
            if message["kind"] == "QUESTION":
                code = plain.get("language_code")
                result.questions.append(
                    Question(
                        message_id=message["id"],
                        chat_id=message["telegram_user_id"],
                        text=message["body"],
                        language="km" if code == "km" else "en",
                        chat_role=message["chat_role"],
                    )
                )
            else:
                result.blocked += 1
        done.append(item.item_id)
    if done:
        result.confirmed = client.confirm(done)
    return result


def push_owner(
    *,
    client: RelayClient,
    store: AiManagerBotStore,
    status_directory: Path,
    log: Callable[[str], None] = lambda line: print(line, flush=True),
) -> bool:
    """Send the relay the Owner's and the Manager's accounts (the Manager bot's access list) when
    they changed. While the AI Manager is off the list is empty, so the relay tells everyone the
    bot is private."""
    users = access_list(store.settings())
    fingerprint = hashlib.sha256(json.dumps(users, sort_keys=True).encode()).hexdigest()
    marker = status_directory / ACCESS_FILE
    try:
        if marker.read_text(encoding="utf-8").strip() == fingerprint:
            return False
    except OSError:
        pass
    try:
        client.set_access(BOT, users)
    except RelayError as error:
        log(f"ai_manager_bot:access_not_sent:{error.code}")
        return False
    status_directory.mkdir(parents=True, exist_ok=True)
    marker.write_text(fingerprint + "\n", encoding="utf-8")
    return True
