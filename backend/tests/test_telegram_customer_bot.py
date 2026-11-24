"""The Customer bot conversation (DL-171, bots step 3a): Start, language, Send an inquiry, FAQ
and Contact office."""

from __future__ import annotations

import json
from typing import Any, cast

from property_rental.telegram_customer_bot import CUSTOMER_STEPS, handle_customer_update
from property_rental.telegram_texts import keyboard_markup, render
from test_telegram_jobs import FakeStore

USER = 880
OWN_PHONE = {"user_id": USER, "phone_number": "85512800200"}
TYPES = [
    {"code": "STUDIO", "name_en": "Studio", "name_km": "ស្ទូឌីយោ"},
    {"code": "TWO_BEDROOM", "name_en": "2 bedrooms", "name_km": "បន្ទប់គេង ២"},
]


def say(store: FakeStore, text: str | None = None, **message: Any) -> list[dict[str, Any]]:
    before = len(store.replies)
    body: dict[str, Any] = {
        "from": {"id": USER, "first_name": "Sokha", "last_name": "Chan"},
        "chat": {"id": USER, "type": "private"},
        **message,
    }
    if text is not None:
        body["text"] = text
    plain = {"telegram_user_id": USER, "chat_id": USER, "payload": {"message": body}}
    handle_customer_update("CUSTOMER", plain, {"saved": True, "inbound_id": "in-9"}, store)
    return store.replies[before:]


def codes(replies: list[dict[str, Any]]) -> list[tuple[str, str | None]]:
    return [(reply["text_code"], reply.get("keyboard")) for reply in replies]


def english_store() -> FakeStore:
    store = FakeStore()
    store.languages[USER] = "en"
    store.choices = {"today": "2026-11-05", "unit_types": TYPES, "phone": "+85512800200"}
    return store


def test_start_asks_for_the_language_then_shows_the_three_choices() -> None:
    store = FakeStore()
    assert codes(say(store, "/start")) == [("customer.welcome", "customer.language")]
    assert codes(say(store, "hello")) == [("customer.welcome", "customer.language")]
    answer = say(store, "ភាសាខ្មែរ")
    assert codes(answer) == [("customer.menu", "customer.menu")]
    assert answer[0]["language"] == "km" and answer[0]["bot"] == "CUSTOMER"
    menu = keyboard_markup("customer.menu", "km")
    assert menu is not None
    assert menu["keyboard"] == [
        [{"text": "ផ្ញើការសាកសួរ"}],
        [{"text": "សំណួរញឹកញាប់"}, {"text": "ទាក់ទងការិយាល័យ"}],
    ]
    # The Tenant bot's updates are not this bot's.
    plain = {"telegram_user_id": USER, "chat_id": USER, "payload": {"message": {}}}
    handle_customer_update("TENANT", plain, {"saved": True}, store)
    assert store.steps[USER][0] in CUSTOMER_STEPS


def test_an_inquiry_asks_each_question_then_saves_the_request() -> None:
    store = english_store()
    assert codes(say(store, "Send an inquiry")) == [("customer.ask_how", "customer.how")]
    assert codes(say(store, "Hello")) == [("customer.ask_how", "customer.how")]
    assert codes(say(store, "Email")) == [("customer.ask_phone", "customer.share_phone")]
    # Only the person's own number counts.
    other = {"user_id": 1, "phone_number": "85512000000"}
    assert codes(say(store, contact=other)) == [("customer.phone_again", "customer.share_phone")]
    assert codes(say(store, contact=OWN_PHONE)) == [("customer.ask_email", "tenant.back")]
    assert codes(say(store, "not an email")) == [("customer.email_again", "tenant.back")]
    assert codes(say(store, "sokha@example.com")) == [("customer.ask_name", "tenant.back")]
    types = say(store, "Sokha Chan")
    assert codes(types) == [("customer.ask_type", "customer.types")]
    assert types[0]["details"]["choices"] == ["Studio", "2 bedrooms"]
    assert codes(say(store, "Penthouse")) == [("customer.type_again", "customer.types")]
    days = say(store, "2 bedrooms")
    assert codes(days) == [("customer.ask_day", "customer.days")]
    # Thursday 5 Nov: from Saturday, two days ahead, with no Sunday.
    assert days[0]["details"]["choices"] == [
        "Sat 07/11",
        "Mon 09/11",
        "Tue 10/11",
        "Wed 11/11",
        "Thu 12/11",
        "Fri 13/11",
    ]
    # Tomorrow, a Sunday or more than 30 days ahead are refused.
    for wrong in ("06/11", "08/11", "06/12", "31/02"):
        assert codes(say(store, wrong)) == [("customer.day_again", "customer.days")]
    assert codes(say(store, "Mon 09/11")) == [("customer.ask_part", "customer.part")]
    months = say(store, "Afternoon")
    assert codes(months) == [("customer.ask_move", "customer.months")]
    assert months[0]["details"]["choices"] == ["November 2026", "December 2026", "January 2027"]
    assert codes(say(store, "December 2026")) == [("customer.ask_note", "customer.skip")]
    summary = say(store, "  I would like a high floor.  ")
    assert codes(summary) == [("customer.check", "customer.send")]
    assert summary[0]["details"] == {
        "name": "Sokha Chan",
        "phone": "+85512800200",
        "contact": "Email (sokha@example.com)",
        "type": "2 bedrooms",
        "visit": "Mon 09/11, Afternoon",
        "move": "December 2026",
        "note": "I would like a high floor.",
    }
    text = render("customer.check", "en", summary[0]["details"])
    assert "Viewing: Mon 09/11, Afternoon" in text and "Move-in: December 2026" in text
    # Anything but the button shows the request again.
    assert codes(say(store, "ok")) == [("customer.check", "customer.send")]

    store.inquiry_answers.append({"result": "ADDED", "number": "VR260001", "main_number": None})
    sent = say(store, "Send an inquiry")
    assert codes(sent) == [("customer.request_received", "customer.menu")]
    assert sent[0]["details"] == {"number": "VR260001"}
    assert store.inquiries == [
        (
            "in-9",
            USER,
            USER,
            "en",
            {
                "contact_by": "EMAIL",
                "email": "sokha@example.com",
                "name": "Sokha Chan",
                "unit_type": "TWO_BEDROOM",
                "visit_on": "2026-11-09",
                "visit_part": "AFTERNOON",
                "move_in": "2026-12",
                "note": "I would like a high floor.",
            },
        )
    ]
    assert store.steps[USER] == ("menu", {})


def test_a_known_phone_is_not_asked_again_and_skips_are_allowed() -> None:
    store = english_store()
    store.languages[USER] = "km"
    store.phones.add(USER)
    say(store, "ផ្ញើការសាកសួរ")
    assert codes(say(store, "WhatsApp")) == [("customer.ask_name", "tenant.back")]
    say(store, "សុខា")
    say(store, "ស្ទូឌីយោ")
    assert codes(say(store, "រំលង")) == [("customer.ask_move", "customer.months")]
    assert codes(say(store, "ក្រោយ")) == [("customer.ask_note", "customer.skip")]
    summary = say(store, "រំលង")
    assert summary[0]["details"]["visit"] == "មិនទាន់កំណត់"
    assert summary[0]["details"]["move"] == "ក្រោយ"
    assert summary[0]["details"]["note"] == "-"
    store.inquiry_answers.append(
        {"result": "JOINED", "number": "VR260002", "main_number": "VR260001"}
    )
    joined = say(store, "ផ្ញើការសាកសួរ")
    assert codes(joined) == [("customer.request_joined", "customer.menu")]
    assert joined[0]["details"] == {"number": "VR260002", "main": "VR260001"}
    request = store.inquiries[0][4]
    assert request["contact_by"] == "WHATSAPP" and request["move_in"] == "LATER"
    assert request["visit_on"] is None and request["note"] is None


def test_back_to_menu_leaves_the_inquiry_and_a_lost_phone_asks_again() -> None:
    store = english_store()
    store.phones.add(USER)
    say(store, "Send an inquiry")
    assert codes(say(store, "Back to menu")) == [("customer.menu", "customer.menu")]
    say(store, "Send an inquiry")
    say(store, "Telegram")
    say(store, "Sokha")
    say(store, "Studio")
    say(store, "Skip")
    say(store, "Later")
    say(store, "Skip")
    store.inquiry_answers.append({"result": "NO_PHONE"})
    assert codes(say(store, "Send an inquiry")) == [("customer.ask_phone", "customer.share_phone")]


def test_contact_office_asks_for_the_phone_first_then_takes_one_message() -> None:
    store = english_store()
    assert codes(say(store, "Contact office")) == [
        ("customer.contact_phone", "customer.share_phone")
    ]
    assert codes(say(store, "0128002000")) == [("customer.phone_again", "customer.share_phone")]
    assert codes(say(store, contact=OWN_PHONE)) == [("customer.contact_ask", "tenant.back")]
    assert codes(say(store, photo=[{"file_id": "x"}])) == [
        ("tenant.contact_text_only", "tenant.back")
    ]
    assert codes(say(store, "Does the Studio have a washing machine?")) == [
        ("customer.contact_saved", "customer.menu")
    ]
    assert store.contacts == [
        (
            "CUSTOMER",
            "in-9",
            USER,
            USER,
            "en",
            "Sokha Chan",
            "Does the Studio have a washing machine?",
        )
    ]
    # With the phone known, Contact office asks for the message at once.
    store.phones.add(USER)
    assert codes(say(store, "Contact office")) == [("customer.contact_ask", "tenant.back")]


def test_the_faq_shows_the_customer_questions() -> None:
    store = english_store()
    assert codes(say(store, "FAQ")) == [("tenant.faq_none", "customer.menu")]
    store.faq = [
        {
            "number": 1,
            "question_en": "Where is CHETANA Residence?",
            "answer_en": "Near Camko Roundabout.",
            "question_km": "នៅទីណា?",
            "answer_km": "ក្បែររង្វង់មូលកាំកូ។",
        }
    ]
    listed = say(store, "FAQ")
    assert codes(listed) == [("tenant.faq_list", "customer.faq")]
    assert listed[0]["details"]["choices"] == ["1. Where is CHETANA Residence?"]
    answered = say(store, "1. Where is CHETANA Residence?")
    assert codes(answered) == [("tenant.faq_answer", "customer.faq")]
    assert answered[0]["details"]["answer"] == "Near Camko Roundabout."
    markup = keyboard_markup("customer.days", "en", details={"choices": ["Sat 07/11"]})
    assert markup is not None
    assert markup["keyboard"] == [
        [{"text": "Sat 07/11"}],
        [{"text": "Skip"}],
        [{"text": "Back to menu"}],
    ]


def test_the_visit_messages_from_the_app_have_their_words() -> None:
    details = {
        "day": "Saturday 07/11/2026",
        "time": "09:00",
        "staff": "Dara",
        "address": "Near Camko Roundabout",
    }
    booked = render("customer.visit_booked", "en", details)
    assert "Date: Saturday 07/11/2026 at 09:00" in booked and "Staff: Dara" in booked
    assert "Address: Near Camko Roundabout" in render("customer.visit_moved", "en", details)
    reminder = render(
        "customer.visit_reminder", "km", {"day": "ថ្ងៃសៅរ៍ 07/11/2026", "time": "09:00"}
    )
    assert reminder.startswith("រំលឹក៖") and "09:00" in reminder


def test_a_blocked_account_is_told_to_visit_or_call_the_office() -> None:
    store = english_store()
    store.phones.add(USER)
    store.blocked = True
    say(store, "Contact office")
    assert codes(say(store, "Hello")) == [("customer.blocked", "customer.menu")]
    say(store, "Send an inquiry")
    say(store, "Telegram")
    say(store, "Sokha")
    say(store, "Studio")
    say(store, "Skip")
    say(store, "Later")
    say(store, "Skip")
    store.inquiry_answers.append({"result": "BLOCKED"})
    assert codes(say(store, "Send an inquiry")) == [("customer.blocked", "customer.menu")]
    assert store.steps[USER] == ("menu", {})


def test_each_answer_names_the_message_it_answers_so_the_outbox_keeps_it_once() -> None:
    # DL-202 (B): the database queues the answer to one inbound message once.
    store = FakeStore()
    say(store, "/start")
    assert store.reply_to == ["in-9"]


def test_a_chinese_or_korean_speaker_gets_the_bot_in_their_language_and_the_faq_in_english() -> (
    None
):
    # DL-279 (owner 24 Nov 2026): Khmer, English, Chinese and Korean.
    store = FakeStore()
    welcome = keyboard_markup("customer.language", "km")
    assert welcome is not None
    assert cast(list[Any], welcome["keyboard"])[1] == [{"text": "中文"}, {"text": "한국어"}]
    say(store, "/start")
    answer = say(store, "中文")
    assert codes(answer) == [("customer.menu", "customer.menu")]
    assert answer[0]["language"] == "zh" and store.languages[USER] == "zh"
    assert render("customer.menu", "zh", {}) == "今天有什么可以帮您？"  # noqa: RUF001
    menu = keyboard_markup("customer.menu", "zh")
    assert menu is not None
    assert cast(list[Any], menu["keyboard"])[0] == [{"text": "发送咨询"}]
    # A Chinese button is understood; the FAQ the Owner approved shows its English.
    store.faq = [{"number": 1, "question_en": "Pets?", "question_km": "សត្វ?", "answer_en": "No"}]
    faq = say(store, "常见问题")
    assert faq[0]["text_code"] == "tenant.faq_list"
    assert faq[0]["details"]["choices"] == ["1. Pets?"]
    korean = say(store, "한국어")
    assert korean[0]["language"] == "ko"
    # A text the Customer bot never says in Korean shows English, not Khmer.
    assert render("tenant.hello", "ko", {"unit": "305"}) == render(
        "tenant.hello", "en", {"unit": "305"}
    )


def test_a_card_the_front_desk_ai_filled_goes_from_the_name_to_the_check() -> None:
    # DL-278: the Unit type and the move-in are on the card already.
    store = english_store()
    card = {
        "unit_type": "STUDIO",
        "move_in": "LATER",
        "note": "Short stay 05/12/2026 to 08/12/2026",
        "ai": {"kind": "SHORT_STAY", "check_in": "2026-12-05", "check_out": "2026-12-08"},
    }
    store.phones.add(USER)
    store.steps[USER] = ("ask.how", dict(card))
    assert codes(say(store, "Telegram")) == [("customer.ask_name", "tenant.back")]
    summary = say(store, "Dara")
    assert codes(summary) == [("customer.check", "customer.send")]
    assert summary[0]["details"]["type"] == "Studio"
    assert summary[0]["details"]["note"] == "Short stay 05/12/2026 to 08/12/2026"
    store.inquiry_answers.append({"result": "ADDED", "number": "VR260020", "main_number": None})
    say(store, "Send an inquiry")
    assert store.marked == [("in-9", card["ai"])]


def test_a_unit_types_photos_go_as_one_photo_group_with_the_caption_on_the_first() -> None:
    """Front desk AI step 5 (DL-278): the Owner's photos of a type, read at sending time; a photo
    removed meanwhile is left out, one photo goes alone, none leaves the words as text."""
    from property_rental.telegram_send_job import run_send

    store = FakeStore()
    photos = {
        "bot": "CUSTOMER",
        "chat_id": USER,
        "text_code": "customer.ai_photos",
        "language": "zh",
    }
    store.due = [
        photos | {"id": "m1", "details": {"type": "Studio", "photo_ids": ["a", "gone", "b"]}},
        photos | {"id": "m2", "details": {"type": "Studio", "photo_ids": ["a"]}},
        photos | {"id": "m3", "details": {"type": "Studio", "photo_ids": ["gone"]}},
    ]
    saved = {"a": b"\xff\xd8\xff-a", "b": b"\xff\xd8\xff-b"}
    sent: list[tuple[str, dict[str, str], list[tuple[str, str, str, bytes]]]] = []
    texts: list[dict[str, Any]] = []

    def post(address: str, body: dict[str, Any]) -> tuple[int, bytes]:
        texts.append(body)
        return 200, b'{"ok": true, "result": {"message_id": 9}}'

    def post_files(
        address: str, fields: dict[str, str], files: list[tuple[str, str, str, bytes]]
    ) -> tuple[int, bytes]:
        sent.append((address, fields, files))
        if address.endswith("/sendMediaGroup"):
            return 200, b'{"ok": true, "result": [{"message_id": 7}, {"message_id": 8}]}'
        return 200, b'{"ok": true, "result": {"message_id": 6}}'

    result = run_send(
        store=store,
        api_host="api.telegram.org",
        tokens={"CUSTOMER": "1:x"},
        post_json=post,
        unit_photos=saved.get,
        post_files=post_files,
        log=lambda line: None,
    )
    caption = render("customer.ai_photos", "zh", {"type": "Studio"})
    assert result.sent == 3
    assert [attempt[3] for attempt in store.attempts] == [7, 6, 9]
    (group, fields, files), (single, one_fields, one_file) = sent
    assert group.endswith("/sendMediaGroup")
    assert json.loads(fields["media"]) == [
        {"type": "photo", "media": "attach://photo0", "caption": caption},
        {"type": "photo", "media": "attach://photo1"},
    ]
    assert files == [
        ("photo0", "photo0.jpg", "image/jpeg", saved["a"]),
        ("photo1", "photo1.jpg", "image/jpeg", saved["b"]),
    ]
    assert single.endswith("/sendPhoto") and one_fields["caption"] == caption
    assert one_file == [("photo", "unit-photo.jpg", "image/jpeg", saved["a"])]
    assert texts == [{"chat_id": USER, "text": caption}]
