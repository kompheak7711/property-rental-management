"""AI Manager step 5: the AI answers the Owner's questions and the app sends them (DL-265).

Owner (AI staff thread, 21 to 22 Nov 2026): the AI is Claude Opus 5.5 through Anthropic's
Claude API, paid with the Max plan's API credit, with a monthly cost limit ($20.00 by default).
The AI only reads the app through the fixed questions (DL-262, DL-289) and never changes anything.

For each Owner's question saved in the last 30 minutes with no reply yet:
1. the AI Manager must be on and the question must come from the Owner's account;
2. the app account the bot jobs run as must hold the Owner-only right `ai_manager.manage`;
3. the month's AI cost must be under the limit, or the Owner gets a LIMIT message;
4. the AI picks questions, the app runs them as that account and gives back only their answers
   (at most 6 rounds), and the AI writes a short answer;
5. the answer is saved with its tokens and cost in micro-dollars (rounded up), and every app
   message not yet sent goes to the Owner's Telegram with the AI Manager bot.
A failure becomes a NOTICE to the Owner ("the AI could not answer now"), never a silent drop.

AI Manager upgrade step 1 (DL-288): the Manager asks too. A Manager's question is answered as
the Manager's app user, so the app's rights decide; the bot job's Owner account is not used. A
question needing a right the Manager does not hold gets only "This is for the Owner only." The
answer is in the Manager's language (picked under the hello message), in the Manager's chat. Each
saved message goes to the chat it is in: the Owner's or the Manager's.
"""

from __future__ import annotations

import json
import math
import uuid
from collections.abc import Callable, Mapping, Sequence
from dataclasses import dataclass, field
from datetime import datetime, timedelta
from pathlib import Path
from typing import Any, Final, Protocol, cast
from uuid import UUID

import anthropic
import psycopg

from property_rental.access_control import AI_MANAGER_CAPABILITY
from property_rental.ai_manager_bot import (
    LANGUAGE_BUTTONS,
    MANAGER_ROLE,
    OWNER_ROLE,
    AiManagerBotStore,
    PostgresAiManagerBotStore,
    manager_account,
    owner_account,
)
from property_rental.ai_manager_cards import (
    FORCE_REPLY,
    card_buttons,
    draft_buttons,
    faq_buttons,
    handover_buttons,
)
from property_rental.ai_manager_tools import (
    TOOL_RIGHTS,
    TOOLS,
    AiManagerToolForbiddenError,
    AiManagerToolInputError,
    AiManagerToolUnavailableError,
    usd,
)

MODEL: Final = "claude-opus-5-5"
MAX_ROUNDS: Final = 6
MAX_TOKENS: Final = 8000
ANSWER_WINDOW: Final = timedelta(minutes=30)
SEND_WINDOW: Final = timedelta(hours=24)
CONTEXT_WINDOW: Final = timedelta(hours=1)
CONTEXT_PAIRS: Final = 3
MAX_BODY: Final = 8000
TELEGRAM_TEXT_MAX: Final = 4000
RIGHT: Final = AI_MANAGER_CAPABILITY
# Server-side fallback when the main model declines (Anthropic's recommended default).
FALLBACK_BETA: Final = "server-side-fallback-2026-07-01"

# USD per million tokens, kept as micro-dollars per million tokens (1 USD = 1,000,000):
# input, output, cache write (5 minutes), cache read. Anthropic list prices, Nov 2026.
PRICES: Final[dict[str, tuple[int, int, int, int]]] = {
    "claude-opus-5-5": (4_000_000, 20_000_000, 5_000_000, 200_000),
    "claude-opus-5": (5_000_000, 25_000_000, 6_250_000, 500_000),
    "claude-opus-4-8": (5_000_000, 25_000_000, 6_250_000, 500_000),
    "claude-sonnet-5-5": (2_000_000, 10_000_000, 2_500_000, 100_000),
    "claude-sonnet-5": (2_000_000, 10_000_000, 2_500_000, 200_000),
}
# A model not in the list is charged at the highest price, so the limit is never passed.
HIGHEST_PRICE: Final = (10_000_000, 50_000_000, 12_500_000, 1_000_000)

SYSTEM: Final = """You are the AI Manager of CHETANA Residence, a serviced apartment building in \
Phnom Penh. You answer the Owner's questions about the business in Telegram.

Rules:
- You can only read the app through the questions (tools) you are given. You never change \
anything, never move money, never approve anything and never contact anyone.
- Every figure in your answer must come from a tool answer in this conversation. Never guess, \
never invent a name, a number or a date. If the tools cannot answer, say so plainly and say \
what the Owner can look at in the app instead.
- Money is in US dollars, as the tools give it (for example $1,250.00).
- Answer in the language of the question: Khmer if the Owner writes in Khmer, else English.
- Keep it short: a few lines or a short list for Telegram. Plain words, short sentences. No \
tables, no Markdown headings. Give the most important point first.
- A tool answer shows at most 50 rows and the full count; say when a list is longer than shown.
- Do not repeat phone numbers, ID numbers or bank details, even if you see them."""

# DL-288: the Manager's chat. The same rules, for the Manager, in the language the Manager picked.
MANAGER_SYSTEM: Final = (
    SYSTEM.replace("You answer the Owner's questions", "You answer the Manager's questions")
    .replace("say what the Owner can look at", "say what the Manager can look at")
    .replace(
        "- Answer in the language of the question: Khmer if the Owner writes in Khmer, "
        "else English.",
        "- Answer in {language}.",
    )
)
LANGUAGE_NAMES: Final = {"km": "Khmer", "en": "English"}
OWNER_ONLY: Final = {
    "en": "This is for the Owner only.",
    "km": "នេះសម្រាប់តែម្ចាស់ប៉ុណ្ណោះ។",
}
# A tool answer the Manager may not read; ask_ai then answers with OWNER_ONLY alone.
OWNER_ONLY_TOOL: Final = "owner_only"


class AiManagerAnswerStore(AiManagerBotStore, Protocol):
    def unanswered(self, since: datetime) -> list[dict[str, Any]]: ...

    def undelivered(self, since: datetime) -> list[dict[str, Any]]: ...

    def record_delivery(
        self, message_id: str, outcome: str, telegram_message_id: int | None, error_code: str | None
    ) -> str: ...

    def skip_in_group(self, message_id: str) -> bool: ...

    def month_cost(self) -> int: ...

    def has_right(self, actor_id: UUID) -> bool: ...

    def recent(self, limit: int) -> list[dict[str, Any]]: ...

    def may_be_manager(self, actor_id: UUID) -> bool: ...

    def rights(self, actor_id: UUID) -> frozenset[str]: ...


class PostgresAiManagerAnswerStore(PostgresAiManagerBotStore):
    """Reads and saves through the functions of migrations 20270823_449 and 20270826_452."""

    def unanswered(self, since: datetime) -> list[dict[str, Any]]:
        found = self._one("SELECT app.ai_manager_unanswered(%s, %s)", (self._property, since))
        return cast(list[dict[str, Any]], found) if isinstance(found, list) else []

    def undelivered(self, since: datetime) -> list[dict[str, Any]]:
        found = self._one("SELECT app.ai_manager_undelivered(%s, %s)", (self._property, since))
        return cast(list[dict[str, Any]], found) if isinstance(found, list) else []

    def record_delivery(
        self, message_id: str, outcome: str, telegram_message_id: int | None, error_code: str | None
    ) -> str:
        return str(
            self._one(
                "SELECT app.record_ai_manager_delivery(%s, %s, %s, %s)",
                (message_id, outcome, telegram_message_id, error_code),
            )
        )

    def skip_in_group(self, message_id: str) -> bool:
        """DL-293: a report to a person in the Reports group is recorded instead of sent."""
        return bool(
            self._one(
                "SELECT app.skip_ai_manager_delivery_in_group(%s, %s)", (self._property, message_id)
            )
        )

    def month_cost(self) -> int:
        return int(self._one("SELECT app.ai_manager_month_cost(%s, NULL)", (self._property,)) or 0)

    def has_right(self, actor_id: UUID) -> bool:
        return bool(
            self._one(
                "SELECT EXISTS (SELECT 1 FROM app.actor_capability_grants(%s) AS held "
                "WHERE held.capability_id = %s AND held.property_id = %s)",
                (actor_id, RIGHT, self._property),
            )
        )

    def recent(self, limit: int) -> list[dict[str, Any]]:
        found = self._one("SELECT app.ai_manager_history(%s, %s, NULL)", (self._property, limit))
        return cast(list[dict[str, Any]], found) if isinstance(found, list) else []

    def may_be_manager(self, actor_id: UUID) -> bool:
        return bool(
            self._one("SELECT app.ai_manager_may_be_manager(%s, %s)", (actor_id, self._property))
        )

    def rights(self, actor_id: UUID) -> frozenset[str]:
        found = self._one(
            "SELECT coalesce(array_agg(DISTINCT held.capability_id), '{}') "
            "FROM app.actor_capability_grants(%s) AS held WHERE held.property_id = %s",
            (actor_id, self._property),
        )
        return frozenset(str(name) for name in found or ())


class Tools(Protocol):
    def run(
        self, actor_id: UUID, property_id: UUID, name: str, arguments: Mapping[str, object]
    ) -> dict[str, object]: ...


class Sender(Protocol):
    """Sends one text to one Telegram chat with the AI Manager bot, with buttons when given:
    (chat, text[, buttons]) -> (status, body)."""

    def __call__(self, chat: int, text: str, /, *buttons: object) -> tuple[int, bytes]: ...


class ManagerTools:
    """The Manager's questions (DL-288): each one runs only when the Manager holds its right."""

    def __init__(self, tools: Tools, rights: frozenset[str]) -> None:
        self._tools = tools
        self._rights = rights

    def run(
        self, actor_id: UUID, property_id: UUID, name: str, arguments: Mapping[str, object]
    ) -> dict[str, object]:
        right = TOOL_RIGHTS.get(name)
        if right is None or right not in self._rights:
            raise AiManagerToolForbiddenError(OWNER_ONLY_TOOL)
        try:
            return self._tools.run(actor_id, property_id, name, arguments)
        except AiManagerToolForbiddenError as error:
            raise AiManagerToolForbiddenError(OWNER_ONLY_TOOL) from error


@dataclass(frozen=True, slots=True)
class Spend:
    input_tokens: int = 0
    output_tokens: int = 0
    cost_micro_usd: int = 0
    model: str | None = None


@dataclass
class AnswerResult:
    answered: int = 0
    limited: int = 0
    notices: int = 0
    sent: int = 0
    failed: int = 0
    in_group: int = 0


def cost_micro_usd(model: str, usage: Any, requested: str = MODEL) -> int:
    """One response's cost in micro-dollars, rounded up. A fallback answer is charged at the
    higher of the two models' prices."""
    price = max(PRICES.get(model, HIGHEST_PRICE), PRICES.get(requested, HIGHEST_PRICE))

    def tokens(name: str) -> int:
        value = getattr(usage, name, 0)
        return value if isinstance(value, int) and value > 0 else 0

    total = (
        tokens("input_tokens") * price[0]
        + tokens("output_tokens") * price[1]
        + tokens("cache_creation_input_tokens") * price[2]
        + tokens("cache_read_input_tokens") * price[3]
    )
    return math.ceil(total / 1_000_000)


def answer_id(question_id: str) -> str:
    """The reply's id comes from the question's, so a reply saved twice is saved once."""
    return str(uuid.uuid5(UUID(question_id), "ai-manager-reply"))


def _tool_definitions() -> list[dict[str, Any]]:
    tools: list[dict[str, Any]] = [
        {
            "name": tool.name,
            "description": tool.description,
            "input_schema": dict(tool.input_schema),
        }
        for tool in TOOLS
    ]
    # The tools and the system words never change, so they are cached together.
    tools[-1]["cache_control"] = {"type": "ephemeral"}
    return tools


def _limit_text(language: str, limit_cents: int) -> str:
    amount = usd(limit_cents) or "$0.00"
    if language == "km":
        return (
            f"កម្រិតថ្លៃ AI ប្រចាំខែ {amount} បានប្រើអស់ហើយ។ ម្ចាស់អាចដំឡើងវាក្នុងកម្មវិធី៖ ការកំណត់ អ្នកគ្រប់គ្រង AI។"
        )
    return (
        f"This month's AI cost limit of {amount} is used up. "
        "The Owner can raise it in the app: Settings, AI Manager."
    )


NOTICES: Final = {
    "busy": (
        "The AI could not answer now. Please ask again in a minute.",
        "AI មិនអាចឆ្លើយបានឥឡូវនេះទេ។ សូមសួរម្ដងទៀតក្នុងមួយនាទី។",
    ),
    "key": (
        "The AI Manager has no working API key. Check the key on the office computer.",
        "អ្នកគ្រប់គ្រង AI មិនមាន API key ដែលដំណើរការទេ។ សូមពិនិត្យ key នៅលើកុំព្យូទ័រការិយាល័យ។",
    ),
    "right": (
        "The app account the bot uses is not the Owner's, so the AI Manager cannot read the app.",
        "គណនីកម្មវិធីដែលបូតប្រើ មិនមែនជារបស់ម្ចាស់ទេ ដូច្នេះអ្នកគ្រប់គ្រង AI មិនអាចអានកម្មវិធីបានទេ។",
    ),
    "refused": (
        "I cannot answer that question.",
        "ខ្ញុំមិនអាចឆ្លើយសំណួរនេះបានទេ។",
    ),
    "manager": (
        "Your app account cannot use the AI Manager now. Please ask the Owner.",
        "គណនីកម្មវិធីរបស់អ្នក មិនអាចប្រើអ្នកគ្រប់គ្រង AI បានឥឡូវនេះទេ។ សូមសួរម្ចាស់។",
    ),
}


def _notice(key: str, language: str) -> str:
    return NOTICES[key][1 if language == "km" else 0]


def _language(text: str) -> str:
    """Khmer when the question has Khmer letters, else English."""
    return "km" if any("ក" <= letter <= "៿" for letter in text) else "en"


def _context(
    store: AiManagerAnswerStore, question_id: str, now: datetime, chat_role: str = OWNER_ROLE
) -> list[dict[str, Any]]:
    """Up to 3 earlier questions with their answers from the last hour, oldest first, so the
    Owner can ask a follow-up ("and last month?"). Only from the same chat: the Manager never
    sees the Owner's questions, nor the Owner the Manager's."""
    try:
        history = store.recent(20)
    except psycopg.Error:
        return []
    answers = {item.get("reply_to"): item for item in history if item.get("kind") == "ANSWER"}
    pairs: list[dict[str, Any]] = []
    for item in history:
        if item.get("kind") != "QUESTION" or item.get("id") == question_id:
            continue
        if (item.get("chat_role") or OWNER_ROLE) != chat_role:
            continue
        reply = answers.get(item.get("id"))
        when = _time(item.get("occurred_at"))
        if reply is None or when is None or now - when > CONTEXT_WINDOW:
            continue
        pairs.append(item | {"answer": reply.get("body")})
        if len(pairs) == CONTEXT_PAIRS:
            break
    messages: list[dict[str, Any]] = []
    for pair in reversed(pairs):
        messages.append({"role": "user", "content": str(pair.get("body"))})
        messages.append({"role": "assistant", "content": str(pair.get("answer"))})
    return messages


@dataclass(frozen=True, slots=True)
class _Asker:
    """Who asked one question and how it is answered (DL-288)."""

    chat_role: str
    actor_id: UUID
    language: str
    tools: Tools
    system: str
    refusal: str | None  # a notice key when this person may not ask now


def _uuid_or_none(value: object) -> UUID | None:
    try:
        return UUID(str(value)) if value else None
    except ValueError:
        return None


def _asker(
    store: AiManagerAnswerStore,
    settings: dict[str, Any],
    question: Mapping[str, Any],
    tools: Tools,
    actor_id: UUID,
) -> _Asker | None:
    """The Owner is answered as the bot jobs' app account, which must hold `ai_manager.manage`.
    The Manager is answered as the Manager's own app user, with only the Manager's rights, in
    the language the Manager picked. None: the AI Manager is off or the account changed since."""
    sender = question.get("telegram_user_id")
    body = str(question.get("body", ""))
    if (question.get("chat_role") or OWNER_ROLE) == MANAGER_ROLE:
        manager = manager_account(settings)
        manager_actor = _uuid_or_none(settings.get("manager_actor_id"))
        if manager is None or sender != manager or manager_actor is None:
            return None
        picked = settings.get("manager_language")
        language = picked if isinstance(picked, str) and picked in LANGUAGE_NAMES else None
        language = language or _language(body)
        if not store.may_be_manager(manager_actor):
            return _Asker(MANAGER_ROLE, manager_actor, language, tools, SYSTEM, "manager")
        return _Asker(
            MANAGER_ROLE,
            manager_actor,
            language,
            ManagerTools(tools, store.rights(manager_actor)),
            MANAGER_SYSTEM.replace("{language}", LANGUAGE_NAMES[language]),
            None,
        )
    owner = owner_account(settings)
    if owner is None or sender != owner:
        return None
    refusal = None if store.has_right(actor_id) else "right"
    return _Asker(OWNER_ROLE, actor_id, _language(body), tools, SYSTEM, refusal)


def _time(value: object) -> datetime | None:
    if not isinstance(value, str):
        return None
    try:
        return datetime.fromisoformat(value)
    except ValueError:
        return None


def _run_tool(
    tools: Tools, actor_id: UUID, property_id: UUID, name: str, arguments: object
) -> tuple[str, bool]:
    """A tool's answer as JSON text, and whether it is an error the AI should read."""
    if not isinstance(arguments, dict):
        return "The input must be an object.", True
    try:
        found = tools.run(actor_id, property_id, name, arguments)
    except AiManagerToolInputError as error:
        return str(error), True
    except AiManagerToolForbiddenError as error:
        if str(error) == OWNER_ONLY_TOOL:
            return "This is for the Owner only. The Manager may not read it.", True
        return "The AI Manager may not read this.", True
    except AiManagerToolUnavailableError:
        return "The app cannot answer this now.", True
    return json.dumps(found, ensure_ascii=False, separators=(",", ":"), default=str), False


@dataclass
class _Conversation:
    text: str = ""
    tools_used: list[str] = field(default_factory=list)
    input_tokens: int = 0
    output_tokens: int = 0
    cost: int = 0
    model: str | None = None
    refused: bool = False
    owner_only: bool = False


def ask_ai(
    *,
    client: Any,
    tools: Tools,
    actor_id: UUID,
    property_id: UUID,
    question: str,
    context: Sequence[dict[str, Any]],
    asked_at: str,
    model: str = MODEL,
    system: str = SYSTEM,
) -> _Conversation:
    """The AI's answer to one question, with the questions it ran and what it cost. Raises the
    SDK's errors; the caller turns them into a notice."""
    messages: list[dict[str, Any]] = [
        *context,
        {"role": "user", "content": f"(Asked {asked_at}, Cambodia time.)\n{question}"},
    ]
    talk = _Conversation()
    definitions = _tool_definitions()
    for _ in range(MAX_ROUNDS):
        response = client.beta.messages.create(
            model=model,
            max_tokens=MAX_TOKENS,
            system=[{"type": "text", "text": system}],
            tools=definitions,
            messages=messages,
            output_config={"effort": "medium"},
            betas=[FALLBACK_BETA],
            fallbacks="default",
        )
        served = str(getattr(response, "model", model) or model)
        talk.model = served
        talk.input_tokens += int(getattr(response.usage, "input_tokens", 0) or 0)
        talk.output_tokens += int(getattr(response.usage, "output_tokens", 0) or 0)
        talk.cost += cost_micro_usd(served, response.usage, model)
        if response.stop_reason == "refusal":
            talk.refused = True
            return talk
        texts = [block.text for block in response.content if block.type == "text"]
        if response.stop_reason == "pause_turn":
            messages.append({"role": "assistant", "content": response.content})
            continue
        calls = [block for block in response.content if block.type == "tool_use"]
        if response.stop_reason != "tool_use" or not calls:
            talk.text = "\n".join(text for text in texts if text.strip()).strip()
            return talk
        messages.append({"role": "assistant", "content": response.content})
        results: list[dict[str, Any]] = []
        for call in calls:
            if call.name not in talk.tools_used and len(talk.tools_used) < 20:
                talk.tools_used.append(call.name)
            content, failed = _run_tool(tools, actor_id, property_id, call.name, call.input)
            if failed and content.startswith(OWNER_ONLY["en"]):
                talk.owner_only = True
            result: dict[str, Any] = {
                "type": "tool_result",
                "tool_use_id": call.id,
                "content": content,
            }
            if failed:
                result["is_error"] = True
            results.append(result)
        messages.append({"role": "user", "content": results})
    # Out of rounds: ask for the answer with what it has, no more tools.
    messages.append(
        {"role": "user", "content": "Answer now with what you have; no more questions."}
    )
    response = client.beta.messages.create(
        model=model,
        max_tokens=MAX_TOKENS,
        system=[{"type": "text", "text": system}],
        tools=definitions,
        tool_choice={"type": "none"},
        messages=messages,
        output_config={"effort": "medium"},
        betas=[FALLBACK_BETA],
        fallbacks="default",
    )
    served = str(getattr(response, "model", model) or model)
    talk.model = served
    talk.input_tokens += int(getattr(response.usage, "input_tokens", 0) or 0)
    talk.output_tokens += int(getattr(response.usage, "output_tokens", 0) or 0)
    talk.cost += cost_micro_usd(served, response.usage, model)
    talk.refused = response.stop_reason == "refusal"
    talk.text = "\n".join(
        block.text for block in response.content if block.type == "text" and block.text.strip()
    ).strip()
    return talk


def answer_questions(
    *,
    store: AiManagerAnswerStore,
    tools: Tools,
    client: Any | None,
    actor_id: UUID,
    property_id: UUID,
    now: datetime,
    asked_at: Callable[[str], str] = lambda iso: iso[:16].replace("T", " "),
    log: Callable[[str], None] = lambda line: print(line, flush=True),
) -> AnswerResult:
    """Answer every Owner's and Manager's question of the last 30 minutes with no reply yet."""
    result = AnswerResult()
    questions = store.unanswered(now - ANSWER_WINDOW)
    if not questions:
        return result
    settings = store.settings()
    limit_cents = int(settings.get("monthly_limit_usd_cents", 0))
    for question in questions:
        asker = _asker(store, settings, question, tools, actor_id)
        if asker is None:
            continue  # turned off or the account changed since: no answer
        question_id = str(question["id"])
        body = str(question.get("body", ""))
        language = asker.language
        reply: dict[str, Any] = {
            "id": answer_id(question_id),
            "reply_to": question_id,
            "telegram_user_id": question.get("telegram_user_id"),
            "chat_role": asker.chat_role,
        }
        if asker.refusal is not None:
            reply |= {"kind": "NOTICE", "body": _notice(asker.refusal, language)}
            result.notices += 1
        elif store.month_cost() >= limit_cents * 10_000:
            reply |= {"kind": "LIMIT", "body": _limit_text(language, limit_cents)}
            result.limited += 1
        elif client is None:
            reply |= {"kind": "NOTICE", "body": _notice("key", language)}
            result.notices += 1
        else:
            try:
                talk = ask_ai(
                    client=client,
                    tools=asker.tools,
                    actor_id=asker.actor_id,
                    property_id=property_id,
                    question=body,
                    context=_context(store, question_id, now, asker.chat_role),
                    asked_at=asked_at(str(question.get("occurred_at", ""))),
                    system=asker.system,
                )
            except (anthropic.AuthenticationError, anthropic.PermissionDeniedError):
                log("ai_manager_answer:failed:key_refused")
                reply |= {"kind": "NOTICE", "body": _notice("key", language)}
                result.notices += 1
            except anthropic.APIError as error:
                log(f"ai_manager_answer:failed:{type(error).__name__}")
                reply |= {"kind": "NOTICE", "body": _notice("busy", language)}
                result.notices += 1
            else:
                spent = {
                    "tools_used": talk.tools_used,
                    "input_tokens": talk.input_tokens,
                    "output_tokens": talk.output_tokens,
                    "cost_micro_usd": talk.cost,
                    "model": talk.model if talk.cost else None,
                }
                if talk.owner_only:
                    # DL-288: a question needing a right the Manager does not hold gets only this.
                    reply |= {"kind": "ANSWER", "body": OWNER_ONLY[language]} | spent
                    result.answered += 1
                elif talk.refused or not talk.text:
                    reply |= {"kind": "NOTICE", "body": _notice("refused", language)} | spent
                    result.notices += 1
                else:
                    reply |= {"kind": "ANSWER", "body": talk.text[:MAX_BODY]} | spent
                    result.answered += 1
        store.record(reply)
    return result


def deliver(
    *,
    store: AiManagerAnswerStore,
    send: Sender,
    now: datetime,
    log: Callable[[str], None] = lambda line: print(line, flush=True),
) -> AnswerResult:
    """Send the app's messages that are not sent yet (5 tries each, 24 hours), each to its own
    chat: the Owner's or the Manager's (DL-288). A suggestion card carries its buttons (DL-289),
    a hand-over to the Manager carries Reply, Send or Change, or opens the reply box, and an FAQ
    suggestion card carries Add to FAQ and No (DL-290). A report to a person who reads it in the
    Reports group is recorded there instead of sent (DL-293); when that cannot be saved, it is
    sent as before."""
    result = AnswerResult()
    waiting = store.undelivered(now - SEND_WINDOW)
    if not waiting:
        return result
    settings = store.settings()
    chats = {OWNER_ROLE: owner_account(settings), MANAGER_ROLE: manager_account(settings)}
    for message in waiting:
        chat = chats.get(str(message.get("chat_role") or OWNER_ROLE))
        if chat is None:
            continue  # off, or no Manager: it waits (24 hours) until there is one again
        if message.get("in_group") is True:
            try:
                if store.skip_in_group(str(message["id"])):
                    result.in_group += 1
                    continue
            except psycopg.Error:
                log("ai_manager_send:in_group_not_saved")
        buttons: tuple[object, ...] = ()
        if message.get("kind") == "HELLO":
            if message.get("telegram_user_id") != chat:
                continue  # a hello to an earlier Manager account is never sent to the new one
            buttons = (LANGUAGE_BUTTONS,)
        if message.get("kind") == "SUGGESTION":
            # DL-289: a suggestion card with Give task, Change and Not now, only to the account
            # it was made for.
            number = message.get("suggestion_number")
            if message.get("telegram_user_id") != chat or not isinstance(number, int):
                continue
            buttons = (card_buttons(number, str(message.get("language") or "en")),)
        if message.get("kind") == "FAQ_SUGGESTION":
            # DL-290: an FAQ suggestion card with Add to FAQ and No, only to the account it was
            # made for.
            number = message.get("faq_number")
            if message.get("telegram_user_id") != chat or not isinstance(number, int):
                continue
            buttons = (faq_buttons(number, str(message.get("language") or "en")),)
        contact = message.get("contact_message_id")
        if contact and message.get("chat_role") == MANAGER_ROLE:
            # DL-290: a hand-over carries Reply, "Write your answer" opens the reply box and
            # the Manager's answer carries Send and Change, only to the account it was made for.
            if message.get("telegram_user_id") != chat:
                continue
            picked = settings.get("manager_language")
            language = picked if picked in ("km", "en") else "km"
            if message.get("kind") == "HANDOVER":
                buttons = (handover_buttons(contact, str(language)),)
            elif message.get("reply_box") is True:
                buttons = (FORCE_REPLY,)
            elif message.get("draft_id"):
                buttons = (draft_buttons(message["draft_id"], contact, str(language)),)
        text = str(message.get("body", ""))
        if len(text) > TELEGRAM_TEXT_MAX:
            text = text[: TELEGRAM_TEXT_MAX - 1].rstrip() + "…"
        try:
            status, answer = send(chat, text, *buttons)
        except Exception:
            status, answer = 0, b""
        telegram_id: int | None = None
        if status == 200:
            try:
                document = json.loads(answer)
                candidate = document["result"]["message_id"] if document.get("ok") else None
                telegram_id = candidate if isinstance(candidate, int) and candidate > 0 else None
            except (ValueError, KeyError, TypeError):
                telegram_id = None
        if telegram_id is not None:
            store.record_delivery(str(message["id"]), "SENT", telegram_id, None)
            result.sent += 1
            continue
        code = "telegram_unreachable" if status == 0 else f"telegram_http_{status}"
        if status == 200:
            code = "telegram_bad_answer"
        store.record_delivery(str(message["id"]), "FAILED", None, code)
        result.failed += 1
        log(f"ai_manager_send:failed:{code}")
    return result


def read_api_key(path: Path | None) -> str | None:
    """The Claude API key from its secret file, or None when it is not set yet."""
    if path is None:
        return None
    try:
        key = path.read_text(encoding="utf-8").strip()
    except (OSError, UnicodeDecodeError):
        return None
    return key if key.startswith("sk-ant-") and 20 <= len(key) <= 300 else None


def claude_client(api_key: str | None) -> Any | None:
    if api_key is None:
        return None
    return anthropic.Anthropic(api_key=api_key, timeout=120.0, max_retries=2)
