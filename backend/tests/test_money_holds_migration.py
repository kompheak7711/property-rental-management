"""DL-373 and DL-374 (finance fixes 1 and 3): big money waits for the Owner.

An expense typed straight in above the Expense limit ($100.00) waits for the Owner; the Owner's
own posts at once with a note. A cash count difference above the Cash count limit ($5.00) waits
for the Owner. Each test works inside one transaction that is rolled back.
"""

from __future__ import annotations

from collections.abc import Iterator
from datetime import date
from typing import Any
from uuid import UUID

import psycopg
import pytest
from alembic.config import Config
from alembic.script import ScriptDirectory

from test_gl_money_records_migration import Books
from test_move_in_migration import migrated_database_url as migrated_database_url
from test_unit_migration import insert_actor, insert_property

REVISION = "20271011_496"


@pytest.fixture
def books(migrated_database_url: str) -> Iterator[Books]:
    with psycopg.connect(migrated_database_url) as connection:
        existing = connection.execute("SELECT id FROM app.properties").fetchone()
        if existing:
            property_id = UUID(str(existing[0]))
        else:
            property_id = insert_property(connection, insert_actor(connection))
        yield Books(connection, property_id)
        connection.rollback()


def _expense(
    books: Books,
    actor: UUID,
    cents: int,
    *,
    note: str | None = None,
    paid_from: str | None = "1010",
    supplier: UUID | None = None,
    day: date | None = None,
) -> UUID:
    return UUID(
        str(
            books.call(
                "gl_record_expense",
                books.property_id,
                actor,
                day or books.today,
                "6050",
                "Water pump repair",
                cents,
                "USD",
                None,
                None,
                paid_from,
                supplier,
                None,
                None,
                None,
                note,
            )
        )
    )


def _refused_expense(books: Books, sqlstate: str, actor: UUID, cents: int, **kw: Any) -> None:
    with pytest.raises(psycopg.Error) as caught:
        with books.connection.transaction():
            _expense(books, actor, cents, **kw)
    assert caught.value.sqlstate == sqlstate, caught.value


def _count(books: Books, actor: UUID, code: str, cents: int, reason: str | None) -> UUID:
    return UUID(
        str(
            books.call(
                "gl_count_cash",
                books.property_id,
                actor,
                code,
                books.today,
                cents,
                None,
                None,
                reason,
            )
        )
    )


def _is(books: Books, table: str, record: UUID) -> bool:
    return bool(books.scalar(f"SELECT EXISTS (SELECT 1 FROM app.{table} WHERE id = %s)", (record,)))


def _waiting(books: Books) -> int:
    period = books.scalar(
        "SELECT id FROM app.gl_periods WHERE property_id = %s AND period_no <= 12 "
        "AND %s BETWEEN starts_on AND ends_on",
        (books.property_id, books.today),
    )
    return int(
        books.scalar(
            "SELECT open_items FROM app.gl_month_close_checks(%s) WHERE check_code = "
            "'NOTHING_WAITING'",
            (period,),
        )
    )


def test_migration_496_follows_492_and_is_the_head() -> None:
    scripts = ScriptDirectory.from_config(Config("alembic.ini"))
    migration = scripts.get_revision(REVISION)
    assert migration is not None and migration.down_revision == "20271005_492"
    # HR design 3 (DL-355) 493 follows this one, then assets (DL-375, DL-376) 497.
    assert scripts.get_heads() == ["20271011_497"]


def test_up_to_the_limit_posts_and_above_it_waits_for_the_owner(books: Books) -> None:
    books.owner_money_in("1010", 100_000)
    posted = _expense(books, books.manager, 10_000)
    assert _is(books, "gl_expenses", posted)
    held = _expense(books, books.manager, 10_001, note="The pump broke")
    assert _is(books, "gl_expense_holds", held) and not _is(books, "gl_expenses", held)
    assert books.balance("6050") == 10_000  # nothing of the waiting one is in the books
    assert books.scalar("SELECT note FROM app.gl_expense_holds WHERE id = %s", (held,)) == (
        "The pump broke"
    )
    # A form that cannot post never waits: the trial post refuses it first.
    _refused_expense(books, "22023", books.manager, 20_000, day=date(1999, 1, 1))
    _refused_expense(books, "42501", books.staff, 20_000)
    # The Manager cannot decide it.
    books.refused("42501", "gl_decide_expense_hold", held, books.manager, True, None)


def test_the_owner_posts_their_own_big_expense_with_a_note(books: Books) -> None:
    books.owner_money_in("1010", 100_000)
    _refused_expense(books, "22023", books.owner, 20_000)
    _refused_expense(books, "22023", books.owner, 20_000, note="   ")
    expense = _expense(books, books.owner, 20_000, note="Paid the plumber, checked the work")
    assert _is(books, "gl_expenses", expense)
    assert books.scalar(
        "SELECT note FROM app.gl_expense_owner_notes WHERE expense_id = %s", (expense,)
    ) == ("Paid the plumber, checked the work")
    # Up to the limit the Owner needs no note.
    assert _is(books, "gl_expenses", _expense(books, books.owner, 9_000))


def test_the_owner_approves_on_the_expense_date_or_refuses(books: Books) -> None:
    books.owner_money_in("1010", 100_000)
    held = _expense(books, books.manager, 24_000)
    books.refused("22023", "gl_decide_expense_hold", held, books.owner, False, None)
    expense = UUID(str(books.call("gl_decide_expense_hold", held, books.owner, True, None)))
    row = books.connection.execute(
        "SELECT expense.expense_date, expense.created_by, entry.approved_by, expense.amount_cents "
        "FROM app.gl_expenses AS expense JOIN app.gl_journal_entries AS entry "
        "ON entry.id = expense.entry_id WHERE expense.id = %s",
        (expense,),
    ).fetchone()
    assert row == (books.today, books.manager, books.owner, 24_000)
    assert books.balance("6050") == 24_000
    books.refused("55000", "gl_decide_expense_hold", held, books.owner, False, "Too late")
    other = _expense(books, books.manager, 30_000)
    refused = books.call("gl_decide_expense_hold", other, books.owner, False, "Wrong supplier")
    assert UUID(str(refused)) == other
    assert books.balance("6050") == 24_000  # a refused expense posts nothing
    assert books.connection.execute(
        "SELECT approved, reason, expense_id FROM app.gl_expense_hold_decisions WHERE hold_id = %s",
        (other,),
    ).fetchone() == (False, "Wrong supplier", None)


def test_a_waiting_bill_to_pay_later_has_no_supplier_bill_yet(books: Books) -> None:
    supplier = UUID(
        str(
            books.call(
                "gl_add_supplier", books.property_id, books.owner, "Sok Hardware", None, None
            )
        )
    )
    held = _expense(books, books.manager, 15_000, paid_from=None, supplier=supplier)
    assert (
        books.scalar(
            "SELECT count(*) FROM app.gl_supplier_bills WHERE supplier_id = %s", (supplier,)
        )
        == 0
    )
    expense = books.call("gl_decide_expense_hold", held, books.owner, True, "Checked")
    assert (
        books.scalar(
            "SELECT amount_cents FROM app.gl_supplier_bills WHERE expense_id = %s", (expense,)
        )
        == 15_000
    )


def test_cash_count_at_the_limit_posts_and_above_it_waits(books: Books) -> None:
    books.owner_money_in("1010", 40_000)
    books.owner_money_in("1020", 40_000)
    books.call(
        "gl_top_up_petty_cash", books.property_id, books.manager, books.today, "1020", 20_000
    )
    at_limit = _count(books, books.manager, "1030", 19_500, "Lost a $5 note")
    assert _is(books, "gl_cash_counts", at_limit)
    assert books.balance("6180") == 500
    held = _count(books, books.manager, "1010", 38_600, "$14 short")
    assert _is(books, "gl_cash_count_holds", held) and not _is(books, "gl_cash_counts", held)
    assert books.balance("1010") == 40_000
    assert books.connection.execute(
        "SELECT counted_minor, book_minor, difference_cents FROM app.gl_cash_count_holds "
        "WHERE id = %s",
        (held,),
    ).fetchone() == (38_600, 40_000, -1_400)
    # While it waits, that cash is not counted again this month.
    books.refused(
        "55000",
        "gl_count_cash",
        books.property_id,
        books.manager,
        "1010",
        books.today,
        40_000,
        None,
        None,
        None,
        match="waits for the Owner",
    )
    books.refused("42501", "gl_decide_cash_count_hold", held, books.manager, True, None)
    count = UUID(str(books.call("gl_decide_cash_count_hold", held, books.owner, True, None)))
    assert _is(books, "gl_cash_counts", count)
    assert books.balance("1010") == 38_600 and books.balance("6180") == 1_900
    books.refused("55000", "gl_decide_cash_count_hold", held, books.owner, True, None)


def test_a_refused_cash_count_is_counted_again(books: Books) -> None:
    books.owner_money_in("1010", 40_000)
    held = _count(books, books.manager, "1010", 41_000, "$10 over")
    books.refused("22023", "gl_decide_cash_count_hold", held, books.owner, False, " ")
    books.call("gl_decide_cash_count_hold", held, books.owner, False, "Count again with me")
    assert books.balance("6180") == 0
    again = _count(books, books.manager, "1010", 40_000, None)
    assert _is(books, "gl_cash_counts", again)


def test_the_owner_counts_cash_and_it_posts_at_once(books: Books) -> None:
    books.owner_money_in("1010", 40_000)
    count = _count(books, books.owner, "1010", 30_000, "Paid a worker in cash, no bill")
    assert _is(books, "gl_cash_counts", count)
    assert books.balance("6180") == 10_000


def test_the_month_end_check_counts_what_waits(books: Books) -> None:
    books.owner_money_in("1010", 100_000)
    before = _waiting(books)
    expense = _expense(books, books.manager, 20_000)
    count = _count(books, books.manager, "1010", 90_000, "$100 short")
    assert _waiting(books) == before + 2
    books.call("gl_decide_expense_hold", expense, books.owner, True, None)
    books.call("gl_decide_cash_count_hold", count, books.owner, False, "Count again")
    assert _waiting(books) == before


def test_waiting_records_are_append_only_and_the_rule_is_set(books: Books) -> None:
    books.owner_money_in("1010", 100_000)
    held = _expense(books, books.manager, 20_000)
    for statement in (
        "UPDATE app.gl_expense_holds SET amount_cents = 1 WHERE id = %s",
        "DELETE FROM app.gl_expense_holds WHERE id = %s",
    ):
        with pytest.raises(psycopg.Error) as caught:
            with books.connection.transaction():
                books.connection.execute(statement, (held,))
        assert caught.value.sqlstate == "55000"
    assert (
        books.scalar("SELECT app.business_rule_value('CASH_COUNT_LIMIT', %s)", (books.today,))
        == 500
    )
