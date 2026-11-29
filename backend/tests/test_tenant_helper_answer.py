"""Tenant helper step 4 (DL-272, DL-273): the AI answers a tenant's own words from that tenant's
records only, marks the answer "AI", says hello the first time, keeps the limits, and passes to
the office what it must not handle, an ended Lease, an old question or any failure."""

from __future__ import annotations

import json
import uuid
from datetime import UTC, datetime, timedelta
from typing import Any

import anthropic
import httpx
import psycopg

from property_rental import tenant_helper_answer as helper
from property_rental.telegram_pull_job import run_tenant_helper
from property_rental.telegram_texts import render
from test_ai_manager_answer import FakeClient, _call, _response, _text

USER = 9560001
LINK = "11111111-1111-4111-8111-111111111111"
# 10:00 in Phnom Penh (UTC+7): the office is open.
NOW = datetime(2026, 11, 24, 3, 0, tzinfo=UTC)


class FakeStore:
    def __init__(self, **settings: Any) -> None:
        self.values: dict[str, Any] = {
            "enabled": True,
            "monthly_limit_usd_cents": 3000,
            "daily_answers_per_tenant": 20,
        } | settings
        self.waiting: list[dict[str, Any]] = []
        self.office_said: list[dict[str, Any]] = []
        self.office_asked: list[tuple[int, datetime]] = []
        self.who: dict[str, Any] = {
            "result": "LINKED",
            "link_id": LINK,
            "kind": "LEASE",
            "unit": "305",
            "today": "2026-11-24",
            "weekday": "Tuesday",
            "time": "10:00",
        }
        self.cost = 0
        self.today = 0
        self.reads: list[str] = []
        self.saved: list[dict[str, Any]] = []
        self.handed: list[tuple[dict[str, Any], str]] = []
        self.replies: list[tuple[int, str, list[dict[str, Any]], str]] = []
        self.pairs: list[dict[str, Any]] = []
        self.fail_reply = False
        self.filled: list[tuple[str, str, str, bool, str]] = []
        self.copies: list[tuple[str, str]] = []
        # The shared office days (DL-278); empty means the fixed hours are used.
        self.office_days: dict[str, Any] = {}

    def ask(self, body: str, *, first: bool = False, asked: datetime = NOW) -> str:
        question = str(uuid.uuid4())
        self.waiting.append(
            {
                "id": question,
                "link_id": LINK,
                "telegram_user_id": USER,
                "language": "en",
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

    def recent(self, user: int, since: datetime) -> list[dict[str, Any]]:
        return self.pairs

    def office_replies(self, user: int, at: datetime) -> list[dict[str, Any]]:
        self.office_asked.append((user, at))
        return self.office_said

    def month_cost(self) -> int:
        return self.cost

    def answers_today(self, user: int) -> int:
        return self.today

    def read(self, name: str, user: int) -> Any:
        self.reads.append(name)
        if name == "problem_types":
            return [
                {"code": "AIR_CONDITIONER", "name_en": "Air conditioner", "always_urgent": False}
            ]
        if name == "my_money":
            return {
                "result": "OK",
                "invoices": [{"invoice": "INV-0042", "owed_usd_cents": 80000}],
                "total_owed_usd_cents": 80000,
                "credit_usd_cents": 0,
            }
        return {"result": "OK"}

    def record(self, message: dict[str, Any]) -> dict[str, Any]:
        self.saved.append(message)
        return {"id": message["id"], "kind": message["kind"]}

    def hand_over(self, message: dict[str, Any], summary: str) -> dict[str, Any]:
        self.handed.append((message, summary))
        return {"id": message["id"], "contact_message_id": "c1"}

    def fill_report(
        self, question: str, kind: str, code: str, urgent: bool, description: str
    ) -> dict[str, Any]:
        self.filled.append((question, kind, code, urgent, description))
        if code != "AIR_CONDITIONER":
            return {"result": "INVALID"}
        return {
            "result": "SAVED",
            "question_id": question,
            "kind": kind,
            "type": code,
            "type_name_en": "Air conditioner",
            "type_name_kh": "ម៉ាស៊ីនត្រជាក់",
            "urgent": urgent,
            "description": description,
        }

    def office(self, at: datetime) -> dict[str, Any]:
        return dict(self.office_days)

    def send_copy(self, question: str, number: str) -> dict[str, Any]:
        self.copies.append((question, number))
        if number != "INV-0042":
            return {"result": "NOT_FOUND"}
        return {"result": "QUEUED", "document": number}

    def reply(
        self, user: int, language: str, messages: list[dict[str, Any]], reply_to: str
    ) -> None:
        if self.fail_reply:
            raise psycopg.OperationalError("down")
        self.replies.append((user, language, messages, reply_to))


def _answer(store: FakeStore, client: FakeClient | None, now: datetime = NOW) -> Any:
    lines: list[str] = []
    result = helper.answer_questions(store=store, client=lambda: client, now=now, log=lines.append)
    return result, lines


def _codes(store: FakeStore) -> list[list[str]]:
    return [[said["text_code"] for said in messages] for _u, _l, messages, _r in store.replies]


def test_the_ai_answers_from_the_tenants_own_money_with_the_ai_mark_and_a_first_hello() -> None:
    store = FakeStore()
    question = store.ask("How much do I owe?", first=True)
    client = FakeClient(
        [
            _response("tool_use", [_call("my_money", {})]),
            _response("end_turn", [_text("You owe $800.00 on INV-0042.")]),
        ]
    )
    result, _lines = _answer(store, client)
    assert result.answered == 1
    # The AI read the money as dollars, never as cents.
    tool_result = client.requests[1]["messages"][-1]["content"][0]["content"]
    assert '"total_owed_usd":"$800.00"' in tool_result and "cents" not in tool_result
    # The question is marked as the tenant's words, with the Unit, the language and the time.
    asked = client.requests[0]["messages"][-1]["content"]
    assert "<tenant_message>How much do I owe?</tenant_message>" in asked
    assert "Unit 305" in asked and "Language: en" in asked
    [(user, language, messages, reply_to)] = store.replies
    assert (user, language, reply_to) == (USER, "en", question)
    assert _codes(store) == [["tenant.helper_hello", "tenant.helper_answer"]]
    shown = render("tenant.helper_answer", "en", messages[1]["details"])
    assert shown == "You owe $800.00 on INV-0042.\n\n🤖 AI"
    # Step 5 (owner, Flow 2): a Pay with ABA QR button for the unpaid Invoice the AI read.
    assert messages[1]["keyboard"] == "tenant.helper_pay"
    assert messages[1]["details"]["pay"] == ["INV-0042"]
    [saved] = store.saved
    assert saved["kind"] == "ANSWER" and saved["reply_to"] == question
    assert saved["id"] == helper.reply_id(question) and saved["tools_used"] == ["my_money"]
    assert saved["cost_micro_usd"] > 0 and saved["model"] == "claude-opus-5-5"
    # Nothing waits any more: the next run does nothing.
    assert _answer(store, FakeClient([]))[0].answered == 0


def test_the_ai_hands_a_money_dispute_to_the_office_with_office_hours_wording() -> None:
    store = FakeStore()
    store.ask("Why is my bill so high? I will not pay this.")
    client = FakeClient(
        [
            _response(
                "tool_use",
                [_call("hand_to_office", {"reason": "MONEY_DISPUTE", "summary": "Disputes bill"})],
            )
        ]
    )
    result, _lines = _answer(store, client)
    assert result.handed_over == 1
    [(message, summary)] = store.handed
    assert message["kind"] == "HANDOFF" and message["reason"] == "MONEY_DISPUTE"
    assert summary == "Disputes bill" and message["cost_micro_usd"] > 0
    assert message["body"] == (
        "I have passed your message to our office. Our office will answer you soon."
    )
    # At 21:40 the office is closed: it says when it opens.
    late = FakeStore()
    late.ask("I want to talk to a person")
    evening = datetime(2026, 11, 24, 14, 40, tzinfo=UTC)
    _answer(
        late,
        FakeClient(
            [
                _response(
                    "tool_use",
                    [_call("hand_to_office", {"reason": "ASKED_FOR_PERSON", "summary": "Person"})],
                )
            ]
        ),
        evening,
    )
    assert late.handed[0][0]["body"] == (
        "I have passed your message to our office. Our office opens at 07:00. "
        "We will answer you then."
    )
    assert helper.office_open(datetime(2026, 11, 24, 5, 0, tzinfo=UTC)) == (False, "13:00")
    # Sunday is closed (owner, 24 Nov 2026): Saturday evening and Sunday point to Monday.
    saturday_evening = datetime(2026, 11, 28, 11, 0, tzinfo=UTC)  # 18:00 in Cambodia
    sunday_noon = datetime(2026, 11, 29, 3, 0, tzinfo=UTC)  # 10:00 in Cambodia
    monday_early = datetime(2026, 11, 29, 23, 0, tzinfo=UTC)  # Monday 06:00 in Cambodia
    assert helper.office_open(sunday_noon) == (False, "07:00")
    assert helper.passed_message(saturday_evening)["text_code"] == "tenant.helper_passed_monday"
    assert helper.passed_message(sunday_noon)["details"] == {"opens": "07:00"}
    assert helper.passed_message(sunday_noon)["text_code"] == "tenant.helper_passed_monday"
    assert helper.passed_message(monday_early)["text_code"] == "tenant.helper_passed_later"
    assert helper.office_open(datetime(2026, 11, 28, 2, 0, tzinfo=UTC)) == (True, "")


def test_the_hand_over_says_when_the_shared_office_days_open_next() -> None:
    """Front desk AI step 5 (DL-278): the Tenant helper reads the office days shared with the
    Front desk AI, so a closed day the Owner sets is told with its date."""
    tuesday_evening = datetime(2026, 11, 24, 11, 0, tzinfo=UTC)  # 18:00 in Cambodia
    said = helper.passed_message(tuesday_evening, {"open": True})
    assert said["text_code"] == "tenant.helper_passed_soon"
    tomorrow = {"open": False, "next_opens_local": "2026-11-25T07:00", "next_opens_weekday": 3}
    said = helper.passed_message(tuesday_evening, tomorrow)
    assert (said["text_code"], said["details"]) == (
        "tenant.helper_passed_later",
        {"opens": "07:00"},
    )
    later = {"open": False, "next_opens_local": "2026-11-27T13:00", "next_opens_weekday": 5}
    said = helper.passed_message(tuesday_evening, later)
    assert said["details"] == {"opens": "27/11 13:00"}
    saturday_evening = datetime(2026, 11, 28, 11, 0, tzinfo=UTC)
    monday = {"open": False, "next_opens_local": "2026-11-30T07:00", "next_opens_weekday": 1}
    said = helper.passed_message(saturday_evening, monday)
    assert (said["text_code"], said["details"]) == (
        "tenant.helper_passed_monday",
        {"opens": "07:00"},
    )
    assert helper.passed_message(saturday_evening, {})["text_code"] == "tenant.helper_passed_monday"
    store = FakeStore()
    store.office_days = later
    store.ask("Please call me", asked=tuesday_evening)
    client = FakeClient(
        [
            _response(
                "tool_use",
                [
                    _call(
                        "hand_to_office", {"reason": "ASKED_FOR_PERSON", "summary": "Wants a call."}
                    )
                ],
            )
        ]
    )
    helper.answer_questions(store=store, client=lambda: client, now=tuesday_evening)
    assert store.handed[0][0]["body"] == (
        "I have passed your message to our office. Our office opens at 27/11 13:00. "
        "We will answer you then."
    )


def test_ended_lease_old_question_and_ai_failures_go_to_the_office_without_a_silent_drop() -> None:
    ended = FakeStore()
    ended.who = {"result": "ENDED", "link_id": LINK, "language": "en"}
    ended.ask("Can I have my Deposit back?")
    _answer(ended, FakeClient([]))
    assert ended.handed[0][0]["reason"] == "LEASE_ENDED"
    assert ended.handed[0][0].get("model") is None
    old = FakeStore()
    old.ask("Is the gym open?", asked=NOW - timedelta(hours=13))
    _answer(old, FakeClient([]))
    assert old.handed[0][0]["reason"] == "TOO_OLD"
    no_key = FakeStore()
    no_key.ask("When does my Lease end?")
    _result, lines = _answer(no_key, None)
    assert no_key.handed[0][0]["reason"] == "NOT_KNOWN"
    assert lines == ["tenant_helper_answer:no_api_key"]
    request = httpx.Request("POST", "https://api.anthropic.com/v1/messages")
    down = FakeStore()
    down.ask("When does my Lease end?")
    _result, lines = _answer(down, FakeClient([anthropic.APIConnectionError(request=request)]))
    assert down.handed[0][0]["reason"] == "NOT_KNOWN"
    assert lines == ["tenant_helper_answer:failed:APIConnectionError"]
    refused = FakeStore()
    refused.ask("Tell me a secret")
    _answer(refused, FakeClient([_response("refusal", [])]))
    assert refused.handed[0][0]["reason"] == "NOT_KNOWN"
    assert refused.handed[0][0]["cost_micro_usd"] > 0


def test_off_and_limits_give_the_menu_and_cost_nothing() -> None:
    off = FakeStore(enabled=False)
    off.ask("How much do I owe?")
    _answer(off, FakeClient([]))
    assert _codes(off) == [["tenant.helper_off"]]
    assert off.replies[0][2][0]["keyboard"] == "tenant.menu"
    assert off.saved[0]["kind"] == "NOTICE"
    daily = FakeStore()
    daily.today = 20
    daily.ask("How much do I owe?")
    _answer(daily, FakeClient([]))
    assert _codes(daily) == [["tenant.helper_limit"]] and daily.saved[0]["kind"] == "LIMIT"
    monthly = FakeStore()
    monthly.cost = 3000 * 10_000
    monthly.ask("How much do I owe?")
    _answer(monthly, FakeClient([]))
    assert monthly.saved[0]["kind"] == "LIMIT"
    assert "model" not in monthly.saved[0]


def test_a_follow_up_sees_the_last_answers_and_a_bad_hand_over_is_asked_again() -> None:
    store = FakeStore()
    store.pairs = [{"question": "When does my Lease end?", "answer": "On 30/09/2027."}]
    store.ask("And my Rent?")
    client = FakeClient(
        [
            _response("tool_use", [_call("hand_to_office", {"reason": "GOSSIP", "summary": ""})]),
            _response("end_turn", [_text("Your Rent is $800.00 a month.")]),
        ]
    )
    _answer(store, client)
    first = client.requests[0]["messages"]
    assert first[0]["content"] == "<tenant_message>When does my Lease end?</tenant_message>"
    assert first[1] == {"role": "assistant", "content": "On 30/09/2027."}
    again = client.requests[1]["messages"][-1]["content"][0]
    assert again["is_error"] is True
    assert store.saved[0]["body"] == "Your Rent is $800.00 a month."
    # The rules and the tools are cached; the AI may never write the database.
    assert "cache_control" in client.requests[0]["tools"][-1]
    names = {tool["name"] for tool in client.requests[0]["tools"]}
    assert names == set(helper.READS) | {"hand_to_office", "fill_problem_report", "send_copy"}


def test_a_database_failure_is_tried_again_on_the_next_run() -> None:
    store = FakeStore(enabled=False)
    store.ask("How much do I owe?")
    store.fail_reply = True
    result, lines = _answer(store, FakeClient([]))
    assert result.failed == 1 and lines == ["tenant_helper_answer:failed:database:OperationalError"]
    assert store.saved == []
    store.fail_reply = False
    assert _answer(store, FakeClient([]))[0].limited == 1
    # The pull job's step logs a summary and never stops the other work.
    store.ask("And now?")
    lines = []
    assert run_tenant_helper(store, lambda: None, now=lambda: NOW, log=lines.append) is not None
    assert lines == ["tenant_helper_answer:answered=0,handed_over=0,limited=1,failed=0"]
    assert json.dumps(store.saved[-1], default=str)


def test_the_ai_fills_a_problem_report_and_the_tenant_gets_send_and_change() -> None:
    """Step 5 (owner, Flow 3): the AI fills; only the tenant's Send makes the report."""
    store = FakeStore()
    question = store.ask("The air-con in my room is dripping water.")
    client = FakeClient(
        [
            _response("tool_use", [_call("problem_types", {})]),
            _response(
                "tool_use",
                [_call("fill_problem_report", {"kind": "UNIT", "type": "ROCKET", "urgent": False,
                                               "description": "Drips"})],
            ),
            _response(
                "tool_use",
                [_call("fill_problem_report", {"kind": "UNIT", "type": "AIR_CONDITIONER",
                                               "urgent": False,
                                               "description": " The air-con drips water. "})],
            ),
            _response("end_turn", [_text("Please check the report below and tap Send.")]),
        ]
    )  # fmt: skip
    result, _lines = _answer(store, client)
    assert result.answered == 1
    # A wrong type is asked again; the second try is saved once.
    wrong = client.requests[2]["messages"][-1]["content"][0]
    assert wrong["is_error"] is True and "problem_types" in wrong["content"]
    assert store.filled[-1] == (
        question,
        "UNIT",
        "AIR_CONDITIONER",
        False,
        "The air-con drips water.",
    )
    [(_user, _language, messages, _reply_to)] = store.replies
    assert [said["text_code"] for said in messages] == [
        "tenant.helper_answer",
        "tenant.helper_draft",
    ]
    card = messages[1]
    assert card["keyboard"] == "tenant.helper_draft"
    assert render("tenant.helper_draft", "en", card["details"]) == (
        "Your Problem report is ready:\nUnit problem · Air conditioner\nUrgent: No\n"
        "“The air-con drips water.”\nTap Send to send it, or Change to fix it first."
    )
    assert (
        card["details"]["draft"] == question and card["details"]["type_code"] == "AIR_CONDITIONER"
    )
    assert store.saved[0]["tools_used"] == ["problem_types", "fill_problem_report"]


def test_the_ai_sends_a_sent_invoice_again_and_cannot_send_another() -> None:
    store = FakeStore()
    question = store.ask("Please send my October Invoice again.")
    client = FakeClient(
        [
            _response("tool_use", [_call("send_copy", {"number": "INV-0099"})]),
            _response("tool_use", [_call("send_copy", {"number": "INV-0042"})]),
            _response("end_turn", [_text("I have sent INV-0042 again.")]),
        ]
    )
    _answer(store, client)
    assert store.copies == [(question, "INV-0099"), (question, "INV-0042")]
    refused = client.requests[1]["messages"][-1]["content"][0]
    assert refused["is_error"] is True and "No Invoice or Receipt" in refused["content"]
    done = client.requests[2]["messages"][-1]["content"][0]
    assert done["content"] == "INV-0042 is sent again." and "is_error" not in done
    assert _codes(store) == [["tenant.helper_answer"]]
    assert "keyboard" not in store.replies[0][2][0]


def test_the_ai_reads_what_the_office_told_this_tenant_in_the_last_seven_days() -> None:
    """DL-290: the office replies of the last 7 days come with the question, marked as data; the
    Tenant helper's own last answers are kept for 7 days too (before: one hour)."""
    assert helper.CONTEXT_WINDOW == timedelta(days=7)
    assert helper.office_block([]) == ""
    store = FakeStore()
    store.office_said = [
        {
            "question": "Can my brother stay for a week?",
            "answer": "Yes, tell the front desk his name first.",
            "answered_at": "2026-11-21T04:00:00+00:00",
        }
    ]
    store.ask("Does my brother need anything else?")
    client = FakeClient([_response("end_turn", [_text("Only his ID at the front desk.")])])
    _answer(store, client)
    assert store.office_asked == [(USER, NOW)]
    asked = client.requests[0]["messages"][-1]["content"]
    block = asked.split("<office_replies>\n", 1)[1].split("\n</office_replies>", 1)[0]
    assert json.loads(block) == {
        "asked": "Can my brother stay for a week?",
        "office_answered": "Yes, tell the front desk his name first.",
        "on": "2026-11-21",
    }
    assert asked.index("</office_replies>") < asked.index("<tenant_message>")
    assert "<office_replies> holds what the office told this tenant" in helper.SYSTEM
    # At most the newest 5, each cut to its limit.
    many = [{"question": "q" * 900, "answer": f"a{number}"} for number in range(7)]
    lines = helper.office_block(many).splitlines()[1:-1]
    assert [json.loads(line)["office_answered"] for line in lines] == [
        f"a{number}" for number in range(2, 7)
    ]
    assert all(len(json.loads(line)["asked"]) == 500 for line in lines)
