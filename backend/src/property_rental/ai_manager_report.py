"""AI Manager step 6: the morning report and the warnings, made by the app without AI (DL-266).

Owner (AI staff thread, 21 Nov 2026): every day at the report time (07:30 by default) the Owner
gets a short report in the AI Manager bot, even when nothing is new, and in the day a warning for
a big payment ($500.00 or more by default) or an urgent problem. Between the quiet hours (22:00
to 06:00 by default) only urgent problems are sent; the rest waits until the quiet hours end.
The report and the warnings never use the AI, so they still come when the AI cost limit is used
up, and they cost nothing.

The pull job calls this on every run (every 10 seconds):
1. the morning report is made once a day, from the report time until 4 hours after it (so a
   report missed while the app was closed still comes that morning, never in the afternoon);
2. the warnings are looked for at most once a minute: payments of today and yesterday of the
   big-payment amount or more, urgent problems opened in the last 24 hours, and the month's AI
   cost passing 80% of the limit (once a month); from Tenant helper step 6 (DL-274) also the
   Tenant helper's month cost passing 80% of its own limit and reaching it (once a month each);
   from Accountant AI step 5 (DL-283) also the month note of a month just closed (outside the
   quiet hours); from Accountant AI step 6 (DL-281) also the Accountant AI's month cost passing
   80% of its own limit and reaching it (once a month each);
3. each one is saved in the AI Manager history with an id made from what it is about (the day,
   the payment, the problem, the month), so it is saved and sent once; step 5 sends it.

AI Manager upgrade step 2 (DL-289): the morning report carries the review of yesterday's team
work (`ai_manager_review`), an 18:00 day review is made (the day review time in Settings), both go
to the Manager too in the Manager's language and rights, and an urgent repair nobody has taken
after the warning time (1 hour by default) is warned about to the Owner and the Manager, after
the quiet hours.

AI Manager upgrade step 3 (DL-289): the review's suggestions are saved (`app.ai_manager_suggest`)
and become Give task cards that follow the review, for each reader with the "Give tasks" right
and only about lines the reader may see; the review then says how many cards follow. The urgent
repair warning comes with a Give task card too (a Technician who works today, due today).
"""

from __future__ import annotations

import json
import uuid
from collections.abc import Callable, Mapping
from dataclasses import dataclass
from datetime import date, datetime, time, timedelta
from pathlib import Path
from typing import Any, Final, Protocol, cast
from uuid import UUID
from zoneinfo import ZoneInfo

import anthropic
import psycopg
from psycopg.rows import dict_row

from property_rental import report_feed
from property_rental.accountant_ai_month_note import telegram_message
from property_rental.ai_manager_answer import MAX_BODY, AiManagerAnswerStore, ManagerTools
from property_rental.ai_manager_bot import MANAGER_ROLE, OWNER_ROLE, manager_account, owner_account
from property_rental.ai_manager_cards import (
    FAQ_RIGHT,
    GIVE_RIGHT,
    TITLE_MAX,
    CardStore,
    FaqStore,
    Reader,
    faq_item,
    make_cards,
    make_faq_cards,
    save_card,
    save_faq_card,
    suggestion_item,
)
from property_rental.ai_manager_review import (
    DAY,
    MORNING,
    REPLY_WINDOW,
    WORDS,
    AiReview,
    ReviewSource,
    ask_ai,
    for_reader,
    review_lines,
)
from property_rental.ai_manager_tools import (
    AREA_RIGHTS,
    AiManagerToolForbiddenError,
    AiManagerToolInputError,
    AiManagerToolUnavailableError,
    usd,
    visible_facts,
)

ZONE: Final = ZoneInfo("Asia/Phnom_Penh")
REPORT_WINDOW: Final = timedelta(hours=4)
WARNING_EVERY: Final = timedelta(minutes=1)
PROBLEM_WINDOW: Final = timedelta(hours=24)
COST_WARNING_PERCENT: Final = 80
LIST_MAX: Final = 5
REPORT_FILE: Final = "ai-manager-report.json"
KNOWN_KEEP: Final = 300
NAMESPACE: Final = UUID("7f6f8a52-30c4-4c55-9f0e-5c1f4a8e2266")


class Tools(Protocol):
    def run(
        self, actor_id: UUID, property_id: UUID, name: str, arguments: Mapping[str, object]
    ) -> dict[str, object]: ...


class WarningSource(Protocol):
    def big_payments(
        self, actor_id: UUID, property_id: UUID, since: date, min_cents: int
    ) -> list[dict[str, Any]]: ...

    def urgent_problems(
        self, actor_id: UUID, property_id: UUID, since: datetime
    ) -> list[dict[str, Any]]: ...

    def urgent_not_taken(
        self, actor_id: UUID, property_id: UUID, made_before: datetime, since: datetime
    ) -> list[dict[str, Any]]: ...

    def tenant_helper_cost(self, property_id: UUID) -> tuple[dict[str, Any], int]: ...

    def front_desk_cost(self, property_id: UUID) -> tuple[dict[str, Any], int]: ...

    def accountant_ai_cost(self, property_id: UUID) -> tuple[dict[str, Any], int]: ...

    def books_check(self, property_id: UUID, day: date) -> dict[str, Any] | None: ...

    def month_notes(self, property_id: UUID, now: datetime) -> list[dict[str, Any]]: ...


@dataclass(frozen=True, slots=True)
class PostgresWarningSource:
    """Reads payments through the payment register (it checks the account's rights) and the
    open urgent problems, in one read-only transaction each."""

    database_url: str

    def _rows(self, statement: str, values: tuple[object, ...]) -> list[dict[str, Any]]:
        with psycopg.connect(self.database_url, connect_timeout=3) as connection:
            connection.execute("SET TRANSACTION READ ONLY")
            connection.execute("SET LOCAL statement_timeout='15000ms'")
            with connection.cursor(row_factory=dict_row) as cursor:
                return list(cursor.execute(statement, values).fetchall())

    def big_payments(
        self, actor_id: UUID, property_id: UUID, since: date, min_cents: int
    ) -> list[dict[str, Any]]:
        return self._rows(
            "SELECT row.payment_id, row.receipt_number, row.payment_date, row.customer_name, "
            "row.method_name, row.amount_usd_cents, unit.unit_number "
            "FROM app.report_payment_register(%s, %s, %s::uuid[]) AS row "
            "LEFT JOIN app.units AS unit ON unit.id = row.unit_id "
            "WHERE row.status = 'RECEIVED' AND row.payment_date >= %s "
            "AND row.amount_usd_cents >= %s ORDER BY row.payment_date, row.receipt_number",
            (actor_id, property_id, [property_id], since, min_cents),
        )

    def urgent_problems(
        self, actor_id: UUID, property_id: UUID, since: datetime
    ) -> list[dict[str, Any]]:
        return self._rows(
            "SELECT report.id, report.report_number, report.kind, unit.unit_number, "
            "place.name_en AS place, kind.name_en AS problem_type, report.created_at "
            "FROM app.problem_reports AS report "
            "LEFT JOIN app.units AS unit ON unit.id = report.unit_id "
            "LEFT JOIN app.problem_places AS place ON place.id = report.problem_place_id "
            "LEFT JOIN app.problem_types AS kind ON kind.id = report.problem_type_id "
            "WHERE report.property_id = %s AND (report.urgent OR report.always_urgent) "
            "AND report.status NOT IN ('DONE', 'CLOSED', 'NOT_ACCEPTED', 'JOINED') "
            "AND report.created_at >= %s ORDER BY report.created_at, report.report_number",
            (property_id, since),
        )

    def urgent_not_taken(
        self, actor_id: UUID, property_id: UUID, made_before: datetime, since: datetime
    ) -> list[dict[str, Any]]:
        """Urgent problems still received with nobody on them (no technician, no visit day),
        made between `since` and `made_before` (DL-289)."""
        return self._rows(
            "SELECT report.id, report.report_number, report.kind, unit.unit_number, "
            "place.name_en AS place, kind.name_en AS problem_type, report.created_at "
            "FROM app.problem_reports AS report "
            "LEFT JOIN app.units AS unit ON unit.id = report.unit_id "
            "LEFT JOIN app.problem_places AS place ON place.id = report.problem_place_id "
            "LEFT JOIN app.problem_types AS kind ON kind.id = report.problem_type_id "
            "WHERE report.property_id = %s AND (report.urgent OR report.always_urgent) "
            "AND report.status = 'RECEIVED' AND report.technician IS NULL "
            "AND report.visit_on IS NULL AND report.created_at <= %s "
            "AND report.created_at >= %s ORDER BY report.created_at, report.report_number",
            (property_id, made_before, since),
        )

    def tenant_helper_cost(self, property_id: UUID) -> tuple[dict[str, Any], int]:
        """The Tenant helper settings and its cost this month, in micro-dollars (DL-274)."""
        [row] = self._rows(
            "SELECT app.tenant_helper_settings(%s) AS settings, "
            "app.tenant_helper_month_cost(%s, NULL) AS cost",
            (property_id, property_id),
        )
        return dict(row["settings"] or {}), int(row["cost"] or 0)

    def front_desk_cost(self, property_id: UUID) -> tuple[dict[str, Any], int]:
        """The Front desk AI settings and its cost this month, in micro-dollars (DL-280)."""
        [row] = self._rows(
            "SELECT app.front_desk_ai_settings(%s) AS settings, "
            "app.front_desk_ai_month_cost(%s, NULL) AS cost",
            (property_id, property_id),
        )
        return dict(row["settings"] or {}), int(row["cost"] or 0)

    def accountant_ai_cost(self, property_id: UUID) -> tuple[dict[str, Any], int]:
        """The Accountant AI settings and its cost this month, in micro-dollars (DL-281)."""
        [row] = self._rows(
            "SELECT app.accountant_ai_settings(%s) AS settings, "
            "app.accountant_ai_month_cost(%s, NULL) AS cost",
            (property_id, property_id),
        )
        return dict(row["settings"] or {}), int(row["cost"] or 0)

    def books_check(self, property_id: UUID, day: date) -> dict[str, Any] | None:
        """The counts of the day's Books check night run (DL-282), or None before it ran."""
        [row] = self._rows(
            "SELECT app.accountant_ai_books_count(%s, %s) AS found", (property_id, day)
        )
        found = row["found"]
        return dict(found) if isinstance(found, dict) else None

    def month_notes(self, property_id: UUID, now: datetime) -> list[dict[str, Any]]:
        """The Accountant AI's month notes shown in the last 7 days (DL-283)."""
        [row] = self._rows(
            "SELECT app.accountant_ai_month_notes_to_send(%s, %s) AS notes", (property_id, now)
        )
        notes = row["notes"]
        return [dict(note) for note in notes if isinstance(note, dict)] if notes else []


def books_check_line(found: Mapping[str, Any] | None, language: str = "en") -> str | None:
    """The morning report's Books check line (DL-282): only when there is something to fix. In
    Khmer too for the Reports group (DL-293)."""
    if not found:
        return None
    fix = int(found.get("fix") or 0)
    things = fix + int(found.get("check") or 0)
    if things <= 0:
        return None
    if language == "km":
        line = f"Books check: {things} ចំណុចត្រូវកែ"
        if fix:
            line += f" ({fix} មុនបិទខែ)"
        return line + "\nបើកក្នុងកម្មវិធី: Administration > Ledger > Books check"
    line = f"Books check: {things} {'thing' if things == 1 else 'things'} to fix"
    if fix:
        line += f" ({fix} before month close)"
    return line + "\nOpen in the app: Administration > Ledger > Books check"


# DL-293: the AI staff cost warnings in Khmer too, for a Reports group in Khmer.
COST_WORDS: Final[dict[str, dict[str, str]]] = {
    "en": {
        "front_desk_80": "The Front desk AI has used {percent}% of this month's limit of "
        "{limit}. The Owner can raise it in the app: Settings, Front desk AI.",
        "front_desk_100": "The Front desk AI has used this month's limit of {limit}. Until the "
        "next month, new customers get the menu buttons only. The Owner can raise it in the "
        "app: Settings, Front desk AI.",
        "helper_80": "The Tenant helper has used {percent}% of this month's limit of {limit}. "
        "The Owner can raise it in the app: Settings, Tenant helper.",
        "helper_100": "The Tenant helper has used this month's limit of {limit}. Until the next "
        "month, tenants get the menu buttons only. The Owner can raise it in the app: "
        "Settings, Tenant helper.",
        "accountant_80": "The Accountant AI has used {percent}% of this month's limit of "
        "{limit}. The Owner can raise it in the app: Settings, Accountant AI.",
        "accountant_100": "The Accountant AI has used this month's limit of {limit}. Until the "
        "next month, Read the bill is off, the night Books check runs the simple checks only "
        "and no month note is written. The Owner can raise it in the app: Settings, "
        "Accountant AI.",
        "manager_80": "The AI has used {percent}% of this month's limit of {limit}. The "
        "morning report and warnings still come after the limit; only answers stop. The Owner "
        "can raise it in the app: Settings, AI Manager.",
    },
    "km": {
        "front_desk_80": "Front desk AI បានប្រើ {percent}% នៃដែនកំណត់ខែនេះ {limit}។ "
        "ម្ចាស់អាចដំឡើងវាក្នុងកម្មវិធី: Settings, Front desk AI។",
        "front_desk_100": "Front desk AI បានប្រើអស់ដែនកំណត់ខែនេះ {limit}។ រហូតដល់ខែក្រោយ "
        "អតិថិជនថ្មីទទួលបានតែប៊ូតុងម៉ឺនុយប៉ុណ្ណោះ។ ម្ចាស់អាចដំឡើងវាក្នុងកម្មវិធី: Settings, "
        "Front desk AI។",
        "helper_80": "Tenant helper បានប្រើ {percent}% នៃដែនកំណត់ខែនេះ {limit}។ "
        "ម្ចាស់អាចដំឡើងវាក្នុងកម្មវិធី: Settings, Tenant helper។",
        "helper_100": "Tenant helper បានប្រើអស់ដែនកំណត់ខែនេះ {limit}។ រហូតដល់ខែក្រោយ "
        "អ្នកជួលទទួលបានតែប៊ូតុងម៉ឺនុយប៉ុណ្ណោះ។ ម្ចាស់អាចដំឡើងវាក្នុងកម្មវិធី: Settings, "
        "Tenant helper។",
        "accountant_80": "Accountant AI បានប្រើ {percent}% នៃដែនកំណត់ខែនេះ {limit}។ "
        "ម្ចាស់អាចដំឡើងវាក្នុងកម្មវិធី: Settings, Accountant AI។",
        "accountant_100": "Accountant AI បានប្រើអស់ដែនកំណត់ខែនេះ {limit}។ រហូតដល់ខែក្រោយ "
        "Read the bill បិទ, Books check ពេលយប់ធ្វើតែការពិនិត្យសាមញ្ញ "
        "ហើយមិនសរសេរកំណត់ចំណាំខែទេ។ ម្ចាស់អាចដំឡើងវាក្នុងកម្មវិធី: Settings, Accountant AI។",
        "manager_80": "AI បានប្រើ {percent}% នៃដែនកំណត់ខែនេះ {limit}។ "
        "របាយការណ៍ពេលព្រឹក និងការព្រមាននៅតែមកបន្ទាប់ពីដល់ដែនកំណត់ មានតែចម្លើយទេដែលឈប់។ "
        "ម្ចាស់អាចដំឡើងវាក្នុងកម្មវិធី: Settings, AI Manager។",
    },
}


def _cost(language: str, key: str, limit: int) -> str:
    words = COST_WORDS["km" if language == "km" else "en"][key]
    return words.format(percent=COST_WARNING_PERCENT, limit=usd(limit))


def front_desk_warnings(
    settings: Mapping[str, Any],
    cost_micro: int,
    property_id: UUID,
    month: str,
    language: str = "en",
) -> list[tuple[str, str]]:
    """The Front desk AI cost warnings (owner, 24 Nov 2026): at 80% of its monthly limit, then
    when the limit is used up and new customers get the menu buttons only. Once a month each."""
    limit = int(settings.get("monthly_limit_usd_cents") or 0)
    if not settings.get("enabled") or limit <= 0:
        return []
    found: list[tuple[str, str]] = []
    if cost_micro * 100 >= limit * 10_000 * COST_WARNING_PERCENT:
        found.append(
            (
                message_id(property_id, "front-desk-cost-80", month),
                _cost(language, "front_desk_80", limit),
            )
        )
    if cost_micro >= limit * 10_000:
        found.append(
            (
                message_id(property_id, "front-desk-cost-100", month),
                _cost(language, "front_desk_100", limit),
            )
        )
    return found


def tenant_helper_warnings(
    settings: Mapping[str, Any],
    cost_micro: int,
    property_id: UUID,
    month: str,
    language: str = "en",
) -> list[tuple[str, str]]:
    """The Tenant helper cost warnings (DL-274): at 80% of its monthly limit, then when the
    limit is used up and tenants get the menu buttons only. Once a month each."""
    limit = int(settings.get("monthly_limit_usd_cents") or 0)
    if not settings.get("enabled") or limit <= 0:
        return []
    found: list[tuple[str, str]] = []
    if cost_micro * 100 >= limit * 10_000 * COST_WARNING_PERCENT:
        found.append(
            (message_id(property_id, "helper-cost-80", month), _cost(language, "helper_80", limit))
        )
    if cost_micro >= limit * 10_000:
        found.append(
            (
                message_id(property_id, "helper-cost-100", month),
                _cost(language, "helper_100", limit),
            )
        )
    return found


def accountant_ai_warnings(
    settings: Mapping[str, Any],
    cost_micro: int,
    property_id: UUID,
    month: str,
    language: str = "en",
) -> list[tuple[str, str]]:
    """The Accountant AI cost warnings (owner, 24 Nov 2026, DL-281 step 6): at 80% of its monthly
    limit, then when the limit is used up and the AI jobs stop until the next month. Once a month
    each."""
    limit = int(settings.get("monthly_limit_usd_cents") or 0)
    if not settings.get("enabled") or limit <= 0:
        return []
    found: list[tuple[str, str]] = []
    if cost_micro * 100 >= limit * 10_000 * COST_WARNING_PERCENT:
        found.append(
            (
                message_id(property_id, "accountant-cost-80", month),
                _cost(language, "accountant_80", limit),
            )
        )
    if cost_micro >= limit * 10_000:
        found.append(
            (
                message_id(property_id, "accountant-cost-100", month),
                _cost(language, "accountant_100", limit),
            )
        )
    return found


@dataclass
class ReportResult:
    morning_report: bool = False
    warnings: int = 0
    day_review: bool = False


def _clock(value: object, default: time) -> time:
    try:
        return time.fromisoformat(str(value))
    except ValueError:
        return default


def in_quiet_hours(settings: Mapping[str, object], moment: datetime) -> bool:
    """Whether a Cambodia time is inside the quiet hours (they may pass midnight)."""
    start = _clock(settings.get("quiet_from"), time(22, 0))
    end = _clock(settings.get("quiet_until"), time(6, 0))
    now = moment.astimezone(ZONE).time().replace(tzinfo=None)
    if start == end:
        return False
    if start < end:
        return start <= now < end
    return now >= start or now < end


def message_id(*parts: object) -> str:
    """The id of a report or warning comes from what it is about, so it is saved once."""
    return str(uuid.uuid5(NAMESPACE, "/".join(str(part) for part in parts)))


# A part the reader's rights do not open in the app: the Manager's report leaves it out.
HIDDEN: Final[dict[str, Any]] = {"hidden": True}


def _ask(
    tools: Tools,
    actor_id: UUID,
    property_id: UUID,
    name: str,
    arguments: dict[str, object],
    hide: bool = False,
) -> dict[str, Any] | None:
    try:
        return cast(dict[str, Any], tools.run(actor_id, property_id, name, arguments))
    except AiManagerToolForbiddenError:
        return HIDDEN if hide else None
    except (AiManagerToolInputError, AiManagerToolUnavailableError):
        return None


def _rows(found: Mapping[str, Any]) -> list[dict[str, Any]]:
    rows = found.get("rows")
    return [row for row in rows if isinstance(row, dict)] if isinstance(rows, list) else []


def _more(found: Mapping[str, Any], shown: int, language: str = "en") -> str:
    count = found.get("count")
    left = count - shown if isinstance(count, int) else 0
    return REPORT_WORDS[language]["more"].format(count=left) if left > 0 else ""


def _names(items: object, language: str = "en") -> str:
    names = [str(item) for item in items] if isinstance(items, list) else []
    return ", ".join(names[:LIST_MAX]) + (
        REPORT_WORDS[language]["and"].format(count=len(names) - LIST_MAX)
        if len(names) > LIST_MAX
        else ""
    )


NOT_READ: Final = "the app could not answer this now."
# The morning report's words. English is the Owner's; Khmer is for a Manager who picked it
# (AI Manager upgrade step 2, DL-289).
REPORT_WORDS: Final[dict[str, dict[str, str]]] = {
    "en": {
        "title": "Good morning. CHETANA report for {day}.",
        "not_read": NOT_READ,
        "money": "Money received yesterday: {total} ({payments} payments)",
        "money_label": "Money received yesterday:",
        "unpaid_label": "Unpaid Rent:",
        "unpaid_none": "Unpaid Rent: none is late.",
        "unpaid": "Unpaid Rent: {count} Invoices late, {owed} owed",
        "unpaid_row": "- {unit} {tenant}: {owed}, {days} days late",
        "today_label": "Today:",
        "today_none": "Today: no moves, check-ins or check-outs.",
        "leases_starting": "Leases starting",
        "leases_ending": "Leases ending",
        "short_stay_check_ins": "Short-stay check-ins",
        "short_stay_check_outs": "Short-stay check-outs",
        "free_label": "Free Units today:",
        "ending_label": "Leases ending in 30 days:",
        "ending_on": "{unit} on {day}",
        "problems_label": "Open problems:",
        "problems_none": "Open problems: none.",
        "problems": "Open problems: {count} ({urgent} urgent)",
        "problem_row": "- {mark}{number} {where}: {type}, {days} days open",
        "urgent": "URGENT ",
        "more": "\n  and {count} more",
        "and": " and {count} more",
        "ask": "Ask me anything about the app in this chat.",
    },
    "km": {
        "title": "អរុណសួស្តី។ របាយការណ៍ CHETANA សម្រាប់ថ្ងៃ {day}។",
        "not_read": "កម្មវិធីមិនអាចឆ្លើយបានទេឥឡូវនេះ។",
        "money": "ប្រាក់ទទួលបានម្សិលមិញ: {total} (ការបង់ប្រាក់ {payments})",
        "money_label": "ប្រាក់ទទួលបានម្សិលមិញ:",
        "unpaid_label": "ថ្លៃឈ្នួលមិនទាន់បង់:",
        "unpaid_none": "ថ្លៃឈ្នួលមិនទាន់បង់: គ្មានការយឺតទេ។",
        "unpaid": "ថ្លៃឈ្នួលមិនទាន់បង់: វិក្កយបត្រយឺត {count}, ជំពាក់ {owed}",
        "unpaid_row": "- {unit} {tenant}: {owed}, យឺត {days} ថ្ងៃ",
        "today_label": "ថ្ងៃនេះ:",
        "today_none": "ថ្ងៃនេះ: គ្មានការចូលនៅ ចាកចេញ ឬភ្ញៀវចូល/ចេញទេ។",
        "leases_starting": "កិច្ចសន្យាចាប់ផ្ដើម",
        "leases_ending": "កិច្ចសន្យាបញ្ចប់",
        "short_stay_check_ins": "ភ្ញៀវស្នាក់ខ្លីចូល",
        "short_stay_check_outs": "ភ្ញៀវស្នាក់ខ្លីចេញ",
        "free_label": "បន្ទប់ទំនេរថ្ងៃនេះ:",
        "ending_label": "កិច្ចសន្យាបញ្ចប់ក្នុង 30 ថ្ងៃ:",
        "ending_on": "{unit} ថ្ងៃ {day}",
        "problems_label": "បញ្ហាដែលនៅបើក:",
        "problems_none": "បញ្ហាដែលនៅបើក: គ្មាន។",
        "problems": "បញ្ហាដែលនៅបើក: {count} (បន្ទាន់ {urgent})",
        "problem_row": "- {mark}{number} {where}: {type}, បើក {days} ថ្ងៃ",
        "urgent": "បន្ទាន់ ",
        "more": "\n  និង {count} ទៀត",
        "and": " និង {count} ទៀត",
        "ask": "សួរខ្ញុំអំពីកម្មវិធីនៅក្នុងការជជែកនេះ។",
    },
}


def morning_lines(
    tools: Tools,
    actor_id: UUID,
    property_id: UUID,
    today: date,
    books: Mapping[str, Any] | None = None,
    *,
    language: str = "en",
    hide_forbidden: bool = False,
    staff: bool = True,
) -> list[str]:
    """The morning report's lines before the closing line. Each part comes from one of the
    read-only questions, asked as the given app account; `books` is the night's Books check
    counts (DL-282). With `hide_forbidden` (the Manager, DL-289) a part the account has no right
    for is left out; `staff` False leaves out "Staff yesterday" (the review's team work takes
    its place)."""
    words = REPORT_WORDS[language]
    not_read = words["not_read"]

    def ask(name: str, arguments: dict[str, object]) -> dict[str, Any] | None:
        return _ask(tools, actor_id, property_id, name, arguments, hide_forbidden)

    yesterday = today - timedelta(days=1)
    shown_day = today.strftime("%a %d %b %Y") if language == "en" else today.strftime("%d/%m/%Y")
    lines = [words["title"].format(day=shown_day)]

    money = ask(
        "money_received",
        {"date_from": yesterday.isoformat(), "date_to": yesterday.isoformat()},
    )
    if money is not HIDDEN:
        lines.append("")
        if money is None:
            lines.append(f"{words['money_label']} {not_read}")
        else:
            lines.append(
                words["money"].format(total=money.get("total"), payments=money.get("payments"))
            )
            for method in cast(list[dict[str, Any]], money.get("by_method") or [])[:LIST_MAX]:
                lines.append(
                    f"- {method.get('method')}: {method.get('amount')} ({method.get('payments')})"
                )

    unpaid = ask("unpaid_rent", {})
    if unpaid is not HIDDEN:
        lines.append("")
        if unpaid is None:
            lines.append(f"{words['unpaid_label']} {not_read}")
        elif not unpaid.get("count"):
            lines.append(words["unpaid_none"])
        else:
            lines.append(
                words["unpaid"].format(count=unpaid.get("count"), owed=unpaid.get("total_owed"))
            )
            shown = _rows(unpaid)[:LIST_MAX]
            for row in shown:
                lines.append(
                    words["unpaid_row"].format(
                        unit=row.get("unit"),
                        tenant=row.get("tenant"),
                        owed=row.get("owed"),
                        days=row.get("days_late"),
                    )
                )
            lines[-1] += _more(unpaid, len(shown), language)

    moves = ask("todays_moves", {"date": today.isoformat()})
    if moves is not HIDDEN:
        lines.append("")
        if moves is None:
            lines.append(f"{words['today_label']} {not_read}")
        else:
            parts = [
                "leases_starting",
                "leases_ending",
                "short_stay_check_ins",
                "short_stay_check_outs",
            ]
            found = [
                (words[key], cast(list[dict[str, Any]], moves.get(key) or [])) for key in parts
            ]
            if not any(items for _label, items in found):
                lines.append(words["today_none"])
            else:
                lines.append(words["today_label"])
                for label, items in found:
                    if items:
                        units = _names([item.get("unit") for item in items], language)
                        lines.append(f"- {label}: {len(items)} ({units})")

    free = ask("free_units", {})
    ending = ask("leases_ending", {"within_days": 30})
    if free is not HIDDEN or ending is not HIDDEN:
        lines.append("")
    if free is not HIDDEN:
        if free is None:
            lines.append(f"{words['free_label']} {not_read}")
        else:
            free_units = [row.get("unit") for row in _rows(free)]
            lines.append(
                f"{words['free_label']} {free.get('count')}"
                + (f" ({_names(free_units, language)})" if free_units else "")
            )
    if ending is not HIDDEN:
        if ending is None:
            lines.append(f"{words['ending_label']} {not_read}")
        else:
            soon = _rows(ending)
            on = [
                words["ending_on"].format(unit=row.get("unit"), day=row.get("end_date"))
                for row in soon
            ]
            lines.append(
                f"{words['ending_label']} {ending.get('count')}"
                + (" (" + _names(on, language) + ")" if soon else "")
            )

    problems = ask("open_problems", {})
    if problems is not HIDDEN:
        lines.append("")
        if problems is None:
            lines.append(f"{words['problems_label']} {not_read}")
        elif not problems.get("count"):
            lines.append(words["problems_none"])
        else:
            lines.append(
                words["problems"].format(count=problems.get("count"), urgent=problems.get("urgent"))
            )
            shown = _rows(problems)[:3]
            for row in shown:
                lines.append(
                    words["problem_row"].format(
                        mark=words["urgent"] if row.get("urgent") else "",
                        number=row.get("number"),
                        where=row.get("where"),
                        type=row.get("type"),
                        days=row.get("days_open"),
                    )
                )
            lines[-1] += _more(problems, len(shown), language)

    if staff:
        staff_day = ask("staff_reports", {"date": yesterday.isoformat()})
        if staff_day is not HIDDEN:
            lines.append("")
            lines.extend(_staff_lines(staff_day))

    books_line = books_check_line(books)
    if books_line is not None:
        lines.append("")
        lines.append(books_line)
    return lines


def _staff_lines(staff: Mapping[str, Any] | None) -> list[str]:
    if staff is None:
        return [f"Staff yesterday: {NOT_READ}"]
    missed: list[str] = []
    for check in cast(list[dict[str, Any]], staff.get("daily_checks") or []):
        if check.get("not_sent"):
            kind = str(check.get("kind", "")).lower()
            missed.append(f"- {kind} check not sent by {_names(check.get('not_sent'))}")
    caretakers = cast(dict[str, Any], staff.get("caretakers") or {})
    rounds = caretakers.get("rounds_missed")
    if isinstance(rounds, list) and rounds:
        missed.append(f"- patrol rounds missed: {len(rounds)}")
    if caretakers.get("shift_checks_missing"):
        missed.append(f"- shift checks missing: {_names(caretakers.get('shift_checks_missing'))}")
    housekeeping = cast(dict[str, Any], staff.get("housekeeping") or {})
    if housekeeping.get("to_do"):
        missed.append(f"- housekeeping tasks not done: {housekeeping.get('to_do')}")
    return ["Staff yesterday: all reports sent." if not missed else "Staff yesterday:", *missed]


def morning_report(
    tools: Tools,
    actor_id: UUID,
    property_id: UUID,
    today: date,
    books: Mapping[str, Any] | None = None,
) -> str:
    """The morning report as plain text for Telegram. Each part comes from one of the 8
    read-only questions of step 2, asked as the given app account; `books` is the night's Books
    check counts (DL-282)."""
    lines = morning_lines(tools, actor_id, property_id, today, books)
    lines.append("")
    lines.append(REPORT_WORDS["en"]["ask"])
    return "\n".join(lines)


def _warning_problem(row: Mapping[str, Any], language: str = "en") -> str:
    if language == "km":
        where_km = (
            WORDS["km"]["unit"].format(unit=row.get("unit_number"))
            if row.get("kind") == "UNIT"
            else row.get("place")
        )
        return (
            f"បញ្ហាបន្ទាន់ {row.get('report_number')}: {row.get('problem_type') or 'បញ្ហា'} "
            f"នៅ {where_km or 'អគារ'}។ បើកក្នុងកម្មវិធី: Operations, Problem reports។"
        )
    where = f"Unit {row.get('unit_number')}" if row.get("kind") == "UNIT" else row.get("place")
    return (
        f"Urgent problem {row.get('report_number')}: {row.get('problem_type') or 'a problem'} "
        f"at {where or 'the building'}. Open it in the app: Operations, Problem reports."
    )


NOT_TAKEN: Final = {
    "en": "Urgent repair nobody has taken: {number} {type} at {where}, made at {at}. Open it "
    "in the app: Operations, Problem reports.",
    "km": "ការជួសជុលបន្ទាន់ដែលមិនទាន់មាននរណាទទួល: {number} {type} នៅ {where} បង្កើតម៉ោង {at}។ "
    "បើកក្នុងកម្មវិធី: Operations, Problem reports។",
}


def _warning_not_taken(row: Mapping[str, Any], language: str) -> str:
    """The urgent repair warning (DL-289): an urgent problem nobody has taken after the warning
    time (1 hour by default)."""
    if row.get("kind") == "UNIT":
        where = WORDS[language]["unit"].format(unit=row.get("unit_number"))
    else:
        where = str(row.get("place") or WORDS[language]["someone"])
    made = row.get("created_at")
    at = made.astimezone(ZONE).strftime("%H:%M") if isinstance(made, datetime) else "?"
    return NOT_TAKEN[language].format(
        number=row.get("report_number"),
        type=row.get("problem_type") or "",
        where=where,
        at=at,
    )


def _warning_payment(row: Mapping[str, Any], language: str = "en") -> str:
    amount = usd(int(row.get("amount_usd_cents") or 0))
    if language == "km":
        unit_km = f" សម្រាប់ {row.get('unit_number')}" if row.get("unit_number") else ""
        return (
            f"បានទទួលការបង់ប្រាក់ធំ: {amount} តាម {row.get('method_name')} "
            f"ពី {row.get('customer_name')}{unit_km} "
            f"(បង្កាន់ដៃ {row.get('receipt_number')}, {row.get('payment_date')})។"
        )
    unit = f" for {row.get('unit_number')}" if row.get("unit_number") else ""
    return (
        f"Big payment received: {amount} by "
        f"{row.get('method_name')} from {row.get('customer_name')}{unit} "
        f"(receipt {row.get('receipt_number')}, {row.get('payment_date')})."
    )


def _state(status_directory: Path) -> dict[str, Any]:
    try:
        found = json.loads((status_directory / REPORT_FILE).read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return {}
    return found if isinstance(found, dict) else {}


def _save_state(status_directory: Path, state: Mapping[str, Any]) -> None:
    status_directory.mkdir(parents=True, exist_ok=True)
    target = status_directory / REPORT_FILE
    temporary = target.with_suffix(".tmp")
    temporary.write_text(json.dumps(state, sort_keys=True), encoding="utf-8")
    temporary.replace(target)


def _save(
    store: AiManagerAnswerStore,
    message: dict[str, Any],
    cards: CardStore | None = None,
    faqs: FaqStore | None = None,
) -> bool:
    """Saves one report, warning, suggestion card (DL-289) or FAQ suggestion card (DL-290); False
    when the same id is already saved with other words (it was made before, so it is not made
    again)."""
    try:
        if message.get("kind") == "SUGGESTION":
            return cards is not None and save_card(cards, message)
        if message.get("kind") == "FAQ_SUGGESTION":
            return faqs is not None and save_faq_card(faqs, message)
        store.record(message)
    except psycopg.errors.UniqueViolation:
        return False
    return True


def _feed(
    feed: report_feed.ReportFeedStore, item: Mapping[str, Any], log: Callable[[str], None]
) -> None:
    """Saves a report that has no message of its own (DL-292); a failure is logged, never
    stops the reports."""
    try:
        feed.save(item)
    except psycopg.Error:
        log(f"report_feed:not_saved:{item.get('kind')}")


def _uuid_or_none(value: object) -> UUID | None:
    try:
        return UUID(str(value)) if value else None
    except ValueError:
        return None


def _manager(
    store: AiManagerAnswerStore, settings: dict[str, Any]
) -> tuple[int, UUID, frozenset[str], str] | None:
    """The Manager who gets the reviews (DL-288): account, app user, rights and language. A
    Manager who has not picked a language yet reads Khmer (Claude's choice)."""
    account = manager_account(settings)
    actor = _uuid_or_none(settings.get("manager_actor_id"))
    if account is None or actor is None or not store.may_be_manager(actor):
        return None
    picked = settings.get("manager_language")
    language = picked if picked in ("km", "en") else "km"
    return account, actor, store.rights(actor), str(language)


def _listed(kind: str, facts: Mapping[str, Any] | None) -> dict[str, Any] | None:
    """The morning report has its own Books check line, so its review list leaves it out."""
    if facts is None:
        return None
    if kind != MORNING:
        return dict(facts)
    items = facts.get("items")
    return {
        **facts,
        "items": [
            item
            for item in (items if isinstance(items, list) else ())
            if isinstance(item, dict) and item.get("kind") != "BOOKS_CHECK"
        ],
    }


def _review_body(
    *,
    kind: str,
    language: str,
    tools: Tools,
    actor_id: UUID,
    property_id: UUID,
    today: date,
    books: Mapping[str, Any] | None,
    facts: Mapping[str, Any] | None,
    review: AiReview | None,
    limited: bool,
    owner: bool,
    cards: int | None = None,
) -> str:
    listed = _listed(kind, facts)
    shown = for_reader(review, listed, owner=owner) if review and listed is not None else None
    if kind == MORNING:
        lines = morning_lines(
            tools,
            actor_id,
            property_id,
            today,
            books,
            language=language,
            hide_forbidden=not owner,
            staff=False,
        )
    else:
        day = today.strftime("%a %d %b %Y") if language == "en" else today.strftime("%d/%m/%Y")
        lines = [WORDS[language]["day_title"].format(day=day)]
    lines.extend(
        review_lines(
            kind=kind,
            language=language,
            facts=listed,
            review=shown,
            limited=limited,
            cards=cards,
        )
    )
    lines.extend(["", REPORT_WORDS[language]["ask"]])
    body = "\n".join(lines)
    return body if len(body) <= MAX_BODY else body[: MAX_BODY - 1].rstrip() + "…"


def review_messages(
    *,
    kind: str,
    store: AiManagerAnswerStore,
    tools: Tools,
    reviews: ReviewSource,
    client: Any | None,
    actor_id: UUID,
    property_id: UUID,
    now: datetime,
    settings: dict[str, Any],
    books: Mapping[str, Any] | None,
    log: Callable[[str], None],
    cards: CardStore | None = None,
    faqs: FaqStore | None = None,
) -> list[dict[str, Any]]:
    """The morning report with its review, or the 18:00 day review, for the Owner and the
    Manager (DL-289). One AI call for both; the AI's cost is saved on the Owner's message. With
    `cards` the suggestions are saved and their cards come after the reviews in the list; with
    `faqs` the same AI call reads the office replies since the last review and its FAQ
    suggestions are saved, their cards last (DL-290)."""
    today = now.astimezone(ZONE).date()
    day = today - timedelta(days=1) if kind == MORNING else today
    try:
        facts: dict[str, Any] | None = reviews.facts(actor_id, property_id, now, day)
        people = reviews.candidates(actor_id, property_id, today)
    except psycopg.Error:
        log("ai_manager_review:facts_not_read")
        facts, people = None, []
    if facts is not None:
        # DL-290: in office hours, the employees who know about a line are asked in the Staff
        # bot; the next review shows their answers.
        try:
            asked = reviews.ask_employees(actor_id, property_id)
        except psycopg.Error:
            log("ai_manager_review:questions_not_asked")
        else:
            if asked:
                log(f"ai_manager_review:questions_asked={asked}")
    owner_facts = visible_facts(facts, store.rights(actor_id)) if facts is not None else None
    limit = int(settings.get("monthly_limit_usd_cents") or 0)
    limited = owner_facts is not None and store.month_cost() >= limit * 10_000
    review: AiReview | None = None
    offered: list[dict[str, Any]] = []
    if faqs is not None and owner_facts is not None and not limited and client is not None:
        try:
            offered = reviews.faq_candidates(actor_id, property_id, now - REPLY_WINDOW)
        except psycopg.Error:
            log("ai_manager_review:faq_not_read")
    if owner_facts is not None and not limited and client is not None:
        try:
            review = ask_ai(
                client=client,
                facts=owner_facts,
                people=people,
                kind=kind,
                today=today,
                offered=offered,
            )
        except anthropic.APIError as error:
            log(f"ai_manager_review:ai_failed:{type(error).__name__}")
        else:
            if review.failed:
                log(f"ai_manager_review:ai_failed:{review.failed}")
            if review.dropped:
                log(f"ai_manager_review:dropped={review.dropped}")
    # DL-289: the suggestions are saved first, so each review can say how many cards follow.
    made: list[dict[str, Any]] = []
    suggested = False
    if cards is not None and review is not None and review.suggestions and owner_facts:
        by_key = {
            str(item.get("key")): item
            for item in owner_facts.get("items") or []
            if isinstance(item, dict)
        }
        items = [
            suggestion_item(offer, by_key[offer.item])
            for offer in review.suggestions
            if offer.item in by_key
        ]
        try:
            found = cards.suggest("REVIEW", items, actor_id).get("made")
            made = (
                [row for row in found if isinstance(row, dict)] if isinstance(found, list) else []
            )
            suggested = True
        except psycopg.Error:
            log("ai_manager_cards:suggest_failed")
    manager = _manager(store, settings)
    readers: list[tuple[Reader, set[str] | None]] = []
    if suggested and GIVE_RIGHT in store.rights(actor_id):
        readers.append((Reader(OWNER_ROLE, owner_account(settings), actor_id, "en"), None))
    if suggested and manager is not None and GIVE_RIGHT in manager[2] and facts is not None:
        shown_keys = {
            str(item.get("key")) for item in visible_facts(facts, manager[2]).get("items") or []
        }
        readers.append((Reader(MANAGER_ROLE, manager[0], manager[1], manager[3]), shown_keys))
    card_messages = (
        make_cards(store=cards, made=made, readers=readers, log=log)
        if cards is not None and made
        else []
    )
    counts = {reader.chat_role: 0 for reader, _ in readers}
    for card in card_messages:
        counts[card["chat_role"]] += 1
    name = "morning-report" if kind == MORNING else "day-review"
    spent: dict[str, Any] = {}
    if review is not None and review.cost:
        spent = {
            "input_tokens": review.input_tokens,
            "output_tokens": review.output_tokens,
            "cost_micro_usd": review.cost,
            "model": review.model,
        }
    owner_bodies = {
        language: _review_body(
            kind=kind,
            language=language,
            tools=tools,
            actor_id=actor_id,
            property_id=property_id,
            today=today,
            books=books,
            facts=owner_facts,
            review=review,
            limited=limited,
            owner=True,
            cards=counts.get(OWNER_ROLE),
        )
        for language in ("en", "km")
    }
    # DL-292: the Owner's copy is saved for the Reports list in English and Khmer (the bot sends
    # the English one), so the Reports group (step 2) can post it in either language.
    messages = [
        {
            "id": message_id(property_id, name, today.isoformat()),
            "kind": kind,
            "chat_role": OWNER_ROLE,
            "telegram_user_id": owner_account(settings),
            "body": owner_bodies["en"],
            "feed": report_feed.feed_item(
                report_feed.DAILY,
                kind,
                en=owner_bodies["en"],
                km=owner_bodies["km"],
                reader=report_feed.OWNER,
            ),
        }
        | spent
    ]
    if manager is not None:
        account, manager_actor, rights, language = manager
        body = _review_body(
            kind=kind,
            language=language,
            tools=ManagerTools(tools, rights),
            actor_id=manager_actor,
            property_id=property_id,
            today=today,
            books=books if AREA_RIGHTS["BOOKS"] in rights else None,
            facts=visible_facts(facts, rights) if facts is not None else None,
            review=review,
            limited=limited,
            owner=False,
            cards=counts.get(MANAGER_ROLE),
        )
        messages.append(
            {
                "id": message_id(property_id, name, today.isoformat(), MANAGER_ROLE),
                "kind": kind,
                "chat_role": MANAGER_ROLE,
                "telegram_user_id": account,
                "body": body,
                "feed": report_feed.feed_item(
                    report_feed.DAILY,
                    kind,
                    en=body if language == "en" else None,
                    km=body if language == "km" else None,
                    reader=report_feed.MANAGER,
                ),
            }
        )
    return (
        messages
        + card_messages
        + _faq_cards(
            faqs=faqs,
            review=review,
            store=store,
            settings=settings,
            actor_id=actor_id,
            manager=manager,
            log=log,
        )
    )


def _faq_cards(
    *,
    faqs: FaqStore | None,
    review: AiReview | None,
    store: AiManagerAnswerStore,
    settings: dict[str, Any],
    actor_id: UUID,
    manager: tuple[int, UUID, frozenset[str], str] | None,
    log: Callable[[str], None],
) -> list[dict[str, Any]]:
    """Saves the AI's checked FAQ suggestions and makes their cards for the Owner and the Manager
    with the FAQ right (DL-290). The database refuses a text with a Unit number or a name."""
    if faqs is None or review is None or not review.faq:
        return []
    try:
        saved = faqs.suggest_faq([faq_item(offer) for offer in review.faq], actor_id)
    except psycopg.Error:
        log("ai_manager_faq:suggest_failed")
        return []
    refused = saved.get("refused")
    for row in refused if isinstance(refused, list) else ():
        if isinstance(row, dict):
            log(f"ai_manager_faq:refused={row.get('problem')}")
    found = saved.get("made")
    made = [row for row in found if isinstance(row, dict)] if isinstance(found, list) else []
    readers: list[Reader] = []
    if FAQ_RIGHT in store.rights(actor_id):
        readers.append(Reader(OWNER_ROLE, owner_account(settings), actor_id, "en"))
    if manager is not None and FAQ_RIGHT in manager[2]:
        readers.append(Reader(MANAGER_ROLE, manager[0], manager[1], manager[3]))
    return make_faq_cards(store=faqs, made=made, readers=readers, log=log) if made else []


def not_taken_item(problem: Mapping[str, Any], people: list[dict[str, Any]]) -> dict[str, Any]:
    """The Give task suggestion of an urgent repair nobody has taken (DL-289): a Technician who
    works today (the first on the app's list), due today."""
    technician = next(
        (person for person in people if "TECHNICIAN" in (person.get("roles") or [])), None
    )
    unit = problem.get("unit_number") if problem.get("kind") == "UNIT" else None
    where = {
        language: (
            WORDS[language]["unit"].format(unit=unit)
            if unit
            else str(problem.get("place") or WORDS[language]["someone"])
        )
        for language in ("en", "km")
    }
    number, kind = problem.get("report_number"), problem.get("problem_type") or ""
    return {
        "key": f"repair:{number}",
        "kind": "REPAIR_OPEN",
        "area": "REPAIRS",
        "rank": 0,
        "text_en": f"Urgent repair nobody has taken: {number} {kind} at {where['en']}.",
        "text_km": f"ការជួសជុលបន្ទាន់ដែលមិនទាន់មាននរណាទទួល: {number} {kind} នៅ {where['km']}។",
        "title_en": f"{where['en']}: {kind} (urgent repair {number})"[:TITLE_MAX],
        "title_km": f"{where['km']}: {kind} (ជួសជុលបន្ទាន់ {number})"[:TITLE_MAX],
        "unit": unit if isinstance(unit, str) and unit else None,
        "employee_id": str(technician["employee_id"]) if technician else None,
        "due_on": None,
    }


def run_reports(
    *,
    store: AiManagerAnswerStore,
    tools: Tools,
    warnings: WarningSource,
    actor_id: UUID,
    property_id: UUID,
    now: datetime,
    status_directory: Path,
    log: Callable[[str], None] = lambda line: print(line, flush=True),
    reviews: ReviewSource | None = None,
    client: Any | None = None,
    cards: CardStore | None = None,
    faqs: FaqStore | None = None,
    feed: report_feed.ReportFeedStore | None = None,
) -> ReportResult:
    """Make the morning report and the warnings that are due (DL-266). With `reviews` (DL-289)
    the morning report carries the review of yesterday's team work, the 18:00 day review is
    made, both go to the Manager too, and an urgent repair nobody has taken is warned about.
    With `faqs` both reviews may bring FAQ suggestion cards (DL-290). Each report and warning
    is saved with its topic for the Reports list (DL-292); with `feed` also the night's Books
    check line and, at the day review time, the tasks not done by the due day."""
    result = ReportResult()
    settings = store.settings()
    owner = owner_account(settings)
    if owner is None:
        return result
    state = _state(status_directory)
    local = now.astimezone(ZONE)
    today = local.date()
    changed = False

    report_at = datetime.combine(today, _clock(settings.get("report_time"), time(7, 30)), ZONE)
    if (
        state.get("report_day") != today.isoformat()
        and report_at <= local < report_at + REPORT_WINDOW
    ):
        if not store.has_right(actor_id):
            log("ai_manager_report:no_right")
        else:
            try:
                books = warnings.books_check(property_id, today)
            except psycopg.Error:
                log("ai_manager_report:books_check_not_read")
                books = None
            line = books_check_line(books)
            if feed is not None and line:
                _feed(
                    feed,
                    report_feed.feed_item(
                        report_feed.MONEY,
                        "BOOKS_CHECK",
                        en=line,
                        km=books_check_line(books, "km"),
                        right=report_feed.BOOKS_RIGHT,
                        source=f"books-check:{today.isoformat()}",
                    ),
                    log,
                )
            if reviews is None:
                body = morning_report(tools, actor_id, property_id, today, books)
                result.morning_report = _save(
                    store,
                    {
                        "id": message_id(property_id, "morning-report", today.isoformat()),
                        "kind": "MORNING_REPORT",
                        "telegram_user_id": owner,
                        "body": body,
                        "feed": report_feed.feed_item(
                            report_feed.DAILY, "MORNING_REPORT", en=body, reader=report_feed.OWNER
                        ),
                    },
                )
            else:
                made = review_messages(
                    kind=MORNING,
                    store=store,
                    tools=tools,
                    reviews=reviews,
                    client=client,
                    actor_id=actor_id,
                    property_id=property_id,
                    now=now,
                    settings=settings,
                    books=books,
                    log=log,
                    cards=cards,
                    faqs=faqs,
                )
                result.morning_report = any(
                    [_save(store, message, cards, faqs) for message in made]
                )
        state["report_day"] = today.isoformat()
        changed = True

    review_at = datetime.combine(today, _clock(settings.get("day_review_time"), time(18, 0)), ZONE)
    if (
        reviews is not None
        and state.get("review_day") != today.isoformat()
        and review_at <= local < review_at + REPORT_WINDOW
    ):
        if not store.has_right(actor_id):
            log("ai_manager_review:no_right")
        else:
            made = review_messages(
                kind=DAY,
                store=store,
                tools=tools,
                reviews=reviews,
                client=client,
                actor_id=actor_id,
                property_id=property_id,
                now=now,
                settings=settings,
                books=None,
                log=log,
                cards=cards,
                faqs=faqs,
            )
            result.day_review = any([_save(store, message, cards, faqs) for message in made])
            if feed is not None:
                try:
                    feed.tasks_not_done(today)
                except psycopg.Error:
                    log("report_feed:tasks_not_done_not_saved")
        state["review_day"] = today.isoformat()
        changed = True

    last = state.get("warnings_at")
    due = not isinstance(last, str) or _after(last, now, WARNING_EVERY)
    if due and store.has_right(actor_id):
        known = [str(item) for item in cast(list[object], state.get("known") or [])]
        quiet = in_quiet_hours(settings, now)
        found: list[tuple[str, str, dict[str, Any] | None]] = []
        try:
            for problem in warnings.urgent_problems(actor_id, property_id, now - PROBLEM_WINDOW):
                body = _warning_problem(problem)
                found.append(
                    (
                        message_id("problem", problem["id"]),
                        body,
                        report_feed.feed_item(
                            report_feed.URGENT,
                            "URGENT_PROBLEM",
                            en=body,
                            km=_warning_problem(problem, "km"),
                            right=report_feed.PROBLEMS_RIGHT,
                        ),
                    )
                )
            if not quiet:
                big = int(settings.get("big_payment_usd_cents") or 0)
                if big > 0:
                    for payment in warnings.big_payments(
                        actor_id, property_id, today - timedelta(days=1), big
                    ):
                        body = _warning_payment(payment)
                        found.append(
                            (
                                message_id("payment", payment["payment_id"]),
                                body,
                                report_feed.feed_item(
                                    report_feed.MONEY,
                                    "BIG_PAYMENT",
                                    en=body,
                                    km=_warning_payment(payment, "km"),
                                    right=report_feed.PAYMENTS_RIGHT,
                                ),
                            )
                        )
                # Each cost warning in English (the Owner's chat) and Khmer (DL-293).
                costs: list[tuple[str, str, str]] = []
                month = local.strftime("%Y-%m")
                limit = int(settings.get("monthly_limit_usd_cents") or 0)
                if limit > 0 and store.month_cost() * 100 >= limit * 10_000 * COST_WARNING_PERCENT:
                    costs.append(
                        (
                            message_id(property_id, "cost-80", month),
                            _cost("en", "manager_80", limit),
                            _cost("km", "manager_80", limit),
                        )
                    )
                for made_by, (staff_settings, staff_cost) in (
                    (tenant_helper_warnings, warnings.tenant_helper_cost(property_id)),
                    (front_desk_warnings, warnings.front_desk_cost(property_id)),
                    (accountant_ai_warnings, warnings.accountant_ai_cost(property_id)),
                ):
                    khmer = dict(made_by(staff_settings, staff_cost, property_id, month, "km"))
                    costs.extend(
                        (item, body, khmer.get(item, body))
                        for item, body in made_by(staff_settings, staff_cost, property_id, month)
                    )
                # The AI staff costs are for the Owner only (DL-292).
                found.extend(
                    (
                        item,
                        body,
                        report_feed.feed_item(
                            report_feed.AI_STAFF,
                            "AI_COST",
                            en=body,
                            km=body_km,
                            reader=report_feed.OWNER,
                        ),
                    )
                    for item, body, body_km in costs
                )
        except psycopg.Error:
            log("ai_manager_report:warnings_not_read")
            found = []
        # DL-289: an urgent repair nobody has taken after the warning time, to the Owner and the
        # Manager; in the quiet hours it waits until they end.
        to_manager: list[tuple[str, str]] = []
        not_taken: dict[str, dict[str, Any]] = {}
        if reviews is not None and not quiet:
            minutes = int(settings.get("urgent_repair_minutes") or 60)
            try:
                waiting = warnings.urgent_not_taken(
                    actor_id, property_id, now - timedelta(minutes=minutes), now - PROBLEM_WINDOW
                )
            except psycopg.Error:
                log("ai_manager_report:not_taken_not_read")
                waiting = []
            manager = _manager(store, settings) if waiting else None
            for problem in waiting:
                not_taken[message_id("not-taken", problem["id"])] = problem
                body = _warning_not_taken(problem, "en")
                found.append(
                    (
                        message_id("not-taken", problem["id"]),
                        body,
                        report_feed.feed_item(
                            report_feed.URGENT,
                            "REPAIR_NOT_TAKEN",
                            en=body,
                            km=_warning_not_taken(problem, "km"),
                            right=report_feed.PROBLEMS_RIGHT,
                        ),
                    )
                )
                if manager is not None and AREA_RIGHTS["REPAIRS"] in manager[2]:
                    to_manager.append(
                        (
                            message_id("not-taken", problem["id"], MANAGER_ROLE),
                            _warning_not_taken(problem, manager[3]),
                        )
                    )
        # The Accountant AI's month note of a month just closed (DL-283), outside the quiet hours.
        notices: list[tuple[str, str, dict[str, Any] | None]] = []
        if not quiet:
            try:
                notices = [
                    (
                        message_id("month-note", note["id"]),
                        telegram_message(note),
                        report_feed.feed_item(
                            report_feed.MONEY,
                            "MONTH_NOTE",
                            en=telegram_message(note),
                            km=telegram_message(note, "km"),
                            right=report_feed.LEDGER_RIGHT,
                        ),
                    )
                    for note in warnings.month_notes(property_id, now)
                ]
            except psycopg.Error:
                log("ai_manager_report:month_notes_not_read")
        manager_account_id = manager_account(settings)
        new_not_taken: list[dict[str, Any]] = []
        for warning_id, body, kind, role, item in [
            *((key, text, "WARNING", OWNER_ROLE, made) for key, text, made in found),
            *((key, text, "NOTICE", OWNER_ROLE, made) for key, text, made in notices),
            # The Manager's copy is the same warning: the Reports list keeps the Owner's one.
            *((key, text, "WARNING", MANAGER_ROLE, None) for key, text in to_manager),
        ]:
            if warning_id in known:
                continue
            message: dict[str, Any] = {
                "id": warning_id,
                "kind": kind,
                "telegram_user_id": owner,
                "body": body,
            }
            if item is not None:
                message["feed"] = item
            if role == MANAGER_ROLE:
                message |= {"chat_role": MANAGER_ROLE, "telegram_user_id": manager_account_id}
            if _save(store, message):
                result.warnings += 1
                if warning_id in not_taken:
                    new_not_taken.append(not_taken[warning_id])
            known.append(warning_id)
        if new_not_taken and cards is not None and reviews is not None:
            _not_taken_cards(
                store=store,
                cards=cards,
                reviews=reviews,
                problems=new_not_taken,
                actor_id=actor_id,
                property_id=property_id,
                today=today,
                settings=settings,
                log=log,
            )
        state["known"] = known[-KNOWN_KEEP:]
        state["warnings_at"] = now.isoformat()
        changed = True
    if changed:
        _save_state(status_directory, state)
    return result


def _not_taken_cards(
    *,
    store: AiManagerAnswerStore,
    cards: CardStore,
    reviews: ReviewSource,
    problems: list[dict[str, Any]],
    actor_id: UUID,
    property_id: UUID,
    today: date,
    settings: dict[str, Any],
    log: Callable[[str], None],
) -> int:
    """The Give task cards after the urgent repair warnings just made (DL-289), to the Owner and
    to a Manager who sees repairs, each with the "Give tasks" right."""
    try:
        people = reviews.candidates(actor_id, property_id, today)
        found = cards.suggest(
            "WARNING", [not_taken_item(problem, people) for problem in problems], actor_id
        ).get("made")
    except psycopg.Error:
        log("ai_manager_cards:warning_cards_failed")
        return 0
    made = [row for row in found if isinstance(row, dict)] if isinstance(found, list) else []
    readers: list[tuple[Reader, set[str] | None]] = []
    if GIVE_RIGHT in store.rights(actor_id):
        readers.append((Reader(OWNER_ROLE, owner_account(settings), actor_id, "en"), None))
    manager = _manager(store, settings)
    if manager is not None and GIVE_RIGHT in manager[2] and AREA_RIGHTS["REPAIRS"] in manager[2]:
        readers.append((Reader(MANAGER_ROLE, manager[0], manager[1], manager[3]), None))
    saved = 0
    for card in make_cards(store=cards, made=made, readers=readers, log=log) if made else []:
        try:
            saved += int(save_card(cards, card))
        except psycopg.Error:
            log("ai_manager_cards:card_not_saved")
    return saved


def _after(last: str, now: datetime, gap: timedelta) -> bool:
    try:
        return now - datetime.fromisoformat(last) >= gap
    except (ValueError, TypeError):
        return True
