"""Front desk AI step 4 (DL-278): the AI answers a new customer's own words from facts only,
marks the answer "AI", says hello the first time, keeps the limits, fills a request card the
customer still sends, and passes to the front desk what it must not handle, an old question or
any failure. A linked tenant is sent to the Tenant bot."""

from __future__ import annotations

import uuid
from datetime import UTC, datetime, timedelta
from typing import Any

import anthropic
import httpx
import psycopg

from property_rental import front_desk_ai_answer as desk
from property_rental.telegram_pull_job import run_front_desk_ai
from property_rental.telegram_relay_client import RelayError
from property_rental.telegram_texts import render
from test_ai_manager_answer import FakeClient, _call, _response, _text

USER = 9640001
# 10:00 in Phnom Penh (UTC+7): the office is open.
NOW = datetime(2026, 11, 24, 3, 0, tzinfo=UTC)
STUDIO = {"code": "STUDIO", "name_en": "Studio", "name_km": "ស្ទូឌីយោ"}


class FakeStore:
    def __init__(self, **settings: Any) -> None:
        self.values: dict[str, Any] = {
            "enabled": True,
            "monthly_limit_usd_cents": 2000,
            "daily_answers_per_person": 15,
        } | settings
        self.waiting: list[dict[str, Any]] = []
        self.office_said: list[dict[str, Any]] = []
        self.office_asked: list[tuple[int, datetime]] = []
        self.who: dict[str, Any] = {
            "result": "NEW",
            "language": "en",
            "today": "2026-11-24",
            "weekday": "Tuesday",
            "time": "10:00",
            "office": {"open": True, "next_opens_local": "2026-11-24T13:00"},
        }
        self.cost = 0
        self.today = 0
        self.reads: list[tuple[str, dict[str, Any]]] = []
        self.saved: list[dict[str, Any]] = []
        self.handed: list[tuple[dict[str, Any], str]] = []
        self.replies: list[dict[str, Any]] = []
        self.cards: list[tuple[int, dict[str, Any]]] = []
        self.memory: list[dict[str, Any]] = []
        self.fail_card = False
        self.photos: dict[str, list[str]] = {}
        self.purged: list[datetime] = []

    def ask(
        self, body: str, *, first: bool = False, asked: datetime = NOW, language: str = "en"
    ) -> str:
        question = str(uuid.uuid4())
        self.waiting.append(
            {
                "id": question,
                "telegram_user_id": USER,
                "chat_id": USER,
                "language": language,
                "body": body,
                "asked_at": asked.isoformat(),
                "first": first,
            }
        )
        return question

    def settings(self) -> dict[str, Any]:
        return dict(self.values)

    def person(self, user: int) -> dict[str, Any]:
        return dict(self.who)

    def unanswered(self, since: datetime) -> list[dict[str, Any]]:
        done = {message["reply_to"] for message in self.saved}
        done |= {message["reply_to"] for message, _summary in self.handed}
        return [question for question in self.waiting if question["id"] not in done]

    def chat(self, user: int, at: datetime) -> list[dict[str, Any]]:
        return self.memory

    def office_replies(self, user: int, at: datetime) -> list[dict[str, Any]]:
        self.office_asked.append((user, at))
        return self.office_said

    def month_cost(self) -> int:
        return self.cost

    def answers_today(self, user: int) -> int:
        return self.today

    def read(self, name: str, arguments: Any) -> Any:
        self.reads.append((name, dict(arguments)))
        if name == "facts":
            return {"unit_types": [STUDIO], "faq": [{"question_en": "Price?", "answer_en": "$450"}]}
        if name == "short_stay_price":
            if arguments["unit_type"] != "STUDIO":
                return {"result": "NO_SUCH_TYPE"}
            return STUDIO | {
                "result": "OK",
                "nights": 3,
                "total_usd_cents": 9000,
                "whole_month_usd_cents": None,
                "whole_month_is_cheaper": False,
            }
        return {"result": "OK", "kind": "MONTH", "types": [STUDIO | {"free": True}]}

    def record(self, message: dict[str, Any]) -> dict[str, Any]:
        self.saved.append(message)
        return {"id": message["id"], "kind": message["kind"]}

    def hand_over(self, message: dict[str, Any], summary: str) -> dict[str, Any]:
        self.handed.append((message, summary))
        return {"id": message["id"], "contact_message_id": "c1", "contact": "SAVED"}

    def reply(
        self,
        user: int,
        chat: int,
        language: str,
        messages: list[dict[str, Any]],
        reply_to: str,
        step: str = "menu",
        data: dict[str, Any] | None = None,
    ) -> None:
        self.replies.append(
            {
                "user": user,
                "chat": chat,
                "language": language,
                "messages": messages,
                "reply_to": reply_to,
                "step": step,
                "data": data,
            }
        )

    def set_card(self, user: int, card: dict[str, Any]) -> None:
        if self.fail_card:
            raise RelayError("unreachable")
        self.cards.append((user, card))

    def type_photos(self, unit_type: str) -> dict[str, Any]:
        return STUDIO | {"code": unit_type, "photo_ids": self.photos.get(unit_type, [])}

    def remove_old_chats(self, at: datetime) -> int:
        self.purged.append(at)
        return 0


def _answer(store: FakeStore, client: FakeClient | None, now: datetime = NOW) -> Any:
    lines: list[str] = []
    result = desk.answer_questions(store=store, client=lambda: client, now=now, log=lines.append)
    return result, lines


def _codes(store: FakeStore) -> list[list[str]]:
    return [[said["text_code"] for said in reply["messages"]] for reply in store.replies]


def test_the_ai_answers_from_the_facts_with_the_ai_mark_and_a_first_hello() -> None:
    store = FakeStore()
    question = store.ask("Is a studio free next month?", first=True)
    client = FakeClient(
        [
            _response("tool_use", [_call("free_types", {"from": "2026-12-01"})]),
            _response("end_turn", [_text("Yes, a Studio is free in December.")]),
        ]
    )
    result, _lines = _answer(store, client)
    assert result.answered == 1
    assert store.reads == [("free_types", {"from": "2026-12-01"})]
    # The question is marked as the customer's words, with the language and the time.
    asked = client.requests[0]["messages"][-1]["content"]
    assert "<customer_message>Is a studio free next month?</customer_message>" in asked
    assert "Language: en (English)" in asked and "Tuesday 2026-11-24, 10:00" in asked
    # Hello first, then the answer marked AI; each reply names the question it answers.
    assert _codes(store) == [["customer.ai_hello", "customer.ai_answer"]]
    assert store.replies[0]["reply_to"] == question and store.replies[0]["step"] == "menu"
    shown = render("customer.ai_answer", "en", store.replies[0]["messages"][1]["details"])
    assert shown == "Yes, a Studio is free in December.\n\n🤖 AI"
    saved = store.saved[0]
    assert saved["kind"] == "ANSWER" and saved["id"] == desk.reply_id(question)
    assert saved["tools_used"] == ["free_types"] and saved["cost_micro_usd"] > 0
    # The system words name the rules: Unit types only, never a Unit number or a booking.
    system = client.requests[0]["system"][0]["text"]
    assert "Never give a Unit number" in system and "never confirm or hold a booking" in system


def test_a_short_stay_card_takes_the_apps_price_and_goes_on_at_how_to_contact() -> None:
    store = FakeStore()
    question = store.ask("I want a studio from 5 to 8 December for 2 people", language="zh")
    card_call = {
        "kind": "SHORT_STAY",
        "unit_type": "STUDIO",
        "check_in": "2026-12-05",
        "check_out": "2026-12-08",
        "guests": 2,
        "note": "Late check-in",
        "note_km": "ចូលយឺត",
    }
    client = FakeClient(
        [
            _response("tool_use", [_call("fill_request", card_call)]),
            _response("end_turn", [_text("好的。申请已填好。")]),
        ]
    )
    result, _lines = _answer(store, client)
    assert (result.answered, result.cards) == (1, 1)
    # The price is the app's, never the AI's.
    card = {
        "unit_type": "STUDIO",
        "move_in": "LATER",
        "note": "Short stay 05/12/2026 to 08/12/2026, 3 nights, 2 guests, price shown $90.00. "
        "Late check-in",
        "ai": {
            "kind": "SHORT_STAY",
            "check_in": "2026-12-05",
            "check_out": "2026-12-08",
            "guests": 2,
            "price_usd_cents": 9000,
            "note_en": "Short stay 05/12/2026 to 08/12/2026, 3 nights, 2 guests, price shown "
            "$90.00. Late check-in",
            "note_km": "ចូលយឺត",
        },
    }
    assert store.cards == [(USER, card)]
    reply = store.replies[0]
    assert reply["reply_to"] == question and reply["step"] == "ask.how" and reply["data"] == card
    assert _codes(store) == [["customer.ai_answer", "customer.ai_card"]]
    shown = reply["messages"][1]
    assert shown["keyboard"] == "customer.how"
    assert shown["details"] == {"type": "Studio", "when": "05/12/2026 - 08/12/2026 ($90.00)"}
    assert store.saved[0]["tools_used"] == ["fill_request"]


def test_a_visit_card_needs_a_type_from_the_facts_and_a_month_from_now() -> None:
    store = FakeStore()
    store.ask("Can I visit a studio? I move in January", language="km")
    client = FakeClient(
        [
            _response(
                "tool_use",
                [_call("fill_request", {"kind": "VISIT", "unit_type": "PENTHOUSE"})],
            ),
            _response(
                "tool_use",
                [
                    _call(
                        "fill_request",
                        {"kind": "VISIT", "unit_type": "STUDIO", "move_in": "2020-01"},
                    )
                ],
            ),
            _response(
                "tool_use",
                [
                    _call(
                        "fill_request",
                        {"kind": "VISIT", "unit_type": "STUDIO", "move_in": "2027-01"},
                    )
                ],
            ),
            _response("end_turn", []),
        ]
    )
    result, _lines = _answer(store, client)
    assert result.cards == 1
    refusals = [request["messages"][-1]["content"][0] for request in client.requests[1:3]]
    assert all(entry["is_error"] for entry in refusals)
    assert "does not exist" in refusals[0]["content"]
    assert store.cards == [
        (USER, {"unit_type": "STUDIO", "move_in": "2027-01", "ai": {"kind": "VISIT"}})
    ]
    # No words from the AI: the card alone is sent, in Khmer, and saved as the answer.
    assert _codes(store) == [["customer.ai_card"]]
    assert store.replies[0]["messages"][0]["details"] == {"type": "ស្ទូឌីយោ", "when": "01/2027"}
    assert store.saved[0]["body"].startswith("ខ្ញុំបានបំពេញសំណើ")


def test_without_the_relay_the_answer_is_sent_without_the_card() -> None:
    store = FakeStore()
    store.fail_card = True
    store.ask("Book a studio 5 to 8 December")
    card_call = {
        "kind": "SHORT_STAY",
        "unit_type": "STUDIO",
        "check_in": "2026-12-05",
        "check_out": "2026-12-08",
    }
    client = FakeClient(
        [
            _response("tool_use", [_call("fill_request", card_call)]),
            _response("end_turn", [_text("Please tap Send an inquiry.")]),
        ]
    )
    result, lines = _answer(store, client)
    assert (result.answered, result.cards) == (1, 0)
    assert _codes(store) == [["customer.ai_answer"]] and store.replies[0]["step"] == "menu"
    assert "front_desk_ai_answer:card_failed:unreachable" in lines


def test_a_discount_is_passed_to_the_front_desk_with_when_the_office_opens() -> None:
    store = FakeStore()
    # 18:00 in Phnom Penh: closed; it opens tomorrow at 07:00.
    store.who["office"] = {"open": False, "next_opens_local": "2026-11-25T07:00"}
    question = store.ask("Can you give me 30% off?")
    client = FakeClient(
        [
            _response(
                "tool_use",
                [
                    _call(
                        "hand_to_office",
                        {
                            "reason": "DISCOUNT",
                            "summary": "Wants 30% off",
                            "draft": "  Thank you. Our front desk will answer you.  ",
                            "message_km": "តើអ្នកអាចបញ្ចុះតម្លៃ 30% បានទេ?",
                            "message_en": "   ",
                        },
                    )
                ],
            )
        ]
    )
    result, _lines = _answer(store, client, NOW + timedelta(hours=8))
    assert result.handed_over == 1
    message, summary = store.handed[0]
    assert (message["reason"], summary, message["reply_to"]) == (
        "DISCOUNT",
        "Wants 30% off",
        question,
    )
    assert message["cost_micro_usd"] > 0
    # The draft and the Khmer words go with the hand-over; empty words are left out.
    assert message["draft"] == "Thank you. Our front desk will answer you."
    assert message["message_km"] == "តើអ្នកអាចបញ្ចុះតម្លៃ 30% បានទេ?"
    assert "message_en" not in message
    said = store.replies[0]["messages"][0]
    assert said["text_code"] == "customer.ai_passed_later"
    assert said["details"] == {"opens": "25/11 07:00"}
    # Open later today: only the time.
    store.who["office"] = {"open": False, "next_opens_local": "2026-11-24T13:00"}
    assert desk.passed_message(store.who)["details"] == {"opens": "13:00"}


def test_a_tenant_the_ai_off_the_limits_and_an_old_question_skip_the_ai() -> None:
    client = FakeClient([])
    tenant = FakeStore()
    tenant.who["result"] = "TENANT"
    tenant.ask("My tap is broken")
    _answer(tenant, client)
    assert _codes(tenant) == [["customer.ai_tenant"]] and tenant.saved[0]["kind"] == "NOTICE"
    off = FakeStore(enabled=False)
    off.ask("Hello")
    _answer(off, client)
    assert _codes(off) == [["customer.ai_off"]] and off.saved[0]["kind"] == "NOTICE"
    limited = FakeStore()
    limited.today = 15
    limited.ask("Hello")
    _answer(limited, client)
    assert _codes(limited) == [["customer.ai_limit"]] and limited.saved[0]["kind"] == "LIMIT"
    costly = FakeStore()
    costly.cost = 2000 * 10_000
    costly.ask("Hello")
    _answer(costly, client)
    assert costly.saved[0]["kind"] == "LIMIT"
    old = FakeStore()
    old.ask("Hello", asked=NOW - timedelta(hours=13))
    _answer(old, client)
    assert old.handed[0][0]["reason"] == "TOO_OLD" and "model" not in old.handed[0][0]
    assert client.requests == []


def test_any_failure_of_the_ai_passes_the_question_to_the_front_desk() -> None:
    error = anthropic.APIConnectionError(request=httpx.Request("POST", "https://api.test"))
    store = FakeStore()
    store.ask("Hello")
    _result, lines = _answer(store, FakeClient([error]))
    assert store.handed[0][0]["reason"] == "NOT_KNOWN"
    assert "front_desk_ai_answer:failed:APIConnectionError" in lines
    no_key = FakeStore()
    no_key.ask("Hello")
    _result, lines = _answer(no_key, None)
    assert no_key.handed[0][0]["reason"] == "NOT_KNOWN"
    assert "front_desk_ai_answer:no_api_key" in lines
    refused = FakeStore()
    refused.ask("Hello")
    _answer(refused, FakeClient([_response("refusal", [])]))
    assert refused.handed[0][1] == "The AI did not answer this question."


def test_the_memory_is_the_persons_chat_without_the_question_and_bad_dates_are_refused() -> None:
    store = FakeStore()
    question = store.ask("And for 2 people?")
    store.memory = [
        {"id": "a", "kind": "ANSWER", "body": "Left over from before"},
        {"id": "q1", "kind": "QUESTION", "body": "How much is a studio?"},
        {"id": "r1", "kind": "ANSWER", "body": "From $450 a month."},
        {"id": "q2", "kind": "QUESTION", "body": "Hello?"},
        {"id": question, "kind": "QUESTION", "body": "And for 2 people?"},
    ]
    client = FakeClient(
        [
            _response("tool_use", [_call("short_stay_price", {"unit_type": "STUDIO"})]),
            _response("end_turn", [_text("Yes.")]),
        ]
    )
    _answer(store, client)
    turns = client.requests[0]["messages"]
    assert [turn["role"] for turn in turns] == ["user", "assistant", "user", "assistant", "user"]
    assert turns[0]["content"] == "<customer_message>How much is a studio?</customer_message>"
    assert turns[3]["content"] == "(No answer was sent.)"
    refused = client.requests[1]["messages"][-1]["content"][0]
    assert refused["is_error"] is True and store.reads == []


def test_the_pull_job_logs_and_keeps_going_when_the_database_fails() -> None:
    class Broken(FakeStore):
        def unanswered(self, since: datetime) -> list[dict[str, Any]]:
            raise psycopg.OperationalError("down")

    lines: list[str] = []
    assert run_front_desk_ai(Broken(), lambda: None, lambda: NOW, lines.append) is None
    assert lines == ["front_desk_ai_answer:failed:database"]
    store = FakeStore(enabled=False)
    store.ask("Hello")
    result = run_front_desk_ai(store, lambda: None, lambda: NOW, lines.append)
    assert result is not None and result.limited == 1
    assert lines[-1].startswith("front_desk_ai_answer:answered=0,cards=0")
    assert store.purged == [NOW]


def test_the_ai_sends_the_owners_photos_of_a_unit_type_after_its_answer() -> None:
    """Step 5: the photos from Settings follow the answer; the AI's memory says they went."""
    store = FakeStore()
    store.photos["STUDIO"] = ["p1", "p2"]
    store.ask("Can I see the studio?", language="km")
    client = FakeClient(
        [
            _response("tool_use", [_call("send_photos", {"unit_type": "STUDIO"})]),
            _response("end_turn", [_text("Here are photos of our Studio.")]),
        ]
    )
    result, _lines = _answer(store, client)
    assert result.answered == 1
    assert _codes(store) == [["customer.ai_answer", "customer.ai_photos"]]
    photos = store.replies[0]["messages"][1]
    assert photos["details"] == {"type": "ស្ទូឌីយោ", "photo_ids": ["p1", "p2"]}
    assert "keyboard" not in photos
    said = client.requests[1]["messages"][-1]["content"][0]
    assert said["content"] == "2 photos will be sent after your answer."
    assert store.saved[0]["body"].endswith(render("customer.ai_photos", "km", {"type": "ស្ទូឌីយោ"}))


def test_a_type_with_no_photos_sends_none_and_photos_alone_still_answer() -> None:
    store = FakeStore()
    store.ask("Photos of the studio?")
    client = FakeClient(
        [
            _response("tool_use", [_call("send_photos", {"unit_type": "STUDIO"})]),
            _response("end_turn", [_text("We have no photos yet.")]),
        ]
    )
    _answer(store, client)
    assert _codes(store) == [["customer.ai_answer"]]
    assert client.requests[1]["messages"][-1]["content"][0]["content"].startswith(
        "There are no photos"
    )
    store = FakeStore()
    store.photos["STUDIO"] = ["p1", "p2", "p3", "p4", "p5", "p6"]
    store.ask("Show me")
    client = FakeClient(
        [
            _response("tool_use", [_call("send_photos", {"unit_type": "STUDIO"})]),
            _response("end_turn", []),
        ]
    )
    result, _lines = _answer(store, client)
    assert result.answered == 1 and result.handed_over == 0
    assert _codes(store) == [["customer.ai_photos"]]
    assert store.replies[0]["messages"][0]["details"]["photo_ids"] == ["p1", "p2", "p3", "p4", "p5"]
    assert store.saved[0]["body"].startswith("📷 Photos of our Studio Units.")


def test_the_ai_reads_what_the_office_told_this_customer_in_the_last_seven_days() -> None:
    """DL-290: the office replies to this person of the last 7 days come with the question."""
    store = FakeStore()
    store.office_said = [
        {
            "question": "Do you take a deposit by card?",
            "answer": "Yes, by card or ABA.",
            "answered_at": "2026-11-22T02:00:00+00:00",
        }
    ]
    store.ask("And the first month's rent?")
    client = FakeClient([_response("end_turn", [_text("The same: card or ABA.")])])
    _answer(store, client)
    assert store.office_asked == [(USER, NOW)]
    asked = client.requests[0]["messages"][-1]["content"]
    assert '"office_answered": "Yes, by card or ABA."' in asked
    assert asked.index("</office_replies>") < asked.index("<customer_message>")
    assert "<office_replies> holds what the office told this person" in desk.SYSTEM
