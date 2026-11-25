"""Accountant AI step 6: the Accountant AI history page (DL-281, migration 472).

Owner (mock-up phase 4, "Administration · Accountant AI history"): every bill reading, night
check and month note, newest first, with who asked, what the AI did, the result and the cost.
Owner only (checked by the app), read only, kept 12 months, with a filter by job.
"""

from __future__ import annotations

from datetime import time, timedelta
from typing import Any
from uuid import UUID, uuid4

import psycopg
import pytest
from alembic.config import Config
from alembic.script import ScriptDirectory

from property_rental.accountant_ai_settings_api import (
    AccountantAiNotFound,
    PostgresAccountantAiFlow,
)
from property_rental.ai_manager_report import PostgresWarningSource
from test_accountant_ai_bills_migration import add_photo, attach, report, supplier
from test_accountant_ai_books_check_migration import finish as finish_run
from test_accountant_ai_books_check_migration import local
from test_accountant_ai_books_check_migration import start as start_run
from test_accountant_ai_month_note_migration import finish as finish_note
from test_accountant_ai_month_note_migration import refused, soon, two_months
from test_accountant_ai_month_note_migration import start as start_note
from test_accountant_ai_readings_migration import ask, claim, turn_on
from test_accountant_ai_readings_migration import finish as finish_reading
from test_gl_assets_migration import ledger as ledger
from test_gl_money_records_migration import Books
from test_move_in_migration import migrated_database_url as migrated_database_url
from test_move_in_migration import runtime_database_url

HISTORY = "SELECT app.accountant_ai_history(%s, %s, %s, %s)"


def history(
    books: Books, job: str | None = None, limit: int = 50, before: Any = None
) -> list[dict[str, Any]]:
    return list(books.scalar(HISTORY, (books.property_id, job, limit, before)))


def test_accountant_ai_migration_472_follows_471_and_is_forward_only() -> None:
    script = ScriptDirectory.from_config(Config("alembic.ini"))
    revision = script.get_revision("20270915_472")
    assert revision is not None and revision.down_revision == "20270914_471"
    source = (script.dir + "/versions/20270915_472_accountant_ai_history.py").replace("//", "/")
    with open(source, encoding="utf-8") as file:
        assert 'raise RuntimeError("Accountant AI migration 20270915_472 is forward-only")' in (
            file.read()
        )


def test_the_history_lists_every_job_newest_first_for_12_months(ledger: Books) -> None:
    bot = ledger._person("manager", {"telegram.operate"})
    turn_on(ledger)

    # Read the bill: Dara's photo, read and then sent with an Expense report.
    shop = supplier(ledger, "Lucky Hardware")
    photo = add_photo(ledger, ledger.staff, 61)
    reading = ask(ledger, ledger.staff, photo)
    assert [item["id"] for item in claim(ledger, bot)] == [reading["id"]]
    finish_reading(
        ledger,
        bot,
        reading["id"],
        read={
            "supplier_name": "LUCKY HARDWARE CO.",
            "supplier_match": "lucky hardware",
            "bill_date": str(ledger.today - timedelta(1)),
            "bill_number": "INV-0042",
            "currency": "USD",
            "total_minor": 250,
            "items": ["Tap washer x2"],
        },
        cost=30_000,
    )
    sent = report(ledger, ledger.staff, 250, shop, 0)
    attach(ledger, ledger.staff, request=sent, photos=[photo])
    number = ledger.scalar(
        "SELECT request_number FROM app.gl_expense_requests WHERE id = %s", (sent,)
    )

    # A second photo the AI could not read.
    blurred = ask(ledger, ledger.staff, add_photo(ledger, ledger.staff, 62))
    claim(ledger, bot)
    finish_reading(ledger, bot, blurred["id"], status="UNREADABLE", why="BLURRED", cost=10_000)

    # The night check, started by the app.
    run = start_run(ledger, bot, local(ledger, 0, time(2, 30)))
    assert run is not None
    if run["status"] == "ASKING":
        finish_run(ledger, bot, run["id"], [])

    # A month note, shown.
    two_months(ledger)
    note = start_note(ledger, bot, soon())
    assert note is not None and note["status"] == "ASKING"
    finish_note(ledger, bot, note["id"], "SHOWN", words="Profit was $410 this month.")

    # A reading from 13 months ago is not shown any more.
    ledger.connection.execute(
        "INSERT INTO app.accountant_ai_readings (property_id, form, status, why, requested_by, "
        "requested_at, finished_at) VALUES (%s, 'URGENT_REPORT', 'FAILED', 'API_ERROR', %s, "
        "statement_timestamp() - interval '13 months', "
        "statement_timestamp() - interval '13 months')",
        (ledger.property_id, ledger.staff),
    )

    found = history(ledger)
    times = [item["occurred_at"] for item in found]
    assert times == sorted(times, reverse=True)
    # The night run is dated when the app started it (02:30 here), the others when asked.
    [night] = [item for item in found if item["job"] == "BOOKS_CHECK"]
    shown, unread, read = [item for item in found if item["job"] != "BOOKS_CHECK"]
    assert [shown["job"], unread["job"], read["job"]] == ["MONTH_NOTE", "READ_BILL", "READ_BILL"]
    staff_name = ledger.scalar(
        "SELECT display_name FROM app.user_accounts WHERE actor_id = %s", (ledger.staff,)
    )
    assert (read["who_name"], read["status"], read["why"], read["cost_micro_usd"]) == (
        staff_name,
        "DONE",
        None,
        30_000,
    )
    assert read["details"] == {
        "form": "URGENT_REPORT",
        "supplier": "Lucky Hardware",
        "currency": "USD",
        "total_minor": 250,
        "fields": 5,
        "record_number": number,
    }
    assert (unread["status"], unread["why"], unread["details"]["fields"]) == (
        "UNREADABLE",
        "BLURRED",
        0,
    )
    assert unread["details"]["record_number"] is None
    assert night["who_name"] is None
    assert set(night["details"]) == {"run_on", "fix", "check", "info", "asked", "reasons"}
    assert night["details"]["run_on"] == ledger.today.isoformat()
    assert shown["who_name"] is None and shown["status"] == "SHOWN"
    assert shown["details"]["words"] == 5
    assert shown["details"]["try_no"] == 1 and shown["cost_micro_usd"] == 45_000

    # The filter by job, and one page at a time.
    assert [item["id"] for item in history(ledger, "READ_BILL")] == [unread["id"], read["id"]]
    assert [item["id"] for item in history(ledger, "MONTH_NOTE")] == [shown["id"]]
    assert [item["id"] for item in history(ledger, "BOOKS_CHECK")] == [night["id"]]
    first = history(ledger, limit=2)
    assert [item["id"] for item in first] == [item["id"] for item in found[:2]]
    rest = history(ledger, limit=2, before=first[-1]["occurred_at"])
    assert [item["id"] for item in rest] == [item["id"] for item in found[2:]]

    refused(ledger, "22023", HISTORY, (ledger.property_id, "PAYROLL", 50, None))
    refused(ledger, "P0002", HISTORY, (uuid4(), None, 50, None))


def test_the_runtime_login_may_read_the_history_page(migrated_database_url: str) -> None:
    assert migrated_database_url
    with psycopg.connect(runtime_database_url()) as runtime:
        with pytest.raises(psycopg.Error) as caught:
            with runtime.transaction():
                runtime.execute(HISTORY, (UUID(int=1), None, 10, None))
        # The function runs (it is granted) and finds no such Property.
        assert caught.value.sqlstate == "P0002"
        runtime.rollback()
    # The app's pages and the AI Manager's cost warning read with the runtime login.
    with pytest.raises(AccountantAiNotFound):
        PostgresAccountantAiFlow(runtime_database_url()).history(uuid4(), None, 10, None)
    with pytest.raises(AccountantAiNotFound):
        PostgresAccountantAiFlow(runtime_database_url()).settings(uuid4())
    assert PostgresWarningSource(runtime_database_url()).accountant_ai_cost(uuid4()) == ({}, 0)
