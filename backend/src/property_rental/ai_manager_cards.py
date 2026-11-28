"""AI Manager upgrade step 3: the suggestion cards in the AI Manager bot (DL-289).

Owner (AI staff thread, AI Manager upgrade phases 1 to 5 agreed 28 and 29 Nov 2026):
- after each review (07:30 and 18:00) up to 5 suggestion cards follow, most urgent first, each
  with Give task, Change and Not now; an urgent repair nobody has taken comes with a card too;
- Give task: the task goes at once to the employee in the Staff bot. The tapper's card says
  "Task given by you, 07:42"; the other chat's card says "Task given by kompheak, 07:42", with no
  buttons. The first tap wins; a later tap gets "Already decided by kompheak, 07:42";
- Change: "Who?" with up to 6 linked employees who work today, then "Due when?" with Today,
  Tomorrow and Pick a day (the next days, up to 7 days). The card then shows Give task again;
- Not now: the card says "Not now, by you". The same thing is not suggested for 3 days, unless
  it gets more urgent;
- a card nobody taps closes at the end of the next day ("Not decided").

The decisions, the tasks and the rules are in the database (migration 20270920_475); this module
writes the cards' words, reads the taps ("am:give:12") and edits the cards. The Owner's taps
count as the bot jobs' app account (the Owner's), the Manager's as the Manager's own app user;
both need "Give tasks".
"""

from __future__ import annotations

import json
import re
import uuid
from collections.abc import Callable, Mapping, Sequence
from dataclasses import dataclass, field
from datetime import date, datetime, timedelta
from typing import Any, Final, Protocol, cast
from uuid import UUID
from zoneinfo import ZoneInfo

import psycopg

from property_rental.access_control import (
    STAFF_TASKS_GIVE_CAPABILITY,
    TELEGRAM_FAQ_CAPABILITY,
)
from property_rental.ai_manager_bot import MANAGER_ROLE, OWNER_ROLE

ZONE: Final = ZoneInfo("Asia/Phnom_Penh")
NAMESPACE: Final = uuid.UUID("6a0f4d2e-6c55-4f43-9a47-8d1f2b7e0c35")
CARDS_MAX: Final = 5
PEOPLE_MAX: Final = 6
DUE_DAYS: Final = 7
TITLE_MAX: Final = 100
MAX_BODY: Final = 3500
GIVE_RIGHT: Final = STAFF_TASKS_GIVE_CAPABILITY
FAQ_RIGHT: Final = TELEGRAM_FAQ_CAPABILITY
FAQ_CARDS_MAX: Final = 3
_UUID: Final = r"[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}"
CARD_TAP: Final = re.compile(
    rf"^am:(?:(give|chg|no):([0-9]{{1,8}})|(who):([0-9]{{1,8}}):({_UUID})"
    rf"|(due):([0-9]{{1,8}}):({_UUID}):([01p])|(day):([0-9]{{1,8}}):({_UUID}):([0-9]{{8}}))$"
)

WORDS: Final[dict[str, dict[str, str]]] = {
    "en": {
        "suggest": "Suggest: {name} ({job}), due {day}.",
        "suggest_nobody": "Suggest: pick a person with Change, due {day}.",
        "given_you": "Task given by you, {time}: {number} to {name}, due {day}.",
        "given_by": "Task given by {who}, {time}: {number} to {name}, due {day}.",
        "not_now_you": "Not now, by you, {time}.",
        "not_now_by": "Not now, by {who}, {time}.",
        "not_decided": "Not decided.",
        "already": "Already decided by {who}, {time}.",
        "who": "Who? Pick the person:",
        "nobody_free": "Nobody linked to the Staff bot works today. Not now, or try tomorrow.",
        "due_when": "Due when? ({name})",
        "pick_day": "Pick a day ({name}):",
        "not_free": "{name} does not work that day. Pick another person or day.",
        "no_right": "You do not have the Give tasks right in the app, so this card cannot be "
        "decided by you.",
        "give": "Give task",
        "change": "Change",
        "not_now": "Not now",
        "today": "Today",
        "tomorrow": "Tomorrow",
        "pick": "Pick a day",
        "office": "the office",
    },
    "km": {
        "suggest": "ស្នើ៖ {name} ({job}) ថ្ងៃកំណត់ {day}។",
        "suggest_nobody": "ស្នើ៖ ចុច «ប្ដូរ» ដើម្បីជ្រើសអ្នកធ្វើ ថ្ងៃកំណត់ {day}។",
        "given_you": "បានផ្ដល់ការងារដោយអ្នក ម៉ោង {time}៖ {number} ទៅ {name} ថ្ងៃកំណត់ {day}។",
        "given_by": "បានផ្ដល់ការងារដោយ {who} ម៉ោង {time}៖ {number} ទៅ {name} ថ្ងៃកំណត់ {day}។",
        "not_now_you": "មិនមែនឥឡូវ ដោយអ្នក ម៉ោង {time}។",
        "not_now_by": "មិនមែនឥឡូវ ដោយ {who} ម៉ោង {time}។",
        "not_decided": "មិនបានសម្រេច។",
        "already": "បានសម្រេចរួចហើយដោយ {who} ម៉ោង {time}។",
        "who": "អ្នកណា? សូមជ្រើសរើស៖",
        "nobody_free": "គ្មានបុគ្គលិកដែលភ្ជាប់ Staff bot ធ្វើការថ្ងៃនេះទេ។ ចុច «មិនមែនឥឡូវ» ឬសាកថ្ងៃស្អែក។",
        "due_when": "ថ្ងៃកំណត់ពេលណា? ({name})",
        "pick_day": "ជ្រើសថ្ងៃ ({name})៖",
        "not_free": "{name} មិនធ្វើការថ្ងៃនោះទេ។ សូមជ្រើសអ្នកផ្សេង ឬថ្ងៃផ្សេង។",
        "no_right": "អ្នកមិនមានសិទ្ធិ «ផ្ដល់ការងារ» ក្នុងកម្មវិធីទេ ដូច្នេះអ្នកមិនអាចសម្រេចកាតនេះបានទេ។",
        "give": "ផ្ដល់ការងារ",
        "change": "ប្ដូរ",
        "not_now": "មិនមែនឥឡូវ",
        "today": "ថ្ងៃនេះ",
        "tomorrow": "ថ្ងៃស្អែក",
        "pick": "ជ្រើសថ្ងៃ",
        "office": "ការិយាល័យ",
    },
}


class CardStore(Protocol):
    def suggest(self, source: str, items: list[dict[str, Any]], actor_id: UUID) -> dict[str, Any]:
        """Saves the suggestions, leaving out those the rules hold back."""
        ...

    def record_card(
        self,
        message_id: str,
        suggestion_id: str,
        chat_role: str,
        telegram_user_id: int | None,
        language: str,
        body: str,
    ) -> bool: ...

    def card(self, number: int, chat_role: str, actor_id: UUID) -> dict[str, Any]: ...

    def change(
        self, number: int, chat_role: str, employee_id: UUID, due: date, actor_id: UUID
    ) -> dict[str, Any]: ...

    def decide(
        self, number: int, decision: str, chat_role: str, actor_id: UUID
    ) -> dict[str, Any]: ...

    def closing_cards(self, actor_id: UUID) -> list[dict[str, Any]]: ...

    def card_closed(self, message_id: str, outcome: str) -> bool: ...

    def people(self, actor_id: UUID, day: date) -> list[dict[str, Any]]: ...


class PostgresCardStore:
    """The card functions of migration 20270920_475, the Manager's hand-over functions of
    migration 20270922_476 and the FAQ suggestion functions of migration 20270924_477, one short
    transaction each."""

    def __init__(self, database_url: str, property_id: UUID) -> None:
        self._database_url = database_url
        self._property = property_id

    def _one(self, statement: str, values: tuple[object, ...]) -> Any:
        with psycopg.connect(self._database_url, connect_timeout=5) as connection:
            row = connection.execute(statement, values).fetchone()
        return None if row is None else row[0]

    def _dict(self, statement: str, values: tuple[object, ...]) -> dict[str, Any]:
        found = self._one(statement, values)
        return cast(dict[str, Any], found) if isinstance(found, dict) else {}

    def suggest(self, source: str, items: list[dict[str, Any]], actor_id: UUID) -> dict[str, Any]:
        return self._dict(
            "SELECT app.ai_manager_suggest(%s, %s, %s::jsonb, %s)",
            (self._property, source, json.dumps(items, ensure_ascii=False), actor_id),
        )

    def record_card(
        self,
        message_id: str,
        suggestion_id: str,
        chat_role: str,
        telegram_user_id: int | None,
        language: str,
        body: str,
    ) -> bool:
        saved = self._dict(
            "SELECT app.record_ai_manager_card(%s, %s, %s, %s, %s, %s, %s)",
            (
                message_id,
                self._property,
                suggestion_id,
                chat_role,
                telegram_user_id,
                language,
                body,
            ),
        )
        return saved.get("saved") is True

    def card(self, number: int, chat_role: str, actor_id: UUID) -> dict[str, Any]:
        return self._dict(
            "SELECT app.ai_manager_card(%s, %s, %s, %s)",
            (self._property, number, chat_role, actor_id),
        )

    def change(
        self, number: int, chat_role: str, employee_id: UUID, due: date, actor_id: UUID
    ) -> dict[str, Any]:
        return self._dict(
            "SELECT app.ai_manager_change_card(%s, %s, %s, %s, %s, %s)",
            (self._property, number, chat_role, employee_id, due, actor_id),
        )

    def decide(self, number: int, decision: str, chat_role: str, actor_id: UUID) -> dict[str, Any]:
        return self._dict(
            "SELECT app.ai_manager_decide(%s, %s, %s, %s, %s)",
            (self._property, number, decision, chat_role, actor_id),
        )

    def closing_cards(self, actor_id: UUID) -> list[dict[str, Any]]:
        found = self._one("SELECT app.ai_manager_closing_cards(%s, %s)", (self._property, actor_id))
        return [row for row in found if isinstance(row, dict)] if isinstance(found, list) else []

    def card_closed(self, message_id: str, outcome: str) -> bool:
        return self._one("SELECT app.ai_manager_card_closed(%s, %s)", (message_id, outcome)) is True

    def people(self, actor_id: UUID, day: date) -> list[dict[str, Any]]:
        found = self._one(
            "SELECT app.ai_manager_task_candidates(%s, %s, %s::uuid[], %s)",
            (actor_id, self._property, [self._property], day),
        )
        return [row for row in found if isinstance(row, dict)] if isinstance(found, list) else []

    def handover_tap(self, data: str, tap: str, actor_id: UUID) -> dict[str, Any]:
        """DL-290: Reply, Send or Change under a hand-over (migration 20270922_476)."""
        return self._dict(
            "SELECT app.front_desk_manager_tap(%s, %s, %s, %s)",
            (self._property, data, tap, actor_id),
        )

    def handover_reply(self, reply_to: int, text: str, item: str, actor_id: UUID) -> dict[str, Any]:
        """DL-290: the Manager's answer in the reply box."""
        return self._dict(
            "SELECT app.front_desk_manager_reply(%s, %s, %s, %s, %s)",
            (self._property, reply_to, text, item, actor_id),
        )

    def suggest_faq(self, items: list[dict[str, Any]], actor_id: UUID) -> dict[str, Any]:
        """DL-290: saves the FAQ suggestions (migration 20270924_477)."""
        return self._dict(
            "SELECT app.ai_manager_suggest_faq(%s, %s::jsonb, %s)",
            (self._property, json.dumps(items, ensure_ascii=False), actor_id),
        )

    def record_faq_card(
        self,
        message_id: str,
        faq_suggestion_id: str,
        chat_role: str,
        telegram_user_id: int | None,
        language: str,
        body: str,
    ) -> bool:
        saved = self._dict(
            "SELECT app.record_ai_manager_faq_card(%s, %s, %s, %s, %s, %s, %s)",
            (
                message_id,
                self._property,
                faq_suggestion_id,
                chat_role,
                telegram_user_id,
                language,
                body,
            ),
        )
        return saved.get("saved") is True

    def faq_card(self, number: int, chat_role: str, actor_id: UUID) -> dict[str, Any]:
        return self._dict(
            "SELECT app.ai_manager_faq_card(%s, %s, %s, %s)",
            (self._property, number, chat_role, actor_id),
        )

    def faq_decide(
        self, number: int, decision: str, chat_role: str, actor_id: UUID
    ) -> dict[str, Any]:
        return self._dict(
            "SELECT app.ai_manager_faq_decide(%s, %s, %s, %s, %s)",
            (self._property, number, decision, chat_role, actor_id),
        )

    def faq_closing_cards(self, actor_id: UUID) -> list[dict[str, Any]]:
        found = self._one(
            "SELECT app.ai_manager_faq_closing_cards(%s, %s)", (self._property, actor_id)
        )
        return [row for row in found if isinstance(row, dict)] if isinstance(found, list) else []

    def faq_card_closed(self, message_id: str, outcome: str) -> bool:
        return (
            self._one("SELECT app.ai_manager_faq_card_closed(%s, %s)", (message_id, outcome))
            is True
        )


@dataclass(frozen=True, slots=True)
class CardTap:
    """A tap on a card's button in the Owner's or the Manager's chat."""

    action: str  # give, chg, no, who, due, day
    number: int
    chat_role: str
    chat_id: int
    message_id: int
    employee_id: UUID | None = None
    choice: str | None = None  # due: 0 today, 1 tomorrow, p pick a day
    day: date | None = None


def parse_tap(plain: Mapping[str, Any], owner: int | None, manager: int | None) -> CardTap | None:
    """A card tap from the Owner's or the Manager's account, or None."""
    payload = plain.get("payload")
    tap = payload.get("callback_query") if isinstance(payload, dict) else None
    if not isinstance(tap, dict):
        return None
    sender = tap.get("from")
    data = tap.get("data")
    message = tap.get("message")
    if not isinstance(sender, dict) or not isinstance(data, str) or not isinstance(message, dict):
        return None
    account = sender.get("id")
    if owner is not None and account == owner:
        role = OWNER_ROLE
    elif manager is not None and account == manager:
        role = MANAGER_ROLE
    else:
        return None
    chat = message.get("chat")
    chat_id = chat.get("id") if isinstance(chat, dict) else None
    message_id = message.get("message_id")
    if chat_id != account or not isinstance(message_id, int) or isinstance(message_id, bool):
        return None
    found = CARD_TAP.fullmatch(data)
    if found is None:
        return None
    parts = [part for part in found.groups() if part is not None]
    action, number = parts[0], int(parts[1])
    base = {"number": number, "chat_role": role, "chat_id": chat_id, "message_id": message_id}
    if action in ("give", "chg", "no"):
        return CardTap(action=action, **base)
    employee = UUID(parts[2])
    if action == "who":
        return CardTap(action=action, employee_id=employee, **base)
    if action == "due":
        return CardTap(action=action, employee_id=employee, choice=parts[3], **base)
    try:
        day = datetime.strptime(parts[3], "%Y%m%d").date()
    except ValueError:
        return None
    return CardTap(action=action, employee_id=employee, day=day, **base)


def card_id(*parts: object) -> str:
    """The id of a card message comes from its suggestion and chat, so it is saved once."""
    return str(uuid.uuid5(NAMESPACE, "/".join(str(part) for part in parts)))


def day_text(value: object, language: str) -> str:
    """A day as the reader reads it: "Sun 29 Nov" in English, "29/11" in Khmer."""
    try:
        day = value if isinstance(value, date) else date.fromisoformat(str(value)[:10])
    except ValueError:
        return str(value)
    return day.strftime("%a %d %b") if language == "en" else day.strftime("%d/%m")


def _clock(value: object) -> str:
    try:
        moment = datetime.fromisoformat(str(value))
    except ValueError:
        return str(value)
    return moment.astimezone(ZONE).strftime("%H:%M")


def _name(person: Mapping[str, Any] | None, language: str) -> str:
    if not person:
        return "-"
    first = person.get("name_km") if language == "km" else person.get("name_en")
    other = person.get("name_en") if language == "km" else person.get("name_km")
    return str(first or other or person.get("name") or "-")


def _job(person: Mapping[str, Any], language: str) -> str:
    job = person.get("job_km") if language == "km" and person.get("job_km") else person.get("job")
    return str(job or "-")


def card_buttons(number: int, language: str) -> list[list[dict[str, str]]]:
    """Give task, Change and Not now under a card."""
    words = WORDS[language]
    return [
        [{"text": words["give"], "callback_data": f"am:give:{number}"}],
        [
            {"text": words["change"], "callback_data": f"am:chg:{number}"},
            {"text": words["not_now"], "callback_data": f"am:no:{number}"},
        ],
    ]


def card_body(card: Mapping[str, Any], language: str) -> str:
    """The card's words: the AI's sentence, then the person and the due day."""
    words = WORDS[language]
    text = str(card.get("text_km") if language == "km" else card.get("text_en"))
    chosen = card.get("chosen") if isinstance(card.get("chosen"), dict) else {}
    chosen = cast(dict[str, Any], chosen)
    due = day_text(chosen.get("due_on"), language)
    if chosen.get("employee_id"):
        line = words["suggest"].format(
            name=_name(chosen, language), job=_job(chosen, language), day=due
        )
    else:
        line = words["suggest_nobody"].format(day=due)
    return f"{text}\n{line}"[:MAX_BODY]


def status_line(card: Mapping[str, Any], language: str, chat_role: str) -> str:
    """The card's last line once it is decided: who decided and when, from this chat's side."""
    words = WORDS[language]
    decision = card.get("decision")
    if not isinstance(decision, dict) or decision.get("decision") == "NOT_DECIDED":
        return words["not_decided"]
    mine = decision.get("chat_role") == chat_role
    who = str(decision.get("decided_by_name") or words["office"])
    clock = _clock(decision.get("decided_at"))
    if decision.get("decision") == "NOT_NOW":
        if mine:
            return words["not_now_you"].format(time=clock)
        return words["not_now_by"].format(who=who, time=clock)
    task = decision.get("task") if isinstance(decision.get("task"), dict) else {}
    task = cast(dict[str, Any], task)
    values = {
        "who": who,
        "time": clock,
        "number": task.get("number") or "-",
        "name": _name(task, language),
        "day": day_text(task.get("due_on"), language),
    }
    return words["given_you" if mine else "given_by"].format(**values)


def closed_text(body: str, card: Mapping[str, Any], language: str, chat_role: str) -> str:
    return f"{body}\n\n{status_line(card, language, chat_role)}"[:MAX_BODY]


def suggestion_item(
    offer: Any, item: Mapping[str, Any], *, rank: int | None = None
) -> dict[str, Any]:
    """What `app.ai_manager_suggest` saves for one AI suggestion about one needs-attention line."""
    text = cast(Mapping[str, str], offer.text)
    task = cast(Mapping[str, str] | None, offer.task)
    employee = cast(Mapping[str, Any] | None, offer.employee)
    unit = item.get("unit")
    return {
        "key": offer.item,
        "kind": str(item.get("kind") or "OTHER"),
        "area": str(item.get("area") or "OTHER"),
        "rank": int(rank if rank is not None else item.get("rank") or 0),
        "text_en": text["en"],
        "text_km": text["km"],
        "title_en": (task["en"] if task else text["en"])[:TITLE_MAX],
        "title_km": (task["km"] if task else text["km"])[:TITLE_MAX],
        "unit": unit if isinstance(unit, str) and unit else None,
        "employee_id": str(employee["employee_id"]) if employee else None,
        "due_on": offer.due.isoformat() if offer.due else None,
    }


@dataclass(frozen=True, slots=True)
class Reader:
    """Who gets cards in one chat: the account, the app user and the language."""

    chat_role: str
    account: int | None
    actor_id: UUID
    language: str


def make_cards(
    *,
    store: CardStore,
    made: Sequence[Mapping[str, Any]],
    readers: Sequence[tuple[Reader, set[str] | None]],
    log: Callable[[str], None] = lambda line: print(line, flush=True),
) -> list[dict[str, Any]]:
    """The card messages for the saved suggestions, for each reader who may see the line (a set
    of the line keys the reader's rights open; None: every line). The caller saves them after the
    review message, so they arrive after it."""
    cards: list[dict[str, Any]] = []
    for reader, keys in readers:
        shown = 0
        for suggestion in made:
            if shown >= CARDS_MAX:
                break
            if keys is not None and suggestion.get("key") not in keys:
                continue
            try:
                found = store.card(int(suggestion["number"]), reader.chat_role, reader.actor_id)
            except psycopg.Error:
                log("ai_manager_cards:card_not_read")
                continue
            if found.get("found") is not True:
                continue
            cards.append(
                {
                    "id": card_id(found["suggestion_id"], reader.chat_role),
                    "kind": "SUGGESTION",
                    "suggestion_id": str(found["suggestion_id"]),
                    "chat_role": reader.chat_role,
                    "telegram_user_id": reader.account,
                    "language": reader.language,
                    "body": card_body(found, reader.language),
                }
            )
            shown += 1
    return cards


def save_card(store: CardStore, card: Mapping[str, Any]) -> bool:
    return store.record_card(
        str(card["id"]),
        str(card["suggestion_id"]),
        str(card["chat_role"]),
        cast(int | None, card.get("telegram_user_id")),
        str(card["language"]),
        str(card["body"]),
    )


class Editor(Protocol):
    def __call__(
        self, chat: int, message_id: int, text: str, buttons: list[list[dict[str, str]]]
    ) -> int:
        """Edits one sent message (its words and buttons); gives Telegram's HTTP status."""
        ...


@dataclass
class TapResult:
    handled: int = 0
    given: int = 0
    edited: int = 0
    notices: list[dict[str, Any]] = field(default_factory=list)


def _people_buttons(
    number: int, people: Sequence[Mapping[str, Any]], language: str
) -> list[list[dict[str, str]]]:
    rows: list[list[dict[str, str]]] = []
    for person in people[:PEOPLE_MAX]:
        label = f"{_name(person, language)} ({_job(person, language)})"[:60]
        rows.append([{"text": label, "callback_data": f"am:who:{number}:{person['employee_id']}"}])
    return rows


def _due_buttons(number: int, employee: UUID, language: str) -> list[list[dict[str, str]]]:
    words = WORDS[language]
    return [
        [
            {"text": words["today"], "callback_data": f"am:due:{number}:{employee}:0"},
            {"text": words["tomorrow"], "callback_data": f"am:due:{number}:{employee}:1"},
        ],
        [{"text": words["pick"], "callback_data": f"am:due:{number}:{employee}:p"}],
    ]


def _day_buttons(
    number: int, employee: UUID, today: date, language: str
) -> list[list[dict[str, str]]]:
    days = [today + timedelta(days=offset) for offset in range(2, DUE_DAYS + 1)]
    buttons = [
        {
            "text": day_text(day, language),
            "callback_data": f"am:day:{number}:{employee}:{day.strftime('%Y%m%d')}",
        }
        for day in days
    ]
    return [buttons[index : index + 2] for index in range(0, len(buttons), 2)]


def _person_named(people: Sequence[Mapping[str, Any]], employee: UUID, language: str) -> str:
    for person in people:
        if str(person.get("employee_id")) == str(employee):
            return _name(person, language)
    return "-"


def close_card_messages(
    *,
    store: CardStore,
    edit: Editor,
    card: Mapping[str, Any],
    log: Callable[[str], None],
) -> int:
    """Edits each sent card of a decided suggestion to its final words (both chats)."""
    edited = 0
    cards = card.get("cards")
    for sent in cards if isinstance(cards, list) else ():
        if not isinstance(sent, dict) or sent.get("closed") or not sent.get("telegram_message_id"):
            continue
        account = sent.get("telegram_user_id")
        if not isinstance(account, int):
            continue
        language = str(sent.get("language") or "en")
        role = str(sent.get("chat_role"))
        text = closed_text(str(sent.get("body") or ""), card, language, role)
        edited += _finish(store, edit, str(sent["message_id"]), account, sent, text, log)
    return edited


def _finish(
    store: CardStore,
    edit: Editor,
    message_id: str,
    account: int,
    sent: Mapping[str, Any],
    text: str,
    log: Callable[[str], None],
) -> int:
    try:
        status = edit(account, int(sent["telegram_message_id"]), text, [])
    except Exception:
        status = 0
    if status == 200:
        store.card_closed(message_id, "EDITED")
        return 1
    if status == 400:
        # Telegram can no longer edit it (deleted, or already these words): closed as it is.
        store.card_closed(message_id, "NOT_EDITED")
        return 0
    log(f"ai_manager_cards:edit_failed:{status}")
    return 0


def handle_tap(
    *,
    tap: CardTap,
    store: CardStore,
    edit: Editor,
    actor_id: UUID,
    language: str,
    today: date,
    log: Callable[[str], None] = lambda line: print(line, flush=True),
) -> TapResult:
    """One card tap: decide, change or ask, then edit the cards. Raises psycopg errors other than
    a missing right, so the tap is tried again on the next run."""
    result = TapResult(handled=1)
    words = WORDS[language]

    def show(text: str, buttons: list[list[dict[str, str]]]) -> None:
        try:
            status = edit(tap.chat_id, tap.message_id, text[:MAX_BODY], buttons)
        except Exception:
            status = 0
        if status == 200:
            result.edited += 1
        else:
            log(f"ai_manager_cards:edit_failed:{status}")

    def notice(text: str) -> None:
        result.notices.append(
            {
                "kind": "NOTICE",
                "chat_role": tap.chat_role,
                "telegram_user_id": tap.chat_id,
                "body": text,
            }
        )

    try:
        if tap.action in ("give", "no"):
            decided = store.decide(
                tap.number, "GIVEN" if tap.action == "give" else "NOT_NOW", tap.chat_role, actor_id
            )
            outcome = str(decided.get("result"))
            card = cast(dict[str, Any], decided.get("card") or {})
            if outcome == "NO_PERSON":
                return _ask_who(tap, store, card, actor_id, language, today, show, result)
            if outcome == "NOT_FREE":
                chosen = cast(dict[str, Any], card.get("chosen") or {})
                show(
                    card_body(card, language)
                    + "\n\n"
                    + words["not_free"].format(name=_name(chosen, language)),
                    card_buttons(tap.number, language),
                )
                return result
            if outcome == "GIVEN":
                result.given += 1
            if outcome == "ALREADY":
                decision = cast(dict[str, Any], card.get("decision") or {})
                if decision.get("decided_by") != str(actor_id) or (
                    decision.get("chat_role") != tap.chat_role
                ):
                    notice(
                        words["already"].format(
                            who=decision.get("decided_by_name") or words["office"],
                            time=_clock(decision.get("decided_at")),
                        )
                    )
            if card.get("found"):
                result.edited += close_card_messages(store=store, edit=edit, card=card, log=log)
            return result
        if tap.action == "chg":
            card = store.card(tap.number, tap.chat_role, actor_id)
            if card.get("decision"):
                result.edited += close_card_messages(store=store, edit=edit, card=card, log=log)
                return result
            return _ask_who(tap, store, card, actor_id, language, today, show, result)
        assert tap.employee_id is not None
        if tap.action == "who" or (tap.action == "due" and tap.choice == "p"):
            card = store.card(tap.number, tap.chat_role, actor_id)
            if card.get("decision"):
                result.edited += close_card_messages(store=store, edit=edit, card=card, log=log)
                return result
            name = _person_named(store.people(actor_id, today), tap.employee_id, language)
            if tap.action == "who":
                show(
                    card_body(card, language) + "\n\n" + words["due_when"].format(name=name),
                    _due_buttons(tap.number, tap.employee_id, language),
                )
            else:
                show(
                    card_body(card, language) + "\n\n" + words["pick_day"].format(name=name),
                    _day_buttons(tap.number, tap.employee_id, today, language),
                )
            return result
        due = tap.day if tap.action == "day" else today + timedelta(days=int(tap.choice == "1"))
        if due is None or not today <= due <= today + timedelta(days=DUE_DAYS):
            due = today
        changed = store.change(tap.number, tap.chat_role, tap.employee_id, due, actor_id)
        outcome = str(changed.get("result"))
        card = cast(dict[str, Any], changed.get("card") or {})
        if outcome in ("DECIDED", "CLOSED") and card.get("found"):
            if outcome == "CLOSED":
                # The card's time is over: closing it decides "Not decided" first.
                store.closing_cards(actor_id)
                card = store.card(tap.number, tap.chat_role, actor_id)
            result.edited += close_card_messages(store=store, edit=edit, card=card, log=log)
            return result
        if outcome == "NOT_FREE":
            name = _person_named(store.people(actor_id, due), tap.employee_id, language)
            show(
                card_body(card, language) + "\n\n" + words["not_free"].format(name=name),
                card_buttons(tap.number, language),
            )
            return result
        if outcome == "CHANGED":
            show(card_body(card, language), card_buttons(tap.number, language))
        return result
    except psycopg.Error as error:
        if error.sqlstate != "42501":
            raise
        notice(words["no_right"])
        return result


def _ask_who(
    tap: CardTap,
    store: CardStore,
    card: Mapping[str, Any],
    actor_id: UUID,
    language: str,
    today: date,
    show: Callable[[str, list[list[dict[str, str]]]], None],
    result: TapResult,
) -> TapResult:
    words = WORDS[language]
    people = store.people(actor_id, today)
    if not people:
        show(
            card_body(card, language) + "\n\n" + words["nobody_free"],
            card_buttons(tap.number, language),
        )
        return result
    show(
        card_body(card, language) + "\n\n" + words["who"],
        _people_buttons(tap.number, people, language),
    )
    return result


def close_cards(
    *,
    store: CardStore,
    edit: Editor,
    actor_id: UUID,
    log: Callable[[str], None] = lambda line: print(line, flush=True),
) -> int:
    """Closes the cards nobody tapped by the end of the next day, and edits every sent card whose
    suggestion is decided but whose words were not changed yet (each run, 20 at a time)."""
    edited = 0
    for row in store.closing_cards(actor_id):
        account = row.get("telegram_user_id")
        if not isinstance(account, int) or not row.get("telegram_message_id"):
            store.card_closed(str(row["message_id"]), "NOT_EDITED")
            continue
        language = str(row.get("language") or "en")
        role = str(row.get("chat_role") or OWNER_ROLE)
        text = closed_text(str(row.get("body") or ""), row, language, role)
        edited += _finish(store, edit, str(row["message_id"]), account, row, text, log)
    return edited


# DL-290: a hand-over nobody at the Front desk answered in 2 office hours reaches the Manager in
# the AI Manager bot with Reply. Reply asks for the answer in the reply box; the answer comes
# back with Send and Change; Send answers the customer through Contact office, once, as the
# Manager's app user. The rules are in the database (migration 20270922_476).
HANDOVER_TAP: Final = re.compile(rf"^am:fd:(say|send|edit):({_UUID})$")
FORCE_REPLY: Final[dict[str, object]] = {"force_reply": True}
HANDOVER_WORDS: Final[dict[str, dict[str, str]]] = {
    "en": {"reply": "✍️ Reply", "send": "📤 Send", "change": "✏️ Change"},
    "km": {"reply": "✍️ ឆ្លើយ", "send": "📤 ផ្ញើ", "change": "✏️ កែ"},
}
_ITEM: Final = re.compile(r"^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$")


def handover_buttons(contact: object, language: str) -> list[list[dict[str, str]]]:
    """Reply under a hand-over in the Manager's chat."""
    words = HANDOVER_WORDS["en" if language == "en" else "km"]
    return [[{"text": words["reply"], "callback_data": f"am:fd:say:{contact}"}]]


def draft_buttons(draft: object, contact: object, language: str) -> list[list[dict[str, str]]]:
    """Send and Change under the Manager's answer, shown back before it goes."""
    words = HANDOVER_WORDS["en" if language == "en" else "km"]
    return [
        [
            {"text": words["send"], "callback_data": f"am:fd:send:{draft}"},
            {"text": words["change"], "callback_data": f"am:fd:edit:{contact}"},
        ]
    ]


@dataclass(frozen=True, slots=True)
class HandoverItem:
    """A Reply, Send or Change tap under a hand-over, or the Manager's answer in the reply box."""

    item: str  # Telegram's id of the tap, or "m<chat>-<message>" for an answer
    data: str | None = None  # the tap's "am:fd:..."
    reply_to: int | None = None  # the bot's message the answer replies to
    text: str = ""


class HandoverStore(Protocol):
    def handover_tap(self, data: str, tap: str, actor_id: UUID) -> dict[str, Any]: ...

    def handover_reply(
        self, reply_to: int, text: str, item: str, actor_id: UUID
    ) -> dict[str, Any]: ...


def parse_handover(plain: Mapping[str, Any], manager: int | None) -> HandoverItem | None:
    """A hand-over tap, or a reply to one of the bot's messages, from the Manager's account in
    the Manager's own chat; None for anything else."""
    payload = plain.get("payload")
    if manager is None or not isinstance(payload, dict):
        return None
    tap = payload.get("callback_query")
    if isinstance(tap, dict):
        sender = tap.get("from")
        message = tap.get("message")
        data, tap_id = tap.get("data"), tap.get("id")
        chat = message.get("chat") if isinstance(message, dict) else None
        if (
            not isinstance(sender, dict)
            or sender.get("id") != manager
            or not isinstance(chat, dict)
            or chat.get("id") != manager
            or not isinstance(data, str)
            or HANDOVER_TAP.fullmatch(data) is None
            or not isinstance(tap_id, str)
            or _ITEM.fullmatch(tap_id) is None
        ):
            return None
        return HandoverItem(item=tap_id, data=data)
    message = payload.get("message")
    if not isinstance(message, dict):
        return None
    sender, chat = message.get("from"), message.get("chat")
    replied = message.get("reply_to_message")
    number = message.get("message_id")
    if (
        not isinstance(sender, dict)
        or sender.get("id") != manager
        or not isinstance(chat, dict)
        or chat.get("id") != manager
        or not isinstance(replied, dict)
        or not isinstance(replied.get("from"), dict)
        or replied["from"].get("is_bot") is not True
        or not isinstance(number, int)
        or isinstance(number, bool)
    ):
        return None
    reply_to = replied.get("message_id")
    if not isinstance(reply_to, int) or isinstance(reply_to, bool) or reply_to <= 0:
        return None
    words = message.get("text") if isinstance(message.get("text"), str) else message.get("caption")
    return HandoverItem(
        item=f"m{manager}-{number}",
        reply_to=reply_to,
        text=words if isinstance(words, str) else "",
    )


def handle_handover(found: HandoverItem, store: HandoverStore, actor_id: UUID) -> str:
    """Saves the tap or the answer; the database queues what the Manager sees next. Returns the
    database's result (NOT_A_REPLY when the answer was not to a "Write your answer")."""
    if found.data is not None:
        result = store.handover_tap(found.data, found.item, actor_id)
    elif found.reply_to is not None:
        result = store.handover_reply(found.reply_to, found.text, found.item, actor_id)
    else:
        return "NOT_A_REPLY"
    return str(result.get("result") or "NOT_A_REPLY")


# DL-290 (step 5): an FAQ suggestion from an office reply to a general question comes after the
# review as a card with Add to FAQ and No, to the Owner and to a Manager with the FAQ right. The
# first tap wins; Add to FAQ makes an FAQ entry all AI staff use at once (the Manager's too, for
# FAQ suggestions only). A card nobody taps closes at the end of the next day ("Not decided").

FAQ_TAP: Final = re.compile(r"^am:faq:(add|no):([0-9]{1,8})$")
FAQ_WORDS: Final[dict[str, dict[str, str]]] = {
    "en": {
        "title": "FAQ suggestion (from an office reply):",
        "question": "Q: {text}",
        "answer": "A: {text}",
        "other": "Khmer:",
        "shown_BOTH": "For both bots.",
        "shown_TENANT": "For the Tenant bot.",
        "shown_CUSTOMER": "For the Customer bot.",
        "add": "Add to FAQ",
        "no": "No",
        "added_you": "Added to FAQ by you, {time} (FAQ {number}).",
        "added_by": "Added to FAQ by {who}, {time} (FAQ {number}).",
        "no_you": "No, by you, {time}.",
        "no_by": "No, by {who}, {time}.",
        "not_decided": "Not decided.",
        "already": "Already decided by {who}, {time}.",
        "no_right": "You do not have the FAQ right in the app, so this card cannot be decided "
        "by you.",
        "full": "The FAQ has 999 questions. Remove one on the FAQ page first.",
        "office": "the office",
    },
    "km": {
        "title": "សំណើ FAQ (ពីចម្លើយរបស់ការិយាល័យ)៖",
        "question": "សំណួរ៖ {text}",
        "answer": "ចម្លើយ៖ {text}",
        "other": "English:",
        "shown_BOTH": "សម្រាប់ bot ទាំងពីរ។",
        "shown_TENANT": "សម្រាប់ Tenant bot។",
        "shown_CUSTOMER": "សម្រាប់ Customer bot។",
        "add": "បញ្ចូល FAQ",
        "no": "ទេ",
        "added_you": "បានបញ្ចូល FAQ ដោយអ្នក ម៉ោង {time} (FAQ {number})។",
        "added_by": "បានបញ្ចូល FAQ ដោយ {who} ម៉ោង {time} (FAQ {number})។",
        "no_you": "ទេ ដោយអ្នក ម៉ោង {time}។",
        "no_by": "ទេ ដោយ {who} ម៉ោង {time}។",
        "not_decided": "មិនបានសម្រេច។",
        "already": "បានសម្រេចរួចហើយដោយ {who} ម៉ោង {time}។",
        "no_right": "អ្នកមិនមានសិទ្ធិ FAQ ក្នុងកម្មវិធីទេ ដូច្នេះអ្នកមិនអាចសម្រេចកាតនេះបានទេ។",
        "full": "FAQ មាន ៩៩៩ សំណួរហើយ។ សូមលុបមួយនៅទំព័រ FAQ ជាមុនសិន។",
        "office": "ការិយាល័យ",
    },
}


class FaqStore(Protocol):
    def suggest_faq(self, items: list[dict[str, Any]], actor_id: UUID) -> dict[str, Any]:
        """Saves the FAQ suggestions, refusing a text with a Unit number, a name, a phone number
        or an amount."""
        ...

    def record_faq_card(
        self,
        message_id: str,
        faq_suggestion_id: str,
        chat_role: str,
        telegram_user_id: int | None,
        language: str,
        body: str,
    ) -> bool: ...

    def faq_card(self, number: int, chat_role: str, actor_id: UUID) -> dict[str, Any]: ...

    def faq_decide(
        self, number: int, decision: str, chat_role: str, actor_id: UUID
    ) -> dict[str, Any]: ...

    def faq_closing_cards(self, actor_id: UUID) -> list[dict[str, Any]]: ...

    def faq_card_closed(self, message_id: str, outcome: str) -> bool: ...


def faq_buttons(number: int, language: str) -> list[list[dict[str, str]]]:
    """Add to FAQ and No under an FAQ suggestion card."""
    words = FAQ_WORDS["en" if language == "en" else "km"]
    return [
        [
            {"text": words["add"], "callback_data": f"am:faq:add:{number}"},
            {"text": words["no"], "callback_data": f"am:faq:no:{number}"},
        ]
    ]


def faq_card_body(card: Mapping[str, Any], language: str) -> str:
    """The card's words: the question and the answer in the reader's language first, then in the
    other language (an FAQ entry has both), and which bots show it."""
    words = FAQ_WORDS["en" if language == "en" else "km"]
    first, second = ("en", "km") if language == "en" else ("km", "en")
    lines = [
        words["title"],
        words["question"].format(text=card.get(f"question_{first}") or "-"),
        words["answer"].format(text=card.get(f"answer_{first}") or "-"),
        "",
        words["other"],
        words["question"].format(text=card.get(f"question_{second}") or "-"),
        words["answer"].format(text=card.get(f"answer_{second}") or "-"),
        "",
        words.get(f"shown_{card.get('for_bots')}", words["shown_BOTH"]),
    ]
    return "\n".join(lines)[:MAX_BODY]


def faq_status_line(card: Mapping[str, Any], language: str, chat_role: str) -> str:
    """The FAQ card's last line once it is decided: who decided and when, from this chat's side."""
    words = FAQ_WORDS["en" if language == "en" else "km"]
    decision = card.get("decision")
    if not isinstance(decision, dict) or decision.get("decision") == "NOT_DECIDED":
        return words["not_decided"]
    mine = decision.get("chat_role") == chat_role
    who = str(decision.get("decided_by_name") or words["office"])
    clock = _clock(decision.get("decided_at"))
    if decision.get("decision") == "NO":
        return words["no_you" if mine else "no_by"].format(who=who, time=clock)
    return words["added_you" if mine else "added_by"].format(
        who=who, time=clock, number=decision.get("faq_number") or "-"
    )


@dataclass(frozen=True, slots=True)
class FaqTap:
    """Add to FAQ or No tapped on an FAQ suggestion card in the Owner's or the Manager's chat."""

    action: str  # add, no
    number: int
    chat_role: str
    chat_id: int
    message_id: int


def parse_faq_tap(
    plain: Mapping[str, Any], owner: int | None, manager: int | None
) -> FaqTap | None:
    """An FAQ card tap from the Owner's or the Manager's account in their own chat, or None."""
    payload = plain.get("payload")
    tap = payload.get("callback_query") if isinstance(payload, dict) else None
    if not isinstance(tap, dict):
        return None
    sender, data, message = tap.get("from"), tap.get("data"), tap.get("message")
    if not isinstance(sender, dict) or not isinstance(data, str) or not isinstance(message, dict):
        return None
    found = FAQ_TAP.fullmatch(data)
    if found is None:
        return None
    account = sender.get("id")
    if owner is not None and account == owner:
        role = OWNER_ROLE
    elif manager is not None and account == manager:
        role = MANAGER_ROLE
    else:
        return None
    chat = message.get("chat")
    chat_id = chat.get("id") if isinstance(chat, dict) else None
    message_id = message.get("message_id")
    if chat_id != account or not isinstance(message_id, int) or isinstance(message_id, bool):
        return None
    return FaqTap(found.group(1), int(found.group(2)), role, chat_id, message_id)


def faq_item(offer: Any) -> dict[str, Any]:
    """What `app.ai_manager_suggest_faq` saves for one checked FAQ suggestion of the AI."""
    question = cast(Mapping[str, str], offer.question)
    answer = cast(Mapping[str, str], offer.answer)
    return {
        "contact_message_id": str(offer.contact_message_id),
        "for_bots": str(offer.for_bots),
        "question_en": question["en"],
        "question_km": question["km"],
        "answer_en": answer["en"],
        "answer_km": answer["km"],
    }


def make_faq_cards(
    *,
    store: FaqStore,
    made: Sequence[Mapping[str, Any]],
    readers: Sequence[Reader],
    log: Callable[[str], None] = lambda line: print(line, flush=True),
) -> list[dict[str, Any]]:
    """The FAQ suggestion card messages, up to 3 for each reader with the FAQ right."""
    cards: list[dict[str, Any]] = []
    for reader in readers:
        for suggestion in list(made)[:FAQ_CARDS_MAX]:
            try:
                found = store.faq_card(int(suggestion["number"]), reader.chat_role, reader.actor_id)
            except psycopg.Error:
                log("ai_manager_faq:card_not_read")
                continue
            if found.get("found") is not True:
                continue
            cards.append(
                {
                    "id": card_id("faq", found["faq_suggestion_id"], reader.chat_role),
                    "kind": "FAQ_SUGGESTION",
                    "faq_suggestion_id": str(found["faq_suggestion_id"]),
                    "chat_role": reader.chat_role,
                    "telegram_user_id": reader.account,
                    "language": reader.language,
                    "body": faq_card_body(found, reader.language),
                }
            )
    return cards


def save_faq_card(store: FaqStore, card: Mapping[str, Any]) -> bool:
    return store.record_faq_card(
        str(card["id"]),
        str(card["faq_suggestion_id"]),
        str(card["chat_role"]),
        cast(int | None, card.get("telegram_user_id")),
        str(card["language"]),
        str(card["body"]),
    )


def _finish_faq(
    store: FaqStore,
    edit: Editor,
    account: int,
    sent: Mapping[str, Any],
    text: str,
    log: Callable[[str], None],
) -> int:
    try:
        status = edit(account, int(sent["telegram_message_id"]), text[:MAX_BODY], [])
    except Exception:
        status = 0
    if status == 200:
        store.faq_card_closed(str(sent["message_id"]), "EDITED")
        return 1
    if status == 400:
        store.faq_card_closed(str(sent["message_id"]), "NOT_EDITED")
        return 0
    log(f"ai_manager_faq:edit_failed:{status}")
    return 0


def close_faq_card_messages(
    *, store: FaqStore, edit: Editor, card: Mapping[str, Any], log: Callable[[str], None]
) -> int:
    """Edits each sent card of a decided FAQ suggestion to its final words (both chats)."""
    edited = 0
    cards = card.get("cards")
    for sent in cards if isinstance(cards, list) else ():
        if not isinstance(sent, dict) or sent.get("closed") or not sent.get("telegram_message_id"):
            continue
        account = sent.get("telegram_user_id")
        if not isinstance(account, int):
            continue
        language = str(sent.get("language") or "en")
        line = faq_status_line(card, language, str(sent.get("chat_role")))
        text = f"{sent.get('body') or ''}\n\n{line}"
        edited += _finish_faq(store, edit, account, sent, text, log)
    return edited


def handle_faq_tap(
    *,
    tap: FaqTap,
    store: FaqStore,
    edit: Editor,
    actor_id: UUID,
    language: str,
    log: Callable[[str], None] = lambda line: print(line, flush=True),
) -> TapResult:
    """Add to FAQ or No: the first tap wins, then both chats' cards are edited. Raises psycopg
    errors other than a missing right or a full FAQ, so the tap is tried again on the next run."""
    result = TapResult(handled=1)
    words = FAQ_WORDS["en" if language == "en" else "km"]

    def notice(text: str) -> None:
        result.notices.append(
            {
                "kind": "NOTICE",
                "chat_role": tap.chat_role,
                "telegram_user_id": tap.chat_id,
                "body": text,
            }
        )

    try:
        decided = store.faq_decide(
            tap.number, "ADD" if tap.action == "add" else "NO", tap.chat_role, actor_id
        )
    except psycopg.Error as error:
        if error.sqlstate == "42501":
            notice(words["no_right"])
            return result
        if (
            error.sqlstate == "22023"
            and getattr(error.diag, "message_hint", None) == "OUT_OF_RANGE"
        ):
            notice(words["full"])
            return result
        raise
    card = cast(dict[str, Any], decided.get("card") or {})
    if decided.get("result") == "ALREADY":
        decision = cast(dict[str, Any], card.get("decision") or {})
        if decision.get("decided_by") != str(actor_id) or (
            decision.get("chat_role") != tap.chat_role
        ):
            notice(
                words["already"].format(
                    who=decision.get("decided_by_name") or words["office"],
                    time=_clock(decision.get("decided_at")),
                )
            )
    if card.get("found"):
        result.edited += close_faq_card_messages(store=store, edit=edit, card=card, log=log)
    return result


def close_faq_cards(
    *,
    store: FaqStore,
    edit: Editor,
    actor_id: UUID,
    log: Callable[[str], None] = lambda line: print(line, flush=True),
) -> int:
    """Closes the FAQ suggestions nobody tapped by the end of the next day, and edits every sent
    FAQ card whose suggestion is decided but whose words were not changed yet (20 a run)."""
    edited = 0
    for row in store.faq_closing_cards(actor_id):
        account = row.get("telegram_user_id")
        if not isinstance(account, int) or not row.get("telegram_message_id"):
            store.faq_card_closed(str(row["message_id"]), "NOT_EDITED")
            continue
        language = str(row.get("language") or "en")
        line = faq_status_line(row, language, str(row.get("chat_role") or OWNER_ROLE))
        text = f"{row.get('body') or ''}\n\n{line}"
        edited += _finish_faq(store, edit, account, row, text, log)
    return edited
