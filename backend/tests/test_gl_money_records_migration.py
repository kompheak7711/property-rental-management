"""General Ledger money records (migration 20270416_266, phase 6 step 3).

Owner decisions: the expense flow of 02/11/2026 (design page "Expense requests and Expense
reports"), D4 (nobody approves their own; the Owner's own spending goes in at once with a note),
the round 21 and 22 screens of DESIGN.md (Give advance; Record bill returns the change or owes the
staff the extra; Pay back staff; supplier bills paid in part or in full, due 30 days after the
bill date; petty cash topped up to the Petty cash amount; a cash count difference needs a reason
and goes to 6180; riel cash is counted in riel at the rate), and the rights table of 03/11/2026
(06:56 plan L1 and the 07:03 card: a Manager approves up to the Expense limit).

Each test gives three test accounts real role bundles (Owner, Manager and Staff rights of the
default bundles), opens this year in the ledger inside its transaction, and rolls back.
"""

from __future__ import annotations

from collections.abc import Iterator
from concurrent.futures import ThreadPoolExecutor
from datetime import date, datetime, time, timedelta
from pathlib import Path
from time import monotonic, sleep
from typing import Any
from uuid import UUID, uuid4
from zoneinfo import ZoneInfo

import psycopg
import pytest
from alembic.config import Config
from alembic.script import ScriptDirectory
from psycopg.types.json import Jsonb

from property_rental.access_control import (
    OWNER_ONLY_LEDGER_CAPABILITIES,
    STAFF_LEDGER_CAPABILITIES,
)
from property_rental.ledger_money_api import (
    ACTIONS,
    LedgerMoneyConflict,
    LedgerMoneyInvalid,
    LedgerMoneyKeyReused,
    LedgerMoneyNotFound,
    LedgerMoneyRefused,
    LedgerMoneyUnavailable,
    PostgresLedgerMoneyFlow,
    Saved,
    _digest,
)
from test_migrations import _run_alembic, _temporary_migration_database
from test_move_in_migration import migrated_database_url as migrated_database_url
from test_move_in_migration import runtime_database_url
from test_unit_migration import insert_actor, insert_property

Connection = psycopg.Connection[Any]
ADD_ACCOUNT = (
    "INSERT INTO app.user_accounts(actor_id,normalized_username,display_name,audit_name,"
    "lifecycle_state,mfa_policy_class,provenance) "
    "VALUES (%s,%s,'Ledger Test','ledger-test','active',%s,'gl-money-records-test')"
)
ADD_CLASS = (
    "INSERT INTO app.user_account_classes(actor_id,account_class,provenance) "
    "VALUES (%s,%s,'gl-money-records-test')"
)
ADD_BUNDLE = (
    "INSERT INTO app.role_bundles(role_bundle_id,property_id,name,version,provenance) "
    "VALUES (%s,%s,%s,1,'gl-money-records-test')"
)
ADD_CAPABILITY = (
    "INSERT INTO app.role_bundle_capabilities(role_bundle_id,version,capability_id,grant_path) "
    "VALUES (%s,1,%s,'bundle')"
)
ASSIGN = (
    "INSERT INTO app.user_role_assignments(assignment_id,actor_id,role_bundle_id,property_id,"
    "provenance) VALUES (%s,%s,%s,%s,'gl-money-records-test')"
)


class Books:
    """One Property with the ledger open this year and an Owner, a Manager and a Staff."""

    def __init__(self, connection: Connection, property_id: UUID, *, start: bool = True) -> None:
        self.connection = connection
        self.property_id = property_id
        ledger_rights = {
            str(row[0])
            for row in connection.execute(
                "SELECT capability_id FROM app.capabilities WHERE provenance = 'v1-1-ledger'"
            ).fetchall()
        }
        self.owner = self._person("manager", ledger_rights)
        self.manager = self._person("manager", ledger_rights - OWNER_ONLY_LEDGER_CAPABILITIES)
        self.staff = self._person("staff", set(STAFF_LEDGER_CAPABILITIES))
        self.other_staff = self._person("staff", set(STAFF_LEDGER_CAPABILITIES))
        self.today = self.scalar(
            "SELECT timezone(timezone_name, statement_timestamp())::date FROM app.properties "
            "WHERE id = %s",
            (property_id,),
        )
        if start:
            connection.execute(
                "SELECT app.gl_start_ledger(%s, %s::smallint, %s)",
                (property_id, self.today.year, self.owner),
            )

    def _person(self, account_class: str, rights: set[str]) -> UUID:
        actor = uuid4()
        mfa = "required" if account_class == "manager" else "optional"
        self.connection.execute(ADD_ACCOUNT, (actor, f"gl-{actor.hex}", mfa))
        self.connection.execute(ADD_CLASS, (actor, account_class))
        bundle = uuid4()
        self.connection.execute(ADD_BUNDLE, (bundle, self.property_id, f"GL test {bundle.hex}"))
        for right in sorted(rights):
            self.connection.execute(ADD_CAPABILITY, (bundle, right))
        self.connection.execute(ASSIGN, (uuid4(), actor, bundle, self.property_id))
        return actor

    def scalar(self, query: str, parameters: Any = ()) -> Any:
        row = self.connection.execute(query, parameters).fetchone()
        assert row is not None
        return row[0]

    def call(self, function: str, *arguments: Any) -> Any:
        marks = ", ".join(["%s"] * (len(arguments) + 1))
        return self.scalar(f"SELECT app.{function}({marks})", (*arguments, uuid4()))

    def refused(
        self, sqlstate: str, function: str, *arguments: Any, match: str | None = None
    ) -> None:
        with pytest.raises(psycopg.Error, match=match) as caught:
            with self.connection.transaction():
                self.call(function, *arguments)
        assert caught.value.sqlstate == sqlstate, caught.value

    def balance(self, code: str) -> int:
        return int(
            self.scalar(
                "SELECT coalesce(sum(line.debit_cents - line.credit_cents), 0) "
                "FROM app.gl_journal_lines AS line JOIN app.gl_accounts AS account "
                "ON account.id = line.account_id WHERE account.property_id = %s "
                "AND account.code = %s",
                (self.property_id, code),
            )
        )

    def lines(self, key: str) -> list[tuple[str, int, int]]:
        return [
            (str(code), int(debit), int(credit))
            for code, debit, credit in self.connection.execute(
                "SELECT account.code, line.debit_cents, line.credit_cents "
                "FROM app.gl_journal_entries AS entry "
                "JOIN app.gl_journal_lines AS line ON line.entry_id = entry.id "
                "JOIN app.gl_accounts AS account ON account.id = line.account_id "
                "WHERE entry.property_id = %s AND entry.posting_key = %s ORDER BY line.line_no",
                (self.property_id, key),
            ).fetchall()
        ]

    def request(self, request_id: UUID) -> tuple[str, str | None, UUID | None]:
        row = self.connection.execute(
            "SELECT status, own_spending_note, decided_by FROM app.gl_expense_requests "
            "WHERE id = %s",
            (request_id,),
        ).fetchone()
        assert row is not None
        return str(row[0]), row[1], row[2]

    def expense_of(self, request_id: UUID) -> UUID:
        return UUID(
            str(
                self.scalar(
                    "SELECT id FROM app.gl_expenses WHERE expense_request_id = %s",
                    (request_id,),
                )
            )
        )

    def owner_money_in(self, code: str, cents: int) -> None:
        self.call(
            "gl_record_owner_money",
            self.property_id,
            self.owner,
            "IN",
            self.today,
            code,
            cents,
            "Start money",
        )

    def submit(
        self,
        actor: UUID,
        cents: int,
        paid_how: str,
        *,
        kind: str = "REQUEST",
        paid_from: str | None = None,
        supplier: UUID | None = None,
        spent_on: date | None = None,
    ) -> UUID:
        return UUID(
            str(
                self.call(
                    "gl_submit_expense_request",
                    self.property_id,
                    actor,
                    kind,
                    "6050",
                    "Pipe repair, Unit 2",
                    "The pipe leaks",
                    cents,
                    "USD",
                    None,
                    None,
                    supplier,
                    None,
                    spent_on,
                    paid_how,
                    paid_from,
                )
            )
        )

    def rate(self) -> UUID:
        """A riel rate of 4,083 riel to the dollar."""
        rate_id = uuid4()
        self.connection.execute(
            "INSERT INTO app.exchange_rate_records (id, reference_rate_khr_per_usd, "
            "markup_basis_points, system_rate_khr_per_usd, rate_source, source_reference, "
            "applicable_at, entered_by, calculation_trace) VALUES (%s, 4062.500000, 50, 4083, "
            "'ABA_EQUIVALENT_MANUAL', 'Ledger test', statement_timestamp(), %s, %s)",
            (rate_id, self.owner, Jsonb({"system_rate_khr_per_usd": 4083})),
        )
        return rate_id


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


def test_an_advance_returns_its_change_or_owes_the_staff_the_extra(books: Books) -> None:
    books.owner_money_in("1010", 100_000)
    request = books.submit(books.staff, 5_000, "ADVANCE")
    assert books.request(request) == ("WAITING", None, None)
    # Staff cannot approve, and nobody approves their own.
    books.refused("42501", "gl_decide_expense_request", request, books.staff, True, None)
    mine = books.submit(books.manager, 1_000, "ADVANCE")
    books.refused(
        "42501",
        "gl_decide_expense_request",
        mine,
        books.manager,
        True,
        None,
        match="their own",
    )
    books.refused("55000", "gl_give_advance", request, books.manager, "1010", books.today)
    books.call("gl_decide_expense_request", request, books.manager, True, None)
    assert books.request(request)[0] == "APPROVED"
    books.refused("55000", "gl_decide_expense_request", request, books.owner, True, None)
    books.refused("42501", "gl_give_advance", request, books.staff, "1010", books.today)
    books.call("gl_give_advance", request, books.manager, "1010", books.today)
    assert books.request(request)[0] == "PAID_OUT"
    assert books.lines(f"expense_request:{request}:advance") == [
        ("1400", 5_000, 0),
        ("1010", 0, 5_000),
    ]
    # $40 spent of the $50 advance: the $10 change goes back to the cash it came from.
    expense = books.call(
        "gl_record_request_bill", request, books.manager, 4_000, books.today, "INV-7", None, None
    )
    assert books.request(request)[0] == "DONE"
    assert books.lines(f"expense:{expense}") == [
        ("6050", 4_000, 0),
        ("1400", 0, 5_000),
        ("1010", 1_000, 0),
    ]
    assert books.balance("1400") == 0
    books.refused("55000", "gl_pay_back_staff", request, books.manager, "1010", books.today)

    # $60 spent of a $50 advance: the staff is owed $10 until paid back once.
    second = books.submit(books.staff, 5_000, "ADVANCE")
    books.call("gl_decide_expense_request", second, books.manager, True, None)
    books.call("gl_give_advance", second, books.manager, "1010", books.today)
    expense = books.call(
        "gl_record_request_bill", second, books.manager, 6_000, books.today, None, None, None
    )
    assert books.lines(f"expense:{expense}") == [
        ("6050", 6_000, 0),
        ("1400", 0, 5_000),
        ("2310", 0, 1_000),
    ]
    payback = books.call("gl_pay_back_staff", second, books.manager, "1010", books.today)
    assert books.lines(f"staff_payback:{payback}") == [("2310", 1_000, 0), ("1010", 0, 1_000)]
    assert books.balance("2310") == 0
    books.refused(
        "55000",
        "gl_pay_back_staff",
        second,
        books.manager,
        "1010",
        books.today,
        match="Nothing is owed",
    )
    assert books.balance("1010") == 100_000 - 4_000 - 6_000
    with pytest.raises(psycopg.Error) as caught:
        with books.connection.transaction():
            books.connection.execute("UPDATE app.gl_staff_paybacks SET amount_cents = 1")
    assert caught.value.sqlstate == "55000"


def test_the_expense_limit_and_the_owners_own_spending(books: Books) -> None:
    big = books.submit(books.staff, 15_000, "CASH", paid_from="1020")
    books.refused(
        "42501",
        "gl_decide_expense_request",
        big,
        books.manager,
        True,
        None,
        match="expenses.approve_over_limit",
    )
    # The Manager may still refuse it, with a reason.
    books.refused("22023", "gl_decide_expense_request", big, books.manager, False, " ")
    books.call("gl_decide_expense_request", big, books.manager, False, "Too much this month")
    assert books.request(big)[0] == "REFUSED"
    again = books.submit(books.staff, 15_000, "CASH", paid_from="1020")
    books.call("gl_decide_expense_request", again, books.owner, True, None)
    assert books.request(again)[:1] == ("APPROVED",)
    # The bill may not be more than what was approved without an advance.
    books.refused(
        "22023",
        "gl_record_request_bill",
        again,
        books.manager,
        15_001,
        books.today,
        None,
        None,
        None,
    )
    expense = books.call(
        "gl_record_request_bill", again, books.manager, 15_000, books.today, None, None, None
    )
    assert books.lines(f"expense:{expense}") == [("6050", 15_000, 0), ("1020", 0, 15_000)]

    # D4: the Owner's own request is approved at once, kept with a note.
    own = books.submit(
        books.owner,
        30_000,
        "PAY_LATER",
        supplier=books.call(
            "gl_add_supplier", books.property_id, books.owner, "Sok Hardware", None, None
        ),
    )
    assert books.request(own) == ("APPROVED", "Owner's own spending", books.owner)
    # The Owner's own urgent report, paid with the Owner's own money, posts at once.
    report = books.submit(
        books.owner, 2_500, "OWN_MONEY", kind="URGENT_REPORT", spent_on=books.today
    )
    assert books.request(report) == ("DONE", "Owner's own spending", books.owner)
    assert books.lines(f"expense:{books.expense_of(report)}") == [
        ("6050", 2_500, 0),
        ("2310", 0, 2_500),
    ]


def test_an_urgent_report_from_petty_cash_posts_when_approved(books: Books) -> None:
    books.owner_money_in("1010", 50_000)
    books.call(
        "gl_top_up_petty_cash", books.property_id, books.manager, books.today, "1010", 20_000
    )
    for wrong in (
        {"kind": "URGENT_REPORT", "paid_from": "1010", "spent_on": books.today},
        {"kind": "URGENT_REPORT", "paid_from": "1030", "spent_on": books.today + timedelta(1)},
        {"kind": "URGENT_REPORT", "paid_from": "1030", "spent_on": None},
    ):
        with pytest.raises(psycopg.Error) as caught:
            with books.connection.transaction():
                books.submit(books.staff, 1_500, "CASH", **wrong)
        assert caught.value.sqlstate == "22023", wrong
    with pytest.raises(psycopg.Error):
        with books.connection.transaction():
            books.submit(books.staff, 1_500, "ADVANCE", kind="URGENT_REPORT", spent_on=books.today)
    report = books.submit(
        books.staff, 1_500, "CASH", kind="URGENT_REPORT", paid_from="1030", spent_on=books.today
    )
    assert books.request(report)[0] == "WAITING"
    books.call("gl_decide_expense_request", report, books.manager, True, None)
    assert books.request(report)[0] == "DONE"
    assert books.lines(f"expense:{books.expense_of(report)}") == [
        ("6050", 1_500, 0),
        ("1030", 0, 1_500),
    ]
    # A waiting request is taken back by the person who sent it, or voided by an approver.
    waiting = books.submit(books.staff, 900, "PAY_LATER")
    books.refused("42501", "gl_void_expense_request", waiting, books.other_staff, "No")
    books.refused("22023", "gl_void_expense_request", waiting, books.staff, " ")
    books.call("gl_void_expense_request", waiting, books.staff, "Sent twice")
    assert books.request(waiting)[0] == "VOID"
    books.refused("55000", "gl_void_expense_request", report, books.manager, "Too late")


def test_a_supplier_bill_is_paid_in_part_or_full_and_voided_only_without_payments(
    books: Books,
) -> None:
    books.owner_money_in("1020", 100_000)
    supplier = books.call(
        "gl_add_supplier", books.property_id, books.staff, "Dara Plumbing", "012 345 678", None
    )
    request = books.submit(books.staff, 3_000, "PAY_LATER", supplier=supplier)
    books.call("gl_decide_expense_request", request, books.manager, True, None)
    expense = books.call(
        "gl_record_request_bill", request, books.manager, 3_000, books.today, "DP-55", None, None
    )
    assert books.lines(f"expense:{expense}") == [("6050", 3_000, 0), ("2010", 0, 3_000)]
    bill, due, status = books.connection.execute(
        "SELECT id, due_date, status FROM app.gl_supplier_bills WHERE expense_id = %s",
        (expense,),
    ).fetchone() or (None, None, None)
    assert (due, status) == (books.today + timedelta(30), "OPEN")
    books.refused("42501", "gl_pay_supplier_bill", bill, books.staff, "1020", books.today, 1_000)
    books.refused("22023", "gl_pay_supplier_bill", bill, books.owner, "1020", books.today, 3_001)
    first = books.call("gl_pay_supplier_bill", bill, books.owner, "1020", books.today, 1_000)
    assert books.lines(f"bill_payment:{first}") == [("2010", 1_000, 0), ("1020", 0, 1_000)]
    second = books.call("gl_pay_supplier_bill", bill, books.owner, "1020", books.today, 2_000)
    assert books.scalar("SELECT status FROM app.gl_supplier_bills WHERE id = %s", (bill,)) == (
        "PAID"
    )
    books.refused("55000", "gl_pay_supplier_bill", bill, books.owner, "1020", books.today, 1)
    books.refused("55000", "gl_void_expense", expense, books.owner, "Wrong bill")
    books.call("gl_reverse_bill_payment", second, books.owner, "Paid the wrong bill")
    assert books.scalar("SELECT status FROM app.gl_supplier_bills WHERE id = %s", (bill,)) == (
        "OPEN"
    )
    books.refused("55000", "gl_reverse_bill_payment", second, books.owner, "Again")
    books.call("gl_reverse_bill_payment", first, books.owner, "Paid the wrong bill")
    books.refused("22023", "gl_void_expense", expense, books.owner, " ")
    books.call("gl_void_expense", expense, books.owner, "Wrong bill")
    assert books.scalar("SELECT status FROM app.gl_supplier_bills WHERE id = %s", (bill,)) == (
        "VOID"
    )
    assert books.lines(f"expense:{expense}:void") == [("6050", 0, 3_000), ("2010", 3_000, 0)]
    assert books.balance("2010") == 0 and books.balance("6050") == 0
    books.refused("55000", "gl_void_expense", expense, books.owner, "Again")


def test_a_straight_expense_in_riel_and_a_pay_later_expense(books: Books) -> None:
    rate = books.rate()
    books.call(
        "gl_move_money",
        books.property_id,
        books.owner,
        books.today,
        "1010",
        "1011",
        10_000,
        10_000,
        408_300,
        rate,
        "Change dollars to riel",
    )
    books.refused(
        "42501",
        "gl_record_expense",
        books.property_id,
        books.staff,
        books.today,
        "6050",
        "Tap",
        1_000,
        "USD",
        None,
        None,
        "1010",
        None,
        None,
        None,
        None,
    )
    expense = books.call(
        "gl_record_expense",
        books.property_id,
        books.manager,
        books.today,
        "6050",
        "Tap washer",
        1_000,
        "KHR",
        40_830,
        rate,
        "1011",
        None,
        None,
        None,
        None,
    )
    assert books.lines(f"expense:{expense}") == [("6050", 1_000, 0), ("1011", 0, 1_000)]
    assert books.connection.execute(
        "SELECT line.original_currency, line.original_amount_minor FROM app.gl_journal_lines "
        "AS line JOIN app.gl_journal_entries AS entry ON entry.id = line.entry_id "
        "WHERE entry.posting_key = %s AND line.credit_cents > 0",
        (f"expense:{expense}",),
    ).fetchone() == ("KHR", 40_830)
    # Cash or bank, never the money owed accounts, and an expense goes to a spending account.
    for code in ("2010", "4010"):
        books.refused(
            "22023",
            "gl_record_expense",
            books.property_id,
            books.manager,
            books.today,
            code,
            "Tap",
            1_000,
            "USD",
            None,
            None,
            "1010",
            None,
            None,
            None,
            None,
        )
    # Pay later needs a supplier and the supplier bills right (Manager has it).
    books.refused(
        "22023",
        "gl_record_expense",
        books.property_id,
        books.manager,
        books.today,
        "6050",
        "Paint",
        2_000,
        "USD",
        None,
        None,
        None,
        None,
        None,
        None,
        None,
    )
    supplier = books.call(
        "gl_add_supplier", books.property_id, books.owner, "Paint shop", None, None
    )
    later = books.call(
        "gl_record_expense",
        books.property_id,
        books.manager,
        books.today,
        "6050",
        "Paint",
        2_000,
        "USD",
        None,
        None,
        None,
        supplier,
        "PS-1",
        books.today + timedelta(7),
        None,
    )
    assert books.lines(f"expense:{later}") == [("6050", 2_000, 0), ("2010", 0, 2_000)]
    assert books.scalar(
        "SELECT due_date FROM app.gl_supplier_bills WHERE expense_id = %s", (later,)
    ) == books.today + timedelta(7)
    books.refused(
        "22023",
        "gl_record_expense",
        books.property_id,
        books.manager,
        books.today + timedelta(1),
        "6050",
        "Paint",
        2_000,
        "USD",
        None,
        None,
        "1010",
        None,
        None,
        None,
        None,
    )
    books.call("gl_void_expense", expense, books.manager, "Counted twice")
    assert books.lines(f"expense:{expense}:void") == [("6050", 0, 1_000), ("1011", 1_000, 0)]


def test_money_moves_owner_money_and_the_petty_cash_amount(books: Books) -> None:
    books.owner_money_in("1010", 60_000)
    assert books.balance("3000") == -60_000
    books.refused(
        "42501",
        "gl_record_owner_money",
        books.property_id,
        books.manager,
        "IN",
        books.today,
        "1010",
        100,
        None,
    )
    out = books.call(
        "gl_record_owner_money",
        books.property_id,
        books.owner,
        "OUT",
        books.today,
        "1010",
        5_000,
        "For the family",
    )
    assert books.lines(f"owner_money:{out}") == [("3100", 5_000, 0), ("1010", 0, 5_000)]
    move = books.call(
        "gl_move_money",
        books.property_id,
        books.manager,
        books.today,
        "1010",
        "1020",
        10_000,
        None,
        None,
        None,
        "To the bank",
    )
    assert books.lines(f"money_move:{move}") == [("1020", 10_000, 0), ("1010", 0, 10_000)]
    # $100 changed to riel came back as 9,990 cents: the 10 cents go to 4100.
    rate = books.rate()
    riel = books.call(
        "gl_move_money",
        books.property_id,
        books.manager,
        books.today,
        "1010",
        "1011",
        10_000,
        9_990,
        407_892,
        rate,
        None,
    )
    assert books.lines(f"money_move:{riel}") == [
        ("1011", 9_990, 0),
        ("1010", 0, 10_000),
        ("4100", 10, 0),
    ]
    for wrong in (
        ("1010", "1010", 100, None, None, None),
        ("1010", "1020", 100, 90, None, None),
        ("1010", "1020", 100, None, 400_000, rate),
        ("1010", "1011", 100, None, 400_000, None),
        ("1010", "1030", 100, None, None, None),
        ("1010", "2010", 100, None, None, None),
    ):
        books.refused(
            "22023", "gl_move_money", books.property_id, books.manager, books.today, *wrong, None
        )
    books.refused(
        "42501",
        "gl_move_money",
        books.property_id,
        books.staff,
        books.today,
        "1010",
        "1020",
        100,
        None,
        None,
        None,
        None,
    )
    # Petty cash is topped up to the Petty cash amount ($200) at most.
    books.refused(
        "42501", "gl_top_up_petty_cash", books.property_id, books.staff, books.today, "1010", 100
    )
    books.refused(
        "22023", "gl_top_up_petty_cash", books.property_id, books.manager, books.today, "1011", 100
    )
    books.call(
        "gl_top_up_petty_cash", books.property_id, books.manager, books.today, "1010", 15_000
    )
    books.refused(
        "22023",
        "gl_top_up_petty_cash",
        books.property_id,
        books.manager,
        books.today,
        "1020",
        5_001,
        match="15000 cents",
    )
    topup = books.call(
        "gl_top_up_petty_cash", books.property_id, books.manager, books.today, "1020", 5_000
    )
    assert books.lines(f"petty_cash_topup:{topup}") == [("1030", 5_000, 0), ("1020", 0, 5_000)]
    assert books.balance("1030") == 20_000


def test_a_cash_count_difference_needs_a_reason_and_goes_to_6180(books: Books) -> None:
    books.owner_money_in("1010", 30_000)
    books.call(
        "gl_top_up_petty_cash", books.property_id, books.manager, books.today, "1010", 20_000
    )
    same = books.call(
        "gl_count_cash",
        books.property_id,
        books.manager,
        "1030",
        books.today,
        20_000,
        None,
        None,
        None,
    )
    assert books.scalar(
        "SELECT difference_entry_id IS NULL FROM app.gl_cash_counts WHERE id = %s", (same,)
    )
    # One count per cash account each month.
    books.refused(
        "55000",
        "gl_count_cash",
        books.property_id,
        books.manager,
        "1030",
        books.today,
        20_000,
        None,
        None,
        None,
        match="already counted",
    )
    books.refused(
        "22023",
        "gl_count_cash",
        books.property_id,
        books.manager,
        "1010",
        books.today,
        9_500,
        None,
        None,
        " ",
        match="needs a reason",
    )
    short = books.call(
        "gl_count_cash",
        books.property_id,
        books.manager,
        "1010",
        books.today,
        9_500,
        None,
        None,
        "A note was torn",
    )
    assert books.lines(f"cash_count:{short}") == [("6180", 500, 0), ("1010", 0, 500)]
    # Riel cash is counted in riel at the rate: 40,830 riel = $10.00.
    rate = books.rate()
    books.refused(
        "22023",
        "gl_count_cash",
        books.property_id,
        books.manager,
        "1011",
        books.today,
        1_000,
        None,
        None,
        None,
    )
    # $10.00 over is above the Cash count limit: the Owner's own count posts at once (DL-374).
    over = books.call(
        "gl_count_cash",
        books.property_id,
        books.owner,
        "1011",
        books.today,
        None,
        40_830,
        rate,
        "Found in the drawer",
    )
    assert books.lines(f"cash_count:{over}") == [("1011", 1_000, 0), ("6180", 0, 1_000)]
    assert books.connection.execute(
        "SELECT counted_minor, book_minor, counted_riel FROM app.gl_cash_counts WHERE id = %s",
        (over,),
    ).fetchone() == (1_000, 0, 40_830)
    books.refused(
        "22023",
        "gl_count_cash",
        books.property_id,
        books.manager,
        "1020",
        books.today,
        0,
        None,
        None,
        None,
        match="bank",
    )
    books.refused(
        "42501",
        "gl_count_cash",
        books.property_id,
        books.staff,
        "1010",
        books.today,
        9_500,
        None,
        None,
        None,
    )


def test_a_record_in_a_closed_month_or_the_future_is_refused(books: Books) -> None:
    if books.today.month == 1:
        pytest.skip("No earlier month of this year to close")
    january = date(books.today.year, 1, 15)
    books.owner_money_in("1010", 1_000)
    period = books.scalar(
        "SELECT period.id FROM app.gl_periods AS period WHERE period.property_id = %s "
        "AND period.period_no = 1 AND %s BETWEEN period.starts_on AND period.ends_on",
        (books.property_id, january),
    )
    books.connection.execute(
        "SELECT app.gl_close_period(%s, %s, %s)",
        (period, books.owner, Jsonb({"books_check": True})),
    )
    books.refused(
        "55000",
        "gl_record_owner_money",
        books.property_id,
        books.owner,
        "IN",
        january,
        "1010",
        100,
        None,
        match="closed",
    )
    books.refused(
        "22023",
        "gl_record_owner_money",
        books.property_id,
        books.owner,
        "IN",
        books.today + timedelta(1),
        "1010",
        100,
        None,
        match="today or earlier",
    )


def test_the_runtime_login_writes_only_through_the_checked_functions(
    migrated_database_url: str,
) -> None:
    assert migrated_database_url
    with psycopg.connect(runtime_database_url()) as runtime:
        # Without the right the function refuses; the tables cannot be written straight.
        with pytest.raises(psycopg.Error) as caught:
            with runtime.transaction():
                runtime.execute(
                    "SELECT app.gl_record_owner_money(gen_random_uuid(), gen_random_uuid(), "
                    "'IN', current_date, '1010', 100, NULL, gen_random_uuid())"
                )
        assert caught.value.sqlstate == "42501"
        for query in (
            "INSERT INTO app.gl_staff_paybacks (id, property_id, expense_request_id, paid_on, "
            "from_account_id, amount_cents, entry_id, created_by) VALUES (gen_random_uuid(), "
            "gen_random_uuid(), gen_random_uuid(), current_date, gen_random_uuid(), 1, "
            "gen_random_uuid(), gen_random_uuid())",
            "SELECT app.gl_post_request_expense(gen_random_uuid(), gen_random_uuid(), 1, "
            "current_date, NULL, NULL, NULL, gen_random_uuid())",
            "SELECT app.gl_can(gen_random_uuid(), gen_random_uuid(), 'ledger.read')",
        ):
            with pytest.raises(psycopg.errors.InsufficientPrivilege):
                with runtime.transaction():
                    runtime.execute(query)
        runtime.rollback()


def test_the_migration_follows_auto_posting() -> None:
    script = ScriptDirectory.from_config(Config(str(Path(__file__).parents[1] / "alembic.ini")))
    found = script.get_revision("20270416_266")
    assert found is not None and found.down_revision == "20270415_265"


class Borrowed:
    """The test's open transaction, lent to the API flow inside a savepoint (no commit)."""

    def __init__(self, connection: Connection) -> None:
        self.connection = connection
        self.savepoint: Any = None

    def __enter__(self) -> Connection:
        self.savepoint = self.connection.transaction()
        self.savepoint.__enter__()
        return self.connection

    def __exit__(self, *error: Any) -> None:
        self.savepoint.__exit__(*error)


def test_the_api_flow_calls_each_function_and_reads_the_records(
    books: Books, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(psycopg, "connect", lambda *_a, **_k: Borrowed(books.connection))
    flow = PostgresLedgerMoneyFlow("postgresql://unused")
    prop, day = books.property_id, books.today.isoformat()

    def write(action: str, actor: UUID, target: UUID | None = None, **values: Any) -> UUID | None:
        fields = {name: values.get(name) for name in ACTIONS[action].fields}
        return flow.write(action, prop, str(actor), fields, target).record_id

    write(
        "owner_money",
        books.owner,
        direction="IN",
        moved_on=day,
        account_code="1010",
        amount_cents=50_000,
    )
    supplier = write("add_supplier", books.staff, name="Dara Plumbing")
    request = write(
        "submit_request",
        books.staff,
        kind="REQUEST",
        account_code="6050",
        description="Pipe",
        reason="Leak",
        amount_cents=3_000,
        currency="USD",
        paid_how="ADVANCE",
    )
    assert request is not None
    with pytest.raises(LedgerMoneyRefused, match=r"expenses\.approve"):
        write("decide_request", books.staff, request, approve=True)
    write("decide_request", books.manager, request, approve=True)
    write("give_advance", books.manager, request, from_code="1010", paid_on=day)
    write(
        "record_bill", books.manager, request, spent_cents=3_500, spent_on=day, supplier_id=supplier
    )
    write("pay_back_staff", books.manager, request, from_code="1010", paid_on=day)
    later = write(
        "record_expense",
        books.manager,
        expense_date=day,
        account_code="6050",
        description="Paint",
        amount_cents=2_000,
        currency="USD",
        supplier_id=supplier,
    )
    [bill] = flow.rows("supplier-bills", prop)
    assert (bill["expense_id"], bill["still_to_pay_cents"]) == (str(later), 2_000)
    payment = write(
        "pay_bill", books.owner, UUID(bill["id"]), from_code="1010", paid_on=day, amount_cents=500
    )
    assert flow.rows("supplier-bills", prop)[0]["still_to_pay_cents"] == 1_500
    write("reverse_bill_payment", books.owner, payment, reason="Wrong amount")
    write("void_expense", books.manager, later, reason="Wrong supplier")
    write(
        "move_money",
        books.manager,
        moved_on=day,
        from_code="1010",
        to_code="1020",
        amount_cents=1_000,
    )
    write(
        "top_up_petty_cash", books.manager, topped_up_on=day, from_code="1010", amount_cents=5_000
    )
    write("count_cash", books.manager, account_code="1030", counted_on=day, counted_cents=5_000)
    with pytest.raises(LedgerMoneyConflict, match="already counted"):
        write("count_cash", books.manager, account_code="1030", counted_on=day, counted_cents=5_000)
    with pytest.raises(LedgerMoneyInvalid):
        write(
            "move_money",
            books.manager,
            moved_on=day,
            from_code="1010",
            to_code="1010",
            amount_cents=1,
        )
    with pytest.raises(LedgerMoneyNotFound):
        write("void_expense", books.manager, uuid4(), reason="No such expense")
    # An urgent report sent later than the report days is marked late.
    report = write(
        "submit_request",
        books.staff,
        kind="URGENT_REPORT",
        account_code="6050",
        description="Bulb",
        reason="Dark stairs",
        amount_cents=300,
        currency="USD",
        spent_on=books.today - timedelta(days=4),
        paid_how="OWN_MONEY",
    )
    rows = {row["id"]: row for row in flow.expense_requests(prop, requested_by=str(books.staff))}
    assert rows[str(request)]["status"] == "DONE"
    assert rows[str(request)]["owed_to_staff_cents"] == 0
    assert rows[str(report)]["is_late"] is True and rows[str(request)]["is_late"] is False
    assert flow.expense_requests(prop, requested_by=str(books.other_staff)) == ()
    expenses = flow.rows("expenses", prop)
    assert {row["status"] for row in expenses} == {"POSTED", "VOID"}
    assert [row["name"] for row in flow.rows("suppliers", prop)] == ["Dara Plumbing"]


NO_BILL: dict[str, Any] = {"photo_ids": [], "no_bill_reason": "No bill given"}
FIND_KEY = "SELECT app.gl_find_save_key(%s, %s, %s, %s)"
KEEP_KEY = "SELECT app.gl_keep_save_key(%s, %s, %s, %s, %s, 201, %s, NULL)"


class Sender:
    """Sends Ledger saves with a key, as the routes do (DL-397)."""

    def __init__(self, books: Books) -> None:
        self.books = books
        self.flow = PostgresLedgerMoneyFlow("postgresql://unused")

    def send(
        self,
        action: str,
        actor: UUID,
        key: UUID | None,
        target: UUID | None = None,
        **values: Any,
    ) -> Saved:
        fields = {name: values.get(name) for name in ACTIONS[action].fields}
        if "bill" in values:
            fields["bill"] = values["bill"]
        return self.flow.write(action, self.books.property_id, str(actor), fields, target, key)

    def counts(self) -> dict[str, int]:
        return {
            table: int(
                self.books.scalar(
                    f"SELECT count(*) FROM app.{table} WHERE property_id = %s",
                    (self.books.property_id,),
                )
            )
            for table in (
                "gl_suppliers",
                "gl_expense_requests",
                "gl_expenses",
                "gl_expense_holds",
                "gl_bill_payments",
                "gl_money_moves",
                "gl_owner_money",
                "gl_petty_cash_topups",
                "gl_journal_entries",
                "gl_save_keys",
            )
        }

    def twice(
        self, table: str, action: str, actor: UUID, target: UUID | None = None, **values: Any
    ) -> Saved:
        """One save sent two times with one key: one new record, and the same answer."""
        key, before = uuid4(), self.counts()
        first = self.send(action, actor, key, target, **values)
        after = self.counts()
        assert after[table] == before[table] + 1, action
        assert after["gl_save_keys"] == before["gl_save_keys"] + 1, action
        assert self.send(action, actor, key, target, **values) == first, action
        assert self.counts() == after, action
        return first


def test_the_same_ledger_save_sent_twice_is_recorded_once(
    books: Books, monkeypatch: pytest.MonkeyPatch
) -> None:
    """DL-397: a part payment, a request, a waiting expense, a supplier and a void sent twice
    with one key count once, and the second answer is the first one."""
    books.owner_money_in("1010", 100_000)
    monkeypatch.setattr(psycopg, "connect", lambda *_a, **_k: Borrowed(books.connection))
    sender, day = Sender(books), books.today.isoformat()
    supplier = sender.twice("gl_suppliers", "add_supplier", books.staff, name="Paint shop")
    request: dict[str, Any] = {
        "kind": "REQUEST",
        "account_code": "6050",
        "description": "Pipe",
        "reason": "Leak",
        "amount_cents": 3_000,
        "currency": "USD",
        "paid_how": "ADVANCE",
    }
    asked = sender.twice("gl_expense_requests", "submit_request", books.staff, **request)
    assert asked.waiting is None
    expense: dict[str, Any] = {
        "expense_date": day,
        "account_code": "6050",
        "description": "Paint",
        "amount_cents": 2_000,
        "currency": "USD",
        "bill": NO_BILL,
    }
    later = sender.twice(
        "gl_expenses",
        "record_expense",
        books.manager,
        **expense | {"supplier_id": supplier.record_id},
    )
    assert later.waiting is False
    bill = books.scalar(
        "SELECT id FROM app.gl_supplier_bills WHERE expense_id = %s", (later.record_id,)
    )
    part = {"from_code": "1010", "paid_on": day, "amount_cents": 500}
    paid = sender.twice("gl_bill_payments", "pay_bill", books.owner, bill, **part)
    assert (
        books.scalar(
            "SELECT sum(amount_cents) FROM app.gl_bill_payments WHERE supplier_bill_id = %s",
            (bill,),
        )
        == 500
    )
    sender.twice(
        "gl_journal_entries",
        "reverse_bill_payment",
        books.owner,
        paid.record_id,
        reason="Wrong amount",
    )
    # Above the Expense limit the Manager's expense waits; a repeat says the same.
    big = sender.twice(
        "gl_expense_holds",
        "record_expense",
        books.manager,
        **expense | {"amount_cents": 24_000, "paid_from_code": "1010"},
    )
    assert big.waiting is True
    voided = sender.twice(
        "gl_journal_entries",
        "void_expense",
        books.manager,
        later.record_id,
        reason="Typed twice",
    )
    assert voided == Saved(later.record_id)
    # Without a key each send is a save of its own, as before.
    before = sender.counts()
    for _ in range(2):
        sender.send("submit_request", books.staff, None, **request)
    after = sender.counts()
    assert after["gl_expense_requests"] == before["gl_expense_requests"] + 2
    assert after["gl_save_keys"] == before["gl_save_keys"]


def test_a_reused_ledger_key_is_refused_and_a_refused_save_keeps_no_key(
    books: Books, monkeypatch: pytest.MonkeyPatch
) -> None:
    """DL-397: a key stands for one whole save: the command, the record it acts on and every
    field, with the bill photos and reasons. Any other save with it is refused and saves nothing.
    A save that was refused kept no key. A key belongs to one person and one Property."""
    books.owner_money_in("1010", 100_000)
    monkeypatch.setattr(psycopg, "connect", lambda *_a, **_k: Borrowed(books.connection))
    sender, day = Sender(books), books.today.isoformat()
    expense: dict[str, Any] = {
        "expense_date": day,
        "account_code": "6050",
        "description": "Paint",
        "amount_cents": 2_000,
        "currency": "USD",
        "paid_from_code": "1010",
        "bill": NO_BILL,
    }
    key = uuid4()
    made = sender.send("record_expense", books.manager, key, **expense)
    void_key = uuid4()
    other = sender.send("record_expense", books.manager, uuid4(), **expense | {"amount_cents": 700})
    sender.send(
        "void_expense", books.manager, void_key, other.record_id, reason="Typed for another unit"
    )
    kept = sender.counts()
    changes: tuple[dict[str, Any], ...] = (
        {"amount_cents": 2_001},
        {"description": "Paint and brushes"},
        {"bill": NO_BILL | {"no_bill_reason": "The bill is lost"}},
        {"bill": NO_BILL | {"photo_ids": [uuid4()]}},
        {"bill": NO_BILL | {"repeat_reason": "Two walls"}},
    )
    for changed in changes:
        with pytest.raises(LedgerMoneyKeyReused):
            sender.send("record_expense", books.manager, key, **expense | changed)
    reason = {"reason": "Typed for another unit"}
    for action, target in (
        ("void_expense", made.record_id),  # another record, the same command and fields
        ("void_request", other.record_id),  # another command, the same record and fields
    ):
        with pytest.raises(LedgerMoneyKeyReused):
            sender.send(action, books.manager, void_key, target, **reason)
    assert sender.counts() == kept
    # The first save still gets its own answer.
    assert sender.send("record_expense", books.manager, key, **expense) == made

    # A refused save kept no key: the form is corrected and sent again with the same key.
    supplier = sender.send("add_supplier", books.staff, uuid4(), name="Paint shop")
    unpaid = expense | {"amount_cents": 1_500, "paid_from_code": None}
    unpaid["supplier_id"] = supplier.record_id
    later = sender.send("record_expense", books.manager, uuid4(), **unpaid)
    bill = books.scalar(
        "SELECT id FROM app.gl_supplier_bills WHERE expense_id = %s", (later.record_id,)
    )
    pay_key, before = uuid4(), sender.counts()
    part = {"from_code": "1010", "paid_on": day}
    with pytest.raises(LedgerMoneyInvalid):
        sender.send("pay_bill", books.owner, pay_key, bill, **part, amount_cents=1_501)
    assert sender.counts() == before
    sender.send("pay_bill", books.owner, pay_key, bill, **part, amount_cents=1_500)
    assert sender.counts()["gl_bill_payments"] == before["gl_bill_payments"] + 1

    # The same key of another person, or of another Property, is a key of its own.
    shared = uuid4()
    mine = sender.send("add_supplier", books.staff, shared, name="Tile shop")
    theirs = sender.send("add_supplier", books.other_staff, shared, name="Glass shop")
    assert mine.record_id != theirs.record_id
    assert books.scalar(FIND_KEY, (uuid4(), books.staff, shared, "0" * 64)) is None


def test_a_money_move_owner_money_and_a_top_up_sent_twice_are_recorded_once(
    books: Books, monkeypatch: pytest.MonkeyPatch
) -> None:
    """DL-397: a money move, owner money in and out and a petty cash top-up sent twice with one
    key count once. The key with any other input, or for another of these saves, is refused. A
    refused save keeps no key. Without a key each send is a save of its own."""
    books.owner_money_in("1010", 100_000)
    monkeypatch.setattr(psycopg, "connect", lambda *_a, **_k: Borrowed(books.connection))
    sender, day = Sender(books), books.today.isoformat()
    tables = {
        "move_money": "gl_money_moves",
        "owner_money": "gl_owner_money",
        "top_up_petty_cash": "gl_petty_cash_topups",
    }
    move: dict[str, Any] = {
        "moved_on": day,
        "from_code": "1010",
        "to_code": "1020",
        "amount_cents": 10_000,
        "note": "To the bank",
    }
    money: dict[str, Any] = {
        "direction": "IN",
        "moved_on": day,
        "account_code": "1010",
        "amount_cents": 5_000,
        "note": "For repairs",
    }
    top_up: dict[str, Any] = {"topped_up_on": day, "from_code": "1010", "amount_cents": 10_000}
    sent_twice: tuple[tuple[str, UUID, dict[str, Any]], ...] = (
        ("move_money", books.manager, move),
        ("owner_money", books.owner, money),
        ("owner_money", books.owner, money | {"direction": "OUT"}),
        ("top_up_petty_cash", books.manager, top_up),
    )
    for action, actor, values in sent_twice:
        entries = sender.counts()["gl_journal_entries"]
        saved = sender.twice(tables[action], action, actor, **values)
        assert saved.record_id is not None and saved.waiting is None, action
        assert sender.counts()["gl_journal_entries"] == entries + 1, action
    assert [books.balance(code) for code in ("1010", "1020", "1030")] == [80_000, 10_000, 10_000]

    # One person for all three: a key belongs to one person, so another person's is another key.
    saves = {
        "move_money": move,
        "owner_money": money,
        "top_up_petty_cash": top_up | {"amount_cents": 4_000},
    }
    keys = {action: uuid4() for action in saves}
    made = {
        action: sender.send(action, books.owner, keys[action], **values)
        for action, values in saves.items()
    }
    kept, before_today = sender.counts(), (books.today - timedelta(days=1)).isoformat()
    changes: dict[str, tuple[dict[str, Any], ...]] = {
        "move_money": (
            {"amount_cents": 10_001},
            {"moved_on": before_today},
            {"from_code": "1011"},
            {"to_code": "1011"},
            {"note": "To the bank again"},
        ),
        "owner_money": (
            {"amount_cents": 5_001},
            {"moved_on": before_today},
            {"account_code": "1020"},
            {"note": None},
            {"direction": "OUT"},
        ),
        "top_up_petty_cash": (
            {"amount_cents": 4_001},
            {"topped_up_on": before_today},
            {"from_code": "1020"},
        ),
    }
    for action, changed in changes.items():
        for change in changed:
            with pytest.raises(LedgerMoneyKeyReused):
                sender.send(action, books.owner, keys[action], **saves[action] | change)
        for other, values in saves.items():
            if other != action:
                with pytest.raises(LedgerMoneyKeyReused):
                    sender.send(other, books.owner, keys[action], **values)
        # The first save still gets its own answer.
        assert sender.send(action, books.owner, keys[action], **saves[action]) == made[action]
    assert sender.counts() == kept

    # Without a key each send is a save of its own, as before.
    for action, values in saves.items():
        before = sender.counts()
        for _ in range(2):
            sender.send(action, books.owner, None, **values | {"amount_cents": 1_000})
        after = sender.counts()
        assert after[tables[action]] == before[tables[action]] + 2, action
        assert after["gl_journal_entries"] == before["gl_journal_entries"] + 2, action
        assert after["gl_save_keys"] == before["gl_save_keys"], action

    # A refused save kept no key: it is corrected and sent again with the same key.
    move_key, top_up_key, before = uuid4(), uuid4(), sender.counts()
    with pytest.raises(LedgerMoneyInvalid, match="two different accounts"):
        sender.send("move_money", books.manager, move_key, **move | {"to_code": "1010"})
    with pytest.raises(LedgerMoneyInvalid, match="holds 16000 cents"):
        sender.send(
            "top_up_petty_cash", books.manager, top_up_key, **top_up | {"amount_cents": 4_001}
        )
    assert sender.counts() == before
    sender.send("move_money", books.manager, move_key, **move)
    last = top_up | {"amount_cents": 4_000}
    filled = sender.send("top_up_petty_cash", books.manager, top_up_key, **last)
    after = sender.counts()
    for table in ("gl_money_moves", "gl_petty_cash_topups"):
        assert after[table] == before[table] + 1, table
    assert after["gl_save_keys"] == before["gl_save_keys"] + 2

    # That top-up filled petty cash to its limit: a new one is refused, its repeat is not.
    assert books.balance("1030") == 20_000
    with pytest.raises(LedgerMoneyInvalid, match="holds 20000 cents"):
        sender.send("top_up_petty_cash", books.manager, uuid4(), **last)
    assert sender.send("top_up_petty_cash", books.manager, top_up_key, **last) == filled
    assert sender.counts() == after


def test_a_riel_transfer_far_from_the_rate_of_its_day_is_refused(books: Books) -> None:
    """DL-411: the dollars of a Fund transfer with riel are at most 5% (and 1 cent for rounding)
    away from the riel at the rate of its day. That rate is the newest record from 3,000 to 6,000
    on or before the day, in the Property's time zone; with none, the first one after it; with none
    at all the transfer is refused. A difference with no riel amount is refused too."""
    connection, today, owner = books.connection, books.today, books.owner
    zone = ZoneInfo(
        str(
            books.scalar(
                "SELECT timezone_name FROM app.properties WHERE id = %s", (books.property_id,)
            )
        )
    )
    to_dollars, to_riel, riel_to_riel = ("1011", "1020"), ("1010", "1011"), ("1011", "1021")

    def rate(khr: int, at: datetime | None = None) -> UUID:
        """A made-up rate record, used from the time given, or from now."""
        rate_id = uuid4()
        connection.execute(
            "INSERT INTO app.exchange_rate_records (id, reference_rate_khr_per_usd, "
            "markup_basis_points, system_rate_khr_per_usd, rate_source, source_reference, "
            "applicable_at, entered_by, calculation_trace) VALUES (%s, %s, 0, %s, "
            "'ABA_EQUIVALENT_MANUAL', 'Ledger test', "
            "coalesce(%s::timestamptz, statement_timestamp()), %s, %s)",
            (rate_id, khr, khr, at, owner, Jsonb({"system_rate_khr_per_usd": khr})),
        )
        return rate_id

    def move(
        day: date, way: tuple[str, str], riel: int | None, paid: int, received: int, record: Any
    ) -> psycopg.Error | None:
        """Sends one transfer: None when it is posted, else the refusal."""
        try:
            with connection.transaction():
                books.call(
                    "gl_move_money",
                    books.property_id,
                    books.manager,
                    day,
                    *way,
                    paid,
                    received,
                    riel,
                    record,
                    None,
                )
        except psycopg.Error as error:
            return error
        return None

    def posted(
        khr: int, day: date, way: tuple[str, str], riel: int, paid: int, received: int, record: UUID
    ) -> None:
        refusal = move(day, way, riel, paid, received, record)
        assert refusal is None, (
            f"{riel:,} riel at {khr:,} was refused with {paid} cents paid and {received} cents "
            f"received ({way[0]} to {way[1]}, {day:%d/%m/%Y}): {refusal}"
        )

    def refused(
        khr: int, day: date, way: tuple[str, str], riel: int, paid: int, received: int, record: UUID
    ) -> str:
        refusal = move(day, way, riel, paid, received, record)
        far = max(paid, received, key=lambda cents: abs(cents * khr - riel * 100))
        where = f"{way[0]} to {way[1]}, {day:%d/%m/%Y}"
        if refusal is None:
            pytest.fail(
                f"{riel:,} riel at {khr:,} was posted as {far} cents; expected a refusal ({where})"
            )
        found = (refusal.sqlstate, refusal.diag.message_hint)
        assert found == ("22023", "TRANSFER_RATE_FAR"), (riel, far, where, str(refusal))
        message = str(refusal.diag.message_primary)
        assert message.endswith(f", {khr:,} riel for $1"), (riel, far, where, message)
        return message

    # 1. Today, at 4,100 riel for $1. The book cost of riel (paid) is not the rate of the day.
    with connection.transaction(force_rollback=True):
        record = rate(4_100)
        for way, riel, paid, received in (
            (to_riel, 4_100_000, 100_000, 100_000),
            (to_dollars, 410_000, 10_000, 10_000),
            (to_dollars, 410_000, 10_000, 10_250),
            (to_dollars, 410_000, 10_000, 9_499),
            (to_dollars, 410_000, 10_000, 10_501),
            (to_dollars, 410_000, 9_400, 10_000),
            (to_dollars, 1_000, 24, 23),
            (to_dollars, 1_000, 24, 26),
            (to_dollars, 100, 2, 2),
            (to_dollars, 100, 2, 3),
            (to_riel, 410_000, 9_499, 9_499),
            (to_riel, 410_000, 10_501, 10_501),
            (riel_to_riel, 410_000, 10_000, 10_000),
        ):
            posted(4_100, today, way, riel, paid, received, record)
        for way, riel, paid, received in (
            (to_dollars, 410_000, 10_000, 100_000),
            (to_dollars, 410_000, 10_000, 1_000),
            (to_dollars, 410_000, 10_000, 10_250_000),
            (to_dollars, 410_000, 10_000, 9_498),
            (to_dollars, 410_000, 10_000, 10_502),
            (to_dollars, 1_000, 24, 22),
            (to_dollars, 1_000, 24, 27),
            (to_dollars, 100, 2, 1),
            (to_dollars, 100, 2, 4),
            # The most that a line can hold: the check itself never overflows.
            (to_dollars, 410_000, 10_000, 9 * 10**15),
            (riel_to_riel, 410_000, 10_000, 100_000),
            (to_riel, 410_000, 100_000, 100_000),
            (to_riel, 410_000, 1_000, 1_000),
            (to_riel, 410_000, 9_498, 9_498),
            (to_riel, 410_000, 10_502, 10_502),
            # From dollars both amounts are checked: what was paid, and what goes on the riel.
            (to_riel, 410_000, 100_000, 10_000),
            (to_riel, 410_000, 10_000, 100_000),
        ):
            assert refused(4_100, today, way, riel, paid, received, record) == (
                "The dollars are more than 5% away from the riel rate of "
                f"{today:%d/%m/%Y}, 4,100 riel for $1"
            )
        for way in (to_dollars, to_riel):
            no_riel = move(today, way, None, 10_000, 100_000, None)
            if no_riel is None:
                pytest.fail(
                    f"10000 cents from {way[0]} were posted as 100000 cents on {way[1]} with no "
                    "riel amount; expected a refusal"
                )
            assert no_riel.sqlstate == "22023", no_riel
        # A newer record counts only from 3,000 to 6,000.
        for khr, used in ((2_999, 4_100), (6_001, 4_100), (3_000, 3_000), (6_000, 6_000)):
            record = rate(khr)
            posted(used, today, to_dollars, used * 100, 10_000, 10_000, record)
            refused(used, today, to_dollars, used * 100, 10_000, 10_600, record)

    # 2. Each day has its own rate, whatever record is sent: the page always sends the newest one.
    # The records of 23:30 and 00:30 are of two days here, and of one day in UTC.
    assert books.scalar("SELECT count(*) FROM app.exchange_rate_records") == 0, (
        "This part needs a database with no saved rate: run the ledger list on a new database"
    )
    before, first, second, yesterday = (today - timedelta(days=back) for back in (4, 3, 2, 1))
    connection.execute(
        "SELECT app.gl_start_ledger(%s, %s::smallint, %s)",
        (books.property_id, before.year, owner),
    )
    with connection.transaction(force_rollback=True):
        rate(5_000, datetime.combine(first, time(23, 30), zone))
        rate(4_500, datetime.combine(second, time(0, 30), zone))
        newest = rate(4_100)
        for day, khr in (
            (before, 5_000),
            (first, 5_000),
            (second, 4_500),
            (yesterday, 4_500),
            (today, 4_100),
        ):
            posted(khr, day, to_dollars, khr * 100, 10_000, 10_000, newest)
            for other in (5_000, 4_500, 4_100):
                if other != khr:
                    refused(khr, day, to_dollars, other * 100, 10_000, 10_000, newest)

    # 3. No record from 3,000 to 6,000 at all.
    unusable = move(today, to_dollars, 410_000, 10_000, 10_000, rate(2_999))
    if unusable is None:
        pytest.fail("A transfer was posted with no rate from 3,000 to 6,000; expected a refusal")
    assert unusable.sqlstate == "22023", unusable


def test_a_second_ledger_send_waits_for_the_first() -> None:
    """DL-397: while the first send runs, the second waits at most 3 seconds. The first saved: its
    answer. The first refused: the second is tried itself. Still running: nothing is saved."""
    with _temporary_migration_database("prm_ledger_save_keys") as url:
        upgraded = _run_alembic("upgrade", "head")
        assert upgraded.returncode == 0, upgraded.stderr
        with psycopg.connect(url) as connection:
            prop = insert_property(connection, insert_actor(connection))
            staff = Books(connection, prop, start=False).staff
            connection.commit()
            flow = PostgresLedgerMoneyFlow(url)
            fields: dict[str, Any] = {"name": "Paint shop", "phone": None, "note": None}
            digest = _digest("add_supplier", None, fields)

            def send(key: UUID) -> Saved:
                return flow.write("add_supplier", prop, str(staff), fields, None, key)

            def begin(first: Connection, key: UUID) -> UUID:
                """The first send, up to just before its commit."""
                assert first.execute(FIND_KEY, (prop, staff, key, digest)).fetchone() == (None,)
                row = first.execute(
                    "SELECT app.gl_add_supplier(%s, %s, 'Paint shop', NULL, NULL, %s)",
                    (prop, staff, uuid4()),
                ).fetchone()
                assert row is not None
                first.execute(KEEP_KEY, (prop, staff, key, "add_supplier", digest, row[0]))
                return UUID(str(row[0]))

            def until_the_second_waits() -> None:
                end = monotonic() + 2
                while monotonic() < end:
                    waits = connection.execute(
                        "SELECT count(*) FROM pg_locks WHERE locktype = 'advisory' AND NOT granted "
                        "AND database = (SELECT oid FROM pg_database "
                        "WHERE datname = current_database())"
                    ).fetchone()
                    if waits is not None and waits[0] == 1:
                        return
                    sleep(0.05)
                pytest.fail("The second send did not wait for the first")

            def suppliers() -> int:
                row = connection.execute("SELECT count(*) FROM app.gl_suppliers").fetchone()
                assert row is not None
                return int(row[0])

            with ThreadPoolExecutor(1) as pool:
                with psycopg.connect(url) as first:
                    key = uuid4()
                    made = begin(first, key)
                    second = pool.submit(send, key)
                    until_the_second_waits()
                    first.commit()
                    assert second.result(timeout=10) == Saved(made)
                assert suppliers() == 1
                with psycopg.connect(url) as first:
                    key = uuid4()
                    made = begin(first, key)
                    second = pool.submit(send, key)
                    until_the_second_waits()
                    first.rollback()
                    assert second.result(timeout=10).record_id not in (None, made)
                assert suppliers() == 2
                with psycopg.connect(url) as first:
                    key = uuid4()
                    begin(first, key)
                    started = monotonic()
                    with pytest.raises(LedgerMoneyUnavailable):
                        send(key)
                    assert 2.5 <= monotonic() - started < 10
                    first.rollback()
                assert suppliers() == 2

            # The 3 seconds hold for the key only: the limits of the save itself stay.
            connection.execute("SET LOCAL lock_timeout = '7s'")
            connection.execute("SET LOCAL statement_timeout = '50s'")
            connection.execute(FIND_KEY, (prop, staff, uuid4(), digest))
            assert connection.execute(
                "SELECT current_setting('lock_timeout'), current_setting('statement_timeout')"
            ).fetchone() == ("7s", "50s")
            connection.rollback()


def test_ledger_save_keys_are_append_only_and_can_be_taken_back(
    books: Books, monkeypatch: pytest.MonkeyPatch
) -> None:
    """DL-397: the kept answer is the status, the id and "waiting", with no amount and no name.
    Nobody changes a kept key, and the app's login reaches it only through the two functions. The
    migration can be taken back: the keys go, the saved records stay."""
    script = ScriptDirectory.from_config(Config(str(Path(__file__).parents[1] / "alembic.ini")))
    revision = script.get_revision("20271015_501")
    assert revision is not None and revision.down_revision == "20271014_500"
    connection = books.connection
    assert connection.execute(
        "SELECT column_name, data_type FROM information_schema.columns "
        "WHERE table_schema = 'app' AND table_name = 'gl_save_keys' ORDER BY ordinal_position"
    ).fetchall() == [
        ("property_id", "uuid"),
        ("actor_id", "uuid"),
        ("save_key", "uuid"),
        ("command", "text"),
        ("request_digest", "text"),
        ("answer_status", "smallint"),
        ("record_id", "uuid"),
        ("waiting", "boolean"),
        ("saved_at", "timestamp with time zone"),
    ]
    for role in ("prm_runtime", "prm_financial", "prm_bootstrap"):
        assert connection.execute(
            "SELECT has_table_privilege(%s, 'app.gl_save_keys', "
            "'SELECT, INSERT, UPDATE, DELETE, TRUNCATE'), "
            "has_function_privilege(%s, 'app.gl_find_save_key(uuid,uuid,uuid,text)', 'EXECUTE'), "
            "has_function_privilege(%s, 'app.gl_keep_save_key(uuid,uuid,uuid,text,text,integer,"
            "uuid,boolean)', 'EXECUTE')",
            (role, role, role),
        ).fetchone() == (False, role == "prm_runtime", role == "prm_runtime"), role

    with monkeypatch.context() as patch:
        patch.setattr(psycopg, "connect", lambda *_a, **_k: Borrowed(connection))
        key = uuid4()
        made = Sender(books).send("add_supplier", books.staff, key, name="Paint shop")
        with pytest.raises(LedgerMoneyInvalid, match="not valid"):
            Sender(books).send("add_supplier", books.staff, UUID(int=0), name="Paint shop")
    assert connection.execute(
        "SELECT command, answer_status, record_id, waiting FROM app.gl_save_keys "
        "WHERE save_key = %s",
        (key,),
    ).fetchone() == ("add_supplier", 201, made.record_id, None)
    for statement in (
        "UPDATE app.gl_save_keys SET waiting = true",
        "DELETE FROM app.gl_save_keys",
        "TRUNCATE app.gl_save_keys",
    ):
        with pytest.raises(psycopg.Error) as caught:
            with connection.transaction():
                connection.execute(statement)
        assert caught.value.sqlstate == "55000", statement

    monkeypatch.setattr(revision.module.op, "execute", connection.execute)
    revision.module.downgrade()
    assert books.scalar("SELECT to_regclass('app.gl_save_keys') IS NULL")
    assert books.scalar("SELECT name FROM app.gl_suppliers WHERE id = %s", (made.record_id,)) == (
        "Paint shop"
    )
    revision.module.upgrade()
    assert books.scalar("SELECT count(*) FROM app.gl_save_keys") == 0
