"""AI Manager step 6 (DL-266): the morning report and the warnings are made by the app without
AI, once each, and only urgent problems are sent in the quiet hours."""

from __future__ import annotations

from collections.abc import Mapping
from datetime import UTC, date, datetime, timedelta
from pathlib import Path
from typing import Any
from uuid import UUID

import psycopg
import pytest

from property_rental import ai_manager_report as report
from property_rental.ai_manager_tools import AiManagerToolUnavailableError

OWNER = 4242
ACTOR = UUID("00000000-0000-4000-8000-000000000001")
PROPERTY = UUID("00000000-0000-4000-8000-000000000002")
PAYMENT = UUID("00000000-0000-4000-8000-000000000003")
PROBLEM = UUID("00000000-0000-4000-8000-000000000004")


def cambodia(hour: int, minute: int = 0, day: int = 22) -> datetime:
    """A Cambodia time (UTC+7) as the UTC moment the job sees."""
    return datetime(2026, 11, day, hour, minute, tzinfo=UTC) - timedelta(hours=7)


ANSWERS: dict[str, dict[str, Any]] = {
    "money_received": {
        "total": "$1,250.00",
        "payments": 3,
        "by_method": [
            {"method": "ABA QR", "payments": 2, "amount": "$900.00"},
            {"method": "Cash", "payments": 1, "amount": "$350.00"},
        ],
    },
    "unpaid_rent": {
        "count": 7,
        "total_owed": "$2,450.00",
        "rows": [
            {"unit": f"U10{n}", "tenant": f"Tenant {n}", "owed": "$350.00", "days_late": 9 - n}
            for n in range(1, 8)
        ],
    },
    "todays_moves": {
        "leases_starting": [{"unit": "U204"}],
        "leases_ending": [],
        "short_stay_check_ins": [{"unit": "U301"}, {"unit": "U302"}],
        "short_stay_check_outs": [],
    },
    "free_units": {"count": 2, "rows": [{"unit": "U101"}, {"unit": "U305"}]},
    "leases_ending": {"count": 1, "rows": [{"unit": "U201", "end_date": "2026-12-10"}]},
    "open_problems": {
        "count": 2,
        "urgent": 1,
        "rows": [
            {
                "number": "PR1",
                "where": "Unit U102",
                "type": "Water leak",
                "urgent": True,
                "days_open": 0,
            },
            {"number": "PR2", "where": "Lobby", "type": "Light", "urgent": False, "days_open": 3},
        ],
    },
    "staff_reports": {
        "daily_checks": [
            {"kind": "CLEANING", "not_sent": ["Sophea"]},
            {"kind": "TECHNICAL", "not_sent": []},
        ],
        "caretakers": {
            "rounds_missed": [{"shift": "Night", "time": "02:00"}],
            "shift_checks_missing": [],
        },
        "housekeeping": {"to_do": 1},
    },
}


class FakeTools:
    def __init__(self, broken: tuple[str, ...] = ()) -> None:
        self.broken = broken
        self.calls: list[tuple[str, dict[str, object]]] = []

    def run(
        self, actor_id: UUID, property_id: UUID, name: str, arguments: Mapping[str, object]
    ) -> dict[str, object]:
        assert (actor_id, property_id) == (ACTOR, PROPERTY)
        self.calls.append((name, dict(arguments)))
        if name in self.broken:
            raise AiManagerToolUnavailableError("down")
        return ANSWERS[name]


class FakeWarnings:
    def __init__(self) -> None:
        self.payments: list[dict[str, Any]] = []
        self.problems: list[dict[str, Any]] = []
        self.asked: list[str] = []
        self.fail = False
        self.helper: dict[str, Any] = {"enabled": False, "monthly_limit_usd_cents": 3000}
        self.helper_cost = 0
        self.desk: dict[str, Any] = {"enabled": False, "monthly_limit_usd_cents": 2000}
        self.desk_cost = 0
        self.accountant: dict[str, Any] = {"enabled": False, "monthly_limit_usd_cents": 2000}
        self.accountant_cost = 0
        self.books: dict[str, Any] | None = None
        self.books_down = False
        self.notes: list[dict[str, Any]] = []
        self.notes_down = False
        self.notes_read = 0
        self.not_taken: list[dict[str, Any]] = []

    def big_payments(
        self, actor_id: UUID, property_id: UUID, since: date, min_cents: int
    ) -> list[dict[str, Any]]:
        self.asked.append(f"payments since {since} from {min_cents}")
        if self.fail:
            raise psycopg.OperationalError("down")
        return self.payments

    def urgent_problems(
        self, actor_id: UUID, property_id: UUID, since: datetime
    ) -> list[dict[str, Any]]:
        self.asked.append("problems")
        if self.fail:
            raise psycopg.OperationalError("down")
        return self.problems

    def urgent_not_taken(
        self, actor_id: UUID, property_id: UUID, made_before: datetime, since: datetime
    ) -> list[dict[str, Any]]:
        self.asked.append(f"not taken before {made_before:%H:%M}")
        if self.fail:
            raise psycopg.OperationalError("down")
        return [row for row in self.not_taken if since <= row["created_at"] <= made_before]

    def tenant_helper_cost(self, property_id: UUID) -> tuple[dict[str, Any], int]:
        return dict(self.helper), self.helper_cost

    def front_desk_cost(self, property_id: UUID) -> tuple[dict[str, Any], int]:
        return dict(self.desk), self.desk_cost

    def accountant_ai_cost(self, property_id: UUID) -> tuple[dict[str, Any], int]:
        return dict(self.accountant), self.accountant_cost

    def books_check(self, property_id: UUID, day: date) -> dict[str, Any] | None:
        self.asked.append(f"books check {day}")
        if self.books_down:
            raise psycopg.OperationalError("down")
        return self.books

    def month_notes(self, property_id: UUID, now: datetime) -> list[dict[str, Any]]:
        self.notes_read += 1
        if self.notes_down:
            raise psycopg.OperationalError("down")
        return self.notes


class FakeStore:
    def __init__(self) -> None:
        self.values: dict[str, Any] = {
            "enabled": True,
            "owner_telegram_user_id": OWNER,
            "report_time": "07:30",
            "big_payment_usd_cents": 50000,
            "quiet_from": "22:00",
            "quiet_until": "06:00",
            "monthly_limit_usd_cents": 2000,
        }
        self.saved: dict[str, dict[str, Any]] = {}
        self.cost = 0
        self.right = True

    def settings(self) -> dict[str, Any]:
        return dict(self.values)

    def record(self, message: dict[str, Any]) -> dict[str, Any]:
        found = self.saved.get(message["id"])
        if found is not None and found["body"] != message["body"]:
            raise psycopg.errors.UniqueViolation("identity reused")
        self.saved[message["id"]] = message
        return message

    def month_cost(self) -> int:
        return self.cost

    def has_right(self, actor_id: UUID) -> bool:
        return self.right


def run(
    store: FakeStore, warnings: FakeWarnings, now: datetime, folder: Path, tools: Any = None
) -> report.ReportResult:
    return report.run_reports(
        store=store,  # type: ignore[arg-type]
        tools=tools or FakeTools(),
        warnings=warnings,
        actor_id=ACTOR,
        property_id=PROPERTY,
        now=now,
        status_directory=folder,
        log=lambda _: None,
    )


def kinds(store: FakeStore) -> list[str]:
    return [message["kind"] for message in store.saved.values()]


def test_the_morning_report_lists_each_part_in_plain_words() -> None:
    tools = FakeTools()
    text = report.morning_report(tools, ACTOR, PROPERTY, date(2026, 11, 22))
    assert text.startswith("Good morning. CHETANA report for Sun 22 Nov 2026.")
    assert "Money received yesterday: $1,250.00 (3 payments)\n- ABA QR: $900.00 (2)" in text
    assert "Unpaid Rent: 7 Invoices late, $2,450.00 owed" in text
    assert "- U105 Tenant 5: $350.00, 4 days late\n  and 2 more" in text
    assert "U106" not in text
    assert "- Leases starting: 1 (U204)\n- Short-stay check-ins: 2 (U301, U302)" in text
    assert "Free Units today: 2 (U101, U305)" in text
    assert "Leases ending in 30 days: 1 (U201 on 2026-12-10)" in text
    assert "- URGENT PR1 Unit U102: Water leak, 0 days open" in text
    assert "- cleaning check not sent by Sophea\n- patrol rounds missed: 1" in text
    assert "- housekeeping tasks not done: 1" in text
    assert ("money_received", {"date_from": "2026-11-21", "date_to": "2026-11-21"}) in tools.calls
    assert ("staff_reports", {"date": "2026-11-21"}) in tools.calls
    assert len(text) < 4000


def test_a_part_the_app_cannot_read_says_so_and_the_rest_still_comes() -> None:
    text = report.morning_report(
        FakeTools(broken=("unpaid_rent", "staff_reports")), ACTOR, PROPERTY, date(2026, 11, 22)
    )
    assert "Unpaid Rent: the app could not answer this now." in text
    assert "Staff yesterday: the app could not answer this now." in text
    assert "Free Units today: 2" in text


def test_the_morning_report_says_how_many_books_check_things_to_fix(tmp_path: Path) -> None:
    assert report.books_check_line(None) is None
    assert report.books_check_line({"fix": 0, "check": 0, "info": 4}) is None
    assert report.books_check_line({"fix": 0, "check": 1, "info": 0}) == (
        "Books check: 1 thing to fix\nOpen in the app: Administration > Ledger > Books check"
    )
    assert report.books_check_line({"fix": 1, "check": 2, "info": 1}) == (
        "Books check: 3 things to fix (1 before month close)\n"
        "Open in the app: Administration > Ledger > Books check"
    )
    store, warnings = FakeStore(), FakeWarnings()
    warnings.books = {"fix": 1, "check": 2, "info": 1, "run_on": "2026-11-22"}
    assert run(store, warnings, cambodia(7, 30), tmp_path).morning_report
    [saved] = store.saved.values()
    assert "Books check: 3 things to fix (1 before month close)\n" in saved["body"]
    assert saved["body"].endswith(
        "Administration > Ledger > Books check\n\nAsk me anything about the app in this chat."
    )
    assert "books check 2026-11-22" in warnings.asked
    # The night run has not run, or the count cannot be read: the report comes without the line.
    quiet, down = FakeWarnings(), FakeWarnings()
    down.books_down = True
    for warnings in (quiet, down):
        store = FakeStore()
        assert run(store, warnings, cambodia(7, 30), tmp_path / str(id(warnings))).morning_report
        assert "Books check" not in next(iter(store.saved.values()))["body"]


def test_a_month_note_just_shown_goes_to_the_owner_once_outside_the_quiet_hours(
    tmp_path: Path,
) -> None:
    note_id = UUID("6d1c2b3a-4e5f-4a6b-8c7d-9e0f1a2b3c4d")
    store, warnings = FakeStore(), FakeWarnings()
    warnings.notes = [
        {
            "id": str(note_id),
            "month": "2026-10-01",
            "words": "Profit was $6,420.\n\nTo watch:\n- Electricity",
            "numbers_checked": 14,
        }
    ]
    # In the quiet hours the note waits.
    assert run(store, warnings, cambodia(23, 0, day=21), tmp_path).warnings == 0
    assert warnings.notes_read == 0
    assert run(store, warnings, cambodia(9, 0), tmp_path).warnings == 1
    saved = store.saved[report.message_id("month-note", str(note_id))]
    assert saved["kind"] == "NOTICE" and saved["telegram_user_id"] == OWNER
    assert saved["body"] == (
        "October 2026 is closed. Month note from the Accountant AI:\n\n"
        "Profit was $6,420.\n\nTo watch:\n- Electricity\n\n"
        "All 14 numbers match the reports. Also in the app: Administration > Ledger > "
        "Financial statements, Profit and loss, October 2026."
    )
    # The same note is never sent twice, even when the status file is lost.
    assert run(store, warnings, cambodia(9, 5), tmp_path).warnings == 0
    (tmp_path / report.REPORT_FILE).unlink()
    run(store, warnings, cambodia(9, 10), tmp_path)
    assert kinds(store).count("NOTICE") == 1
    # The notes cannot be read: the other warnings still come.
    down = FakeWarnings()
    down.notes_down = True
    down.problems = [{"id": PROBLEM, "report_number": "PR9", "kind": "UNIT"}]
    other = FakeStore()
    assert run(other, down, cambodia(9, 0), tmp_path / "down").warnings == 1
    assert down.notes_read == 1 and kinds(other) == ["MORNING_REPORT", "WARNING"]


def test_the_report_comes_once_a_day_from_the_report_time_and_never_in_the_afternoon(
    tmp_path: Path,
) -> None:
    store, warnings = FakeStore(), FakeWarnings()
    assert not run(store, warnings, cambodia(7, 29), tmp_path).morning_report
    assert run(store, warnings, cambodia(7, 30), tmp_path).morning_report
    assert not run(store, warnings, cambodia(7, 31), tmp_path).morning_report
    assert kinds(store) == ["MORNING_REPORT"]
    [saved] = store.saved.values()
    assert saved["id"] == report.message_id(PROPERTY, "morning-report", "2026-11-22")
    assert saved["telegram_user_id"] == OWNER
    # The status file was lost: the same day's report is saved once.
    (tmp_path / report.REPORT_FILE).unlink()
    run(store, warnings, cambodia(8, 0), tmp_path)
    assert kinds(store) == ["MORNING_REPORT"]
    late = tmp_path / "late"
    assert run(FakeStore(), FakeWarnings(), cambodia(11, 29), late).morning_report
    assert not run(FakeStore(), FakeWarnings(), cambodia(11, 30), tmp_path / "noon").morning_report


def test_nothing_is_made_while_off_or_without_the_owner_right(tmp_path: Path) -> None:
    store, warnings = FakeStore(), FakeWarnings()
    warnings.problems = [
        {"id": PROBLEM, "report_number": "PR9", "kind": "UNIT", "unit_number": "U1"}
    ]
    store.values["enabled"] = False
    run(store, warnings, cambodia(7, 30), tmp_path)
    assert store.saved == {} and warnings.asked == []
    store.values["enabled"], store.right = True, False
    run(store, warnings, cambodia(7, 30), tmp_path / "no-right")
    assert store.saved == {} and warnings.asked == []


def test_big_payments_wait_for_the_quiet_hours_to_end_but_urgent_problems_do_not(
    tmp_path: Path,
) -> None:
    store, warnings = FakeStore(), FakeWarnings()
    warnings.payments = [
        {
            "payment_id": PAYMENT,
            "receipt_number": "R0042",
            "payment_date": date(2026, 11, 22),
            "customer_name": "Dara",
            "method_name": "ABA QR",
            "amount_usd_cents": 120000,
            "unit_number": "U101",
        }
    ]
    warnings.problems = [
        {
            "id": PROBLEM,
            "report_number": "PR9",
            "kind": "UNIT",
            "unit_number": "U102",
            "problem_type": "Water leak",
        }
    ]
    assert run(store, warnings, cambodia(23, 0, day=21), tmp_path).warnings == 1
    assert next(iter(store.saved.values()))["body"].startswith(
        "Urgent problem PR9: Water leak at Unit U102."
    )
    assert warnings.asked == ["problems"]
    # Within a minute nothing is looked for again.
    assert (
        run(store, warnings, cambodia(23, 0, day=21) + timedelta(seconds=30), tmp_path).warnings
        == 0
    )
    assert run(store, warnings, cambodia(6, 0), tmp_path).warnings == 1
    assert warnings.asked[-1] == "payments since 2026-11-21 from 50000"
    payment = store.saved[report.message_id("payment", PAYMENT)]
    assert payment["kind"] == "WARNING"
    assert payment["body"] == (
        "Big payment received: $1,200.00 by ABA QR from Dara for U101 (receipt R0042, 2026-11-22)."
    )
    assert run(store, warnings, cambodia(6, 5), tmp_path).warnings == 0
    # The status file was lost: each warning is still saved once.
    (tmp_path / report.REPORT_FILE).unlink()
    run(store, warnings, cambodia(6, 10), tmp_path)
    assert kinds(store).count("WARNING") == 2


def test_the_cost_warning_comes_once_a_month_at_80_percent(tmp_path: Path) -> None:
    store, warnings = FakeStore(), FakeWarnings()
    store.cost = 15_999_999
    assert run(store, warnings, cambodia(9, 0), tmp_path).warnings == 0
    store.cost = 16_000_000
    assert run(store, warnings, cambodia(9, 5), tmp_path).warnings == 1
    assert run(store, warnings, cambodia(9, 10), tmp_path).warnings == 0
    [warning] = [m for m in store.saved.values() if m["kind"] == "WARNING"]
    assert "80% of this month's limit of $20.00" in warning["body"]
    assert warning["id"] == report.message_id(PROPERTY, "cost-80", "2026-11")


def test_the_tenant_helper_cost_warns_at_80_percent_and_when_used_up(tmp_path: Path) -> None:
    # DL-274: the Owner hears about the Tenant helper's own $30 limit in the AI Manager bot.
    store, warnings = FakeStore(), FakeWarnings()
    warnings.helper_cost = 29_000_000
    assert run(store, warnings, cambodia(9, 0), tmp_path).warnings == 0  # helper is off
    warnings.helper = {"enabled": True, "monthly_limit_usd_cents": 3000}
    warnings.helper_cost = 23_999_999
    assert run(store, warnings, cambodia(9, 5), tmp_path).warnings == 0
    warnings.helper_cost = 24_000_000
    assert run(store, warnings, cambodia(9, 10), tmp_path).warnings == 1
    assert run(store, warnings, cambodia(9, 15), tmp_path).warnings == 0
    warnings.helper_cost = 30_000_000
    assert run(store, warnings, cambodia(9, 20), tmp_path).warnings == 1
    assert run(store, warnings, cambodia(9, 25), tmp_path).warnings == 0
    eighty = store.saved[report.message_id(PROPERTY, "helper-cost-80", "2026-11")]
    assert "Tenant helper has used 80% of this month's limit of $30.00" in eighty["body"]
    used = store.saved[report.message_id(PROPERTY, "helper-cost-100", "2026-11")]
    assert "menu buttons only" in used["body"] and used["kind"] == "WARNING"
    assert (
        report.tenant_helper_warnings(
            {"enabled": True, "monthly_limit_usd_cents": 0}, 99, PROPERTY, "2026-11"
        )
        == []
    )


def test_the_front_desk_ai_cost_warns_at_80_percent_and_when_used_up(tmp_path: Path) -> None:
    # DL-280: the Owner hears about the Front desk AI's own $20 limit in the AI Manager bot.
    store, warnings = FakeStore(), FakeWarnings()
    warnings.desk_cost = 19_000_000
    assert run(store, warnings, cambodia(9, 0), tmp_path).warnings == 0  # it is off
    warnings.desk = {"enabled": True, "monthly_limit_usd_cents": 2000}
    warnings.desk_cost = 15_999_999
    assert run(store, warnings, cambodia(9, 5), tmp_path).warnings == 0
    warnings.desk_cost = 16_000_000
    assert run(store, warnings, cambodia(9, 10), tmp_path).warnings == 1
    assert run(store, warnings, cambodia(9, 15), tmp_path).warnings == 0
    warnings.desk_cost = 20_000_000
    assert run(store, warnings, cambodia(9, 20), tmp_path).warnings == 1
    eighty = store.saved[report.message_id(PROPERTY, "front-desk-cost-80", "2026-11")]
    assert "Front desk AI has used 80% of this month's limit of $20.00" in eighty["body"]
    used = store.saved[report.message_id(PROPERTY, "front-desk-cost-100", "2026-11")]
    assert "new customers get the menu buttons only" in used["body"]
    assert report.front_desk_warnings({"enabled": False}, 99, PROPERTY, "2026-11") == []


def test_the_accountant_ai_cost_warns_at_80_percent_and_when_used_up(tmp_path: Path) -> None:
    # DL-281 step 6: the Owner hears about the Accountant AI's own $20 limit in the AI Manager bot.
    store, warnings = FakeStore(), FakeWarnings()
    warnings.accountant_cost = 19_000_000
    assert run(store, warnings, cambodia(9, 0), tmp_path).warnings == 0  # it is off
    warnings.accountant = {"enabled": True, "monthly_limit_usd_cents": 2000}
    warnings.accountant_cost = 15_999_999
    assert run(store, warnings, cambodia(9, 5), tmp_path).warnings == 0
    warnings.accountant_cost = 16_000_000
    assert run(store, warnings, cambodia(9, 10), tmp_path).warnings == 1
    assert run(store, warnings, cambodia(9, 15), tmp_path).warnings == 0
    warnings.accountant_cost = 20_000_000
    assert run(store, warnings, cambodia(9, 20), tmp_path).warnings == 1
    assert run(store, warnings, cambodia(9, 25), tmp_path).warnings == 0
    eighty = store.saved[report.message_id(PROPERTY, "accountant-cost-80", "2026-11")]
    assert eighty["body"] == (
        "The Accountant AI has used 80% of this month's limit of $20.00. The Owner can raise it "
        "in the app: Settings, Accountant AI."
    )
    used = store.saved[report.message_id(PROPERTY, "accountant-cost-100", "2026-11")]
    assert "Read the bill is off" in used["body"] and used["kind"] == "WARNING"
    assert "simple checks only" in used["body"] and "no month note" in used["body"]
    assert (
        report.accountant_ai_warnings(
            {"enabled": True, "monthly_limit_usd_cents": 0}, 99, PROPERTY, "2026-11"
        )
        == []
    )


def test_a_database_failure_while_looking_for_warnings_is_logged_and_tried_later(
    tmp_path: Path,
) -> None:
    store, warnings = FakeStore(), FakeWarnings()
    warnings.fail = True
    lines: list[str] = []
    report.run_reports(
        store=store,  # type: ignore[arg-type]
        tools=FakeTools(),
        warnings=warnings,
        actor_id=ACTOR,
        property_id=PROPERTY,
        now=cambodia(9, 0),
        status_directory=tmp_path,
        log=lines.append,
    )
    assert lines == ["ai_manager_report:warnings_not_read"]


@pytest.mark.parametrize(
    ("start", "end", "hour", "quiet"),
    [
        ("22:00", "06:00", 23, True),
        ("22:00", "06:00", 5, True),
        ("22:00", "06:00", 6, False),
        ("22:00", "06:00", 12, False),
        ("13:00", "14:00", 13, True),
        ("13:00", "14:00", 14, False),
        ("06:00", "06:00", 6, False),
    ],
)
def test_quiet_hours_may_pass_midnight(start: str, end: str, hour: int, quiet: bool) -> None:
    settings = {"quiet_from": start, "quiet_until": end}
    assert report.in_quiet_hours(settings, cambodia(hour)) is quiet
