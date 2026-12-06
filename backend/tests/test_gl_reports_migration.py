"""General Ledger reports on the real database (migration 20270420_270, phase 6 step 5).

The report flow reads the phase 5 report functions and the ledger tables; the Customer debt aging
and the Budget warning rules come from two checked reads that need ``ledger.read``. Each report's
check line is green on books made through the checked money functions.
"""

from __future__ import annotations

from collections.abc import Iterator
from datetime import date
from pathlib import Path
from typing import Any
from uuid import UUID, uuid4

import psycopg
import pytest
from alembic.config import Config
from alembic.script import ScriptDirectory
from psycopg.types.json import Jsonb

from property_rental.ledger_money_api import LedgerMoneyNotFound, LedgerMoneyRefused
from property_rental.ledger_overview import (
    NEW_SUPPLIERS,
    WAITING,
    LedgerOverview,
    PostgresLedgerOverview,
)
from property_rental.ledger_reports import (
    REPORT_NAMES,
    RIEL_HELD_ON,
    TODAY,
    LedgerReport,
    PostgresLedgerReports,
    ReportParams,
    month_end,
    month_start,
)
from test_gl_money_records_migration import Books, Borrowed
from test_gl_money_records_migration import books as books
from test_move_in_migration import migrated_database_url as migrated_database_url
from test_move_in_migration import runtime_database_url

POST = (
    "SELECT app.gl_post_entry(%s, %s::date, 'AUTO', 'Report test', 'TEST', NULL::uuid, %s, "
    "NULL, %s, NULL::uuid, gen_random_uuid(), %s)"
)


@pytest.fixture
def flow(books: Books, monkeypatch: pytest.MonkeyPatch) -> Iterator[PostgresLedgerReports]:
    monkeypatch.setattr(psycopg, "connect", lambda *_a, **_k: Borrowed(books.connection))
    yield PostgresLedgerReports("postgresql://unused")


def made_books(books: Books) -> dict[str, Any]:
    """Owner money in the bank, a services sale in cash, a supplier bill paid in part."""
    books.owner_money_in("1020", 100_000)
    books.connection.execute(
        POST,
        (
            books.property_id,
            books.today,
            f"test:{uuid4()}",
            books.owner,
            Jsonb(
                [
                    {"account": "1010", "debit_cents": 80_000},
                    {"account": "4020", "credit_cents": 80_000},
                ]
            ),
        ),
    )
    supplier = books.call(
        "gl_add_supplier", books.property_id, books.staff, "Dara Plumbing", "012 345 678", None
    )
    request = books.submit(books.staff, 3_000, "PAY_LATER", supplier=supplier)
    books.call("gl_decide_expense_request", request, books.manager, True, None)
    expense = books.call(
        "gl_record_request_bill", request, books.manager, 3_000, books.today, "DP-55", None, None
    )
    bill = books.scalar("SELECT id FROM app.gl_supplier_bills WHERE expense_id = %s", (expense,))
    books.call("gl_pay_supplier_bill", bill, books.owner, "1020", books.today, 1_000)
    return {"bill": bill}


def report(
    flow: PostgresLedgerReports, books: Books, name: Any, actor: UUID | None = None, **params: Any
) -> LedgerReport:
    return flow.report(name, books.property_id, str(actor or books.owner), ReportParams(**params))


def named(made: LedgerReport) -> dict[str, dict[str, Any]]:
    return {str(row["name"]): row for row in made.rows if row.get("name")}


def test_every_statement_is_green_on_books_made_by_the_money_functions(
    books: Books, flow: PostgresLedgerReports
) -> None:
    made_books(books)
    today = books.today
    trial = report(flow, books, "trial-balance")
    assert trial.check_ok, trial.check_text
    assert trial.made_on == today and trial.state == "Open, may still change"
    sheet = report(flow, books, "balance-sheet", as_of=today)
    assert sheet.check_ok, sheet.check_text
    assert named(sheet)["Supplier bills to pay"]["amount"] >= 2_000
    profit = report(flow, books, "profit-and-loss", month=today)
    assert profit.check_ok, profit.check_text
    rows = named(profit)
    assert rows["Services"]["this_month"] >= 80_000
    assert rows["Repairs and maintenance"]["this_month"] >= 3_000
    cash = report(flow, books, "cash-flow", start=month_start(today), end=today)
    assert cash.check_ok, cash.check_text
    detail = report(flow, books, "account-detail", account="1020", start=month_start(today))
    assert detail.check_ok, detail.check_text
    assert detail.rows[0]["description"] == "Opening balance"
    bills = report(flow, books, "bills-aging")
    assert bills.check_ok, bills.check_text
    assert {str(row["supplier"]): row["total"] for row in bills.rows}["Dara Plumbing"] == 2_000
    assert bills.state == TODAY


def test_customer_debt_aging_reads_the_unpaid_list_with_the_ledger_right(
    books: Books, flow: PostgresLedgerReports
) -> None:
    aging = report(flow, books, "customer-aging")
    listed = books.scalar(
        "SELECT coalesce(sum(balance_cents), 0) FROM app.gl_customer_aging(%s, %s)",
        (books.property_id, books.owner),
    )
    total = next(row for row in aging.rows if row["line"] == "total")
    assert total["total"] == listed
    in_books = books.balance("1100") + books.balance("1110")
    assert aging.check_ok == (listed == in_books)
    with pytest.raises(LedgerMoneyRefused):
        report(flow, books, "customer-aging", actor=books.staff)
    with pytest.raises(LedgerMoneyRefused):
        report(flow, books, "budget", actor=books.staff, month=books.today)


def test_budget_vs_actual_uses_the_approved_budget_and_the_warning_rules(
    books: Books, flow: PostgresLedgerReports
) -> None:
    made_books(books)
    year_start = books.scalar(
        "SELECT starts_on FROM app.gl_fiscal_years WHERE property_id = %s "
        "AND starts_on <= %s AND ends_on >= %s",
        (books.property_id, books.today, books.today),
    )
    month_no = (books.today.year - year_start.year) * 12 + books.today.month - year_start.month + 1
    empty = report(flow, books, "budget", month=books.today)
    assert not empty.check_ok
    assert empty.check_text == "There is no approved budget for this year"
    lines = [
        {"account": "6050", "month_no": month_no, "amount_cents": 2_000},
        {"account": "4020", "month_no": month_no, "amount_cents": 80_000},
    ]
    books.call(
        "gl_prepare_budget",
        books.property_id,
        books.owner,
        year_start.year,
        Jsonb(lines),
        "My plan",
    )
    budget = report(flow, books, "budget", month=books.today)
    assert budget.extra["budget_version"] >= 1
    assert budget.extra["warning"] == {"percent_hundredths": 1_000, "smallest_cents": 5_000}
    repairs = named(budget)["Repairs and maintenance"]
    assert repairs["budget_month"] == 2_000
    assert repairs["actual_month"] >= 3_000
    assert repairs["month_off"] == (repairs["actual_month"] - 2_000 > 5_000)


def test_an_unknown_account_or_property_is_not_found(
    books: Books, flow: PostgresLedgerReports
) -> None:
    with pytest.raises(LedgerMoneyNotFound):
        report(flow, books, "account-detail", account="9999")
    with pytest.raises(LedgerMoneyNotFound):
        flow.report("trial-balance", uuid4(), str(books.owner), ReportParams())


def test_each_report_answers_and_makes_both_files(
    books: Books, flow: PostgresLedgerReports
) -> None:
    made_books(books)
    for name in REPORT_NAMES:
        extra: dict[str, Any] = {"account": "1010"} if name == "account-detail" else {}
        made = report(flow, books, name, **extra)
        assert made.as_json()["check"]["text"]
        assert made.file("xlsx").content[:2] == b"PK"
        assert made.file("pdf").content.startswith(b"%PDF")
    assert month_end(books.today) >= books.today


def test_the_runtime_login_reads_customer_balances_only_through_the_checked_function(
    migrated_database_url: str,
) -> None:
    assert migrated_database_url
    with psycopg.connect(runtime_database_url()) as runtime:
        for query in (
            "SELECT * FROM app.gl_customer_aging(gen_random_uuid(), gen_random_uuid())",
            "SELECT * FROM app.gl_budget_warning(gen_random_uuid(), gen_random_uuid(), "
            "current_date)",
        ):
            with pytest.raises(psycopg.Error) as caught:
                with runtime.transaction():
                    runtime.execute(query)
            assert caught.value.sqlstate == "42501"
        with pytest.raises(psycopg.errors.InsufficientPrivilege):
            with runtime.transaction():
                runtime.execute("SELECT * FROM app.customer_ledger_balance_sources LIMIT 1")
        # The Balance sheet reads the riel each riel account held (owner 05/11/2026).
        runtime.execute(RIEL_HELD_ON, {"prop": uuid4(), "day": date(2027, 1, 31)})
        runtime.rollback()


@pytest.fixture
def overview_flow(
    books: Books, monkeypatch: pytest.MonkeyPatch
) -> Iterator[PostgresLedgerOverview]:
    monkeypatch.setattr(psycopg, "connect", lambda *_a, **_k: Borrowed(books.connection))
    yield PostgresLedgerOverview("postgresql://unused")


def this_month(made: LedgerOverview) -> tuple[int, int]:
    last = made.months[-1]
    return last.cash_in_cents, last.cash_out_cents


def post(books: Books, lines: list[dict[str, Any]]) -> None:
    books.connection.execute(
        POST, (books.property_id, books.today, f"test:{uuid4()}", books.owner, Jsonb(lines))
    )


def test_the_overview_counts_cash_in_and_out_like_the_cash_flow_report(
    books: Books, flow: PostgresLedgerReports, overview_flow: PostgresLedgerOverview
) -> None:
    """Ledger design DL-344: a move between own accounts is neither; a riel account counts in
    US cents; a month's cash in less cash out is the Cash flow report's change in cash."""
    before = overview_flow.overview(books.property_id)
    assert before.today == books.today
    assert [item.month for item in before.months][-1] == month_start(books.today)
    assert len(before.months) == 6
    made_books(books)
    # Cash on hand to the bank: a move between own accounts.
    post(
        books,
        [{"account": "1020", "debit_cents": 5_000}, {"account": "1010", "credit_cents": 5_000}],
    )
    # A sale paid into the riel bank account: 82,000 riel kept as $20.00.
    post(
        books,
        [
            {
                "account": "1021",
                "debit_cents": 2_000,
                "original_currency": "KHR",
                "original_amount_minor": 82_000,
            },
            {"account": "4020", "credit_cents": 2_000},
        ],
    )
    after = overview_flow.overview(books.property_id)
    cash_in, cash_out = this_month(after)
    old_in, old_out = this_month(before)
    # Owner money $1,000 and sales $800 + $20 in; $10 of the supplier bill paid out.
    assert (cash_in - old_in, cash_out - old_out) == (182_000, 1_000)
    report = flow.report(
        "cash-flow",
        books.property_id,
        str(books.owner),
        ReportParams(start=month_start(books.today), end=books.today),
    )
    change = named(report)["Change in cash"]["amount"]
    assert cash_in - cash_out == change
    # The months before this one did not change.
    assert after.months[:-1] == before.months[:-1]


def test_the_overview_lists_the_suppliers_added_this_month_with_what_was_spent(
    books: Books, overview_flow: PostgresLedgerOverview
) -> None:
    """Finance review fix 4: who added each new supplier, the day, and the spending with it."""
    before = overview_flow.overview(books.property_id)
    made_books(books)
    quiet = books.call(
        "gl_add_supplier", books.property_id, books.manager, "Mekong Water Pumps", None, None
    )
    after = overview_flow.overview(books.property_id)
    added = {item.name: item for item in after.new_suppliers}
    assert len(after.new_suppliers) == len(before.new_suppliers) + 2
    plumber = added["Dara Plumbing"]
    assert plumber.added_on == books.today
    # The $30.00 bill is spending with the supplier, paid in part or not.
    assert plumber.spent_cents == 3_000
    assert added["Mekong Water Pumps"].id == quiet
    assert added["Mekong Water Pumps"].spent_cents == 0
    todo = after.as_json()["todo"]
    assert todo[0]["key"] == "new_suppliers"
    assert todo[0]["count"] == after.new_supplier_count
    assert todo[0]["link"] == "expenses"
    with pytest.raises(LedgerMoneyNotFound):
        overview_flow.overview(uuid4())


def test_the_runtime_login_reads_the_overview(migrated_database_url: str) -> None:
    assert migrated_database_url
    with psycopg.connect(runtime_database_url()) as runtime:
        runtime.execute(
            NEW_SUPPLIERS,
            {"prop": uuid4(), "start": date(2027, 9, 1), "today": date(2027, 9, 24)},
        )
        runtime.execute(
            "SELECT amount_cents FROM app.gl_cash_flow(%s, %s, %s)",
            (uuid4(), date(2027, 9, 1), date(2027, 9, 24)),
        )
        # DL-377: what waits for a decision, the money drafts counted through a function.
        waiting = runtime.execute(WAITING, {"prop": uuid4()}).fetchall()
        assert [(key, count, total) for key, count, total, _ in waiting] == [
            ("expenses_waiting", 0, 0),
            ("drafts_to_confirm", 0, 0),
            ("cash_counts_waiting", 0, 0),
        ]
        runtime.rollback()


def test_the_migration_follows_write_offs() -> None:
    script = ScriptDirectory.from_config(Config(str(Path(__file__).parents[1] / "alembic.ini")))
    found = script.get_revision("20270420_270")
    assert found is not None and found.down_revision == "20270419_269"


def test_migration_498_follows_497_and_is_the_head() -> None:
    script = ScriptDirectory.from_config(Config(str(Path(__file__).parents[1] / "alembic.ini")))
    found = script.get_revision("20271011_498")
    assert found is not None and found.down_revision == "20271011_497"
    assert script.get_heads() == ["20271013_499"]
    source = Path(str(found.path)).read_text(encoding="utf-8")
    assert "gl_drafts_to_confirm" in source
