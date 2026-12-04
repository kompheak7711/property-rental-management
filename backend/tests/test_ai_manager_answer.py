"""AI Manager step 5 (DL-265): the AI answers the Owner's questions with the 8 read-only
questions, the cost is saved and capped, a failure becomes a notice, and the app sends its
messages to the Owner's Telegram once."""

from __future__ import annotations

import json
import uuid
from collections.abc import Mapping
from datetime import UTC, datetime, timedelta
from pathlib import Path
from types import SimpleNamespace
from typing import Any
from uuid import UUID

import anthropic
import httpx
import psycopg
import pytest

from property_rental import ai_manager_answer as answer
from property_rental.ai_manager_bot import LANGUAGE_BUTTONS
from property_rental.ai_manager_tools import AiManagerToolForbiddenError
from property_rental.operations_config import load_operations_config
from property_rental.telegram_local_setup_cli import write_config

OWNER = 4242
MANAGER = 5151
ACTOR = UUID("00000000-0000-4000-8000-000000000001")
MANAGER_ACTOR = UUID("00000000-0000-4000-8000-000000000009")
PROPERTY = UUID("00000000-0000-4000-8000-000000000002")
NOW = datetime(2026, 11, 22, 1, 0, tzinfo=UTC)
TEMPLATE = Path(__file__).resolve().parents[2] / "config/deployment/production-operations.json"


def _usage(inp: int = 1000, out: int = 200, write: int = 0, read: int = 0) -> SimpleNamespace:
    return SimpleNamespace(
        input_tokens=inp,
        output_tokens=out,
        cache_creation_input_tokens=write,
        cache_read_input_tokens=read,
    )


def _text(words: str) -> SimpleNamespace:
    return SimpleNamespace(type="text", text=words)


def _call(name: str, arguments: object, call_id: str = "toolu_1") -> SimpleNamespace:
    return SimpleNamespace(type="tool_use", id=call_id, name=name, input=arguments)


def _response(
    stop: str, content: list[SimpleNamespace], model: str = answer.MODEL
) -> SimpleNamespace:
    return SimpleNamespace(stop_reason=stop, content=content, model=model, usage=_usage())


class FakeClient:
    def __init__(self, responses: list[Any]) -> None:
        self.responses = list(responses)
        self.requests: list[dict[str, Any]] = []
        self.beta = SimpleNamespace(messages=SimpleNamespace(create=self.create))

    def create(self, **request: Any) -> Any:
        self.requests.append(json.loads(json.dumps(request, default=str)))
        found = self.responses.pop(0)
        if isinstance(found, Exception):
            raise found
        return found


class FakeTools:
    def __init__(self) -> None:
        self.calls: list[tuple[UUID, UUID, str, dict[str, object]]] = []

    def run(
        self, actor_id: UUID, property_id: UUID, name: str, arguments: Mapping[str, object]
    ) -> dict[str, object]:
        self.calls.append((actor_id, property_id, name, dict(arguments)))
        if name == "staff_list":
            raise AiManagerToolForbiddenError("no")
        return {"count": 1, "rows": [{"unit": "U101", "owed": "$350.00"}]}


class FakeStore:
    def __init__(self) -> None:
        self.values: dict[str, Any] = {
            "enabled": True,
            "owner_telegram_user_id": OWNER,
            "monthly_limit_usd_cents": 2000,
        }
        self.questions: list[dict[str, Any]] = []
        self.saved: list[dict[str, Any]] = []
        self.waiting: list[dict[str, Any]] = []
        self.deliveries: list[tuple[str, str, int | None, str | None]] = []
        self.cost = 0
        self.right = True
        self.history: list[dict[str, Any]] = []
        self.since: list[datetime] = []
        self.manager_right = True
        self.manager_rights: frozenset[str] = frozenset({"units.read"})
        self.skipped: list[str] = []
        self.skip_fails = False

    def settings(self) -> dict[str, Any]:
        return dict(self.values)

    def record(self, message: dict[str, Any]) -> dict[str, Any]:
        self.saved.append(message)
        return {"id": message["id"]}

    def unanswered(self, since: datetime) -> list[dict[str, Any]]:
        self.since.append(since)
        return self.questions

    def undelivered(self, since: datetime) -> list[dict[str, Any]]:
        self.since.append(since)
        return self.waiting

    def record_delivery(
        self, message_id: str, outcome: str, telegram_message_id: int | None, error_code: str | None
    ) -> str:
        self.deliveries.append((message_id, outcome, telegram_message_id, error_code))
        return outcome

    def skip_in_group(self, message_id: str) -> bool:
        """DL-293: the report is recorded as read in the Reports group (or the save fails)."""
        if self.skip_fails:
            raise psycopg.OperationalError("the database is away")
        self.skipped.append(message_id)
        return True

    def month_cost(self) -> int:
        return self.cost

    def has_right(self, actor_id: UUID) -> bool:
        return self.right

    def recent(self, limit: int) -> list[dict[str, Any]]:
        return self.history

    def record_language(self, telegram_user_id: int, language: str) -> dict[str, Any]:
        return {"saved": False}

    def may_be_manager(self, actor_id: UUID) -> bool:
        return self.manager_right and actor_id == MANAGER_ACTOR

    def rights(self, actor_id: UUID) -> frozenset[str]:
        return self.manager_rights


def _ask(store: FakeStore, text: str = "Who has not paid?") -> str:
    question_id = str(uuid.uuid4())
    store.questions.append(
        {
            "id": question_id,
            "occurred_at": "2026-11-22T00:55:00+00:00",
            "telegram_user_id": OWNER,
            "body": text,
        }
    )
    return question_id


def _run(store: FakeStore, client: Any, tools: FakeTools | None = None) -> answer.AnswerResult:
    return answer.answer_questions(
        store=store,
        tools=tools or FakeTools(),
        client=client,
        actor_id=ACTOR,
        property_id=PROPERTY,
        now=NOW,
        log=lambda _: None,
    )


def test_the_ai_reads_the_app_through_the_questions_and_the_answer_is_saved_with_its_cost() -> None:
    store = FakeStore()
    asked = _ask(store)
    tools = FakeTools()
    client = FakeClient(
        [
            _response(
                "tool_use",
                [
                    _text("Let me check."),
                    _call("unpaid_rent", {"building": "All"}),
                    _call("staff_list", {}, "toolu_2"),
                    _call("unpaid_rent", "not an object", "toolu_3"),
                ],
            ),
            _response("end_turn", [_text("1 Unit has not paid: U101 owes $350.00.")]),
        ]
    )
    result = _run(store, client, tools)
    assert result.answered == 1 and result.notices == 0
    assert store.since == [NOW - timedelta(minutes=30)]
    assert tools.calls == [
        (ACTOR, PROPERTY, "unpaid_rent", {"building": "All"}),
        (ACTOR, PROPERTY, "staff_list", {}),
    ]
    [saved] = store.saved
    assert saved["id"] == answer.answer_id(asked) and saved["reply_to"] == asked
    assert saved["kind"] == "ANSWER" and saved["body"].startswith("1 Unit has not paid")
    assert saved["tools_used"] == ["unpaid_rent", "staff_list"]
    assert saved["input_tokens"] == 2000 and saved["output_tokens"] == 400
    # 1000 input at $4 and 200 output at $20 per million = 8,000 micro-dollars, twice.
    assert saved["cost_micro_usd"] == 16_000 and saved["model"] == answer.MODEL
    first, second = client.requests
    assert first["model"] == "claude-opus-5-5" and first["betas"] == [answer.FALLBACK_BETA]
    assert first["fallbacks"] == "default" and "thinking" not in first
    assert first["tools"][-1]["cache_control"] == {"type": "ephemeral"}
    assert first["messages"][-1]["content"].endswith("Who has not paid?")
    results = second["messages"][-1]["content"]
    assert [item.get("is_error", False) for item in results] == [False, True, True]
    assert results[1]["content"] == "The AI Manager may not read this."


def test_the_limit_the_missing_right_and_the_missing_key_each_give_the_owner_a_message() -> None:
    store = FakeStore()
    _ask(store)
    store.cost = 20_000_000
    assert _run(store, FakeClient([])).limited == 1
    assert store.saved[-1]["kind"] == "LIMIT" and "$20.00" in store.saved[-1]["body"]
    store.cost, store.right = 0, False
    assert _run(store, FakeClient([])).notices == 1
    assert store.saved[-1]["kind"] == "NOTICE" and "not the Owner's" in store.saved[-1]["body"]
    store.right = True
    _run(store, None)
    assert "no working API key" in store.saved[-1]["body"]
    store.questions[0]["body"] = "តើអ្នកណាមិនទាន់បង់ប្រាក់?"
    _run(store, None)
    assert store.saved[-1]["body"].startswith("អ្នកគ្រប់គ្រង AI")


def test_api_errors_and_refusals_become_notices_and_another_account_gets_nothing() -> None:
    request = httpx.Request("POST", "https://api.anthropic.com/v1/messages")
    store = FakeStore()
    _ask(store)
    lines: list[str] = []
    bad_key = anthropic.AuthenticationError(
        "bad", response=httpx.Response(401, request=request), body=None
    )
    for error, words in (
        (bad_key, "no working API key"),
        (anthropic.APIConnectionError(request=request), "could not answer now"),
    ):
        answer.answer_questions(
            store=store,
            tools=FakeTools(),
            client=FakeClient([error]),
            actor_id=ACTOR,
            property_id=PROPERTY,
            now=NOW,
            log=lines.append,
        )
        assert words in store.saved[-1]["body"]
    assert lines == [
        "ai_manager_answer:failed:key_refused",
        "ai_manager_answer:failed:APIConnectionError",
    ]
    _run(store, FakeClient([_response("refusal", [])]))
    assert store.saved[-1]["kind"] == "NOTICE" and store.saved[-1]["cost_micro_usd"] == 8_000
    count = len(store.saved)
    store.questions[0]["telegram_user_id"] = 5555
    _run(store, FakeClient([]))
    store.values["enabled"] = False
    store.questions[0]["telegram_user_id"] = OWNER
    _run(store, FakeClient([]))
    assert len(store.saved) == count


def test_after_six_rounds_the_ai_must_answer_without_more_questions() -> None:
    store = FakeStore()
    _ask(store)
    rounds = [_response("tool_use", [_call("unpaid_rent", {})]) for _ in range(answer.MAX_ROUNDS)]
    client = FakeClient([*rounds, _response("end_turn", [_text("Here is what I found.")])])
    assert _run(store, client).answered == 1
    assert len(client.requests) == answer.MAX_ROUNDS + 1
    assert client.requests[-1]["tool_choice"] == {"type": "none"}


def test_a_follow_up_question_gets_the_last_hours_questions_and_answers() -> None:
    store = FakeStore()
    old_id, older_id = str(uuid.uuid4()), str(uuid.uuid4())
    store.history = [
        {"id": "a1", "kind": "ANSWER", "reply_to": old_id, "body": "$900.00 this month."},
        {
            "id": old_id,
            "kind": "QUESTION",
            "occurred_at": "2026-11-22T00:40:00+00:00",
            "body": "Money in?",
        },
        {"id": "a2", "kind": "ANSWER", "reply_to": older_id, "body": "Old."},
        {
            "id": older_id,
            "kind": "QUESTION",
            "occurred_at": "2026-11-21T20:00:00+00:00",
            "body": "Old?",
        },
    ]
    _ask(store, "And last month?")
    client = FakeClient([_response("end_turn", [_text("$800.00.")])])
    _run(store, client)
    messages = client.requests[0]["messages"]
    assert [item["content"] for item in messages[:2]] == ["Money in?", "$900.00 this month."]
    assert len(messages) == 3


def test_cost_is_rounded_up_and_a_fallback_answer_costs_the_higher_price() -> None:
    assert answer.cost_micro_usd(answer.MODEL, _usage(1, 0)) == 4
    assert answer.cost_micro_usd(answer.MODEL, _usage(0, 0, 0, 3)) == 1
    assert answer.cost_micro_usd("claude-opus-4-8", _usage(1000, 0)) == 5000
    assert answer.cost_micro_usd("claude-sonnet-5-5", _usage(1000, 0)) == 4000
    assert answer.cost_micro_usd("unknown", _usage(1000, 0)) == 10_000
    assert answer.cost_micro_usd(answer.MODEL, _usage(0, 0, 1000, 0)) == 5000


def test_messages_are_sent_once_failures_are_saved_and_nothing_goes_while_off() -> None:
    store = FakeStore()
    store.waiting = [
        {"id": "m1", "body": "Answer one"},
        {"id": "m2", "body": "x" * 5000},
        {"id": "m3", "body": "Answer three"},
        {"id": "m4", "body": "Answer four"},
    ]
    sent: list[tuple[int, str]] = []
    answers = iter(
        [
            (200, b'{"ok": true, "result": {"message_id": 77}}'),
            (200, b'{"ok": true, "result": {"message_id": 78}}'),
            (429, b"{}"),
            (200, b"not json"),
        ]
    )

    def send(chat: int, text: str, /, *buttons: object) -> tuple[int, bytes]:
        sent.append((chat, text))
        return next(answers)

    lines: list[str] = []
    result = answer.deliver(store=store, send=send, now=NOW, log=lines.append)
    assert (result.sent, result.failed) == (2, 2)
    assert store.since == [NOW - timedelta(hours=24)]
    assert all(chat == OWNER for chat, _ in sent) and len(sent[1][1]) == 4000
    assert store.deliveries == [
        ("m1", "SENT", 77, None),
        ("m2", "SENT", 78, None),
        ("m3", "FAILED", None, "telegram_http_429"),
        ("m4", "FAILED", None, "telegram_bad_answer"),
    ]

    def broken(chat: int, text: str, /, *buttons: object) -> tuple[int, bytes]:
        raise OSError("offline")

    store.waiting, store.deliveries = [{"id": "m5", "body": "x"}], []
    answer.deliver(store=store, send=broken, now=NOW, log=lines.append)
    assert store.deliveries == [("m5", "FAILED", None, "telegram_unreachable")]
    store.values["enabled"], store.deliveries = False, []
    answer.deliver(store=store, send=broken, now=NOW, log=lines.append)
    assert store.deliveries == []


def test_a_report_read_in_the_reports_group_is_recorded_not_sent_privately() -> None:
    """DL-293: the morning report to the Owner, who is in the Reports group, is recorded as read
    there; an answer still goes to the private chat; when the record cannot be saved, the report
    is sent as before."""
    store = FakeStore()
    store.waiting = [
        {"id": "report", "kind": "MORNING_REPORT", "body": "Good morning", "in_group": True},
        {"id": "answer", "kind": "ANSWER", "body": "3 empty Units", "in_group": False},
    ]
    sent: list[str] = []

    def send(chat: int, text: str, /, *buttons: object) -> tuple[int, bytes]:
        sent.append(text)
        return 200, b'{"ok": true, "result": {"message_id": 90}}'

    lines: list[str] = []
    result = answer.deliver(store=store, send=send, now=NOW, log=lines.append)
    assert (result.in_group, result.sent) == (1, 1)
    assert store.skipped == ["report"] and sent == ["3 empty Units"]
    assert store.deliveries == [("answer", "SENT", 90, None)]
    store.waiting, store.deliveries, sent[:] = store.waiting[:1], [], []
    store.skip_fails = True
    result = answer.deliver(store=store, send=send, now=NOW, log=lines.append)
    assert (result.in_group, result.sent, sent) == (0, 1, ["Good morning"])
    assert "ai_manager_send:in_group_not_saved" in lines


def test_the_api_key_file_must_hold_a_claude_key(tmp_path: Path) -> None:
    key = tmp_path / "anthropic_api_key"
    assert answer.read_api_key(None) is None
    assert answer.read_api_key(key) is None
    key.write_text("not-a-key\n", encoding="utf-8")
    assert answer.read_api_key(key) is None
    key.write_text("sk-ant-api03-" + "a" * 40 + "\n", encoding="utf-8")
    assert answer.read_api_key(key) == "sk-ant-api03-" + "a" * 40
    assert answer.claude_client(None) is None
    assert isinstance(answer.claude_client("sk-ant-api03-" + "a" * 40), anthropic.Anthropic)


def test_an_answer_id_comes_from_its_question() -> None:
    question = str(uuid.uuid4())
    assert answer.answer_id(question) == answer.answer_id(question) != question
    with pytest.raises(ValueError):
        answer.answer_id("not-a-uuid")


def test_the_mac_setup_names_the_api_key_only_once_it_is_saved(tmp_path: Path) -> None:
    relay = "chetana-relay.example.workers.dev"
    (tmp_path / "manager_bot_token").write_text("1:x\n", encoding="utf-8")
    bots = load_operations_config(write_config(TEMPLATE, tmp_path, relay)).telegram_bots
    assert bots is not None and bots.ai_manager_api_key_file is None
    (tmp_path / "anthropic_api_key").write_text("sk-ant-x\n", encoding="utf-8")
    bots = load_operations_config(write_config(TEMPLATE, tmp_path, relay)).telegram_bots
    assert bots is not None and bots.ai_manager_api_key_file == tmp_path / "anthropic_api_key"


def _with_manager(store: FakeStore, language: str | None = "km") -> None:
    store.values |= {
        "manager_actor_id": str(MANAGER_ACTOR),
        "manager_telegram_user_id": MANAGER,
        "manager_language": language,
    }


def _manager_asks(store: FakeStore, text: str, account: int = MANAGER) -> str:
    question_id = str(uuid.uuid4())
    store.questions.append(
        {
            "id": question_id,
            "occurred_at": "2026-11-22T00:56:00+00:00",
            "telegram_user_id": account,
            "body": text,
            "chat_role": "MANAGER",
        }
    )
    return question_id


def test_the_manager_is_answered_as_the_managers_app_user_in_the_managers_language() -> None:
    """DL-288: the Manager's own rights decide; the answer stays in the Manager's chat."""
    store = FakeStore()
    _with_manager(store)
    asked = _manager_asks(store, "Which rooms are free?")
    tools = FakeTools()
    client = FakeClient(
        [
            _response("tool_use", [_call("free_units", {})]),
            _response("end_turn", [_text("បន្ទប់ទំនេរ 1៖ U101។")]),
        ]
    )
    result = _run(store, client, tools)
    assert result.answered == 1
    assert tools.calls == [(MANAGER_ACTOR, PROPERTY, "free_units", {})]
    [saved] = store.saved
    assert saved["reply_to"] == asked and saved["chat_role"] == "MANAGER"
    assert saved["kind"] == "ANSWER" and saved["body"] == "បន្ទប់ទំនេរ 1៖ U101។"
    system = client.requests[0]["system"][0]["text"]
    assert "You answer the Manager's questions" in system
    assert "- Answer in Khmer." in system and "Owner writes" not in system


def test_a_question_needing_a_right_the_manager_lacks_gets_only_for_the_owner() -> None:
    store = FakeStore()
    _with_manager(store, language="en")
    _manager_asks(store, "How much money came in?")
    tools = FakeTools()
    client = FakeClient(
        [
            _response("tool_use", [_call("money_received", {"period": "month"})]),
            _response("end_turn", [_text("I cannot see the money.")]),
        ]
    )
    _run(store, client, tools)
    assert tools.calls == []  # never run: the Manager does not hold payments.read
    [saved] = store.saved
    assert saved["body"] == "This is for the Owner only." and saved["chat_role"] == "MANAGER"
    results = client.requests[1]["messages"][-1]["content"]
    assert results[0]["is_error"] is True
    assert results[0]["content"].startswith("This is for the Owner only.")

    # A refusal by the app itself counts the same, in the Khmer the Manager picked.
    class RefusingTools(FakeTools):
        def run(
            self, actor_id: UUID, property_id: UUID, name: str, arguments: Mapping[str, object]
        ) -> dict[str, object]:
            raise AiManagerToolForbiddenError("The AI Manager may not read this")

    store = FakeStore()
    _with_manager(store)
    store.manager_rights = frozenset({"hr.employees.read"})
    _manager_asks(store, "Who checked in today?")
    client = FakeClient(
        [
            _response("tool_use", [_call("staff_reports", {})]),
            _response("end_turn", [_text("No.")]),
        ]
    )
    _run(store, client, RefusingTools())
    assert store.saved[0]["body"] == answer.OWNER_ONLY["km"]


def test_a_manager_without_the_right_gets_a_notice_and_other_accounts_get_nothing() -> None:
    store = FakeStore()
    _with_manager(store, language=None)
    store.manager_right = False
    _manager_asks(store, "Free rooms?")
    assert _run(store, FakeClient([])).notices == 1
    assert store.saved[0]["body"] == answer.NOTICES["manager"][0]
    assert store.saved[0]["chat_role"] == "MANAGER"

    store = FakeStore()
    _with_manager(store)
    _manager_asks(store, "Free rooms?", account=9999)  # the Manager's account changed since
    store.values["manager_actor_id"] = None
    _manager_asks(store, "Free rooms?")
    assert _run(store, FakeClient([])).answered == 0 and store.saved == []


def test_the_managers_follow_up_sees_only_the_managers_chat() -> None:
    store = FakeStore()
    _with_manager(store, language="en")
    store.history = [
        {"id": "a2", "kind": "ANSWER", "reply_to": "q2", "body": "$900.00 came in."},
        {
            "id": "q2",
            "kind": "QUESTION",
            "occurred_at": "2026-11-22T00:40:00+00:00",
            "body": "Money this month?",
            "chat_role": "OWNER",
        },
        {"id": "a1", "kind": "ANSWER", "reply_to": "q1", "body": "U101 and U102."},
        {
            "id": "q1",
            "kind": "QUESTION",
            "occurred_at": "2026-11-22T00:30:00+00:00",
            "body": "Free rooms?",
            "chat_role": "MANAGER",
        },
    ]
    _manager_asks(store, "And tomorrow?")
    client = FakeClient([_response("end_turn", [_text("U101.")])])
    _run(store, client)
    words = [message["content"] for message in client.requests[0]["messages"][:-1]]
    assert words == ["Free rooms?", "U101 and U102."]


def test_each_message_goes_to_its_own_chat_and_the_hello_carries_the_language_buttons() -> None:
    store = FakeStore()
    _with_manager(store)
    store.waiting = [
        {"id": "m1", "kind": "ANSWER", "body": "Owner answer", "chat_role": "OWNER"},
        {
            "id": "m2",
            "kind": "HELLO",
            "body": "Hello",
            "chat_role": "MANAGER",
            "telegram_user_id": MANAGER,
        },
        {
            "id": "m3",
            "kind": "HELLO",
            "body": "Old hello",
            "chat_role": "MANAGER",
            "telegram_user_id": 1234,
        },
        {"id": "m4", "kind": "ANSWER", "body": "Manager answer", "chat_role": "MANAGER"},
    ]
    sent: list[tuple[int, str, tuple[object, ...]]] = []

    def send(chat: int, text: str, /, *buttons: object) -> tuple[int, bytes]:
        sent.append((chat, text, buttons))
        return 200, json.dumps({"ok": True, "result": {"message_id": len(sent)}}).encode()

    result = answer.deliver(store=store, send=send, now=NOW, log=lambda _: None)
    assert result.sent == 3
    assert sent == [
        (OWNER, "Owner answer", ()),
        (MANAGER, "Hello", (LANGUAGE_BUTTONS,)),
        (MANAGER, "Manager answer", ()),
    ]
    assert [delivery[0] for delivery in store.deliveries] == ["m1", "m2", "m4"]
    # No Manager now: the Manager's messages wait; the Owner's still go.
    store.values["manager_telegram_user_id"] = None
    store.waiting, store.deliveries, sent[:] = [store.waiting[3], store.waiting[0]], [], []
    answer.deliver(store=store, send=send, now=NOW, log=lambda _: None)
    assert [chat for chat, _, _ in sent] == [OWNER]
