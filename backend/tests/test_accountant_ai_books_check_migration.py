"""Accountant AI step 4: the Books check (migration 20270913_470, DL-282).

Owner (Accountant AI thread, phases 1 to 5 agreed 24 Nov 2026): Office > Ledger > Books check
lists what waits in the books in 3 groups ("Fix before month close", "Please check", "For your
information"). The app finds every line itself (no AI). A "Please check" or "For your
information" line may be marked "Checked, it is fine" with a note, kept for good. A night run
from 02:00 keeps the counts for the 07:30 morning report and, when the Accountant AI is on, asks
the AI to write the reason of each unusual amount in plain words.

Each test starts the ledger last year on the one Property inside its transaction and rolls back.
"""

from __future__ import annotations

import json
from datetime import date, datetime, time, timedelta
from typing import Any
from uuid import UUID, uuid4
from zoneinfo import ZoneInfo

import psycopg
import pytest
from alembic.config import Config
from alembic.script import ScriptDirectory
from psycopg.types.json import Jsonb

from property_rental.ai_manager_report import PostgresWarningSource
from test_accountant_ai_bills_migration import supplier
from test_accountant_ai_readings_migration import turn_on
from test_gl_assets_migration import ledger as ledger
from test_gl_assets_migration import money_in
from test_gl_money_records_migration import Books
from test_move_in_migration import migrated_database_url as migrated_database_url
from test_move_in_migration import runtime_database_url

LINES = "SELECT app.gl_books_check_lines(%s, %s)"
MARK = "SELECT app.gl_books_check_mark(%s, %s, %s, %s, %s)"
START = "SELECT app.accountant_ai_start_books_run(%s, %s, %s)"
FINISH = "SELECT app.accountant_ai_finish_books_run(%s, %s, %s, %s, %s, %s::jsonb, %s, %s, %s, %s)"
PURGE = "SELECT app.purge_accountant_ai_books_runs(%s, %s)"
COUNT = "SELECT app.accountant_ai_books_count(%s, %s)"
COST = "SELECT app.accountant_ai_month_cost(%s, %s)"


def refused(books: Books, sqlstate: str, query: str, values: tuple[Any, ...]) -> psycopg.Error:
    with pytest.raises(psycopg.Error) as caught:
        with books.connection.transaction():
            books.connection.execute(query, values)
    assert caught.value.sqlstate == sqlstate, caught.value
    return caught.value


def spend(
    books: Books,
    days_ago: int,
    cents: int,
    shop: UUID,
    *,
    paid_from: str | None = "1010",
    due_in: int | None = None,
) -> UUID:
    """An expense on 6050 Repairs; with no paid_from it is a supplier bill to pay later."""
    on = books.today - timedelta(days_ago)
    return UUID(
        str(
            books.call(
                "gl_record_expense",
                books.property_id,
                books.owner,
                on,
                "6050",
                "Tap washers",
                cents,
                "USD",
                None,
                None,
                paid_from,
                shop,
                None,
                None if due_in is None else books.today + timedelta(due_in),
                None,
                "Owner's own purchase",
            )
        )
    )


def made_lines(books: Books) -> dict[str, Any]:
    """$100, $100, $110 from one shop, then $300 (unusual); a late advance, 2 bills, a budget."""
    money_in(books, "1010", books.today - timedelta(90), 500_000)
    shop = supplier(books, "Sok Heng Hardware")
    for days_ago, cents in ((60, 10_000), (40, 10_000), (20, 11_000)):
        spend(books, days_ago, cents, shop)
    unusual = spend(books, 2, 30_000, shop)
    later = supplier(books, "Lucky Paint")
    spend(books, 10, 5_000, later, paid_from=None, due_in=-1)
    spend(books, 0, 6_000, later, paid_from=None, due_in=2)
    request = books.submit(books.staff, 5_000, "ADVANCE")
    books.call("gl_decide_expense_request", request, books.manager, True, None)
    books.call("gl_give_advance", request, books.manager, "1010", books.today - timedelta(5))
    year_start = books.scalar(
        "SELECT starts_on FROM app.gl_fiscal_years WHERE property_id = %s "
        "AND starts_on <= %s AND ends_on >= %s",
        (books.property_id, books.today, books.today),
    )
    month_no = (books.today.year - year_start.year) * 12 + books.today.month - year_start.month + 1
    books.call(
        "gl_prepare_budget",
        books.property_id,
        books.owner,
        year_start.year,
        Jsonb([{"account": "6050", "month_no": month_no, "amount_cents": 100}]),
        "My plan",
    )
    return {"unusual": unusual, "request": request}


def page(books: Books, actor: UUID) -> dict[str, Any]:
    return dict(books.scalar(LINES, (books.property_id, actor)))


def by_kind(lines: list[dict[str, Any]], kind: str) -> list[dict[str, Any]]:
    return [line for line in lines if line["kind"] == kind]


def local(books: Books, days: int, at: time) -> datetime:
    zone = books.scalar(
        "SELECT timezone_name FROM app.properties WHERE id = %s", (books.property_id,)
    )
    return datetime.combine(books.today + timedelta(days), at, tzinfo=ZoneInfo(zone))


def start(books: Books, bot: UUID, when: datetime) -> dict[str, Any] | None:
    found = books.scalar(START, (books.property_id, bot, when))
    return None if found is None else dict(found)


def finish(
    books: Books,
    bot: UUID,
    run: str,
    reasons: list[dict[str, str]] | None,
    status: str = "DONE",
    why: str | None = None,
) -> dict[str, Any]:
    return dict(
        books.scalar(
            FINISH,
            (
                books.property_id,
                bot,
                run,
                status,
                why,
                None if reasons is None else json.dumps(reasons),
                2500,
                300,
                45_000,
                "claude-opus-5-5",
            ),
        )
    )


def run_row(books: Books, run: str) -> tuple[Any, ...]:
    row = books.connection.execute(
        "SELECT status, why, reasons, cost_micro_usd, asked_keys "
        "FROM app.accountant_ai_books_runs WHERE id = %s",
        (run,),
    ).fetchone()
    assert row is not None
    return tuple(row)


def test_accountant_ai_migration_470_follows_469_and_is_forward_only() -> None:
    script = ScriptDirectory.from_config(Config("alembic.ini"))
    revision = script.get_revision("20270913_470")
    assert revision is not None and revision.down_revision == "20270912_469"
    assert len(script.get_heads()) == 1
    text = open(revision.path, encoding="utf-8").read()
    assert 'raise RuntimeError("Accountant AI migration 20270913_470 is forward-only")' in text


def test_the_books_check_finds_late_advances_bills_unusual_amounts_and_budgets(
    ledger: Books,
) -> None:
    made = made_lines(ledger)
    checker = ledger._person("manager", {"accountant_ai.books_check"})
    found = page(ledger, checker)
    assert found["today"] == ledger.today.isoformat()
    assert found["last_run"] is None and found["checked"] == []
    lines = found["lines"]
    groups = [line["group"] for line in lines]
    assert groups == sorted(groups, key=["FIX", "CHECK", "INFO"].index)

    [unusual] = by_kind(lines, "UNUSUAL")
    assert unusual["key"] == f"UNUSUAL:{made['unusual']}"
    assert unusual["group"] == "CHECK" and unusual["amount_cents"] == 30_000
    assert unusual["since"] == (ledger.today - timedelta(2)).isoformat()
    assert unusual["ai_reason"] is None
    details = unusual["details"]
    assert details["usual_cents"] == 10_333 and details["basis"] == "SUPPLIER"
    assert details["times_hundredths"] == 290 and details["months"] == 6
    assert details["supplier"] == "Sok Heng Hardware" and details["account_code"] == "6050"

    [advance] = by_kind(lines, "LATE_ADVANCE")
    assert advance["key"] == f"LATE_ADVANCE:{made['request']}"
    assert advance["amount_cents"] == 5_000
    assert advance["details"]["days"] == 5 and advance["details"]["rule_days"] == 3
    assert advance["details"]["given_to"] == "Ledger Test"

    [late] = by_kind(lines, "BILL_LATE")
    assert late["amount_cents"] == 5_000 and late["details"]["days"] == 1
    assert late["details"]["supplier"] == "Lucky Paint"
    [due] = by_kind(lines, "BILL_DUE")
    assert due["amount_cents"] == 6_000 and due["details"]["days"] == 2

    [budget] = by_kind(lines, "BUDGET_OVER")
    assert budget["group"] == "INFO" and budget["ref"] == "6050"
    assert budget["details"]["budget_cents"] == 100 and budget["amount_cents"] >= 6_000

    # The $110 of 20 days ago is not unusual (10% over the usual $100).
    assert len(by_kind(lines, "UNUSUAL")) == 1
    # Tenants' names are never on the page.
    assert "OLD_INVOICES" not in {line["kind"] for line in lines} or all(
        set(line["details"]) == {"count", "invoices", "units", "oldest_days"}
        for line in by_kind(lines, "OLD_INVOICES")
    )
    refused(ledger, "42501", LINES, (ledger.property_id, ledger.staff))
    refused(ledger, "42501", LINES, (ledger.property_id, ledger.owner))


def test_a_checked_line_goes_and_its_note_is_kept_for_good(ledger: Books) -> None:
    made = made_lines(ledger)
    checker = ledger._person("manager", {"accountant_ai.books_check"})
    key = f"UNUSUAL:{made['unusual']}"
    request = uuid4()
    mark = (ledger.property_id, checker, key, "  Three taps this time  ", request)

    error = refused(ledger, "22023", MARK, (ledger.property_id, checker, key, "   ", uuid4()))
    assert error.diag.message_hint == "NOTE_NEEDED"
    refused(ledger, "42501", MARK, (ledger.property_id, ledger.staff, key, "Fine", uuid4()))
    error = refused(
        ledger, "22023", MARK, (ledger.property_id, checker, "UNUSUAL:x", "Ok", uuid4())
    )
    assert error.diag.message_hint == "LINE_GONE"

    marked = dict(ledger.scalar(MARK, mark))
    assert marked["key"] == key
    again = dict(ledger.scalar(MARK, mark))
    assert again["id"] == marked["id"]
    error = refused(ledger, "23505", MARK, (ledger.property_id, checker, key, "Again", uuid4()))
    assert error.diag.message_hint == "ALREADY_CHECKED"
    refused(ledger, "22023", MARK, (ledger.property_id, checker, "BILL_DUE:x", "Ok", request))

    found = page(ledger, checker)
    assert key not in {line["key"] for line in found["lines"]}
    [kept] = found["checked"]
    assert kept["key"] == key and kept["kind"] == "UNUSUAL" and kept["amount_cents"] == 30_000
    assert kept["note"] == "Three taps this time" and kept["by_name"] == "Ledger Test"
    assert (
        ledger.scalar(
            "SELECT count(*) FROM app.audit_events WHERE action = "
            "'accountant_ai.books_check.checked' AND entity_id = %s AND reason = %s",
            (marked["id"], "Three taps this time"),
        )
        == 1
    )
    refused(
        ledger,
        "55000",
        "UPDATE app.accountant_ai_books_checked SET note = 'x' WHERE id = %s",
        (marked["id"],),
    )
    refused(
        ledger,
        "55000",
        "DELETE FROM app.accountant_ai_books_checked WHERE id = %s",
        (marked["id"],),
    )

    # A record the automatic posting could not post is fixed, never marked.
    ledger.connection.execute(
        "INSERT INTO app.gl_posting_problems (posting_key, property_id, source_type, source_id, "
        "event_date, problem, first_seen_at, last_seen_at) VALUES (%s, %s, 'payment', %s, %s, "
        "'No ledger account is set for the method', statement_timestamp(), statement_timestamp())",
        (f"payment:{uuid4()}", ledger.property_id, uuid4(), ledger.today),
    )
    [waiting] = by_kind(page(ledger, checker)["lines"], "NEEDS_CHECK")
    assert waiting["group"] == "FIX" and waiting["details"] == {"count": 1}
    error = refused(
        ledger, "22023", MARK, (ledger.property_id, checker, "NEEDS_CHECK", "Ok", uuid4())
    )
    assert error.diag.message_hint == "FIX_FIRST"


def test_the_night_run_keeps_the_counts_and_asks_the_ai_for_reasons(ledger: Books) -> None:
    made = made_lines(ledger)
    bot = ledger._person("manager", {"telegram.operate"})
    checker = ledger._person("manager", {"accountant_ai.books_check"})
    key = f"UNUSUAL:{made['unusual']}"
    turn_on(ledger, enabled=False)

    assert start(ledger, bot, local(ledger, 0, time(1, 30))) is None
    refused(ledger, "42501", START, (ledger.property_id, checker, local(ledger, 0, time(2, 30))))
    lines = page(ledger, checker)["lines"]
    off = start(ledger, bot, local(ledger, 0, time(2, 30)))
    assert off is not None
    assert (off["status"], off["why"], off["ask"]) == ("NO_AI", "OFF", [])
    counts = {
        group: sum(line["group"] == group for line in lines) for group in ("FIX", "CHECK", "INFO")
    }
    assert (off["fix"], off["check"], off["info"]) == (
        counts["FIX"],
        counts["CHECK"],
        counts["INFO"],
    )
    assert start(ledger, bot, local(ledger, 0, time(3, 0))) is None
    assert ledger.scalar(COUNT, (ledger.property_id, ledger.today)) == {
        "fix": counts["FIX"],
        "check": counts["CHECK"],
        "info": counts["INFO"],
        "run_on": ledger.today.isoformat(),
    }
    assert page(ledger, checker)["last_run"]["status"] == "NO_AI"

    # The AI is on: the run asks about the unusual amount; one waiting over 15 minutes ends.
    turn_on(ledger)
    stuck = start(ledger, bot, local(ledger, 1, time(2, 30)))
    assert stuck is not None and stuck["status"] == "ASKING"
    assert start(ledger, bot, local(ledger, 1, time(2, 50))) is None
    assert run_row(ledger, stuck["id"])[:2] == ("FAILED", "TOO_OLD")

    asking = start(ledger, bot, local(ledger, 2, time(2, 30)))
    assert asking is not None and asking["status"] == "ASKING" and asking["why"] is None
    [asked] = asking["ask"]
    assert asked["key"] == key and asked["amount_cents"] == 30_000
    assert asked["usual_cents"] == 10_333 and asked["compared_with"] == "SUPPLIER"
    assert asked["supplier"] == "Sok Heng Hardware" and asked["months"] == 6
    assert "given_to" not in asked
    refused(
        ledger,
        "22023",
        FINISH,
        (ledger.property_id, bot, asking["id"], "FAILED", None, None, 0, 0, 0, None),
    )
    done = finish(
        ledger,
        bot,
        asking["id"],
        [
            {"key": key, "reason": "  Three times the usual\n for this shop  "},
            {"key": "UNUSUAL:not-asked", "reason": "Not asked"},
            {"key": key, "reason": "A second one is not kept"},
        ],
    )
    assert done == {"id": asking["id"], "status": "DONE", "reasons": 1}
    assert run_row(ledger, asking["id"])[:4] == ("DONE", None, 1, 45_000)
    [unusual] = by_kind(page(ledger, checker)["lines"], "UNUSUAL")
    assert unusual["ai_reason"] == "Three times the usual for this shop"
    assert ledger.scalar(COST, (ledger.property_id, local(ledger, 2, time(2, 30)))) >= 45_000
    refused(
        ledger,
        "55000",
        FINISH,
        (ledger.property_id, bot, asking["id"], "DONE", None, "[]", 0, 0, 0, None),
    )

    # With every unusual amount explained, the next night asks nothing.
    quiet = start(ledger, bot, local(ledger, 3, time(2, 30)))
    assert quiet is not None and (quiet["status"], quiet["why"]) == ("DONE", "NOTHING_NEW")

    # Night runs are kept 12 months.
    old = start(ledger, bot, local(ledger, -400, time(2, 30)))
    assert old is not None
    assert ledger.scalar(PURGE, (ledger.property_id, local(ledger, 0, time(4, 0)))) == 1
    assert (
        ledger.scalar(
            "SELECT count(*) FROM app.accountant_ai_books_runs WHERE id = %s", (old["id"],)
        )
        == 0
    )
    assert ledger.scalar(COUNT, (ledger.property_id, ledger.today))["fix"] == counts["FIX"]


def test_the_runtime_login_reads_the_books_check_only_through_the_checked_functions(
    migrated_database_url: str,
) -> None:
    assert migrated_database_url
    with psycopg.connect(runtime_database_url()) as runtime:
        for table in (
            "accountant_ai_books_runs",
            "accountant_ai_books_reasons",
            "accountant_ai_books_checked",
        ):
            with pytest.raises(psycopg.Error) as caught:
                with runtime.transaction():
                    runtime.execute(f"SELECT * FROM app.{table} LIMIT 1")
            assert caught.value.sqlstate == "42501"
        with pytest.raises(psycopg.Error) as caught:
            with runtime.transaction():
                runtime.execute("SELECT * FROM app.accountant_ai_books_lines(gen_random_uuid())")
        assert caught.value.sqlstate == "42501"
        with pytest.raises(psycopg.Error) as caught:
            with runtime.transaction():
                runtime.execute(
                    "SELECT app.gl_books_check_mark(gen_random_uuid(), gen_random_uuid(), NULL, "
                    "'Ok', gen_random_uuid())"
                )
        assert caught.value.sqlstate == "22023"
        row = runtime.execute(
            "SELECT app.accountant_ai_books_count(gen_random_uuid(), current_date)"
        ).fetchone()
        assert row is not None and row[0] is None
        runtime.rollback()
    # The morning report reads the night's counts with the runtime login.
    source = PostgresWarningSource(runtime_database_url())
    assert source.books_check(uuid4(), date(2027, 2, 14)) is None
