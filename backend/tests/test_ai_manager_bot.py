"""AI Manager step 4 (DL-264): the office collects the Owner's private bot on its own, saves the
Owner's questions and other accounts' tries once, and tells the relay who the Owner is."""

from __future__ import annotations

import base64
import hmac
import json
import uuid
from pathlib import Path
from typing import Any

import psycopg
import pytest
from cryptography.hazmat.primitives.asymmetric import rsa

from property_rental import ai_manager_bot
from property_rental.operations_config import OperationsConfigError, _telegram_bots
from property_rental.telegram_pull_job import run_manager
from property_rental.telegram_relay_client import RelayClient, RelayError, signature
from property_rental.telegram_seal import seal_for_tests

PULL_KEY = bytes.fromhex("11" * 32)
NOW = 1_793_000_000
OWNER = 4242
MANAGER = 5151
MANAGER_ACTOR = "00000000-0000-4000-8000-000000000009"
HOST = "relay.example.workers.dev"


@pytest.fixture(scope="module")
def office_key() -> rsa.RSAPrivateKey:
    return rsa.generate_private_key(public_exponent=65537, key_size=3072)


class FakeRelay:
    def __init__(self, key: rsa.RSAPrivateKey) -> None:
        self.public = key.public_key()
        self.items: dict[str, dict[str, Any]] = {}
        self.calls: list[str] = []
        self.access: list[tuple[str, Any]] = []
        self.fail_pull = False

    def add(
        self,
        user: int,
        text: str | None,
        *,
        bot: str = "MANAGER",
        chat: int = 0,
        tap: str | None = None,
    ) -> str:
        item_id = str(uuid.uuid4())
        message: dict[str, Any] = {"from": {"id": user}, "chat": {"id": chat or user}}
        if text is not None:
            message["text"] = text
        payload: dict[str, Any] = {"update_id": 1, "message": message}
        if tap is not None:
            # DL-288: a tap on a button under a bot message, not a message of the person.
            payload = {
                "update_id": 1,
                "callback_query": {
                    "id": "tap-1",
                    "from": {"id": user},
                    "message": {"message_id": 9, "chat": {"id": chat or user}},
                    "data": tap,
                },
            }
        plain = {
            "v": 1,
            "telegram_user_id": user,
            "chat_id": chat or user,
            "language_code": "km",
            "payload": payload,
            "media": [],
        }
        self.items[item_id] = {
            "id": item_id,
            "bot": bot,
            "kind": "update",
            "received_at": "2026-11-22T00:00:00+00:00",
            "sealed": base64.b64encode(
                seal_for_tests(self.public, json.dumps(plain).encode(), item_id)
            ).decode(),
            "media": [],
        }
        return item_id

    def transport(
        self, method: str, url: str, headers: dict[str, str], body: bytes
    ) -> tuple[int, bytes]:
        path = url.removeprefix(f"https://{HOST}")
        moment = int(headers["X-Office-Time"])
        if not hmac.compare_digest(
            signature(PULL_KEY, moment, method, path, body), headers["X-Office-Signature"]
        ):
            return 401, b""
        self.calls.append(f"{method} {path}")
        if path.startswith("/office/items"):
            if self.fail_pull:
                return 503, b""
            items = [
                item
                for item in self.items.values()
                if (item["bot"] == "MANAGER") == ("bot=manager" in path)
            ]
            return 200, json.dumps(
                {"items": items, "waiting": len(items), "oldest_at": None, "dropped": 0}
            ).encode()
        if path == "/office/access/manager" and method == "PUT":
            self.access.append((path, json.loads(body)))
            return 200, b'{"count": 1}'
        if path == "/office/confirm":
            ids = json.loads(body)["ids"]
            for item_id in ids:
                self.items.pop(item_id, None)
            return 200, json.dumps({"deleted": len(ids)}).encode()
        return 404, b""


class FakeStore:
    def __init__(self, enabled: bool = True, owner: int | None = OWNER) -> None:
        self.values: dict[str, Any] = {"enabled": enabled, "owner_telegram_user_id": owner}
        self.saved: dict[str, dict[str, Any]] = {}
        self.languages: list[tuple[int, str]] = []
        self.fail = False

    def record_language(self, telegram_user_id: int, language: str) -> dict[str, Any]:
        if telegram_user_id != self.values.get("manager_telegram_user_id"):
            return {"saved": False}
        self.languages.append((telegram_user_id, language))
        return {"saved": True, "language": language}

    def settings(self) -> dict[str, Any]:
        return dict(self.values)

    def record(self, message: dict[str, Any]) -> dict[str, Any]:
        if self.fail:
            raise psycopg.OperationalError("down")
        self.saved.setdefault(message["id"], message)
        return {"id": message["id"], "kind": message["kind"]}


def client(relay: FakeRelay) -> RelayClient:
    return RelayClient(HOST, PULL_KEY, transport=relay.transport, clock=lambda: NOW)


def test_the_owners_text_is_a_question_and_another_account_is_blocked_without_its_words(
    office_key: rsa.RSAPrivateKey,
) -> None:
    relay = FakeRelay(office_key)
    asked = relay.add(OWNER, "Who has not paid?")
    stranger = relay.add(5555, "my phone is 012 345 678")
    relay.add(OWNER, "/start")
    relay.add(OWNER, None)
    other_bot = relay.add(777, "hi", bot="TENANT")
    store = FakeStore()
    result = ai_manager_bot.collect(
        client=client(relay), key=office_key, store=store, log=lambda _: None
    )
    assert "GET /office/items?limit=50&bot=manager" in relay.calls
    assert result.received == 4
    assert [question.text for question in result.questions] == ["Who has not paid?"]
    assert result.questions[0].message_id == asked
    assert result.questions[0].language == "km"
    assert result.blocked == 1 and result.skipped == 2 and result.confirmed == 4
    assert store.saved[asked]["kind"] == "QUESTION"
    assert store.saved[stranger] == {
        "id": stranger,
        "kind": "BLOCKED",
        "telegram_user_id": 5555,
        "body": "A message from Telegram account 5555 was not answered.",
    }
    # The stranger's words (a phone number) are never kept; the whole phrase, because a
    # random message id can hold "012" by chance.
    assert "012 345 678" not in json.dumps(store.saved)
    assert list(relay.items) == [other_bot]


def test_while_the_ai_manager_is_off_even_the_owner_is_blocked(
    office_key: rsa.RSAPrivateKey,
) -> None:
    relay = FakeRelay(office_key)
    asked = relay.add(OWNER, "Free units?")
    store = FakeStore(enabled=False)
    result = ai_manager_bot.collect(
        client=client(relay), key=office_key, store=store, log=lambda _: None
    )
    assert result.questions == []
    assert store.saved[asked]["kind"] == "BLOCKED"


def test_an_item_not_saved_stays_in_the_relay_and_a_failed_pull_never_stops_the_run(
    office_key: rsa.RSAPrivateKey, tmp_path: Path
) -> None:
    relay = FakeRelay(office_key)
    kept = relay.add(OWNER, "Money received today?")
    store = FakeStore()
    store.fail = True
    lines: list[str] = []
    result = ai_manager_bot.collect(
        client=client(relay), key=office_key, store=store, log=lines.append
    )
    assert result.refused == 1 and result.confirmed == 0
    assert list(relay.items) == [kept]
    assert lines == ["ai_manager_bot:refused:not_saved"]
    store.fail = False
    relay.fail_pull = True
    assert (
        run_manager(
            client=client(relay),
            key=office_key,
            store=store,
            status_directory=tmp_path,
            log=lines.append,
        )
        is None
    )
    assert lines[-1] == "ai_manager_bot:failed:relay_http_503"


def test_the_relay_hears_the_owners_account_once_and_an_empty_list_when_off(
    office_key: rsa.RSAPrivateKey, tmp_path: Path
) -> None:
    relay = FakeRelay(office_key)
    store = FakeStore()
    assert ai_manager_bot.push_owner(client=client(relay), store=store, status_directory=tmp_path)
    assert not ai_manager_bot.push_owner(
        client=client(relay), store=store, status_directory=tmp_path
    )
    store.values["enabled"] = False
    assert ai_manager_bot.push_owner(client=client(relay), store=store, status_directory=tmp_path)
    assert relay.access == [
        ("/office/access/manager", {"users": [{"id": OWNER, "role": "OWNER"}]}),
        ("/office/access/manager", {"users": []}),
    ]


def test_the_manager_bot_is_optional_in_the_operations_file_and_the_pull_names_it() -> None:
    def bots(names: list[str]) -> dict[str, Any]:
        return {
            "enabled": True,
            "relay_host": HOST,
            "relay_pull_key_file": "/run/secrets/pull",
            "office_private_key_file": "/run/secrets/office",
            "bots": {name: {"token_file": f"/run/secrets/{name.lower()}"} for name in names},
            "media_directory": "/var/lib/prm/media",
        }

    three = _telegram_bots(bots(["CUSTOMER", "TENANT", "STAFF"]), "api.telegram.org")
    four = _telegram_bots(bots(["CUSTOMER", "TENANT", "STAFF", "MANAGER"]), "api.telegram.org")
    assert three is not None and "MANAGER" not in three.bot_token_files
    assert four is not None and four.bot_token_files["MANAGER"] == Path("/run/secrets/manager")
    with pytest.raises(OperationsConfigError):
        _telegram_bots(bots(["CUSTOMER", "TENANT", "MANAGER"]), "api.telegram.org")
    with pytest.raises(OperationsConfigError):
        _telegram_bots(bots(["CUSTOMER", "TENANT", "STAFF", "OTHER"]), "api.telegram.org")
    relay = RelayClient(HOST, PULL_KEY, transport=lambda *_: (200, b""), clock=lambda: NOW)
    with pytest.raises(RelayError):
        relay.pull(10, bot="TENANT")


def test_the_managers_text_is_a_question_in_the_managers_chat_and_the_language_tap_is_saved(
    office_key: rsa.RSAPrivateKey, tmp_path: Path
) -> None:
    """DL-288: the Manager asks in the Manager's own chat and picks Khmer or English."""
    relay = FakeRelay(office_key)
    store = FakeStore()
    store.values |= {"manager_actor_id": MANAGER_ACTOR, "manager_telegram_user_id": MANAGER}
    asked = relay.add(MANAGER, "Which rooms are free?")
    tapped = relay.add(MANAGER, None, tap="am:lang:en")
    other_tap = relay.add(777, None, tap="am:lang:km")
    owner_asked = relay.add(OWNER, "Who has not paid?")
    result = ai_manager_bot.collect(
        client=client(relay), key=office_key, store=store, log=lambda _: None
    )
    assert result.languages == 1 and relay.items == {}
    assert store.languages == [(MANAGER, "en")]
    by_chat = {question.chat_role: question for question in result.questions}
    assert by_chat["MANAGER"].chat_id == MANAGER and by_chat["OWNER"].chat_id == OWNER
    assert store.saved[asked]["chat_role"] == "MANAGER"
    assert store.saved[owner_asked]["chat_role"] == "OWNER"
    notice = store.saved[str(uuid.uuid5(uuid.UUID(tapped), "ai-manager-language"))]
    assert notice == {
        "id": notice["id"],
        "kind": "NOTICE",
        "chat_role": "MANAGER",
        "telegram_user_id": MANAGER,
        "body": "OK. I will write to you in English.",
    }
    # Another account's tap saves no language and is not a question.
    assert other_tap not in store.saved and result.skipped == 1

    assert ai_manager_bot.push_owner(client=client(relay), store=store, status_directory=tmp_path)
    assert relay.access[-1] == (
        "/office/access/manager",
        {"users": [{"id": OWNER, "role": "OWNER"}, {"id": MANAGER, "role": "MANAGER"}]},
    )


def test_the_owners_account_is_never_the_managers_and_a_manager_needs_the_bot_on() -> None:
    settings: dict[str, Any] = {
        "enabled": True,
        "owner_telegram_user_id": OWNER,
        "manager_telegram_user_id": OWNER,
    }
    assert ai_manager_bot.manager_account(settings) is None
    assert ai_manager_bot.manager_account(settings | {"manager_telegram_user_id": True}) is None
    assert (
        ai_manager_bot.manager_account(settings | {"manager_telegram_user_id": MANAGER}) == MANAGER
    )
    off = settings | {"enabled": False, "manager_telegram_user_id": MANAGER}
    assert ai_manager_bot.manager_account(off) is None
    assert ai_manager_bot.access_list(off) == []


def test_a_card_tap_goes_to_the_card_handler_and_a_failed_one_stays_in_the_relay(
    office_key: rsa.RSAPrivateKey,
) -> None:
    """DL-289: a tap on a suggestion card is handled before the item is confirmed; a database
    failure leaves it in the relay for the next run."""
    relay = FakeRelay(office_key)
    store = FakeStore()
    store.values |= {"manager_actor_id": MANAGER_ACTOR, "manager_telegram_user_id": MANAGER}
    seen: list[tuple[str, int | None, int | None]] = []
    failing = {"am:give:13"}

    def handler(plain: dict[str, Any], owner: int | None, manager: int | None) -> bool:
        data = plain["payload"].get("callback_query", {}).get("data")
        if data in failing:
            raise psycopg.OperationalError("down")
        if not isinstance(data, str) or not data.startswith("am:give:"):
            return False
        seen.append((data, owner, manager))
        return True

    tapped = relay.add(OWNER, None, tap="am:give:12")
    failed = relay.add(MANAGER, None, tap="am:give:13")
    asked = relay.add(OWNER, "Who has not paid?")
    result = ai_manager_bot.collect(
        client=client(relay), key=office_key, store=store, log=lambda _: None, tap=handler
    )
    assert seen == [("am:give:12", OWNER, MANAGER)]
    assert result.taps == 1 and result.refused == 1
    assert list(relay.items) == [failed]
    assert tapped not in store.saved and store.saved[asked]["kind"] == "QUESTION"
    failing.clear()
    again = ai_manager_bot.collect(
        client=client(relay), key=office_key, store=store, log=lambda _: None, tap=handler
    )
    assert again.taps == 1 and relay.items == {}


def test_a_reports_group_item_goes_to_the_group_handler_first_and_a_retry_stays_in_the_relay(
    office_key: rsa.RSAPrivateKey,
) -> None:
    """DL-293: an update from the Reports group is handled before taps and questions; a
    Telegram refusal to answer leaves it in the relay for the next run, and a private text
    still goes on to be a question."""
    relay = FakeRelay(office_key)
    store = FakeStore()
    store.values |= {"manager_actor_id": MANAGER_ACTOR, "manager_telegram_user_id": MANAGER}
    order: list[str] = []
    retry = {"/link later"}

    def group(plain: dict[str, Any], owner: int | None, manager: int | None) -> bool:
        message = plain["payload"].get("message", {})
        if message.get("chat", {}).get("id", 0) >= 0:
            return False
        if message.get("text") in retry:
            raise ai_manager_bot.TryAgain()
        order.append(f"group:{message.get('text')}:{owner}:{manager}")
        return True

    def tap(plain: dict[str, Any], owner: int | None, manager: int | None) -> bool:
        order.append("tap")
        return False

    linked = relay.add(OWNER, "/link", chat=-1001234567890)
    later = relay.add(OWNER, "/link later", chat=-1001234567890)
    asked = relay.add(OWNER, "Who has not paid?")
    result = ai_manager_bot.collect(
        client=client(relay),
        key=office_key,
        store=store,
        log=lambda _: None,
        tap=tap,
        group=group,
    )
    assert order == [f"group:/link:{OWNER}:{MANAGER}", "tap"]
    assert result.groups == 1 and result.refused == 1
    assert list(relay.items) == [later]
    assert linked not in store.saved and later not in store.saved
    assert store.saved[asked]["kind"] == "QUESTION"
    retry.clear()
    again = ai_manager_bot.collect(
        client=client(relay), key=office_key, store=store, log=lambda _: None, group=group
    )
    assert again.groups == 1 and relay.items == {}
