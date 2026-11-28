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
"""

from __future__ import annotations

import hashlib
import json
import re
from collections.abc import Callable
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, Final, Protocol, cast
from uuid import UUID

import psycopg

from property_rental.telegram_relay_client import RelayClient, RelayError, RelayItem
from property_rental.telegram_seal import SealError, open_sealed

BOT: Final = "MANAGER"
OWNER_ROLE: Final = "OWNER"
ACCESS_FILE: Final = "telegram-manager-access.sha256"
MAX_BODY: Final = 8000
START: Final = re.compile(r"^/start(\s|@|$)")


class AiManagerBotStore(Protocol):
    def settings(self) -> dict[str, Any]: ...

    def record(self, message: dict[str, Any]) -> dict[str, Any]: ...


class PostgresAiManagerBotStore:
    """Reads the settings and saves messages through the functions of migration 20270823_449."""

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
        saved = self._one(
            "SELECT app.record_ai_manager_message(%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s)",
            (
                message["id"],
                self._property,
                message["kind"],
                message.get("telegram_user_id"),
                message.get("reply_to"),
                message["body"],
                message.get("tools_used"),
                message.get("input_tokens"),
                message.get("output_tokens"),
                message.get("cost_micro_usd"),
                message.get("model"),
            ),
        )
        return cast(dict[str, Any], saved) if isinstance(saved, dict) else {}


@dataclass(frozen=True, slots=True)
class Question:
    """An Owner's question saved in this run, for the AI to answer (step 5)."""

    message_id: str
    chat_id: int
    text: str
    language: str


@dataclass
class CollectResult:
    received: int = 0
    questions: list[Question] = field(default_factory=list)
    blocked: int = 0
    skipped: int = 0
    refused: int = 0
    confirmed: int = 0


def owner_account(settings: dict[str, Any]) -> int | None:
    """The Owner's Telegram account while the AI Manager is on; None while it is off."""
    account = settings.get("owner_telegram_user_id")
    if settings.get("enabled") is not True or isinstance(account, bool):
        return None
    return account if isinstance(account, int) and account > 0 else None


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


def message_for(item: RelayItem, plain: dict[str, Any], owner: int | None) -> dict[str, Any] | None:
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
) -> CollectResult:
    """Collect the Manager bot's items, save each once, then confirm them to the relay."""
    batch = client.pull(limit, bot=BOT)
    result = CollectResult(received=len(batch.items))
    owner = owner_account(store.settings())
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
        message = message_for(item, plain, owner)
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
                language = plain.get("language_code")
                result.questions.append(
                    Question(
                        message_id=message["id"],
                        chat_id=message["telegram_user_id"],
                        text=message["body"],
                        language="km" if language == "km" else "en",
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
    """Send the relay the Owner's account (the Manager bot's access list) when it changed. While
    the AI Manager is off the list is empty, so the relay tells everyone the bot is private."""
    owner = owner_account(store.settings())
    users: list[dict[str, object]] = [] if owner is None else [{"id": owner, "role": OWNER_ROLE}]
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
