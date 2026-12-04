"""AI Manager step 2: the read-only questions the AI may ask the app (DL-262, DL-289).

Owner (AI staff thread, phase 5 agreed 21 Nov 2026): the AI Manager answers the Owner from fixed
questions only. The AI picks a question and its few inputs; this module runs it in one read-only
transaction and gives back plain rows. The AI never writes SQL, and the answers never hold phone
numbers, ID card photos, ID numbers, bank account numbers, notes, passwords or keys.

The questions read the bounded report functions, the tables the runtime role may already read,
and the definer functions of migration `20270824_450`. Each run first checks, in the database,
that the reader is an active person and the Property is theirs (`app.ai_manager_tool_scope`).
The Owner-only right is checked by the caller (step 5). Money is shown as exact USD text made
from integer cents ("$1,234.50"), never a float.

AI Manager upgrade step 2 (DL-289): four more questions read the review facts of migration
`20270918_474` (the team's work of a day and what needs attention now, by the app's fixed rules):
needs_attention, staff_work, repairs and ai_staff_work. Each gives only the areas the reader's
rights open in the app.

AI Manager upgrade step 3 (DL-289): the staff tasks given from the suggestion cards (migration
`20270920_475`) are one more area of the facts (TASKS: late tasks and Cannot do notes), and the
"staff_tasks" question lists them.
"""

from __future__ import annotations

import json
import re
from collections.abc import Callable, Iterator, Mapping
from contextlib import contextmanager
from dataclasses import dataclass
from datetime import date, datetime, timedelta
from typing import Any, Final, cast
from uuid import UUID
from zoneinfo import ZoneInfo

import psycopg
from psycopg.types.json import set_json_loads

from property_rental.access_control import (
    ACCOUNTANT_AI_BOOKS_CHECK_CAPABILITY,
    AI_OFFICE_CAPABILITY,
    UNITS_READ_CAPABILITY,
)

MAX_ROWS: Final = 50
BUILDING_TEXT_MAX: Final = 80


class AiManagerToolInputError(ValueError):
    """The AI asked with an input the question does not take. The message goes back to the AI."""


class AiManagerToolForbiddenError(PermissionError):
    """The reader is not an active person, or the Property is not theirs."""


class AiManagerToolUnavailableError(RuntimeError):
    """The database cannot answer now."""


@dataclass(frozen=True, slots=True)
class AiManagerTool:
    """One question: its name, what it answers (for the AI) and its inputs (JSON Schema)."""

    name: str
    description: str
    input_schema: Mapping[str, object]


def _schema(properties: Mapping[str, object]) -> dict[str, object]:
    return {"type": "object", "properties": dict(properties), "additionalProperties": False}


_BUILDING = {
    "type": "string",
    "maxLength": BUILDING_TEXT_MAX,
    "description": "Only this building (its name). Leave out for all buildings.",
}
_DAY = {"type": "string", "format": "date", "description": "A day as YYYY-MM-DD. Default today."}


def _within(default: int, minimum: int) -> dict[str, object]:
    return {
        "type": "integer",
        "minimum": minimum,
        "maximum": 365,
        "description": f"Number of days from today. Default {default}.",
    }


TOOLS: Final[tuple[AiManagerTool, ...]] = (
    AiManagerTool(
        "unpaid_rent",
        "Rent Invoices not fully paid after their Due Date: Unit, building, tenant name, "
        "Invoice number, Due Date, amount still owed and days late, most late first.",
        _schema(
            {
                "building": _BUILDING,
                "month": {
                    "type": "string",
                    "pattern": "^[0-9]{4}-[0-9]{2}$",
                    "description": "Only Rent due in this month, as YYYY-MM.",
                },
                "include_not_yet_due": {
                    "type": "boolean",
                    "description": "Also show unpaid Rent whose Due Date has not passed.",
                },
            }
        ),
    ),
    AiManagerTool(
        "free_units",
        "Units for rent that are free today, and (with within_days) Units whose Lease ends "
        "soon with no next Lease or Reservation: Unit, building, type, monthly Rent, free from.",
        _schema({"building": _BUILDING, "within_days": _within(0, 0)}),
    ),
    AiManagerTool(
        "money_received",
        "Payments received (not reversed) in a date range: totals by day and payment method, "
        "totals by method and the grand total.",
        _schema(
            {
                "date_from": {**_DAY, "description": "First day, YYYY-MM-DD. Default today."},
                "date_to": {**_DAY, "description": "Last day, YYYY-MM-DD. Default date_from."},
            }
        ),
    ),
    AiManagerTool(
        "leases_ending",
        "Signed Leases that end within the next days: Unit, building, tenant name, end date, "
        "days left, monthly Rent and whether a renewal is drafted.",
        _schema({"building": _BUILDING, "within_days": _within(30, 1)}),
    ),
    AiManagerTool(
        "open_problems",
        "Problem reports not yet done or closed: number, Unit or place, building, problem "
        "type, urgent, status, days open and the planned visit day.",
        _schema(
            {
                "building": _BUILDING,
                "urgent_only": {"type": "boolean", "description": "Only urgent problems."},
            }
        ),
    ),
    AiManagerTool(
        "staff_reports",
        "Staff reports of one day: cleaning and technical daily checks sent and not sent, "
        "caretaker patrol rounds done, missed and still to come, caretaker shift checks, "
        "problems and incidents written by staff, and housekeeping tasks not done.",
        _schema({"date": _DAY}),
    ),
    AiManagerTool(
        "todays_moves",
        "Moves on one day: Leases starting and ending, move-ins recorded, short-stay "
        "check-ins and check-outs.",
        _schema({"date": _DAY}),
    ),
    AiManagerTool(
        "parking",
        "Parking today: spaces, places taken and free by building, and parking that ends "
        "within the next days.",
        _schema({"within_days": _within(30, 1)}),
    ),
    AiManagerTool(
        "needs_attention",
        "Work that needs attention now, by the app's fixed rules, most urgent first: old "
        "repairs, repeat problems, cleaning before a guest, unanswered hand-overs, waiting "
        "expenses, absent or late staff, checks not sent, missing meter readings, Books check.",
        _schema({}),
    ),
    AiManagerTool(
        "staff_work",
        "Staff work of one day: daily checks sent and not sent, patrol rounds missed, "
        "cleaning done and not done, attendance (worked, late, absent, on leave), expense "
        "requests, meter readings missing, and the staff lines that need attention now.",
        _schema({"date": _DAY}),
    ),
    AiManagerTool(
        "repairs",
        "Repairs: new, done and still open today, Problem reports open too long, and the same "
        "problem coming back in one Unit.",
        _schema({}),
    ),
    AiManagerTool(
        "ai_staff_work",
        "AI staff work of one day: Tenant helper and Front desk AI answers and hand-overs, "
        "hand-overs still waiting for a person, Accountant AI bill readings and the Books "
        "check, and the AI staff lines that need attention now.",
        _schema({"date": _DAY}),
    ),
    AiManagerTool(
        "staff_tasks",
        "Staff tasks given from the AI Manager's cards: open, late, done and cannot do (with "
        "the note), with the task number, the employee, the due day and who gave it.",
        _schema({}),
    ),
)
TOOL_NAMES: Final = tuple(tool.name for tool in TOOLS)
# AI Manager upgrade (DL-288): the app right each question needs when the Manager asks; the same
# right opens the matching screen in the app. A question the Manager has no right for is
# answered "This is for the Owner only".
TOOL_RIGHTS: Final[dict[str, str]] = {
    "unpaid_rent": "invoices.read",
    "free_units": UNITS_READ_CAPABILITY,
    "money_received": "payments.read",
    "leases_ending": "leases.read",
    "open_problems": "problem_reports.read",
    "staff_reports": "hr.employees.read",
    "todays_moves": "leases.read",
    "parking": UNITS_READ_CAPABILITY,
    "needs_attention": AI_OFFICE_CAPABILITY,
    "staff_work": "hr.employees.read",
    "repairs": "problem_reports.read",
    "ai_staff_work": AI_OFFICE_CAPABILITY,
    "staff_tasks": AI_OFFICE_CAPABILITY,
}
# AI Manager upgrade step 2 (DL-289): the app right that opens each area of the review facts.
# A review or an answer leaves out every area the reader's rights do not open.
AREA_RIGHTS: Final[dict[str, str]] = {
    "REPAIRS": "problem_reports.read",
    "CLEANING": "short_stays.read",
    "CHECKS": "hr.employees.read",
    "ATTENDANCE": "hr.attendance.read",
    "EXPENSES": "expenses.approve",
    "AI_STAFF": "telegram.contact",
    "METERS": "utility.read",
    "BOOKS": ACCOUNTANT_AI_BOOKS_CHECK_CAPABILITY,
    "TASKS": AI_OFFICE_CAPABILITY,
    "QUESTIONS": AI_OFFICE_CAPABILITY,
}
FACTS_READ: Final = "SELECT app.ai_manager_review_facts(%s, %s, %s::uuid[], %s, %s)"
TASK_FACTS_READ: Final = "SELECT app.ai_manager_task_facts(%s, %s, %s::uuid[], %s, %s)"
STAFF_TASKS_READ: Final = "SELECT app.ai_manager_staff_tasks(%s, %s, %s::uuid[], %s)"
QUESTION_FACTS_READ: Final = "SELECT app.ai_manager_question_facts(%s, %s, %s::uuid[], %s, %s)"
ANSWER_KEYS: Final = ("employee", "status", "answer", "note", "time")


def with_tasks(facts: Mapping[str, Any], tasks: Mapping[str, Any] | None) -> dict[str, Any]:
    """The review facts with the staff tasks' area added (DL-289), most urgent first again."""
    if not tasks:
        return dict(facts)
    team = facts.get("team")
    items = facts.get("items")
    task_team = tasks.get("team")
    task_items = tasks.get("items")
    merged = [
        item
        for item in [
            *(items if isinstance(items, list) else ()),
            *(task_items if isinstance(task_items, list) else ()),
        ]
        if isinstance(item, dict)
    ]
    merged.sort(
        key=lambda item: (int(item.get("rank") or 0), str(item.get("since")), str(item.get("key")))
    )
    return {
        **facts,
        "team": {
            **(team if isinstance(team, dict) else {}),
            **(task_team if isinstance(task_team, dict) else {}),
        },
        "items": merged,
    }


def with_questions(facts: Mapping[str, Any], questions: Mapping[str, Any] | None) -> dict[str, Any]:
    """The review facts with the AI Manager's questions to employees (DL-290): the QUESTIONS area
    counts them, and each needs-attention line someone was asked about carries the answer (or
    that there was none). A line shows its answer only to a reader who sees the line."""
    if not questions:
        return dict(facts)
    team = facts.get("team")
    items = facts.get("items")
    answers = questions.get("answers")
    answers = answers if isinstance(answers, dict) else {}
    question_team = questions.get("team")
    marked = []
    for item in items if isinstance(items, list) else ():
        if not isinstance(item, dict):
            continue
        asked = answers.get(str(item.get("key")))
        if isinstance(asked, dict):
            item = {**item, "asked": {key: asked.get(key) for key in ANSWER_KEYS}}
        marked.append(item)
    return {
        **facts,
        "team": {
            **(team if isinstance(team, dict) else {}),
            **(question_team if isinstance(question_team, dict) else {}),
        },
        "items": marked,
    }


def usd(cents: int | None) -> str | None:
    """Exact USD text from integer cents: 123450 -> "$1,234.50"."""
    if cents is None:
        return None
    sign = "-" if cents < 0 else ""
    whole, part = divmod(abs(int(cents)), 100)
    return f"{sign}${whole:,}.{part:02d}"


@dataclass(frozen=True, slots=True)
class _Context:
    connection: psycopg.Connection[tuple[object, ...]]
    actor_id: UUID
    property_id: UUID
    today: date
    zone: ZoneInfo
    buildings: dict[UUID, str]
    now: datetime

    def rows(self, statement: str, values: tuple[object, ...] = ()) -> list[dict[str, Any]]:
        cursor = self.connection.execute(statement, values)
        names = [column.name for column in cursor.description or ()]
        return [dict(zip(names, row, strict=True)) for row in cursor.fetchall()]

    def report(self, read: str, where: str = "", values: tuple[object, ...] = ()) -> list[Any]:
        # `read` is one of the fixed report functions named in this module, never AI text.
        return self.rows(
            f"SELECT * FROM app.{read}(%s,%s,%s::uuid[]) AS row {where}",
            (self.actor_id, self.property_id, [self.property_id], *values),
        )

    def building(self, building_id: object) -> str | None:
        return self.buildings.get(cast(UUID, building_id)) if building_id else None


def _check_keys(arguments: Mapping[str, object], allowed: tuple[str, ...]) -> None:
    unknown = sorted(set(arguments) - set(allowed))
    if unknown:
        raise AiManagerToolInputError(
            f"Unknown input {', '.join(unknown)}. Inputs: {', '.join(allowed) or 'none'}."
        )


def _flag(arguments: Mapping[str, object], key: str) -> bool:
    value = arguments.get(key, False)
    if not isinstance(value, bool):
        raise AiManagerToolInputError(f"{key} must be true or false.")
    return value


def _days(arguments: Mapping[str, object], key: str, default: int, low: int, high: int) -> int:
    value = arguments.get(key, default)
    if isinstance(value, bool) or not isinstance(value, int) or not low <= value <= high:
        raise AiManagerToolInputError(f"{key} must be a whole number from {low} to {high}.")
    return value


def _day(arguments: Mapping[str, object], key: str, default: date, context: _Context) -> date:
    value = arguments.get(key)
    if value is None:
        return default
    if not isinstance(value, str) or not re.fullmatch(r"\d{4}-\d{2}-\d{2}", value):
        raise AiManagerToolInputError(f"{key} must be a day as YYYY-MM-DD.")
    try:
        day = date.fromisoformat(value)
    except ValueError as exc:
        raise AiManagerToolInputError(f"{key} is not a real day.") from exc
    if abs((day - context.today).days) > 3 * 366:
        raise AiManagerToolInputError(f"{key} must be within 3 years of today.")
    return day


def _building(arguments: Mapping[str, object], context: _Context) -> UUID | None:
    value = arguments.get("building")
    if value is None:
        return None
    if not isinstance(value, str) or not value.strip() or len(value) > BUILDING_TEXT_MAX:
        raise AiManagerToolInputError("building must be a building name.")
    wanted = value.strip().casefold()
    for building_id, name in context.buildings.items():
        if name.casefold() == wanted:
            return building_id
    names = ", ".join(sorted(context.buildings.values())) or "none"
    raise AiManagerToolInputError(f"Unknown building. Buildings: {names}.")


def _page(rows: list[dict[str, Any]]) -> dict[str, object]:
    return {"count": len(rows), "rows": rows[:MAX_ROWS], "more_not_shown": len(rows) > MAX_ROWS}


def _units(context: _Context) -> dict[UUID, dict[str, Any]]:
    rows = context.rows(
        "SELECT id, unit_number, unit_type, building_id, status, "
        "default_monthly_rent_usd_cents FROM app.units WHERE property_id = %s",
        (context.property_id,),
    )
    return {cast(UUID, row["id"]): row for row in rows}


def _unpaid_rent(context: _Context, arguments: Mapping[str, object]) -> dict[str, object]:
    _check_keys(arguments, ("building", "month", "include_not_yet_due"))
    building = _building(arguments, context)
    month = arguments.get("month")
    if month is not None and (
        not isinstance(month, str) or not re.fullmatch(r"\d{4}-(0[1-9]|1[0-2])", month)
    ):
        raise AiManagerToolInputError("month must be YYYY-MM.")
    not_yet_due = _flag(arguments, "include_not_yet_due")
    units = _units(context)
    found = context.report(
        "report_invoice_register",
        "WHERE row.primary_category = 'RENT' AND row.status IN ('UNPAID', 'PARTIALLY_PAID') "
        "AND row.owed_usd_cents > 0 ORDER BY row.due_date, row.invoice_number",
    )
    rows: list[dict[str, Any]] = []
    total = 0
    for invoice in found:
        unit = units.get(invoice["unit_id"]) or {}
        if building is not None and unit.get("building_id") != building:
            continue
        if month is not None and invoice["due_date"].strftime("%Y-%m") != month:
            continue
        if not not_yet_due and invoice["due_date"] >= context.today:
            continue
        total += int(invoice["owed_usd_cents"])
        rows.append(
            {
                "unit": unit.get("unit_number"),
                "building": context.building(unit.get("building_id")),
                "tenant": invoice["customer_name"],
                "invoice": invoice["invoice_number"],
                "due_date": invoice["due_date"].isoformat(),
                "owed": usd(invoice["owed_usd_cents"]),
                "days_late": max((context.today - invoice["due_date"]).days, 0),
            }
        )
    rows.sort(key=lambda row: (-row["days_late"], str(row["unit"])))
    return {**_page(rows), "total_owed": usd(total)}


def _free_units(context: _Context, arguments: Mapping[str, object]) -> dict[str, object]:
    _check_keys(arguments, ("building", "within_days"))
    building = _building(arguments, context)
    within = _days(arguments, "within_days", 0, 0, 365)
    units = _units(context)
    later = {
        cast(UUID, row["unit_id"]): cast(date, row["start_date"])
        for row in context.rows(
            "SELECT lease.unit_id, max(lease.start_date) AS start_date FROM app.leases AS lease "
            "JOIN app.units AS unit ON unit.id = lease.unit_id "
            "WHERE unit.property_id = %s AND lease.status IN ('SIGNED', 'DRAFTED') "
            "GROUP BY lease.unit_id",
            (context.property_id,),
        )
    }
    reserved = {
        cast(UUID, row["unit_id"])
        for row in context.rows(
            "SELECT reservation.unit_id FROM app.reservations AS reservation "
            "JOIN app.units AS unit ON unit.id = reservation.unit_id "
            "WHERE unit.property_id = %s AND reservation.status = 'ACTIVE'",
            (context.property_id,),
        )
    }
    rows: list[dict[str, Any]] = []
    not_ready: list[dict[str, Any]] = []
    for place in context.report("report_unit_occupancy"):
        unit = units.get(place["unit_id"]) or {}
        if building is not None and unit.get("building_id") != building:
            continue
        status = place["unit_status"]
        free_from: date | None = None
        if status in ("VACANT", "CLEANING"):
            free_from = context.today
        elif status in ("UNDER_MAINTENANCE", "OUT_OF_SERVICE"):
            not_ready.append({"unit": unit.get("unit_number"), "status": status})
            continue
        elif within and place["lease_id"] is not None and place["until_date"] is not None:
            ends = cast(date, place["until_date"])
            next_lease = later.get(cast(UUID, place["unit_id"]))
            has_next = next_lease is not None and next_lease > ends
            if ends < context.today + timedelta(days=within) and not has_next:
                if place["unit_id"] not in reserved:
                    free_from = ends + timedelta(days=1)
        if free_from is None:
            continue
        rows.append(
            {
                "unit": unit.get("unit_number"),
                "building": context.building(unit.get("building_id")),
                "type": unit.get("unit_type"),
                "monthly_rent": usd(unit.get("default_monthly_rent_usd_cents")),
                "free_from": free_from.isoformat(),
                "now": status,
            }
        )
    rows.sort(key=lambda row: (row["free_from"], str(row["unit"])))
    return {**_page(rows), "not_ready_units": not_ready}


def _money_received(context: _Context, arguments: Mapping[str, object]) -> dict[str, object]:
    _check_keys(arguments, ("date_from", "date_to"))
    first = _day(arguments, "date_from", context.today, context)
    last = _day(arguments, "date_to", first, context)
    if last < first or (last - first).days > 366:
        raise AiManagerToolInputError("date_to must be on or after date_from, at most 366 days.")
    payments = context.report(
        "report_payment_register",
        "WHERE row.status = 'RECEIVED' AND row.payment_date BETWEEN %s AND %s "
        "ORDER BY row.payment_date, row.method_name",
        (first, last),
    )
    by_day: dict[tuple[date, str], list[int]] = {}
    by_method: dict[str, list[int]] = {}
    for payment in payments:
        method = str(payment["method_name"])
        amount = int(payment["amount_usd_cents"])
        for bucket in (
            by_day.setdefault((payment["payment_date"], method), [0, 0]),
            by_method.setdefault(method, [0, 0]),
        ):
            bucket[0] += 1
            bucket[1] += amount
    rows = [
        {"date": day.isoformat(), "method": method, "payments": count, "amount": usd(cents)}
        for (day, method), (count, cents) in sorted(by_day.items())
    ]
    total = sum(cents for _count, cents in by_method.values())
    return {
        "date_from": first.isoformat(),
        "date_to": last.isoformat(),
        **_page(rows),
        "by_method": [
            {"method": method, "payments": count, "amount": usd(cents)}
            for method, (count, cents) in sorted(by_method.items())
        ],
        "payments": len(payments),
        "total": usd(total),
    }


def _leases_ending(context: _Context, arguments: Mapping[str, object]) -> dict[str, object]:
    _check_keys(arguments, ("building", "within_days"))
    building = _building(arguments, context)
    within = _days(arguments, "within_days", 30, 1, 365)
    units = _units(context)
    leases = context.report(
        "report_lease_dates",
        "WHERE row.status = 'SIGNED' AND row.end_date BETWEEN %s AND %s "
        "ORDER BY row.end_date, row.lease_id",
        (context.today, context.today + timedelta(days=within)),
    )
    rows: list[dict[str, Any]] = []
    for lease in leases:
        unit = units.get(lease["unit_id"]) or {}
        if building is not None and unit.get("building_id") != building:
            continue
        rows.append(
            {
                "unit": unit.get("unit_number"),
                "building": context.building(unit.get("building_id")),
                "tenant": lease["customer_name"],
                "end_date": lease["end_date"].isoformat(),
                "days_left": (lease["end_date"] - context.today).days,
                "monthly_rent": usd(lease["monthly_rent_usd_cents"]),
                "renewal_drafted": bool(lease["renewal_drafted"]),
            }
        )
    return _page(rows)


def _open_problems(context: _Context, arguments: Mapping[str, object]) -> dict[str, object]:
    _check_keys(arguments, ("building", "urgent_only"))
    building = _building(arguments, context)
    urgent_only = _flag(arguments, "urgent_only")
    found = context.rows(
        "SELECT report.report_number, report.kind, unit.unit_number, unit.building_id, "
        "place.name_en AS place, report.floor_label, kind.name_en AS problem_type, "
        "(report.urgent OR report.always_urgent) AS urgent, report.status, "
        "report.created_at, report.visit_on "
        "FROM app.problem_reports AS report "
        "LEFT JOIN app.units AS unit ON unit.id = report.unit_id "
        "LEFT JOIN app.problem_places AS place ON place.id = report.problem_place_id "
        "LEFT JOIN app.problem_types AS kind ON kind.id = report.problem_type_id "
        "WHERE report.property_id = %s "
        "AND report.status NOT IN ('DONE', 'CLOSED', 'NOT_ACCEPTED', 'JOINED') "
        "ORDER BY (report.urgent OR report.always_urgent) DESC, report.created_at, "
        "report.report_number",
        (context.property_id,),
    )
    rows: list[dict[str, Any]] = []
    for problem in found:
        if urgent_only and not problem["urgent"]:
            continue
        if building is not None and problem["building_id"] != building:
            continue
        if problem["kind"] == "UNIT":
            where = f"Unit {problem['unit_number']}"
        else:
            where = " ".join(
                part
                for part in (
                    problem["place"],
                    problem["floor_label"] and f"floor {problem['floor_label']}",
                )
                if part
            )
        opened = problem["created_at"].astimezone(context.zone).date()
        rows.append(
            {
                "number": problem["report_number"],
                "where": where,
                "building": context.building(problem["building_id"]),
                "type": problem["problem_type"],
                "urgent": bool(problem["urgent"]),
                "status": problem["status"],
                "days_open": (context.today - opened).days,
                "visit_on": problem["visit_on"].isoformat() if problem["visit_on"] else None,
            }
        )
    return {**_page(rows), "urgent": sum(1 for row in rows if row["urgent"])}


def _staff_reports(context: _Context, arguments: Mapping[str, object]) -> dict[str, object]:
    _check_keys(arguments, ("date",))
    day = _day(arguments, "date", context.today, context)
    if day > context.today:
        raise AiManagerToolInputError("date cannot be after today.")
    row = context.connection.execute(
        "SELECT app.ai_manager_tool_staff_day(%s,%s,%s::uuid[],%s)",
        (context.actor_id, context.property_id, [context.property_id], day),
    ).fetchone()
    if row is None or not isinstance(row[0], dict):
        raise AiManagerToolUnavailableError("Staff reports answer is invalid")
    return cast(dict[str, object], row[0])


def _todays_moves(context: _Context, arguments: Mapping[str, object]) -> dict[str, object]:
    _check_keys(arguments, ("date",))
    day = _day(arguments, "date", context.today, context)
    units = _units(context)

    def place(unit_id: object) -> dict[str, object]:
        unit = units.get(cast(UUID, unit_id)) or {}
        return {
            "unit": unit.get("unit_number"),
            "building": context.building(unit.get("building_id")),
        }

    leases = context.rows(
        "SELECT lease.unit_id, customer.legal_name AS tenant, lease.status, lease.start_date, "
        "lease.end_date, lease.actual_termination_date FROM app.leases AS lease "
        "JOIN app.units AS unit ON unit.id = lease.unit_id "
        "JOIN app.customers AS customer ON customer.id = lease.primary_tenant_id "
        "WHERE unit.property_id = %(property)s AND ("
        "(lease.status IN ('SIGNED', 'TERMINATED') AND lease.start_date = %(day)s) OR "
        "(lease.status = 'SIGNED' AND lease.end_date = %(day)s) OR "
        "(lease.status = 'TERMINATED' AND lease.actual_termination_date = %(day)s)) "
        "ORDER BY unit.unit_number",
        cast(Any, {"property": context.property_id, "day": day}),
    )
    move_ins = context.rows(
        "SELECT move_in.unit_id, customer.legal_name AS tenant FROM app.lease_move_ins AS move_in "
        "JOIN app.leases AS lease ON lease.id = move_in.lease_id "
        "JOIN app.customers AS customer ON customer.id = lease.primary_tenant_id "
        "WHERE move_in.property_id = %s AND move_in.actual_move_in_date = %s",
        (context.property_id, day),
    )
    stays = context.rows(
        "SELECT booking.unit_id, booking.booking_number, customer.legal_name AS guest, "
        "booking.status, booking.check_in_on, booking.check_out_on, booking.guest_count "
        "FROM app.short_stay_bookings AS booking "
        "JOIN app.customers AS customer ON customer.id = booking.customer_id "
        "WHERE booking.property_id = %(property)s "
        "AND booking.status IN ('BOOKED', 'CHECKED_IN', 'CHECKED_OUT') "
        "AND (booking.check_in_on = %(day)s OR booking.check_out_on = %(day)s) "
        "ORDER BY booking.booking_number",
        cast(Any, {"property": context.property_id, "day": day}),
    )

    def stay(row: dict[str, Any]) -> dict[str, object]:
        return {
            **place(row["unit_id"]),
            "booking": row["booking_number"],
            "guest": row["guest"],
            "guests": row["guest_count"],
            "status": row["status"],
        }

    return {
        "date": day.isoformat(),
        "leases_starting": [
            {**place(row["unit_id"]), "tenant": row["tenant"]}
            for row in leases
            if row["start_date"] == day
        ],
        "leases_ending": [
            {
                **place(row["unit_id"]),
                "tenant": row["tenant"],
                "ended_early": row["status"] == "TERMINATED",
            }
            for row in leases
            if row["start_date"] != day
            and (row["end_date"] == day or row["actual_termination_date"] == day)
        ],
        "move_ins_recorded": [
            {**place(row["unit_id"]), "tenant": row["tenant"]} for row in move_ins
        ],
        "short_stay_check_ins": [stay(row) for row in stays if row["check_in_on"] == day],
        "short_stay_check_outs": [stay(row) for row in stays if row["check_out_on"] == day],
    }


def _parking(context: _Context, arguments: Mapping[str, object]) -> dict[str, object]:
    _check_keys(arguments, ("within_days",))
    within = _days(arguments, "within_days", 30, 1, 365)
    row = context.connection.execute(
        "SELECT app.parking_spaces(%s, %s)", (context.property_id, context.today)
    ).fetchone()
    spaces = cast(list[dict[str, Any]], row[0] if row else [])
    by_building: dict[str, list[int]] = {}
    ending: list[dict[str, Any]] = []
    last_day = context.today + timedelta(days=within)
    for space in spaces:
        name = context.building(UUID(space["building_id"])) if space["building_id"] else None
        bucket = by_building.setdefault(name or "No building", [0, 0, 0])
        holds = space["holds"]
        bucket[0] += 1
        bucket[1] += int(space["parking_capacity"])
        bucket[2] += len(holds)
        for hold in holds:
            until = hold["held_until"]
            if until is not None and date.fromisoformat(until) <= last_day:
                ending.append(
                    {
                        "space": space["unit_number"],
                        "building": name,
                        "customer": hold["customer_name"],
                        "room_unit": hold["room_unit_number"],
                        "kind": hold["hold_kind"],
                        "ends": until,
                        "days_left": (date.fromisoformat(until) - context.today).days,
                    }
                )
    ending.sort(key=lambda hold: (hold["ends"], str(hold["space"])))
    return {
        "buildings": [
            {
                "building": name,
                "spaces": spaces_count,
                "places": capacity,
                "taken": taken,
                "free": max(capacity - taken, 0),
            }
            for name, (spaces_count, capacity, taken) in sorted(by_building.items())
        ],
        "ending": ending[:MAX_ROWS],
        "ending_count": len(ending),
    }


def shown_item(item: Mapping[str, Any]) -> dict[str, Any]:
    """One needs-attention line as the AI and the reader see it: money as USD text, no sort
    time."""
    shown = {key: value for key, value in item.items() if key not in ("since", "rank")}
    if "amount_usd_cents" in shown:
        shown["amount"] = usd(cast(int | None, shown.pop("amount_usd_cents")))
    return shown


def visible_facts(facts: Mapping[str, Any], rights: frozenset[str]) -> dict[str, Any]:
    """The review facts with only the areas the given rights open (DL-289)."""
    areas = {area for area, right in AREA_RIGHTS.items() if right in rights}
    team = facts.get("team")
    items = facts.get("items")
    return {
        **facts,
        "team": {
            area: value
            for area, value in (team.items() if isinstance(team, dict) else ())
            if area in areas
        },
        "items": [
            item
            for item in (items if isinstance(items, list) else ())
            if isinstance(item, dict) and item.get("area") in areas
        ],
    }


def _facts(context: _Context, day: date, areas: tuple[str, ...]) -> dict[str, object]:
    values = (context.actor_id, context.property_id, [context.property_id], context.now, day)
    row = context.connection.execute(FACTS_READ, values).fetchone()
    tasks = context.connection.execute(TASK_FACTS_READ, values).fetchone()
    questions = context.connection.execute(QUESTION_FACTS_READ, values).fetchone()
    if row is None or not isinstance(row[0], dict):
        raise AiManagerToolUnavailableError("Review facts answer is invalid")
    found = with_questions(
        with_tasks(row[0], tasks[0] if tasks is not None and isinstance(tasks[0], dict) else None),
        questions[0] if questions is not None and isinstance(questions[0], dict) else None,
    )
    held = context.connection.execute(
        "SELECT coalesce(array_agg(DISTINCT held.capability_id), '{}') "
        "FROM app.actor_capability_grants(%s) AS held WHERE held.property_id = %s",
        (context.actor_id, context.property_id),
    ).fetchone()
    names = held[0] if held is not None and isinstance(held[0], list) else []
    facts = visible_facts(found, frozenset(str(name) for name in names))
    team = cast(dict[str, Any], facts["team"])
    rows = [shown_item(item) for item in facts["items"] if item.get("area") in areas]
    return {
        "date": day.isoformat(),
        "work": {area: team[area] for area in areas if area in team},
        "needs_attention": {"count": len(rows), "rows": rows[:MAX_ROWS]},
    }


def _past_day(arguments: Mapping[str, object], context: _Context) -> date:
    _check_keys(arguments, ("date",))
    day = _day(arguments, "date", context.today, context)
    if day > context.today or day < context.today - timedelta(days=366):
        raise AiManagerToolInputError("date must be today or within the last year.")
    return day


def _needs_attention(context: _Context, arguments: Mapping[str, object]) -> dict[str, object]:
    _check_keys(arguments, ())
    found = _facts(context, context.today, tuple(AREA_RIGHTS))
    return cast(dict[str, object], found["needs_attention"])


def _staff_work(context: _Context, arguments: Mapping[str, object]) -> dict[str, object]:
    day = _past_day(arguments, context)
    return _facts(context, day, ("CHECKS", "CLEANING", "ATTENDANCE", "EXPENSES", "METERS"))


def _repairs(context: _Context, arguments: Mapping[str, object]) -> dict[str, object]:
    _check_keys(arguments, ())
    return _facts(context, context.today, ("REPAIRS",))


def _ai_staff_work(context: _Context, arguments: Mapping[str, object]) -> dict[str, object]:
    day = _past_day(arguments, context)
    return _facts(context, day, ("AI_STAFF", "BOOKS"))


def _staff_tasks(context: _Context, arguments: Mapping[str, object]) -> dict[str, object]:
    _check_keys(arguments, ())
    row = context.connection.execute(
        STAFF_TASKS_READ,
        (context.actor_id, context.property_id, [context.property_id], context.now),
    ).fetchone()
    rows = row[0] if row is not None and isinstance(row[0], list) else None
    if rows is None:
        raise AiManagerToolUnavailableError("Staff tasks answer is invalid")
    return {"count": len(rows), "rows": rows[:MAX_ROWS]}


_HANDLERS: Final[Mapping[str, Callable[[_Context, Mapping[str, object]], dict[str, object]]]] = {
    "unpaid_rent": _unpaid_rent,
    "free_units": _free_units,
    "money_received": _money_received,
    "leases_ending": _leases_ending,
    "open_problems": _open_problems,
    "staff_reports": _staff_reports,
    "todays_moves": _todays_moves,
    "parking": _parking,
    "needs_attention": _needs_attention,
    "staff_work": _staff_work,
    "repairs": _repairs,
    "ai_staff_work": _ai_staff_work,
    "staff_tasks": _staff_tasks,
}
assert tuple(_HANDLERS) == TOOL_NAMES


def _exact_json(value: str | bytes) -> object:
    return json.loads(value, parse_float=str)


@dataclass(frozen=True, slots=True)
class PostgresAiManagerTools:
    """Runs one question in one read-only transaction as the given person."""

    database_url: str

    @contextmanager
    def _read(self) -> Iterator[psycopg.Connection[tuple[object, ...]]]:
        try:
            with psycopg.connect(self.database_url, connect_timeout=3) as connection:
                connection.execute("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY")
                connection.execute("SET LOCAL lock_timeout='3000ms'")
                connection.execute("SET LOCAL statement_timeout='15000ms'")
                connection.execute("SET LOCAL TIME ZONE 'UTC'")
                set_json_loads(_exact_json, connection)
                yield connection
        except psycopg.Error as exc:
            if exc.sqlstate == "42501":
                raise AiManagerToolForbiddenError("The AI Manager may not read this") from exc
            raise AiManagerToolUnavailableError("The app cannot answer now") from exc

    def run(
        self, actor_id: UUID, property_id: UUID, name: str, arguments: Mapping[str, object]
    ) -> dict[str, object]:
        """The answer to one question. Raises `AiManagerToolInputError` (tell the AI),
        `AiManagerToolForbiddenError` or `AiManagerToolUnavailableError`."""
        if name not in _HANDLERS:
            raise AiManagerToolInputError(f"Unknown question. Questions: {', '.join(TOOL_NAMES)}.")
        with self._read() as connection:
            return answer(connection, actor_id, property_id, name, arguments)


def answer(
    connection: psycopg.Connection[tuple[object, ...]],
    actor_id: UUID,
    property_id: UUID,
    name: str,
    arguments: Mapping[str, object],
) -> dict[str, object]:
    """One question on an open (read-only) transaction, with the day it is for."""
    handler = _HANDLERS.get(name)
    if handler is None:
        raise AiManagerToolInputError(f"Unknown question. Questions: {', '.join(TOOL_NAMES)}.")
    if not isinstance(arguments, Mapping):
        raise AiManagerToolInputError("Inputs must be an object.")
    row = connection.execute(
        "SELECT app.ai_manager_tool_scope(%s,%s,%s::uuid[])",
        (actor_id, property_id, [property_id]),
    ).fetchone()
    if row is None or not isinstance(row[0], dict):
        raise AiManagerToolUnavailableError("The app cannot answer now")
    scope = cast(dict[str, str], row[0])
    buildings = {
        cast(UUID, building_id): str(name_en)
        for building_id, name_en in connection.execute(
            "SELECT id, name_en FROM app.buildings WHERE property_id = %s "
            "ORDER BY sort_order, name_en",
            (property_id,),
        ).fetchall()
    }
    context = _Context(
        connection,
        actor_id,
        property_id,
        date.fromisoformat(scope["today"]),
        ZoneInfo(scope["timezone"]),
        buildings,
        datetime.fromisoformat(scope["now"]),
    )
    return {
        "question": name,
        "today": scope["today"],
        "as_of": scope["now"],
        **handler(context, arguments),
    }
