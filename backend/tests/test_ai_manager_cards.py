"""AI Manager upgrade step 3 (DL-289): the suggestion cards in the AI Manager bot.

Owner (AI staff thread, AI Manager upgrade phases 1 to 5 agreed 28 and 29 Nov 2026): after each
review up to 5 cards follow, each with Give task, Change and Not now. The first tap wins: the
tapper's card says "Task given by you, 07:42", the other chat's card "Task given by kompheak,
07:42", with no buttons. Change asks Who? (up to 6 people who work today) and Due when? (Today,
Tomorrow, Pick a day up to 7 days). Not now holds the line back for 3 days. A card nobody taps
closes at the end of the next day. Tests use fake stores; nothing real is called.
"""

from __future__ import annotations

import json
from datetime import date, datetime, timedelta
from pathlib import Path
from types import SimpleNamespace
from typing import Any
from uuid import UUID

import psycopg
import pytest

from property_rental import ai_manager_answer as answer
from property_rental import ai_manager_cards as cards
from property_rental import ai_manager_report as report
from test_ai_manager_answer import MANAGER as ANSWER_MANAGER
from test_ai_manager_answer import NOW as ANSWER_NOW
from test_ai_manager_answer import OWNER as ANSWER_OWNER
from test_ai_manager_answer import FakeStore as AnswerStore
from test_ai_manager_answer import _with_manager as answer_manager
from test_ai_manager_report import ACTOR, OWNER, PROPERTY, FakeWarnings, cambodia
from test_ai_manager_review import (
    AI_ANSWER,
    DARA,
    MANAGER,
    MANAGER_ACTOR,
    FakeClient,
    FakeSource,
    Store,
    Tools,
    _response,
    _saved,
    _with_manager,
)

TODAY = date(2026, 11, 22)
SUGGESTION = "00000000-0000-4000-8000-0000000000c1"
TASK = "00000000-0000-4000-8000-0000000000e1"
SOK = UUID("00000000-0000-4000-8000-0000000000d3")
DECIDED_AT = "2026-11-22T00:42:00+00:00"  # 07:42 in Cambodia


def _card(**change: Any) -> dict[str, Any]:
    return {
        "found": True,
        "suggestion_id": SUGGESTION,
        "number": 12,
        "text_en": "The U204 air-con is open for 5 days.",
        "text_km": "ម៉ាស៊ីនត្រជាក់ U204 នៅបើក ៥ ថ្ងៃ។",
        "title_en": "Fix the U204 air-con",
        "title_km": "ជួសជុលម៉ាស៊ីនត្រជាក់ U204",
        "today": TODAY.isoformat(),
        "chosen": {
            "employee_id": DARA,
            "name_en": "Dara",
            "name_km": "ដារ៉ា",
            "job": "Technician",
            "job_km": "ជាងបច្ចេកទេស",
            "due_on": "2026-11-23",
            "changed": False,
        },
        "decision": None,
        "cards": [
            {
                "message_id": "card-manager",
                "chat_role": "MANAGER",
                "language": "km",
                "body": "Manager card",
                "telegram_user_id": MANAGER,
                "telegram_message_id": 71,
                "closed": False,
            },
            {
                "message_id": "card-owner",
                "chat_role": "OWNER",
                "language": "en",
                "body": "Owner card",
                "telegram_user_id": OWNER,
                "telegram_message_id": 70,
                "closed": False,
            },
        ],
    } | change


def _given(role: str = "OWNER", by: UUID = ACTOR) -> dict[str, Any]:
    return {
        "decision": "GIVEN",
        "chat_role": role,
        "decided_at": DECIDED_AT,
        "decided_by": str(by),
        "decided_by_name": "kompheak",
        "task": {
            "task_id": TASK,
            "number": "T-0007",
            "employee_id": DARA,
            "name_en": "Dara",
            "name_km": "ដារ៉ា",
            "due_on": "2026-11-23",
        },
    }


PEOPLE = [
    {
        "employee_id": DARA,
        "name": "Dara",
        "job_code": "TECHNICIAN",
        "job": "Technician",
        "job_km": "ជាងបច្ចេកទេស",
        "roles": ["TECHNICIAN"],
    },
    {
        "employee_id": str(SOK),
        "name": "Sok",
        "job_code": "CLEANER",
        "job": "Cleaner",
        "job_km": "អ្នកសម្អាត",
        "roles": ["CLEANER"],
    },
]


class FakeCards:
    def __init__(self) -> None:
        self.cards: dict[tuple[int, str], dict[str, Any]] = {}
        self.decided: dict[str, Any] = {}
        self.changed: dict[str, Any] = {"result": "CHANGED"}
        self.suggested: list[tuple[str, list[dict[str, Any]]]] = []
        self.recorded: list[tuple[str, str, str, int | None, str, str]] = []
        self.closings: list[dict[str, Any]] = []
        self.closed: list[tuple[str, str]] = []
        self.changes: list[tuple[int, str, UUID, date]] = []
        self.decisions: list[tuple[int, str, str, UUID]] = []
        self.people_list: list[dict[str, Any]] = PEOPLE
        self.fail: psycopg.Error | None = None

    def suggest(self, source: str, items: list[dict[str, Any]], actor_id: UUID) -> dict[str, Any]:
        self.suggested.append((source, items))
        return {
            "made": [
                {"suggestion_id": f"s{index}", "number": index + 1, "key": item["key"]}
                for index, item in enumerate(items)
            ],
            "skipped": 0,
        }

    def record_card(
        self,
        message_id: str,
        suggestion_id: str,
        chat_role: str,
        telegram_user_id: int | None,
        language: str,
        body: str,
    ) -> bool:
        self.recorded.append(
            (message_id, suggestion_id, chat_role, telegram_user_id, language, body)
        )
        return True

    def card(self, number: int, chat_role: str, actor_id: UUID) -> dict[str, Any]:
        if self.fail is not None:
            raise self.fail
        found = self.cards.get((number, chat_role))
        if found is None:
            found = _card(number=number, suggestion_id=f"s{number - 1}", chat_role=chat_role)
        return found

    def change(
        self, number: int, chat_role: str, employee_id: UUID, due: date, actor_id: UUID
    ) -> dict[str, Any]:
        self.changes.append((number, chat_role, employee_id, due))
        return self.changed

    def decide(self, number: int, decision: str, chat_role: str, actor_id: UUID) -> dict[str, Any]:
        if self.fail is not None:
            raise self.fail
        self.decisions.append((number, decision, chat_role, actor_id))
        return self.decided

    def closing_cards(self, actor_id: UUID) -> list[dict[str, Any]]:
        return self.closings

    def card_closed(self, message_id: str, outcome: str) -> bool:
        self.closed.append((message_id, outcome))
        return True

    def people(self, actor_id: UUID, day: date) -> list[dict[str, Any]]:
        return self.people_list


class Edits:
    def __init__(self, status: int = 200) -> None:
        self.status = status
        self.done: list[tuple[int, int, str, list[list[dict[str, str]]]]] = []

    def __call__(
        self, chat: int, message_id: int, text: str, buttons: list[list[dict[str, str]]]
    ) -> int:
        self.done.append((chat, message_id, text, buttons))
        return self.status


def _tap(data: str, account: int = OWNER, chat: int | None = None) -> dict[str, Any]:
    return {
        "payload": {
            "callback_query": {
                "id": "tap-1",
                "from": {"id": account},
                "message": {"message_id": 70, "chat": {"id": account if chat is None else chat}},
                "data": data,
            }
        }
    }


def _handle(
    store: FakeCards, data: str, edits: Edits, account: int = OWNER, language: str = "en"
) -> cards.TapResult:
    tap = cards.parse_tap(_tap(data, account), OWNER, MANAGER)
    assert tap is not None
    return cards.handle_tap(
        tap=tap,
        store=store,
        edit=edits,
        actor_id=ACTOR if account == OWNER else MANAGER_ACTOR,
        language=language,
        today=TODAY,
        log=lambda _: None,
    )


def _callbacks(buttons: list[list[dict[str, str]]]) -> list[str]:
    return [button["callback_data"] for row in buttons for button in row]


def test_a_card_tap_comes_only_from_the_owners_or_the_managers_own_chat() -> None:
    owner = cards.parse_tap(_tap("am:give:12"), OWNER, MANAGER)
    assert owner == cards.CardTap("give", 12, "OWNER", OWNER, 70)
    manager = cards.parse_tap(_tap(f"am:who:12:{DARA}", MANAGER), OWNER, MANAGER)
    assert manager is not None and manager.chat_role == "MANAGER"
    assert manager.employee_id == UUID(DARA)
    due = cards.parse_tap(_tap(f"am:due:12:{DARA}:p"), OWNER, MANAGER)
    assert due is not None and due.choice == "p"
    day = cards.parse_tap(_tap(f"am:day:12:{DARA}:20261125"), OWNER, MANAGER)
    assert day is not None and day.day == date(2026, 11, 25)
    for data, account, chat in (
        ("am:give:12", 999, None),  # another account
        ("am:give:12", OWNER, -100),  # in a group, not the Owner's own chat
        ("am:lang:km", OWNER, None),  # the Manager's language buttons are not a card
        ("am:give:", OWNER, None),
        (f"am:day:12:{DARA}:20261340", OWNER, None),
        (f"am:who:12:{DARA.upper()}", OWNER, None),
    ):
        assert cards.parse_tap(_tap(data, account, chat), OWNER, MANAGER) is None
    assert cards.parse_tap({"payload": {"message": {"text": "hi"}}}, OWNER, MANAGER) is None
    assert cards.parse_tap(_tap("am:give:12", MANAGER), OWNER, None) is None


def test_the_card_words_and_who_decided_in_both_languages() -> None:
    card = _card()
    assert cards.card_body(card, "en") == (
        "The U204 air-con is open for 5 days.\nSuggest: Dara (Technician), due Mon 23 Nov."
    )
    assert cards.card_body(card, "km") == (
        "ម៉ាស៊ីនត្រជាក់ U204 នៅបើក ៥ ថ្ងៃ។\nស្នើ៖ ដារ៉ា (ជាងបច្ចេកទេស) ថ្ងៃកំណត់ 23/11។"
    )
    nobody = _card(chosen={"due_on": "2026-11-22", "changed": False})
    assert cards.card_body(nobody, "en").endswith(
        "Suggest: pick a person with Change, due Sun 22 Nov."
    )
    given = _card(decision=_given("OWNER"))
    assert cards.status_line(given, "en", "OWNER") == (
        "Task given by you, 07:42: T-0007 to Dara, due Mon 23 Nov."
    )
    assert cards.status_line(given, "km", "MANAGER") == (
        "បានផ្ដល់ការងារដោយ kompheak ម៉ោង 07:42៖ T-0007 ទៅ ដារ៉ា ថ្ងៃកំណត់ 23/11។"
    )
    not_now = _card(decision=_given("MANAGER") | {"decision": "NOT_NOW", "task": None})
    assert cards.status_line(not_now, "en", "MANAGER") == "Not now, by you, 07:42."
    assert cards.status_line(not_now, "en", "OWNER") == "Not now, by kompheak, 07:42."
    closed = _card(decision={"decision": "NOT_DECIDED", "decided_by": None})
    assert cards.status_line(closed, "en", "OWNER") == "Not decided."
    assert cards.closed_text("Body", closed, "km", "OWNER") == "Body\n\nមិនបានសម្រេច។"
    assert _callbacks(cards.card_buttons(12, "en")) == ["am:give:12", "am:chg:12", "am:no:12"]
    assert cards.card_buttons(12, "km")[0][0]["text"] == "ផ្ដល់ការងារ"
    # A card id comes from its suggestion and chat, so it is saved once.
    assert cards.card_id(SUGGESTION, "OWNER") == cards.card_id(SUGGESTION, "OWNER")
    assert cards.card_id(SUGGESTION, "OWNER") != cards.card_id(SUGGESTION, "MANAGER")


def test_give_task_edits_both_chats_cards_and_a_later_tap_hears_who_decided() -> None:
    store = FakeCards()
    store.decided = {"result": "GIVEN", "card": _card(decision=_given("OWNER"))}
    edits = Edits()
    result = _handle(store, "am:give:12", edits)
    assert store.decisions == [(12, "GIVEN", "OWNER", ACTOR)]
    assert result.given == 1 and result.edited == 2 and result.notices == []
    by_chat = {chat: (message, text, buttons) for chat, message, text, buttons in edits.done}
    assert by_chat[OWNER] == (
        70,
        "Owner card\n\nTask given by you, 07:42: T-0007 to Dara, due Mon 23 Nov.",
        [],
    )
    assert by_chat[MANAGER][1] == (
        "Manager card\n\nបានផ្ដល់ការងារដោយ kompheak ម៉ោង 07:42៖ T-0007 ទៅ ដារ៉ា ថ្ងៃកំណត់ 23/11។"
    )
    assert store.closed == [("card-manager", "EDITED"), ("card-owner", "EDITED")]

    # The Manager taps Not now later: already decided by the Owner.
    store.decided = {
        "result": "ALREADY",
        "card": _card(
            decision=_given("OWNER"),
            cards=[dict(card, closed=True) for card in _card()["cards"]],
        ),
    }
    later = _handle(store, "am:no:12", Edits(), account=MANAGER, language="km")
    assert later.notices == [
        {
            "kind": "NOTICE",
            "chat_role": "MANAGER",
            "telegram_user_id": MANAGER,
            "body": "បានសម្រេចរួចហើយដោយ kompheak ម៉ោង 07:42។",
        }
    ]
    # Telegram cannot edit a card any more: it is closed as it is.
    store.decided = {"result": "NOT_NOW", "card": _card(decision=_given("OWNER"))}
    gone = FakeCards()
    gone.decided = store.decided
    _handle(gone, "am:no:12", Edits(status=400))
    assert gone.closed == [("card-manager", "NOT_EDITED"), ("card-owner", "NOT_EDITED")]


def test_change_asks_who_then_due_when_and_shows_give_task_again() -> None:
    store = FakeCards()
    edits = Edits()
    _handle(store, "am:chg:1", edits)
    [(chat, message, text, buttons)] = edits.done
    assert (chat, message) == (OWNER, 70)
    assert text.endswith("Who? Pick the person:")
    assert [row[0]["text"] for row in buttons] == ["Dara (Technician)", "Sok (Cleaner)"]
    assert _callbacks(buttons) == [f"am:who:1:{DARA}", f"am:who:1:{SOK}"]

    _handle(store, f"am:who:1:{SOK}", edits)
    assert edits.done[-1][2].endswith("Due when? (Sok)")
    assert _callbacks(edits.done[-1][3]) == [
        f"am:due:1:{SOK}:0",
        f"am:due:1:{SOK}:1",
        f"am:due:1:{SOK}:p",
    ]
    _handle(store, f"am:due:1:{SOK}:p", edits)
    days = _callbacks(edits.done[-1][3])
    assert days[0] == f"am:day:1:{SOK}:20261124" and days[-1] == f"am:day:1:{SOK}:20261129"
    assert len(days) == 6  # the day after tomorrow up to 7 days away

    store.changed = {"result": "CHANGED", "card": _card(number=1)}
    _handle(store, f"am:due:1:{SOK}:1", edits)
    assert store.changes[-1] == (1, "OWNER", SOK, TODAY + timedelta(days=1))
    assert _callbacks(edits.done[-1][3]) == ["am:give:1", "am:chg:1", "am:no:1"]
    _handle(store, f"am:day:1:{SOK}:20261201", edits)  # more than 7 days: today instead
    assert store.changes[-1][3] == TODAY
    store.changed = {"result": "NOT_FREE", "card": _card(number=1)}
    _handle(store, f"am:due:1:{SOK}:0", edits)
    assert edits.done[-1][2].endswith("Sok does not work that day. Pick another person or day.")

    # Give task with nobody chosen asks Who?; with nobody working today, it says so.
    store.decided = {"result": "NO_PERSON", "card": _card(number=1)}
    _handle(store, "am:give:1", edits)
    assert edits.done[-1][2].endswith("Who? Pick the person:")
    store.people_list = []
    _handle(store, "am:give:1", edits, language="km")
    assert "គ្មានបុគ្គលិក" in edits.done[-1][2]
    assert _callbacks(edits.done[-1][3]) == ["am:give:1", "am:chg:1", "am:no:1"]
    store.people_list = PEOPLE * 4
    _handle(store, "am:chg:1", edits)
    assert len(edits.done[-1][3]) == cards.PEOPLE_MAX


def test_a_tap_without_the_give_tasks_right_gets_a_notice_and_other_errors_try_again() -> None:
    store = FakeCards()
    store.fail = psycopg.errors.InsufficientPrivilege("this account may not do this")
    result = _handle(store, "am:give:12", Edits(), account=MANAGER)
    assert [notice["body"] for notice in result.notices] == [cards.WORDS["en"]["no_right"]]
    store.fail = psycopg.OperationalError("down")
    with pytest.raises(psycopg.OperationalError):
        _handle(store, "am:give:12", Edits())


def test_up_to_five_cards_per_chat_and_the_managers_only_for_lines_it_may_see() -> None:
    store = FakeCards()
    made = [{"suggestion_id": f"s{n}", "number": n + 1, "key": f"repair:R{n}"} for n in range(7)]
    owner = cards.Reader("OWNER", OWNER, ACTOR, "en")
    manager = cards.Reader("MANAGER", MANAGER, MANAGER_ACTOR, "km")
    found = cards.make_cards(
        store=store,
        made=made,
        readers=[(owner, None), (manager, {"repair:R1", "repair:R6"})],
        log=lambda _: None,
    )
    assert [(card["chat_role"], card["suggestion_id"]) for card in found] == [
        ("OWNER", "s0"),
        ("OWNER", "s1"),
        ("OWNER", "s2"),
        ("OWNER", "s3"),
        ("OWNER", "s4"),
        ("MANAGER", "s1"),
        ("MANAGER", "s6"),
    ]
    assert found[-1]["body"].startswith("ម៉ាស៊ីនត្រជាក់ U204")
    assert found[-1]["telegram_user_id"] == MANAGER and found[-1]["language"] == "km"
    assert cards.save_card(store, found[0]) is True
    assert store.recorded[0][1:5] == ("s0", "OWNER", OWNER, "en")


def test_cards_nobody_tapped_close_and_unsent_ones_are_just_marked() -> None:
    store = FakeCards()
    store.closings = [
        _card(decision={"decision": "NOT_DECIDED"})
        | {
            "chat_role": "OWNER",
            "message_id": "card-owner",
            "telegram_message_id": 70,
            "telegram_user_id": OWNER,
            "language": "en",
            "body": "Owner card",
        },
        _card(decision={"decision": "NOT_DECIDED"})
        | {
            "chat_role": "MANAGER",
            "message_id": "card-lost",
            "telegram_message_id": None,
            "telegram_user_id": MANAGER,
            "language": "km",
            "body": "Manager card",
        },
    ]
    edits = Edits()
    assert cards.close_cards(store=store, edit=edits, actor_id=ACTOR, log=lambda _: None) == 1
    assert edits.done == [(OWNER, 70, "Owner card\n\nNot decided.", [])]
    assert store.closed == [("card-owner", "EDITED"), ("card-lost", "NOT_EDITED")]
    # A failed edit (Telegram down) is tried again on the next run.
    again = FakeCards()
    again.closings = store.closings[:1]
    cards.close_cards(store=again, edit=Edits(status=0), actor_id=ACTOR, log=lambda _: None)
    assert again.closed == []


def test_a_suggestion_card_is_sent_with_its_buttons_only_to_its_own_chat() -> None:
    store = AnswerStore()
    answer_manager(store)
    store.waiting = [
        {
            "id": "c1",
            "kind": "SUGGESTION",
            "body": "Fix the air-con",
            "chat_role": "OWNER",
            "telegram_user_id": ANSWER_OWNER,
            "suggestion_number": 12,
            "language": "en",
        },
        {
            "id": "c2",
            "kind": "SUGGESTION",
            "body": "ជួសជុល",
            "chat_role": "MANAGER",
            "telegram_user_id": ANSWER_MANAGER,
            "suggestion_number": 12,
            "language": "km",
        },
        {
            "id": "c3",
            "kind": "SUGGESTION",
            "body": "To an old Manager account",
            "chat_role": "MANAGER",
            "telegram_user_id": 1234,
            "suggestion_number": 13,
            "language": "km",
        },
        {
            "id": "n1",
            "kind": "TASK_NOTE",
            "body": "T-0007 Dara cannot do: Fix the air-con. Note: No part",
            "chat_role": "OWNER",
        },
    ]
    sent: list[tuple[int, str, tuple[object, ...]]] = []

    def send(chat: int, text: str, /, *buttons: object) -> tuple[int, bytes]:
        sent.append((chat, text, buttons))
        return 200, json.dumps({"ok": True, "result": {"message_id": len(sent)}}).encode()

    result = answer.deliver(store=store, send=send, now=ANSWER_NOW, log=lambda _: None)
    assert result.sent == 3
    assert sent == [
        (ANSWER_OWNER, "Fix the air-con", (cards.card_buttons(12, "en"),)),
        (ANSWER_MANAGER, "ជួសជុល", (cards.card_buttons(12, "km"),)),
        (ANSWER_OWNER, "T-0007 Dara cannot do: Fix the air-con. Note: No part", ()),
    ]


def _report(
    store: Store,
    found: FakeCards,
    folder: Path,
    *,
    client: Any = None,
    now: datetime | None = None,
    warnings: FakeWarnings | None = None,
) -> report.ReportResult:
    return report.run_reports(
        store=store,  # type: ignore[arg-type]
        tools=Tools(),
        warnings=warnings or FakeWarnings(),
        actor_id=ACTOR,
        property_id=PROPERTY,
        now=now or cambodia(7, 30),
        status_directory=folder,
        log=lambda _: None,
        reviews=FakeSource(),
        client=client,
        cards=found,
    )


def _may_give(store: Store) -> None:
    store.held[ACTOR] |= {cards.GIVE_RIGHT}
    store.held[MANAGER_ACTOR] |= {cards.GIVE_RIGHT}


def test_the_review_cards_follow_the_review_in_each_chat(tmp_path: Path) -> None:
    store = Store()
    _with_manager(store, None)
    _may_give(store)
    found = FakeCards()
    result = _report(store, found, tmp_path, client=FakeClient([_response(AI_ANSWER)]))
    assert result.morning_report
    [(source, items)] = found.suggested
    assert source == "REVIEW"
    assert [item["key"] for item in items] == ["repair:UP-0123", "expense:ER-0007", "cleaning:t1"]
    first = items[0]
    assert first["employee_id"] == DARA and first["due_on"] == "2026-11-23"
    assert first["title_en"] == "Fix the U204 air-con." and first["unit"] == "U204"
    # The Owner gets all 3 cards; the Manager only those its rights open (no expense request).
    assert [(row[2], row[1]) for row in found.recorded] == [
        ("OWNER", "s0"),
        ("OWNER", "s1"),
        ("OWNER", "s2"),
        ("MANAGER", "s0"),
        ("MANAGER", "s2"),
    ]
    [owner] = _saved(store, "MORNING_REPORT")
    assert "Suggestions: 3 cards follow, with Give task, Change and Not now." in owner["body"]
    assert "1. Fix the U204 air-con." not in owner["body"]
    [manager] = _saved(store, "MORNING_REPORT", "MANAGER")
    assert "ការណែនាំ: មាន 2 កាតខាងក្រោម" in manager["body"]
    # Without the Give tasks right there are no cards: the suggestions stay in the review.
    plain = Store()
    _with_manager(plain, None)
    none = FakeCards()
    _report(plain, none, tmp_path / "plain", client=FakeClient([_response(AI_ANSWER)]))
    assert none.recorded == []
    [body] = [message["body"] for message in _saved(plain, "MORNING_REPORT")]
    assert "1. Fix the U204 air-con." in body


def test_an_urgent_repair_nobody_took_comes_with_a_give_task_card(tmp_path: Path) -> None:
    problem = {
        "id": "p1",
        "report_number": "UP-0200",
        "kind": "UNIT",
        "unit_number": "U204",
        "place": None,
        "problem_type": "Water leak",
        "created_at": cambodia(10, 0),
    }
    item = report.not_taken_item(problem, PEOPLE)
    assert item["key"] == "repair:UP-0200" and item["rank"] == 0
    assert item["employee_id"] == DARA and item["unit"] == "U204" and item["due_on"] is None
    assert item["title_en"] == "Unit U204: Water leak (urgent repair UP-0200)"
    assert report.not_taken_item(problem, PEOPLE[1:])["employee_id"] is None

    store = Store()
    _with_manager(store)
    _may_give(store)
    warnings = FakeWarnings()
    warnings.not_taken = [problem]
    found = FakeCards()
    _report(store, found, tmp_path, now=cambodia(11, 1), warnings=warnings)
    [(source, [saved])] = found.suggested
    assert source == "WARNING" and saved["key"] == "repair:UP-0200"
    assert [(row[2], row[3], row[4]) for row in found.recorded] == [
        ("OWNER", OWNER, "en"),
        ("MANAGER", MANAGER, "km"),
    ]
    # The next run makes no new card for the same warning.
    _report(store, found, tmp_path, now=cambodia(11, 3), warnings=warnings)
    assert len(found.suggested) == 1


class Answers:
    def __init__(self, values: dict[str, Any]) -> None:
        self.values = values
        self.saved: dict[str, dict[str, Any]] = {}

    def settings(self) -> dict[str, Any]:
        return dict(self.values)

    def record(self, message: dict[str, Any]) -> dict[str, Any]:
        self.saved.setdefault(message["id"], message)
        return message


def test_the_pull_job_decides_a_card_as_the_owner_or_as_the_managers_app_user(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    from property_rental import telegram_pull_job

    token = tmp_path / "manager-bot.token"
    token.write_text("123456:" + "A" * 35, encoding="utf-8")
    bots = SimpleNamespace(
        bot_token_files={"MANAGER": token}, ai_manager_api_key_file=None, api_host="api.test"
    )
    answerer = telegram_pull_job.ManagerAnswerer(
        bots, "postgresql://unused", PROPERTY, ACTOR, tmp_path
    )
    found = FakeCards()
    found.decided = {
        "result": "ALREADY",
        "card": _card(
            decision=_given("OWNER"), cards=[dict(c, closed=True) for c in _card()["cards"]]
        ),
    }
    answers = Answers({"manager_actor_id": str(MANAGER_ACTOR), "manager_language": None})
    posted: list[tuple[str, dict[str, object]]] = []

    def post(method: str, body: dict[str, object]) -> tuple[int, bytes]:
        posted.append((method, body))
        return 200, b'{"ok": true, "result": true}'

    monkeypatch.setattr(answerer, "_cards", found)
    monkeypatch.setattr(answerer, "_answers", answers)
    monkeypatch.setattr(answerer, "_post", post)
    monkeypatch.setattr(
        telegram_pull_job,
        "utc_now",
        lambda: cambodia(8, 0),  # Sun 22 Nov in Cambodia
    )
    assert answerer.tap({"payload": {"message": {"text": "hi"}}}, OWNER, MANAGER) is False
    assert answerer.tap(_tap("am:no:12", MANAGER), OWNER, MANAGER) is True
    assert found.decisions == [(12, "NOT_NOW", "MANAGER", MANAGER_ACTOR)]
    [notice] = answers.saved.values()
    assert notice["telegram_user_id"] == MANAGER
    assert notice["body"] == "បានសម្រេចរួចហើយដោយ kompheak ម៉ោង 07:42។"  # Khmer: no language yet
    # The same tap again (the item was not confirmed) saves the notice once.
    answerer.tap(_tap("am:no:12", MANAGER), OWNER, MANAGER)
    assert len(answers.saved) == 1
    # The Owner decides as the bot jobs' app account, in English.
    found.decided = {"result": "GIVEN", "card": _card(decision=_given("OWNER"))}
    assert answerer.tap(_tap("am:give:12"), OWNER, MANAGER) is True
    assert found.decisions[-1] == (12, "GIVEN", "OWNER", ACTOR)
    edits = [body for method, body in posted if method == "editMessageText"]
    assert {body["chat_id"] for body in edits} == {OWNER, MANAGER}
    assert all(body["reply_markup"] == {"inline_keyboard": []} for body in edits)
    # With no Manager set, the Manager's tap is dropped.
    answers.values = {}
    before = len(found.decisions)
    assert answerer.tap(_tap("am:give:12", MANAGER), OWNER, MANAGER) is True
    assert len(found.decisions) == before


# --- DL-290: the Front desk hand-over in the Manager's chat --------------------------------

CONTACT = "00000000-0000-4000-8000-0000000000f1"
DRAFT = "00000000-0000-4000-8000-0000000000f2"


def _reply(
    text: object = "Yes, parking is free.",
    account: int = MANAGER,
    chat: int | None = None,
    to_bot: bool = True,
    reply_to: object = 81,
    number: object = 82,
    caption: object = None,
) -> dict[str, Any]:
    message: dict[str, Any] = {
        "message_id": number,
        "from": {"id": account},
        "chat": {"id": account if chat is None else chat},
        "reply_to_message": {"message_id": reply_to, "from": {"id": 5, "is_bot": to_bot}},
    }
    if text is not None:
        message["text"] = text
    if caption is not None:
        message["caption"] = caption
    return {"payload": {"message": message}}


class FakeHandovers:
    def __init__(self, reply: str = "SAVED") -> None:
        self.taps: list[tuple[str, str, UUID]] = []
        self.replies: list[tuple[int, str, str, UUID]] = []
        self.reply = reply
        self.refuse = False

    def handover_tap(self, data: str, tap: str, actor_id: UUID) -> dict[str, Any]:
        if self.refuse:
            raise psycopg.errors.InsufficientPrivilege("not the Manager")
        self.taps.append((data, tap, actor_id))
        return {"result": "ASKED"}

    def handover_reply(self, reply_to: int, text: str, item: str, actor_id: UUID) -> dict[str, Any]:
        if self.refuse:
            raise psycopg.errors.InsufficientPrivilege("not the Manager")
        self.replies.append((reply_to, text, item, actor_id))
        return {"result": self.reply}


def test_a_hand_over_tap_or_answer_comes_only_from_the_managers_own_chat() -> None:
    """Reply, Send and Change taps and the answer in the reply box are taken only
    from the Manager's account in the Manager's own chat."""
    for verb in ("say", "send", "edit"):
        found = cards.parse_handover(_tap(f"am:fd:{verb}:{CONTACT}", MANAGER), MANAGER)
        assert found == cards.HandoverItem(item="tap-1", data=f"am:fd:{verb}:{CONTACT}")
    # Not the Manager, not the Manager's chat, no Manager, or not a hand-over tap.
    assert cards.parse_handover(_tap(f"am:fd:say:{CONTACT}", OWNER), MANAGER) is None
    assert cards.parse_handover(_tap(f"am:fd:say:{CONTACT}", MANAGER, chat=-100), MANAGER) is None
    assert cards.parse_handover(_tap(f"am:fd:say:{CONTACT}", MANAGER), None) is None
    assert cards.parse_handover(_tap("am:fd:pay:" + CONTACT, MANAGER), MANAGER) is None
    assert cards.parse_handover(_tap("am:fd:say:not-a-uuid", MANAGER), MANAGER) is None
    assert cards.parse_handover(_tap("am:give:12", MANAGER), MANAGER) is None
    odd = _tap(f"am:fd:say:{CONTACT}", MANAGER)
    odd["payload"]["callback_query"]["id"] = "bad id!"
    assert cards.parse_handover(odd, MANAGER) is None
    # An answer: a reply to one of the bot's messages; the item id comes from chat and message.
    assert cards.parse_handover(_reply(), MANAGER) == cards.HandoverItem(
        item=f"m{MANAGER}-82", reply_to=81, text="Yes, parking is free."
    )
    photo = cards.parse_handover(_reply(text=None, caption="See the photo"), MANAGER)
    assert photo is not None and photo.text == "See the photo"
    sticker = cards.parse_handover(_reply(text=None), MANAGER)
    assert sticker is not None and sticker.text == ""
    assert cards.parse_handover(_reply(account=OWNER), MANAGER) is None
    assert cards.parse_handover(_reply(chat=-100), MANAGER) is None
    assert cards.parse_handover(_reply(to_bot=False), MANAGER) is None
    assert cards.parse_handover(_reply(reply_to=0), MANAGER) is None
    assert cards.parse_handover(_reply(reply_to=True), MANAGER) is None
    assert cards.parse_handover(_reply(number="82"), MANAGER) is None
    plain = {"payload": {"message": {"message_id": 3, "from": {"id": MANAGER}, "text": "hi"}}}
    assert cards.parse_handover(plain, MANAGER) is None
    assert cards.parse_handover({"payload": "x"}, MANAGER) is None


def test_a_hand_over_tap_and_answer_go_to_the_database_as_the_manager() -> None:
    store = FakeHandovers()
    tap = cards.HandoverItem(item="tap-1", data=f"am:fd:say:{CONTACT}")
    assert cards.handle_handover(tap, store, MANAGER_ACTOR) == "ASKED"
    assert store.taps == [(f"am:fd:say:{CONTACT}", "tap-1", MANAGER_ACTOR)]
    said = cards.HandoverItem(item="m1-82", reply_to=81, text="Yes")
    assert cards.handle_handover(said, store, MANAGER_ACTOR) == "SAVED"
    assert store.replies == [(81, "Yes", "m1-82", MANAGER_ACTOR)]
    store.reply = ""
    assert cards.handle_handover(said, store, MANAGER_ACTOR) == "NOT_A_REPLY"
    assert cards.handle_handover(cards.HandoverItem(item="x"), store, MANAGER_ACTOR) == (
        "NOT_A_REPLY"
    )


def test_hand_over_messages_carry_reply_the_reply_box_or_send_and_change() -> None:
    """In the Manager's chat a hand-over carries Reply, "Write your answer" opens
    the reply box, and the Manager's answer comes back with Send and Change, in the Manager's
    language; none goes to an earlier Manager account."""
    assert cards.handover_buttons(CONTACT, "en") == [
        [{"text": "✍️ Reply", "callback_data": f"am:fd:say:{CONTACT}"}]
    ]
    assert cards.draft_buttons(DRAFT, CONTACT, "km") == [
        [
            {"text": "📤 ផ្ញើ", "callback_data": f"am:fd:send:{DRAFT}"},
            {"text": "✏️ កែ", "callback_data": f"am:fd:edit:{CONTACT}"},
        ]
    ]
    assert all(
        len(button["callback_data"].encode()) <= 64
        for row in cards.draft_buttons(DRAFT, CONTACT, "en")
        for button in row
    )
    store = AnswerStore()
    answer_manager(store)
    common = {"chat_role": "MANAGER", "telegram_user_id": ANSWER_MANAGER}
    store.waiting = [
        {
            "id": "h1",
            "kind": "HANDOVER",
            "body": "Walk-in Guest asks",
            "contact_message_id": CONTACT,
        }
        | common,
        {"id": "h2", "kind": "NOTICE", "body": "✍️ Write", "contact_message_id": CONTACT}
        | common
        | {"reply_box": True},
        {"id": "h3", "kind": "NOTICE", "body": "Yes, free.", "contact_message_id": CONTACT}
        | common
        | {"draft_id": DRAFT},
        {"id": "h4", "kind": "NOTICE", "body": "Sent ✅", "contact_message_id": CONTACT} | common,
        {"id": "h5", "kind": "HANDOVER", "body": "Old account", "contact_message_id": CONTACT}
        | common
        | {"telegram_user_id": 1234},
    ]
    sent: list[tuple[int, str, tuple[object, ...]]] = []

    def send(chat: int, text: str, /, *buttons: object) -> tuple[int, bytes]:
        sent.append((chat, text, buttons))
        return 200, json.dumps({"ok": True, "result": {"message_id": len(sent)}}).encode()

    result = answer.deliver(store=store, send=send, now=ANSWER_NOW, log=lambda _: None)
    assert result.sent == 4
    language = store.settings().get("manager_language")
    words = "en" if language == "en" else "km"
    assert sent == [
        (ANSWER_MANAGER, "Walk-in Guest asks", (cards.handover_buttons(CONTACT, words),)),
        (ANSWER_MANAGER, "✍️ Write", (cards.FORCE_REPLY,)),
        (ANSWER_MANAGER, "Yes, free.", (cards.draft_buttons(DRAFT, CONTACT, words),)),
        (ANSWER_MANAGER, "Sent ✅", ()),
    ]


def test_the_pull_job_takes_hand_over_taps_and_only_answers_to_write_your_answer(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    from property_rental import telegram_pull_job

    token = tmp_path / "manager-bot.token"
    token.write_text("123456:" + "A" * 35, encoding="utf-8")
    bots = SimpleNamespace(
        bot_token_files={"MANAGER": token}, ai_manager_api_key_file=None, api_host="api.test"
    )
    answerer = telegram_pull_job.ManagerAnswerer(
        bots, "postgresql://unused", PROPERTY, ACTOR, tmp_path
    )
    store = FakeHandovers(reply="NOT_A_REPLY")
    answers = Answers({"manager_actor_id": str(MANAGER_ACTOR)})
    posted: list[tuple[str, dict[str, object]]] = []

    def post(method: str, body: dict[str, object]) -> tuple[int, bytes]:
        posted.append((method, body))
        return 200, b'{"ok": true, "result": {"message_id": 1}}'

    monkeypatch.setattr(answerer, "_cards", store)
    monkeypatch.setattr(answerer, "_answers", answers)
    monkeypatch.setattr(answerer, "_post", post)
    assert answerer.tap(_tap(f"am:fd:say:{CONTACT}", MANAGER), OWNER, MANAGER) is True
    assert store.taps == [(f"am:fd:say:{CONTACT}", "tap-1", MANAGER_ACTOR)]
    # An answer that is not to a "Write your answer" is a question to the AI Manager.
    assert answerer.tap(_reply(), OWNER, MANAGER) is False
    store.reply = "SAVED"
    assert answerer.tap(_reply(), OWNER, MANAGER) is True
    # Not the Manager's account any more: the tap is dropped, the answer goes to the AI Manager.
    store.refuse = True
    assert answerer.tap(_tap(f"am:fd:send:{DRAFT}", MANAGER), OWNER, MANAGER) is True
    assert answerer.tap(_reply(), OWNER, MANAGER) is False
    # No Manager set.
    answers.values = {}
    store.refuse = False
    assert answerer.tap(_tap(f"am:fd:edit:{CONTACT}", MANAGER), OWNER, MANAGER) is True
    assert answerer.tap(_reply(), OWNER, MANAGER) is False
    assert len(store.taps) == 1
    # The reply box goes as Telegram's own markup; Reply goes as an inline keyboard.
    answerer.send(MANAGER, "✍️ Write", cards.FORCE_REPLY)
    answerer.send(MANAGER, "Asks", cards.handover_buttons(CONTACT, "en"))
    assert posted[-2] == (
        "sendMessage",
        {"chat_id": MANAGER, "text": "✍️ Write", "reply_markup": {"force_reply": True}},
    )
    assert posted[-1][1]["reply_markup"] == {
        "inline_keyboard": cards.handover_buttons(CONTACT, "en")
    }
