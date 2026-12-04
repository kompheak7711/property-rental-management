"""The Tenant bot conversation: Start, language and linking (DL-126, step 2a), the Problem
report form (DL-127, step 2b), Fixed / Not fixed and My requests (DL-129, step 2d), and
Contact office and FAQ (DL-170, step 2d part 2)."""

from __future__ import annotations

import hashlib
import inspect
import json
from collections.abc import Iterator
from contextlib import contextmanager
from pathlib import Path
from types import SimpleNamespace
from typing import Any, cast
from uuid import UUID

import pytest
from cryptography.hazmat.primitives.asymmetric import rsa

from property_rental import aba_qr, telegram_send_job
from property_rental.telegram_pull_job import push_form_data
from property_rental.telegram_relay_client import RelayClient
from property_rental.telegram_send_job import PhotoIds, SendResult, run_send
from property_rental.telegram_tenant_bot import (
    handle_tenant_form,
    handle_tenant_update,
    relay_person,
)
from property_rental.telegram_texts import TextError, keyboard_markup, render
from test_telegram_jobs import NOW, PULL_KEY, TOKEN, FakeRelay, FakeStore, _client
from test_telegram_jobs import office_key as office_key

USER = 777


def say(store: FakeStore, text: str | None = None, **message: Any) -> list[dict[str, Any]]:
    before = len(store.replies)
    body: dict[str, Any] = {
        "from": {"id": USER, "first_name": "Dara", "last_name": "Kim"},
        "chat": {"id": USER, "type": message.pop("chat_type", "private")},
        **message,
    }
    if text is not None:
        body["text"] = text
    plain = {"telegram_user_id": USER, "chat_id": USER, "payload": {"message": body}}
    handle_tenant_update("TENANT", plain, {"saved": True, "inbound_id": "in-1"}, store)
    return store.replies[before:]


def codes(replies: list[dict[str, Any]]) -> list[tuple[str, str | None]]:
    return [(reply["text_code"], reply.get("keyboard")) for reply in replies]


def test_start_asks_for_the_language_then_offers_only_linking() -> None:
    store = FakeStore()
    assert codes(say(store, "/start")) == [("tenant.welcome", "tenant.language")]
    # Anything before a language is chosen asks again.
    assert codes(say(store, "hello")) == [("tenant.welcome", "tenant.language")]
    answer = say(store, "English")
    assert codes(answer) == [("tenant.hello", "tenant.start")]
    assert answer[0]["language"] == "en" and store.languages[USER] == "en"
    assert codes(say(store, "My requests")) == [("tenant.link_first", "tenant.start")]
    khmer = say(store, "ភាសាខ្មែរ")
    assert khmer[0]["language"] == "km"


def test_linking_asks_for_the_own_phone_then_name_then_unit() -> None:
    store = FakeStore()
    store.languages[USER] = "en"
    assert codes(say(store, "Link my Lease")) == [("tenant.ask_phone", "tenant.share_phone")]
    # Typing a number, or sharing someone else's contact, does not count.
    assert codes(say(store, "012345678")) == [("tenant.ask_phone_again", "tenant.share_phone")]
    other = {"user_id": 999, "phone_number": "85512345678"}
    assert codes(say(store, contact=other)) == [("tenant.ask_phone_again", "tenant.share_phone")]
    store.phones.add(USER)
    own = {"user_id": USER, "phone_number": "85512345678"}
    assert codes(say(store, contact=own)) == [("tenant.ask_name", "remove")]
    assert codes(say(store, "Kim Dara")) == [("tenant.ask_unit", None)]
    store.link_answers.append({"result": "NO_MATCH", "tries_left": 4})
    wrong = say(store, "306")
    assert codes(wrong) == [("tenant.no_match", "tenant.reject")]
    assert wrong[0]["details"] == {"tries_left": 4}
    assert store.link_tries == [(USER, "Kim Dara", "306")]

    say(store, "Link my Lease")
    say(store, contact=own)
    say(store, "Kim Dara")
    store.link_answers.append({"result": "LINKED", "name": "Dara Kim", "unit_number": "305"})
    linked = say(store, "305")
    assert codes(linked) == [("tenant.linked", "tenant.menu")]
    assert linked[0]["details"] == {"name": "Dara Kim", "unit": "305"}
    assert codes(say(store, "Report a problem")) == [("tenant.report_kind", "tenant.report_kind")]
    assert codes(say(store, "FAQ")) == [("tenant.faq_none", "tenant.menu")]
    assert codes(say(store, "anything")) == [("tenant.menu", "tenant.menu")]


def test_the_fifth_wrong_try_says_linking_is_blocked() -> None:
    store = FakeStore()
    store.languages[USER] = "km"
    store.phones.add(USER)
    store.steps[USER] = ("link.unit", {"name": "Dara"})
    store.link_answers.append({"result": "NO_MATCH", "tries_left": 0})
    assert codes(say(store, "305")) == [("tenant.blocked", "tenant.reject")]


def test_groups_other_bots_and_the_test_message_are_left_alone() -> None:
    store = FakeStore()
    assert say(store, "/start", chat_type="group") == []
    assert say(store, "ping") == []
    plain = {"telegram_user_id": USER, "chat_id": USER, "payload": {"message": {}}}
    handle_tenant_update("STAFF", plain, {"saved": True}, store)
    assert store.replies == []


def test_the_send_job_shows_the_keyboard_in_the_persons_language() -> None:
    store = FakeStore()
    store.due = [
        {
            "id": "m1",
            "bot": "TENANT",
            "chat_id": USER,
            "text_code": "tenant.ask_phone",
            "language": "en",
            "details": {},
            "keyboard": "tenant.share_phone",
        },
        {
            "id": "m2",
            "bot": "TENANT",
            "chat_id": USER,
            "text_code": "tenant.ask_name",
            "language": "km",
            "details": {},
            "keyboard": "remove",
        },
        {
            "id": "m3",
            "bot": "TENANT",
            "chat_id": USER,
            "text_code": "tenant.menu",
            "language": "km",
            "details": {},
            "keyboard": "no.such_keyboard",
        },
    ]
    sent: list[dict[str, Any]] = []

    def post(address: str, body: dict[str, Any]) -> tuple[int, bytes]:
        sent.append(body)
        return 200, b'{"ok": true, "result": {"message_id": 5}}'

    result = run_send(
        store=store,
        api_host="api.telegram.org",
        tokens={"TENANT": "1:x"},
        post_json=post,
        log=lambda line: None,
    )
    assert result.sent == 2
    assert sent[0]["reply_markup"] == {
        "keyboard": [[{"text": "Share my phone number", "request_contact": True}]],
        "resize_keyboard": True,
    }
    assert sent[1]["reply_markup"] == {"remove_keyboard": True}
    assert store.attempts[-1] == ("m3", "FAILED", "text_unknown", None)


def send_form(store: FakeStore, answer: dict[str, Any], bot: str = "TENANT") -> list[Any]:
    before = len(store.replies)
    store.report_answers.append(answer)
    plain = {
        "telegram_user_id": USER,
        "chat_id": USER,
        "payload": {"form": {"kind": "UNIT"}, "role": "TENANT"},
    }
    handle_tenant_form(
        bot, plain, {"saved": True, "inbound_id": "in-1", "media_ids": ["m-1"]}, store
    )
    return [(reply["text_code"], reply.get("details")) for reply in store.replies[before:]]


def test_a_saved_form_is_answered_with_its_number_in_the_persons_language() -> None:
    store = FakeStore()
    store.languages[USER] = "en"
    added = {"result": "ADDED", "report_number": "UP260231", "kind": "UNIT", "urgent": False}
    assert send_form(store, added | {"plan_workdays": 1}) == [
        ("tenant.report_received", {"number": "UP260231", "days": 1})
    ]
    assert store.reports == [("in-1", {"kind": "UNIT"}, ["m-1"])]
    assert store.replies[-1]["language"] == "en" and store.replies[-1]["keyboard"] == "tenant.menu"
    assert send_form(store, added | {"plan_workdays": 2})[0][0] == "tenant.report_received_days"
    urgent = added | {"urgent": True, "urgent_hours": 1}
    assert send_form(store, urgent)[0] == (
        "tenant.report_urgent",
        {"number": "UP260231", "hours": 1},
    )
    assert send_form(store, urgent | {"urgent_hours": 3})[0][0] == "tenant.report_urgent_hours"
    building = added | {"kind": "BUILDING", "report_number": "BP260045"}
    assert send_form(store, building)[0][0] == "tenant.report_building"
    assert send_form(store, building | {"urgent": True})[0][0] == "tenant.report_building_urgent"
    assert send_form(store, building | {"joined_to": "BP260044"}) == [
        ("tenant.report_joined", {"number": "BP260045", "main": "BP260044"})
    ]
    assert send_form(store, {"result": "NOT_LINKED"})[0][0] == "tenant.report_not_linked"
    assert send_form(store, {"result": "INVALID", "reason": "say_what"})[0][0] == (
        "tenant.report_invalid"
    )
    # The same form again, or a form to another bot, gets no second answer.
    assert send_form(store, added | {"repeated": True}) == []
    assert send_form(store, added, bot="STAFF") == []


def test_the_report_buttons_open_the_form_on_the_relay() -> None:
    markup = keyboard_markup("tenant.report_kind", "km", "relay.example.workers.dev")
    assert markup == {
        "inline_keyboard": [
            [
                {
                    "text": "បញ្ហាក្នុងបន្ទប់",
                    "web_app": {
                        "url": "https://relay.example.workers.dev/app/tenant?form=unit&lang=km"
                    },
                }
            ],
            [
                {
                    "text": "បញ្ហាអគារ",
                    "web_app": {
                        "url": "https://relay.example.workers.dev/app/tenant?form=building&lang=km"
                    },
                }
            ],
        ]
    }
    with pytest.raises(TextError):
        keyboard_markup("tenant.report_kind", "en", None)


def test_the_access_list_and_choices_go_to_the_relay_only_when_they_change(
    office_key: rsa.RSAPrivateKey, tmp_path: Path
) -> None:
    relay = FakeRelay(office_key)
    store = FakeStore()
    store.form_data = {
        "choices": {"types": [{"code": "WATER"}]},
        "users": [{"id": USER, "role": "TENANT", "data": {"places": []}}],
    }
    client = _client(relay)
    assert push_form_data(client=client, store=store, status_directory=tmp_path) is True
    # Each bot's list goes once; the Staff bot list too (step 4a).
    assert [path for path, _ in relay.pushed] == [
        "/office/access/tenant",
        "/office/choices/tenant",
        "/office/access/staff",
        "/office/choices/staff",
    ]
    # DL-219: with each person's My requests and the repair to check, for the relay's answers.
    person: dict[str, Any] = {"places": [], "requests": {"km": "", "en": ""}, "check": None}
    assert relay.pushed[0][1] == {"users": [{"id": USER, "role": "TENANT", "data": person}]}
    assert push_form_data(client=client, store=store, status_directory=tmp_path) is False
    store.form_data = store.form_data | {"users": []}
    assert push_form_data(client=client, store=store, status_directory=tmp_path) is True
    assert len(relay.pushed) == 6
    # A relay that cannot be reached is tried again next time.
    store.form_data = store.form_data | {"choices": {"types": []}}
    lines: list[str] = []
    broken = RelayClient(
        "relay.example.workers.dev", PULL_KEY, transport=lambda *_: (503, b""), clock=lambda: NOW
    )
    assert (
        push_form_data(client=broken, store=store, status_directory=tmp_path, log=lines.append)
        is False
    )
    assert lines == ["telegram_pull:form_data_not_sent:TENANT:relay_http_503"]
    assert push_form_data(client=client, store=store, status_directory=tmp_path) is True


def linked_store(language: str = "en") -> FakeStore:
    store = FakeStore()
    store.languages[USER] = language
    store.links[USER] = {"name": "Dara Kim", "unit_number": "305"}
    return store


def test_fixed_and_not_fixed_answer_the_tenants_check_of_the_repair() -> None:
    store = linked_store()
    store.check_answers.append({"result": "CLOSED", "report_number": "UP260007"})
    fixed = say(store, "Fixed")
    assert codes(fixed) == [("tenant.check_fixed", "tenant.menu")]
    assert fixed[0]["details"] == {"number": "UP260007"}
    store.check_answers.append({"result": "REOPENED", "report_number": "UP260007"})
    assert codes(say(store, "មិនទាន់រួច")) == [("tenant.check_not_fixed", "tenant.menu")]
    store.check_answers.append({"result": "NOTHING"})
    assert codes(say(store, "Fixed")) == [("tenant.check_nothing", "tenant.menu")]
    assert store.checks == [(USER, True), (USER, False), (USER, True)]
    # The Done message shows the two buttons and My requests, in the person's language.
    markup = keyboard_markup("tenant.check", "km")
    assert markup is not None
    assert markup["keyboard"] == [
        [{"text": "ជួសជុលរួច"}, {"text": "មិនទាន់រួច"}],
        [{"text": "សំណើរបស់ខ្ញុំ"}],
    ]
    # Someone not linked is asked to link first and nothing is checked.
    stranger = FakeStore()
    stranger.languages[USER] = "en"
    assert codes(say(stranger, "Fixed")) == [("tenant.link_first", "tenant.start")]
    assert stranger.checks == []


def test_my_requests_lists_each_report_with_its_state_and_visit() -> None:
    store = linked_store()
    store.my_reports = {
        "result": "OK",
        "unit_number": "305",
        "reports": [
            {
                "report_number": "UP260009",
                "state": "PLANNED",
                "type_en": "Water",
                "type_kh": "ទឹក",
                "technician": "Sok Khen",
                "visit_on": "06/11/2026",
                "visit_at": "09:00",
            },
            {
                "report_number": "BP260003",
                "state": "JOINED",
                "type_en": "Electricity",
                "type_kh": "អគ្គិសនី",
                "main_number": "BP260001",
            },
            {"report_number": "UP260002", "state": "CLOSED", "type_en": "Door", "type_kh": "ទ្វារ"},
        ],
    }
    answer = say(store, "My requests")
    assert codes(answer) == [("tenant.my_requests", "tenant.menu")]
    details = answer[0]["details"]
    assert details["unit"] == "305"
    assert details["list"] == (
        "UP260009 · Water: Visit planned\n"
        "   Visit: 06/11/2026 at 09:00, Sok Khen\n"
        "BP260003 · Electricity: merged with BP260001\n"
        "UP260002 · Door: Closed"
    )
    text = render("tenant.my_requests", "en", details)
    assert text.startswith("Your requests (Unit 305):\n\nUP260009")
    in_khmer = linked_store("km")
    in_khmer.my_reports = store.my_reports
    khmer = say(in_khmer, "សំណើរបស់ខ្ញុំ")
    assert khmer[0]["details"]["list"].startswith("UP260009 · ទឹក៖ បានរៀបចំការមកពិនិត្យ")
    store.my_reports = {"result": "OK", "unit_number": "305", "reports": []}
    assert codes(say(store, "My requests")) == [("tenant.my_none", "tenant.menu")]


def test_the_relay_gets_my_requests_in_both_languages_and_the_repair_to_check() -> None:
    # DL-219: the relay answers My requests and Fixed or Not fixed at once.
    reports = [
        {"report_number": "BP260004", "kind": "BUILDING", "state": "DONE", "type_en": "Lift"},
        {"report_number": "UP260011", "kind": "UNIT", "state": "DONE", "type_en": "Water"},
        {"report_number": "UP260002", "kind": "UNIT", "state": "CLOSED", "type_en": "Door"},
    ]
    person = relay_person({"result": "OK", "unit_number": "305", "reports": reports})
    assert person["check"] == "UP260011"
    assert person["requests"]["en"].splitlines()[1] == "UP260011 · Water: Done, please check"
    assert person["requests"]["km"].startswith("BP260004")
    assert relay_person({"result": "OK", "reports": []}) == {
        "requests": {"km": "", "en": ""},
        "check": None,
    }
    assert relay_person({"result": "NOT_LINKED"}) == {}


def test_contact_office_takes_one_written_message_for_the_office() -> None:
    store = linked_store()
    assert codes(say(store, "Contact office")) == [("tenant.contact_ask", "tenant.back")]
    # A photo or a voice note is not a message here: the person is asked to write.
    assert codes(say(store, photo=[{"file_id": "x"}])) == [
        ("tenant.contact_text_only", "tenant.back")
    ]
    assert store.contacts == []
    saved = say(store, "  The light in my bathroom is weak. Can someone call me?  ")
    assert codes(saved) == [("tenant.contact_saved", "tenant.menu")]
    assert store.contacts == [
        (
            "TENANT",
            "in-1",
            USER,
            USER,
            "en",
            "Dara Kim",
            "The light in my bathroom is weak. Can someone call me?",
        )
    ]
    # The next text is not another message: the person is back at the menu.
    assert codes(say(store, "hello")) == [("tenant.menu", "tenant.menu")]
    assert len(store.contacts) == 1
    # Back to menu leaves without writing.
    say(store, "Contact office")
    assert codes(say(store, "Back to menu")) == [("tenant.menu", "tenant.menu")]
    assert len(store.contacts) == 1


def test_a_person_who_is_not_linked_can_still_contact_the_office() -> None:
    store = FakeStore()
    store.languages[USER] = "km"
    assert codes(say(store, "ទាក់ទងការិយាល័យ")) == [("tenant.contact_ask", "tenant.back")]
    answer = say(store, "ខ្ញុំមិនអាចភ្ជាប់បានទេ")
    assert codes(answer) == [("tenant.contact_saved", "tenant.start")]
    assert answer[0]["language"] == "km"
    assert store.contacts[0][4:] == ("km", "Dara Kim", "ខ្ញុំមិនអាចភ្ជាប់បានទេ")
    # The FAQ is for linked tenants.
    assert codes(say(store, "សំណួរញឹកញាប់")) == [("tenant.link_first", "tenant.start")]


def test_faq_shows_the_approved_questions_as_buttons_and_answers_the_one_tapped() -> None:
    store = linked_store()
    store.faq = [
        {
            "number": 2,
            "question_en": "What are your office hours?",
            "answer_en": "Monday to Saturday, 07:00 to 17:00.",
            "question_km": "ការិយាល័យបើកម៉ោងប៉ុន្មាន?",
            "answer_km": "ពីថ្ងៃច័ន្ទ ដល់ថ្ងៃសៅរ៍ ម៉ោង ០៧:០០ ដល់ ១៧:០០។",
        },
        {
            "number": 5,
            "question_en": "How can I pay my rent?",
            "answer_en": "In cash at the office, by ABA or by KHQR.",
            "question_km": "តើអាចបង់ថ្លៃជួលតាមរបៀបណាខ្លះ?",
            "answer_km": "ជាសាច់ប្រាក់ ABA ឬ KHQR។",
        },
    ]
    listed = say(store, "FAQ")
    assert codes(listed) == [("tenant.faq_list", "tenant.faq")]
    choices = ["2. What are your office hours?", "5. How can I pay my rent?"]
    assert listed[0]["details"] == {"choices": choices}
    answer = say(store, "5. How can I pay my rent?")
    assert codes(answer) == [("tenant.faq_answer", "tenant.faq")]
    assert answer[0]["details"]["answer"] == "In cash at the office, by ABA or by KHQR."
    # Typing just the number works too; an unknown number shows the list again.
    assert say(store, "2")[0]["details"]["question"] == "What are your office hours?"
    assert codes(say(store, "9. Something else")) == [("tenant.faq_list", "tenant.faq")]
    assert codes(say(store, "Back to menu")) == [("tenant.menu", "tenant.menu")]
    store.languages[USER] = "km"
    khmer = say(store, "សំណួរញឹកញាប់")
    assert khmer[0]["details"]["choices"][0] == "2. ការិយាល័យបើកម៉ោងប៉ុន្មាន?"
    markup = keyboard_markup("tenant.faq", "km", None, khmer[0]["details"])
    assert markup == {
        "keyboard": [
            [{"text": "2. ការិយាល័យបើកម៉ោងប៉ុន្មាន?"}],
            [{"text": "5. តើអាចបង់ថ្លៃជួលតាមរបៀបណាខ្លះ?"}],
            [{"text": "ត្រឡប់ទៅម៉ឺនុយ"}],
        ],
        "resize_keyboard": True,
    }
    with pytest.raises(TextError):
        keyboard_markup("tenant.faq", "en", None, {})
    reply = render("contact.reply", "en", {"text": "We will call you at 10:00."})
    assert reply == "Reply from the office:\n\nWe will call you at 10:00."


def test_each_answer_names_the_message_it_answers_so_the_outbox_keeps_it_once() -> None:
    # DL-202 (B): the database queues the answer to one inbound message once.
    store = FakeStore()
    say(store, "/start")
    store.languages[USER] = "en"
    send_form(
        store,
        {
            "result": "ADDED",
            "report_number": "UP260231",
            "kind": "UNIT",
            "urgent": False,
            "plan_workdays": 1,
        },
    )
    assert store.reply_to == ["in-1", "in-1"]


def tap(store: FakeStore, data: str, chat: int = USER) -> list[dict[str, Any]]:
    before = len(store.replies)
    plain = {
        "telegram_user_id": USER,
        "chat_id": chat,
        "payload": {
            "callback_query": {
                "id": "tap-1",
                "from": {"id": USER},
                "message": {"message_id": 3, "chat": {"id": chat, "type": "private"}},
                "data": data,
            }
        },
        "relay": {"answered": False, "ask": {"closed": False}},
    }
    handle_tenant_update("TENANT", plain, {"saved": True, "inbound_id": "in-7"}, store)
    return store.replies[before:]


def test_pay_with_aba_qr_sends_the_amount_and_number_or_says_to_pay_at_the_office() -> None:
    """DL-272 (owner, Flow 2): no AI; the QR picture goes with the approved words."""
    store = linked_store()
    store.pay_answer = {
        "result": "OK",
        "invoice": "INV-20261101-0042",
        "owed_usd_cents": 80050,
        "qr": True,
    }
    [reply] = tap(store, "th:pay:INV-20261101-0042")
    assert store.pays == [(USER, "INV-20261101-0042")]
    assert reply["text_code"] == "tenant.helper_pay" and store.reply_to[-1] == "in-7"
    assert render("tenant.helper_pay", "en", reply["details"]) == (
        "Pay via QR Code on invoice. Enter $800.50 and write INV-20261101-0042 in the payment note."
    )
    store.pay_answer = store.pay_answer | {"qr": False}
    assert codes(tap(store, "th:pay:INV-20261101-0042")) == [("tenant.helper_pay_office", None)]
    store.pay_answer = {"result": "NOT_OWED", "invoice": "INV-1"}
    assert codes(tap(store, "th:pay:INV-1")) == [("tenant.helper_paid", None)]
    store.pay_answer = {"result": "NOT_LINKED"}
    assert codes(tap(store, "th:pay:INV-1")) == [("tenant.link_first", "tenant.start")]
    # Another button, or a tap in a group, is not the helper's.
    assert tap(store, "other") == [] and tap(store, "th:pay:INV-1", chat=-100) == []
    assert len(store.pays) == 4


def test_the_pay_and_draft_buttons_are_built_from_the_message() -> None:
    pay = keyboard_markup("tenant.helper_pay", "en", None, {"pay": ["INV-1", "INV-2", "x" * 70]})
    assert pay == {
        "inline_keyboard": [
            [{"text": "Pay with ABA QR · INV-1", "callback_data": "th:pay:INV-1"}],
            [{"text": "Pay with ABA QR · INV-2", "callback_data": "th:pay:INV-2"}],
        ]
    }
    draft = {
        "draft": "11111111-1111-4111-8111-111111111111",
        "form": "unit",
        "type_code": "AIR_CONDITIONER",
        "urgent_on": False,
        "text": "Air-con drips & leaks",
    }
    markup = keyboard_markup("tenant.helper_draft", "km", "relay.example.workers.dev", draft)
    assert markup is not None
    [[send, change]] = cast(list[list[dict[str, Any]]], markup["inline_keyboard"])
    page = (
        "https://relay.example.workers.dev/app/tenant?form=unit&lang=km"
        "&draft=11111111-1111-4111-8111-111111111111&type=AIR_CONDITIONER&urgent=no"
        "&text=Air-con+drips+%26+leaks"
    )
    assert send == {"text": "ផ្ញើ", "web_app": {"url": page + "&go=send"}}
    assert change == {"text": "កែប្រែ", "web_app": {"url": page}}
    with pytest.raises(TextError):
        keyboard_markup("tenant.helper_draft", "en", None, draft)
    with pytest.raises(TextError):
        keyboard_markup("tenant.helper_pay", "en", None, {})


def test_a_report_sent_from_the_helpers_filled_report_is_linked_to_it() -> None:
    store = FakeStore()
    added = {"result": "ADDED", "report_id": "r-1", "report_number": "UP260231", "kind": "UNIT"}
    store.report_answers.append(added | {"urgent": False, "plan_workdays": 1})
    draft = "11111111-1111-4111-8111-111111111111"
    plain = {
        "telegram_user_id": USER,
        "chat_id": USER,
        "payload": {"form": {"kind": "UNIT", "draft": draft}, "role": "TENANT"},
    }
    handle_tenant_form("TENANT", plain, {"saved": True, "inbound_id": "in-1"}, store)
    # The report is made as from the menu; the filled report only gets its link.
    assert store.reports[-1][1] == {"kind": "UNIT"}
    assert store.drafts_sent == [(draft, USER, "r-1")]
    store.report_answers.append(added | {"urgent": False, "plan_workdays": 1})
    plain["payload"] = {"form": {"kind": "UNIT", "draft": "not-an-id"}, "role": "TENANT"}
    handle_tenant_form("TENANT", plain, {"saved": True, "inbound_id": "in-2"}, store)
    assert len(store.drafts_sent) == 1


def test_pay_with_aba_qr_goes_as_the_qr_picture_with_the_words_as_its_caption() -> None:
    store = FakeStore()
    pay = {
        "bot": "TENANT",
        "chat_id": USER,
        "text_code": "tenant.helper_pay",
        "language": "en",
        "details": {"amount": "$800.00", "invoice": "INV-1"},
    }
    store.due = [pay | {"id": "m1"}, pay | {"id": "m2"}]
    pictures: list[bytes | None] = [b"\x89PNG-qr", None]
    photos: list[tuple[str, dict[str, str], tuple[str, bytes]]] = []
    texts: list[dict[str, Any]] = []

    def post(address: str, body: dict[str, Any]) -> tuple[int, bytes]:
        texts.append(body)
        return 200, b'{"ok": true, "result": {"message_id": 6}}'

    def post_photo(
        address: str, fields: dict[str, str], document: tuple[str, bytes]
    ) -> tuple[int, bytes]:
        photos.append((address, fields, document))
        return 200, b'{"ok": true, "result": {"message_id": 5}}'

    result = run_send(
        store=store,
        api_host="api.telegram.org",
        tokens={"TENANT": "1:x"},
        post_json=post,
        post_document=post_photo,
        qr_picture=lambda: pictures.pop(0),
        log=lambda line: None,
    )
    assert result.sent == 2
    [(address, fields, document)] = photos
    assert address.endswith("/sendPhoto") and document == ("aba-qr.png", b"\x89PNG-qr")
    assert fields["caption"] == (
        "Pay via QR Code on invoice. Enter $800.00 and write INV-1 in the payment note."
    )
    # The QR was removed from Settings meanwhile: the words still go, as text.
    assert texts[0]["text"] == fields["caption"]


def test_the_qr_picture_is_uploaded_once_then_sent_as_telegrams_copy(tmp_path: Path) -> None:
    # Owner 28 Nov 2026: the QR came slowly. After the first upload the message names Telegram's
    # copy; a copy Telegram no longer knows, or a new picture in Settings, is uploaded again.
    store = FakeStore()
    store.due = [
        {
            "id": "m1",
            "bot": "TENANT",
            "chat_id": USER,
            "text_code": "tenant.helper_pay",
            "language": "en",
            "details": {"amount": "$800.00", "invoice": "INV-1"},
        }
    ]
    uploads: list[bytes] = []
    named: list[dict[str, Any]] = []
    answers: list[tuple[int, bytes]] = []

    def post(address: str, body: dict[str, Any]) -> tuple[int, bytes]:
        named.append(body)
        return answers.pop(0)

    def post_photo(
        address: str, fields: dict[str, str], document: tuple[str, bytes]
    ) -> tuple[int, bytes]:
        uploads.append(document[1])
        sizes = [{"file_id": "small-copy"}, {"file_id": "big-copy"}]
        return 200, json.dumps({"ok": True, "result": {"message_id": 5, "photo": sizes}}).encode()

    ids = PhotoIds(tmp_path)

    def send(picture: bytes) -> int:
        return run_send(
            store=store,
            api_host="api.telegram.org",
            tokens={"TENANT": "1:x"},
            post_json=post,
            post_document=post_photo,
            qr_picture=lambda: picture,
            photo_ids=ids,
            log=lambda line: None,
        ).sent

    assert send(b"\x89PNG-qr") == 1 and uploads == [b"\x89PNG-qr"] and named == []
    assert ids.get("TENANT", hashlib.sha256(b"\x89PNG-qr").hexdigest()) == "big-copy"
    answers.append((200, b'{"ok": true, "result": {"message_id": 6}}'))
    assert send(b"\x89PNG-qr") == 1 and len(uploads) == 1
    assert named[-1]["photo"] == "big-copy" and named[-1]["chat_id"] == USER
    assert named[-1]["caption"].startswith("Pay via QR Code on invoice.")
    answers.append((400, b""))
    assert send(b"\x89PNG-qr") == 1 and len(uploads) == 2
    assert send(b"\x89PNG-new") == 1 and uploads[-1] == b"\x89PNG-new"
    assert ids.get("TENANT", hashlib.sha256(b"\x89PNG-new").hexdigest()) == "big-copy"
    assert ids.get("STAFF", hashlib.sha256(b"\x89PNG-new").hexdigest()) is None
    assert [attempt[1] for attempt in store.attempts] == ["SENT"] * 4


def test_both_senders_send_the_tenant_bots_own_qr_else_the_invoice_qr(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    # DL-299 (owner 29 Nov 2026, F1 step 2): Pay with ABA QR sends the picture the database
    # gives for the Tenant bot (its own QR, else the Invoice QR), not the Invoice QR alone.
    monkeypatch.setattr(aba_qr.PostgresAbaStore, "tenant_bot_pay_picture", lambda self: b"bot")
    monkeypatch.setattr(aba_qr.PostgresAbaStore, "invoice_qr_picture", lambda self: b"invoice")
    given: list[dict[str, Any]] = []

    def run(**options: Any) -> SendResult:
        given.append(options)
        return SendResult()

    monkeypatch.setattr(telegram_send_job, "run_send", run)
    (tmp_path / "tenant").write_text(TOKEN)
    bots = SimpleNamespace(
        api_host="api.telegram.org",
        relay_host="relay.example.workers.dev",
        bot_token_files={"TENANT": tmp_path / "tenant"},
    )

    @contextmanager
    def lock(database_url: str, property_id: UUID) -> Iterator[bool]:
        yield True

    # The pull job's quick send (where a tap on Pay with ABA QR is answered).
    telegram_send_job.send_quick(
        store=FakeStore(),
        database_url="postgresql://unused",
        property_id=UUID(int=1),
        actor_id=UUID(int=2),
        bots=bots,
        status_directory=tmp_path,
        lock=lock,
        log=lambda line: None,
    )
    [options] = given
    assert options["qr_picture"]() == b"bot"
    # The send job's own run is wired the same way.
    source = inspect.getsource(telegram_send_job.main)
    assert "qr_picture=qr_store.tenant_bot_pay_picture" in source
    assert "qr_picture=qr_store.invoice_qr_picture" not in source
