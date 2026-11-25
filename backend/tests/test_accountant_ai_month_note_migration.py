"""Accountant AI step 5: the Month note (migration 20270914_471, DL-283).

Owner (Accountant AI thread, phases 1 to 5 agreed 24 Nov 2026): when a month is closed, the AI
writes a short note on it. The app works out every number from the books (the database gives
them in whole cents) and the office job checks every number of the note: one wrong number, and
the note is stopped (kept, not shown). A shown note is on that month's Profit and loss and goes
to the Owner in the AI Manager bot. When no note is shown, the Owner may tap "Write again". Off
or at the month's limit, no note is written.

Each test starts the ledger last year on the one Property inside its transaction and rolls back.
"""

from __future__ import annotations

from datetime import UTC, date, datetime, timedelta
from typing import Any
from uuid import UUID, uuid4

import psycopg
import pytest
from alembic.config import Config
from alembic.script import ScriptDirectory
from psycopg.types.json import Jsonb

from property_rental.ai_manager_report import PostgresWarningSource
from test_accountant_ai_readings_migration import turn_on
from test_gl_assets_migration import ledger as ledger
from test_gl_close_migration import lines, period
from test_gl_money_records_migration import Books
from test_move_in_migration import migrated_database_url as migrated_database_url
from test_move_in_migration import runtime_database_url

FACTS = "SELECT app.accountant_ai_month_facts(%s)"
NOTE = "SELECT app.gl_month_note(%s, %s, %s)"
AGAIN = "SELECT app.gl_month_note_again(%s, %s, %s, %s)"
START = "SELECT app.accountant_ai_start_month_note(%s, %s, %s)"
FINISH = (
    "SELECT app.accountant_ai_finish_month_note(%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s)"
)
TO_SEND = "SELECT app.accountant_ai_month_notes_to_send(%s, %s)"
COST = "SELECT app.accountant_ai_month_cost(%s, %s)"


def refused(books: Books, sqlstate: str, query: str, values: tuple[Any, ...]) -> psycopg.Error:
    with pytest.raises(psycopg.Error) as caught:
        with books.connection.transaction():
            books.connection.execute(query, values)
    assert caught.value.sqlstate == sqlstate, caught.value
    return caught.value


def post(books: Books, on: date, debit: str, credit: str, cents: int, what: str) -> None:
    """The Owner's own adjusting entry (it goes in at once)."""
    books.call(
        "gl_prepare_adjusting_entry",
        books.property_id,
        books.owner,
        on,
        what,
        lines((debit, cents, 0), (credit, 0, cents)),
        "Owner",
    )


def two_months(books: Books) -> tuple[int, UUID, UUID]:
    """January and February of last year in the books, with a February budget, both closed."""
    year = books.today.year - 1
    post(books, date(year, 1, 10), "1010", "4010", 100_000, "Rent")
    post(books, date(year, 1, 15), "6050", "1010", 20_000, "Taps")
    post(books, date(year, 1, 20), "6010", "1010", 30_000, "EDC")
    post(books, date(year, 2, 10), "1010", "4010", 120_000, "Rent")
    post(books, date(year, 2, 15), "6050", "1010", 50_000, "Pump")
    post(books, date(year, 2, 20), "6010", "1010", 25_000, "EDC")
    post(books, date(year, 2, 21), "6060", "1010", 4_000, "Soap")
    books.call(
        "gl_prepare_budget",
        books.property_id,
        books.owner,
        year,
        Jsonb(
            [
                {"account": "4010", "month_no": 2, "amount_cents": 110_000},
                {"account": "6050", "month_no": 2, "amount_cents": 30_000},
                {"account": "6010", "month_no": 2, "amount_cents": 25_000},
            ]
        ),
        "My plan",
    )
    january, february = period(books, year, 1), period(books, year, 2)
    for month in (january, february):
        books.scalar(
            "SELECT app.gl_close_period(%s, %s, '{\"test\": true}'::jsonb)", (month, books.owner)
        )
    return year, january, february


def start(books: Books, bot: UUID, when: datetime) -> dict[str, Any] | None:
    found = books.scalar(START, (books.property_id, bot, when))
    return None if found is None else dict(found)


def finish(
    books: Books,
    bot: UUID,
    note: str,
    status: str,
    why: str | None = None,
    words: str | None = "Profit was $410.",
    checked: int | None = 1,
    wrong: str | None = None,
    cost: int = 45_000,
) -> dict[str, Any]:
    return dict(
        books.scalar(
            FINISH,
            (
                books.property_id,
                bot,
                note,
                status,
                why,
                words,
                checked,
                wrong,
                2500,
                300,
                cost,
                "claude-opus-5-5",
            ),
        )
    )


def note_of(books: Books, actor: UUID, month: date) -> dict[str, Any]:
    return dict(books.scalar(NOTE, (books.property_id, actor, month)))


def soon(seconds: int = 5) -> datetime:
    return datetime.now(UTC) + timedelta(seconds=seconds)


def test_accountant_ai_migration_471_follows_470_and_is_forward_only() -> None:
    script = ScriptDirectory.from_config(Config("alembic.ini"))
    revision = script.get_revision("20270914_471")
    assert revision is not None and revision.down_revision == "20270913_470"
    source = (script.dir + "/versions/20270914_471_month_note.py").replace("//", "/")
    with open(source, encoding="utf-8") as file:
        assert 'raise RuntimeError("Accountant AI migration 20270914_471 is forward-only")' in (
            file.read()
        )


def test_the_month_facts_come_from_the_books_in_whole_cents(ledger: Books) -> None:
    year, _, february = two_months(ledger)
    facts = dict(ledger.scalar(FACTS, (february,)))
    assert facts["month"] == f"{year}-02-01" and facts["last_month"] == f"{year}-01-01"
    assert facts["month_end"] == f"{year}-02-{28 if year % 4 else 29}"
    assert facts["written_on"] == ledger.today.isoformat()
    assert (facts["income_cents"], facts["costs_cents"]) == (120_000, 79_000)
    assert (facts["last_income_cents"], facts["last_costs_cents"]) == (100_000, 50_000)
    assert facts["biggest_income"] == {"account": "Rent", "cents": 120_000}
    assert facts["budget"] == {"income_cents": 110_000, "costs_cents": 55_000}
    assert facts["cost_changes"] == [
        {
            "account": "Repairs and maintenance",
            "cents": 50_000,
            "last_cents": 20_000,
            "change_cents": 30_000,
        },
        {
            "account": "Electricity bill (EDC)",
            "cents": 25_000,
            "last_cents": 30_000,
            "change_cents": -5_000,
        },
        {"account": "Cleaning supplies", "cents": 4_000, "last_cents": 0, "change_cents": 4_000},
    ]
    assert facts["money_accounts"] == [{"account": "Cash on hand (USD)", "cents": 91_000}]
    assert facts["customers_owe_cents"] == 0
    assert set(facts["old_invoices"]) == {"count", "cents"}
    assert facts["over_budget"] == [
        {
            "account": "Repairs and maintenance",
            "budget_cents": 30_000,
            "cents": 50_000,
            "over_cents": 20_000,
        }
    ]
    # January has no month before it in the books and no budget.
    january = dict(ledger.scalar(FACTS, (period(ledger, year, 1),)))
    assert (january["last_income_cents"], january["last_costs_cents"]) == (0, 0)
    assert january["budget"] is None and january["over_budget"] == []
    refused(ledger, "P0002", FACTS, (uuid4(),))


def test_a_closed_month_gets_a_note_and_the_owner_may_write_it_again(ledger: Books) -> None:
    bot = ledger._person("manager", {"telegram.operate"})
    owner = ledger._person("manager", {"accountant_ai.manage", "accountant_ai.books_check"})
    reader = ledger._person("manager", {"accountant_ai.books_check"})
    turn_on(ledger, enabled=False)
    assert start(ledger, bot, soon()) is None
    year, _, february = two_months(ledger)
    jan, feb = date(year, 1, 1), date(year, 2, 1)
    refused(ledger, "42501", START, (ledger.property_id, reader, soon()))

    # Off: each closed month gets one try that ends without the AI, the oldest first.
    first = start(ledger, bot, soon())
    assert first is not None
    assert (first["month"], first["status"], first["why"], first["facts"]) == (
        jan.isoformat(),
        "NO_AI",
        "OFF",
        None,
    )
    second = start(ledger, bot, soon())
    assert second is not None and (second["month"], second["why"]) == (feb.isoformat(), "OFF")
    assert start(ledger, bot, soon()) is None
    page = note_of(ledger, reader, date(year, 2, 17))
    assert (page["month"], page["closed"], page["enabled"]) == (feb.isoformat(), True, False)
    assert (page["note"]["status"], page["note"]["why"], page["note"]["words"]) == (
        "NO_AI",
        "OFF",
        None,
    )
    assert note_of(ledger, reader, date(year, 3, 1)) == {
        "month": f"{year}-03-01",
        "closed": False,
        "closed_at": None,
        "enabled": False,
        "limit_used": False,
        "note": None,
    }
    refused(ledger, "42501", NOTE, (ledger.property_id, bot, feb))
    off = refused(ledger, "22023", AGAIN, (ledger.property_id, owner, feb, uuid4()))
    assert off.diag.message_hint == "AI_OFF"

    # On: "Write again" makes a new try; the same request answers the same.
    turn_on(ledger)
    asked = uuid4()
    again = dict(ledger.scalar(AGAIN, (ledger.property_id, owner, feb, asked)))
    assert (again["try_no"], again["status"]) == (2, "WAITING")
    assert dict(ledger.scalar(AGAIN, (ledger.property_id, owner, feb, asked))) == again
    writing = refused(ledger, "22023", AGAIN, (ledger.property_id, owner, feb, uuid4()))
    assert writing.diag.message_hint == "WRITING"
    refused(ledger, "42501", AGAIN, (ledger.property_id, reader, feb, uuid4()))
    not_closed = refused(
        ledger, "22023", AGAIN, (ledger.property_id, owner, date(year, 3, 1), uuid4())
    )
    assert not_closed.diag.message_hint == "NOT_CLOSED"
    reused = refused(ledger, "22023", AGAIN, (ledger.property_id, owner, jan, asked))
    assert reused.diag.message_hint is None

    asking = start(ledger, bot, soon())
    assert asking is not None and (asking["id"], asking["status"]) == (again["id"], "ASKING")
    assert asking["facts"] == ledger.scalar(FACTS, (february,))
    refused(
        ledger,
        "22023",
        FINISH,
        (ledger.property_id, bot, asking["id"], "SHOWN", "NUMBER", "x", 1, None, 0, 0, 0, None),
    )
    stopped = finish(
        ledger, bot, asking["id"], "STOPPED", "NUMBER", "Cash $1,510.", 3, "$1,510", 30_000
    )
    assert stopped == {"id": asking["id"], "status": "STOPPED", "why": "NUMBER"}
    page = note_of(ledger, owner, feb)
    assert (page["note"]["status"], page["note"]["wrong_number"]) == ("STOPPED", "$1,510")
    assert page["note"]["words"] is None and page["note"]["numbers_checked"] == 3
    assert page["note"]["try_no"] == 2 and page["note"]["asked_by_name"] is not None
    refused(
        ledger,
        "55000",
        FINISH,
        (ledger.property_id, bot, asking["id"], "SHOWN", None, "x", 1, None, 0, 0, 0, None),
    )
    # A finished try cannot change or go.
    refused(
        ledger,
        "55000",
        "UPDATE app.accountant_ai_month_notes SET words = 'Changed' WHERE id = %s",
        (asking["id"],),
    )
    refused(
        ledger, "55000", "DELETE FROM app.accountant_ai_month_notes WHERE id = %s", (asking["id"],)
    )

    # Written again with every number right: shown, and sent to the Owner once.
    again = dict(ledger.scalar(AGAIN, (ledger.property_id, owner, feb, uuid4())))
    assert again["try_no"] == 3
    asking = start(ledger, bot, soon())
    assert asking is not None and asking["id"] == again["id"]
    finish(ledger, bot, asking["id"], "SHOWN", words="  Profit was $410.  ", checked=1)
    page = note_of(ledger, reader, feb)
    assert (page["note"]["status"], page["note"]["words"]) == ("SHOWN", "Profit was $410.")
    assert page["note"]["cost_micro_usd"] == 45_000
    shown = refused(ledger, "22023", AGAIN, (ledger.property_id, owner, feb, uuid4()))
    assert shown.diag.message_hint == "NOTE_SHOWN"
    assert ledger.scalar(COST, (ledger.property_id, None)) == 75_000
    [sent] = ledger.scalar(TO_SEND, (ledger.property_id, soon()))
    assert (sent["id"], sent["month"], sent["words"]) == (
        asking["id"],
        feb.isoformat(),
        "Profit was $410.",
    )
    assert ledger.scalar(TO_SEND, (ledger.property_id, soon() + timedelta(days=8))) == []
    assert (
        ledger.scalar(
            "SELECT count(*) FROM app.audit_events WHERE action = 'accountant_ai.month_note.again' "
            "AND property_id = %s",
            (ledger.property_id,),
        )
        == 2
    )
    assert start(ledger, bot, soon()) is None


def test_a_try_waiting_too_long_ends_and_the_limit_stops_the_note(ledger: Books) -> None:
    bot = ledger._person("manager", {"telegram.operate"})
    owner = ledger._person("manager", {"accountant_ai.manage", "accountant_ai.books_check"})
    turn_on(ledger, limit=1)
    year, _, _ = two_months(ledger)
    jan = date(year, 1, 1)
    when = soon()
    stuck = start(ledger, bot, when)
    assert stuck is not None and (stuck["month"], stuck["status"]) == (jan.isoformat(), "ASKING")
    # 16 minutes on: January's try ends (too old) and February starts.
    later = start(ledger, bot, when + timedelta(minutes=16))
    assert later is not None and (later["month"], later["status"]) == (f"{year}-02-01", "ASKING")
    assert note_of(ledger, owner, jan)["note"]["why"] == "TOO_OLD"
    finish(ledger, bot, later["id"], "SHOWN", cost=45_000)
    assert note_of(ledger, owner, jan)["limit_used"] is True
    limit = refused(ledger, "22023", AGAIN, (ledger.property_id, owner, jan, uuid4()))
    assert limit.diag.message_hint == "LIMIT"
    turn_on(ledger, limit=2000)
    again = dict(ledger.scalar(AGAIN, (ledger.property_id, owner, jan, uuid4())))
    # A try waiting while the limit is reached ends without the AI.
    turn_on(ledger, limit=1)
    ended = start(ledger, bot, when + timedelta(minutes=17))
    assert ended is not None and (ended["id"], ended["status"], ended["why"]) == (
        again["id"],
        "NO_AI",
        "LIMIT",
    )
    # A month closed over 7 days ago gets no note by itself.
    assert start(ledger, bot, when + timedelta(days=8)) is None


def test_the_runtime_login_reads_the_month_note_only_through_the_checked_functions(
    migrated_database_url: str,
) -> None:
    assert migrated_database_url
    with psycopg.connect(runtime_database_url()) as runtime:
        for statement in (
            "SELECT * FROM app.accountant_ai_month_notes LIMIT 1",
            "SELECT app.accountant_ai_month_facts(gen_random_uuid())",
        ):
            with pytest.raises(psycopg.Error) as caught:
                with runtime.transaction():
                    runtime.execute(statement)
            assert caught.value.sqlstate == "42501"
        with pytest.raises(psycopg.Error) as caught:
            with runtime.transaction():
                runtime.execute(
                    "SELECT app.gl_month_note_again(gen_random_uuid(), gen_random_uuid(), NULL, "
                    "gen_random_uuid())"
                )
        assert caught.value.sqlstate == "22023"
        runtime.rollback()
    # The AI Manager reads the notes to send with the runtime login.
    source = PostgresWarningSource(runtime_database_url())
    assert source.month_notes(uuid4(), datetime.now(UTC)) == []
