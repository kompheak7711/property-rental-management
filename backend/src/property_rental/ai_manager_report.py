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

import psycopg
from psycopg.rows import dict_row

from property_rental.accountant_ai_month_note import telegram_message
from property_rental.ai_manager_answer import AiManagerAnswerStore
from property_rental.ai_manager_bot import owner_account
from property_rental.ai_manager_tools import (
    AiManagerToolForbiddenError,
    AiManagerToolInputError,
    AiManagerToolUnavailableError,
    usd,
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


def books_check_line(found: Mapping[str, Any] | None) -> str | None:
    """The morning report's Books check line (DL-282): only when there is something to fix."""
    if not found:
        return None
    fix = int(found.get("fix") or 0)
    things = fix + int(found.get("check") or 0)
    if things <= 0:
        return None
    line = f"Books check: {things} {'thing' if things == 1 else 'things'} to fix"
    if fix:
        line += f" ({fix} before month close)"
    return line + "\nOpen in the app: Administration > Ledger > Books check"


def front_desk_warnings(
    settings: Mapping[str, Any], cost_micro: int, property_id: UUID, month: str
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
                f"The Front desk AI has used {COST_WARNING_PERCENT}% of this month's limit of "
                f"{usd(limit)}. The Owner can raise it in the app: Settings, Front desk AI.",
            )
        )
    if cost_micro >= limit * 10_000:
        found.append(
            (
                message_id(property_id, "front-desk-cost-100", month),
                f"The Front desk AI has used this month's limit of {usd(limit)}. Until the "
                "next month, new customers get the menu buttons only. The Owner can raise it "
                "in the app: Settings, Front desk AI.",
            )
        )
    return found


def tenant_helper_warnings(
    settings: Mapping[str, Any], cost_micro: int, property_id: UUID, month: str
) -> list[tuple[str, str]]:
    """The Tenant helper cost warnings (DL-274): at 80% of its monthly limit, then when the
    limit is used up and tenants get the menu buttons only. Once a month each."""
    limit = int(settings.get("monthly_limit_usd_cents") or 0)
    if not settings.get("enabled") or limit <= 0:
        return []
    found: list[tuple[str, str]] = []
    if cost_micro * 100 >= limit * 10_000 * COST_WARNING_PERCENT:
        found.append(
            (
                message_id(property_id, "helper-cost-80", month),
                f"The Tenant helper has used {COST_WARNING_PERCENT}% of this month's limit of "
                f"{usd(limit)}. The Owner can raise it in the app: Settings, Tenant helper.",
            )
        )
    if cost_micro >= limit * 10_000:
        found.append(
            (
                message_id(property_id, "helper-cost-100", month),
                f"The Tenant helper has used this month's limit of {usd(limit)}. Until the "
                "next month, tenants get the menu buttons only. The Owner can raise it in the "
                "app: Settings, Tenant helper.",
            )
        )
    return found


def accountant_ai_warnings(
    settings: Mapping[str, Any], cost_micro: int, property_id: UUID, month: str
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
                f"The Accountant AI has used {COST_WARNING_PERCENT}% of this month's limit of "
                f"{usd(limit)}. The Owner can raise it in the app: Settings, Accountant AI.",
            )
        )
    if cost_micro >= limit * 10_000:
        found.append(
            (
                message_id(property_id, "accountant-cost-100", month),
                f"The Accountant AI has used this month's limit of {usd(limit)}. Until the "
                "next month, Read the bill is off, the night Books check runs the simple checks "
                "only and no month note is written. The Owner can raise it in the app: "
                "Settings, Accountant AI.",
            )
        )
    return found


@dataclass
class ReportResult:
    morning_report: bool = False
    warnings: int = 0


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


def _ask(
    tools: Tools, actor_id: UUID, property_id: UUID, name: str, arguments: dict[str, object]
) -> dict[str, Any] | None:
    try:
        return cast(dict[str, Any], tools.run(actor_id, property_id, name, arguments))
    except (AiManagerToolInputError, AiManagerToolForbiddenError, AiManagerToolUnavailableError):
        return None


def _rows(found: Mapping[str, Any]) -> list[dict[str, Any]]:
    rows = found.get("rows")
    return [row for row in rows if isinstance(row, dict)] if isinstance(rows, list) else []


def _more(found: Mapping[str, Any], shown: int) -> str:
    count = found.get("count")
    left = count - shown if isinstance(count, int) else 0
    return f"\n  and {left} more" if left > 0 else ""


def _names(items: object) -> str:
    names = [str(item) for item in items] if isinstance(items, list) else []
    return ", ".join(names[:LIST_MAX]) + (
        f" and {len(names) - LIST_MAX} more" if len(names) > LIST_MAX else ""
    )


NOT_READ: Final = "the app could not answer this now."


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
    yesterday = today - timedelta(days=1)
    lines = [f"Good morning. CHETANA report for {today.strftime('%a %d %b %Y')}."]

    money = _ask(
        tools,
        actor_id,
        property_id,
        "money_received",
        {"date_from": yesterday.isoformat(), "date_to": yesterday.isoformat()},
    )
    lines.append("")
    if money is None:
        lines.append(f"Money received yesterday: {NOT_READ}")
    else:
        lines.append(
            f"Money received yesterday: {money.get('total')} ({money.get('payments')} payments)"
        )
        for method in cast(list[dict[str, Any]], money.get("by_method") or [])[:LIST_MAX]:
            lines.append(
                f"- {method.get('method')}: {method.get('amount')} ({method.get('payments')})"
            )

    unpaid = _ask(tools, actor_id, property_id, "unpaid_rent", {})
    lines.append("")
    if unpaid is None:
        lines.append(f"Unpaid Rent: {NOT_READ}")
    elif not unpaid.get("count"):
        lines.append("Unpaid Rent: none is late.")
    else:
        lines.append(
            f"Unpaid Rent: {unpaid.get('count')} Invoices late, {unpaid.get('total_owed')} owed"
        )
        shown = _rows(unpaid)[:LIST_MAX]
        for row in shown:
            lines.append(
                f"- {row.get('unit')} {row.get('tenant')}: {row.get('owed')}, "
                f"{row.get('days_late')} days late"
            )
        lines[-1] += _more(unpaid, len(shown))

    moves = _ask(tools, actor_id, property_id, "todays_moves", {"date": today.isoformat()})
    lines.append("")
    if moves is None:
        lines.append(f"Today: {NOT_READ}")
    else:
        parts = [
            ("Leases starting", "leases_starting"),
            ("Leases ending", "leases_ending"),
            ("Short-stay check-ins", "short_stay_check_ins"),
            ("Short-stay check-outs", "short_stay_check_outs"),
        ]
        found = [(label, cast(list[dict[str, Any]], moves.get(key) or [])) for label, key in parts]
        if not any(items for _label, items in found):
            lines.append("Today: no moves, check-ins or check-outs.")
        else:
            lines.append("Today:")
            for label, items in found:
                if items:
                    units = _names([item.get("unit") for item in items])
                    lines.append(f"- {label}: {len(items)} ({units})")

    free = _ask(tools, actor_id, property_id, "free_units", {})
    ending = _ask(tools, actor_id, property_id, "leases_ending", {"within_days": 30})
    lines.append("")
    if free is None:
        lines.append(f"Free Units today: {NOT_READ}")
    else:
        free_units = [row.get("unit") for row in _rows(free)]
        lines.append(
            f"Free Units today: {free.get('count')}"
            + (f" ({_names(free_units)})" if free_units else "")
        )
    if ending is None:
        lines.append(f"Leases ending in 30 days: {NOT_READ}")
    else:
        soon = _rows(ending)
        lines.append(
            f"Leases ending in 30 days: {ending.get('count')}"
            + (
                " (" + _names([f"{row.get('unit')} on {row.get('end_date')}" for row in soon]) + ")"
                if soon
                else ""
            )
        )

    problems = _ask(tools, actor_id, property_id, "open_problems", {})
    lines.append("")
    if problems is None:
        lines.append(f"Open problems: {NOT_READ}")
    elif not problems.get("count"):
        lines.append("Open problems: none.")
    else:
        lines.append(f"Open problems: {problems.get('count')} ({problems.get('urgent')} urgent)")
        shown = _rows(problems)[:3]
        for row in shown:
            mark = "URGENT " if row.get("urgent") else ""
            lines.append(
                f"- {mark}{row.get('number')} {row.get('where')}: {row.get('type')}, "
                f"{row.get('days_open')} days open"
            )
        lines[-1] += _more(problems, len(shown))

    staff = _ask(tools, actor_id, property_id, "staff_reports", {"date": yesterday.isoformat()})
    lines.append("")
    if staff is None:
        lines.append(f"Staff yesterday: {NOT_READ}")
    else:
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
            missed.append(
                f"- shift checks missing: {_names(caretakers.get('shift_checks_missing'))}"
            )
        housekeeping = cast(dict[str, Any], staff.get("housekeeping") or {})
        if housekeeping.get("to_do"):
            missed.append(f"- housekeeping tasks not done: {housekeeping.get('to_do')}")
        lines.append("Staff yesterday: all reports sent." if not missed else "Staff yesterday:")
        lines.extend(missed)

    books_line = books_check_line(books)
    if books_line is not None:
        lines.append("")
        lines.append(books_line)

    lines.append("")
    lines.append("Ask me anything about the app in this chat.")
    return "\n".join(lines)


def _warning_problem(row: Mapping[str, Any]) -> str:
    where = f"Unit {row.get('unit_number')}" if row.get("kind") == "UNIT" else row.get("place")
    return (
        f"Urgent problem {row.get('report_number')}: {row.get('problem_type') or 'a problem'} "
        f"at {where or 'the building'}. Open it in the app: Operations, Problem reports."
    )


def _warning_payment(row: Mapping[str, Any]) -> str:
    unit = f" for {row.get('unit_number')}" if row.get("unit_number") else ""
    return (
        f"Big payment received: {usd(int(row.get('amount_usd_cents') or 0))} by "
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


def _save(store: AiManagerAnswerStore, message: dict[str, Any]) -> bool:
    """Saves one report or warning; False when the same id is already saved with other words
    (it was made before, so it is not made again)."""
    try:
        store.record(message)
    except psycopg.errors.UniqueViolation:
        return False
    return True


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
) -> ReportResult:
    """Make the morning report and the warnings that are due (DL-266)."""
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
            body = morning_report(tools, actor_id, property_id, today, books)
            result.morning_report = _save(
                store,
                {
                    "id": message_id(property_id, "morning-report", today.isoformat()),
                    "kind": "MORNING_REPORT",
                    "telegram_user_id": owner,
                    "body": body,
                },
            )
        state["report_day"] = today.isoformat()
        changed = True

    last = state.get("warnings_at")
    due = not isinstance(last, str) or _after(last, now, WARNING_EVERY)
    if due and store.has_right(actor_id):
        known = [str(item) for item in cast(list[object], state.get("known") or [])]
        quiet = in_quiet_hours(settings, now)
        found: list[tuple[str, str]] = []
        try:
            for problem in warnings.urgent_problems(actor_id, property_id, now - PROBLEM_WINDOW):
                found.append((message_id("problem", problem["id"]), _warning_problem(problem)))
            if not quiet:
                big = int(settings.get("big_payment_usd_cents") or 0)
                if big > 0:
                    for payment in warnings.big_payments(
                        actor_id, property_id, today - timedelta(days=1), big
                    ):
                        found.append(
                            (
                                message_id("payment", payment["payment_id"]),
                                _warning_payment(payment),
                            )
                        )
                limit = int(settings.get("monthly_limit_usd_cents") or 0)
                if limit > 0 and store.month_cost() * 100 >= limit * 10_000 * COST_WARNING_PERCENT:
                    found.append(
                        (
                            message_id(property_id, "cost-80", local.strftime("%Y-%m")),
                            f"The AI has used {COST_WARNING_PERCENT}% of this month's limit of "
                            f"{usd(limit)}. The morning report and warnings still come after "
                            "the limit; only answers stop. The Owner can raise it in the app: "
                            "Settings, AI Manager.",
                        )
                    )
                helper, helper_cost = warnings.tenant_helper_cost(property_id)
                found.extend(
                    tenant_helper_warnings(
                        helper, helper_cost, property_id, local.strftime("%Y-%m")
                    )
                )
                desk, desk_cost = warnings.front_desk_cost(property_id)
                found.extend(
                    front_desk_warnings(desk, desk_cost, property_id, local.strftime("%Y-%m"))
                )
                books, books_cost = warnings.accountant_ai_cost(property_id)
                found.extend(
                    accountant_ai_warnings(books, books_cost, property_id, local.strftime("%Y-%m"))
                )
        except psycopg.Error:
            log("ai_manager_report:warnings_not_read")
            found = []
        # The Accountant AI's month note of a month just closed (DL-283), outside the quiet hours.
        notices: list[tuple[str, str]] = []
        if not quiet:
            try:
                notices = [
                    (message_id("month-note", note["id"]), telegram_message(note))
                    for note in warnings.month_notes(property_id, now)
                ]
            except psycopg.Error:
                log("ai_manager_report:month_notes_not_read")
        for warning_id, body, kind in [
            *((item, text, "WARNING") for item, text in found),
            *((item, text, "NOTICE") for item, text in notices),
        ]:
            if warning_id in known:
                continue
            if _save(
                store,
                {"id": warning_id, "kind": kind, "telegram_user_id": owner, "body": body},
            ):
                result.warnings += 1
            known.append(warning_id)
        state["known"] = known[-KNOWN_KEEP:]
        state["warnings_at"] = now.isoformat()
        changed = True
    if changed:
        _save_state(status_directory, state)
    return result


def _after(last: str, now: datetime, gap: timedelta) -> bool:
    try:
        return now - datetime.fromisoformat(last) >= gap
    except (ValueError, TypeError):
        return True
