"""Ledger Overview (Ledger design, DL-344): the numbers the Overview page needs and no other read
gives.

Owner decisions (4 Dec 2026, thread "Improve Ledger design"): the Overview shows cash in and out
for this month and the 5 months before it (PRD answer 3: a 6-month chart), and the finance
review's fix 4 puts the suppliers added this month on its To-do card, with who added each one, the
day, and what was spent with them this month.

- **Cash in and out** follow the Cash flow report's rule (``app.gl_cash_flow``): only entries that
  touch a cash or bank account count, and a move between two of the Property's own cash or bank
  accounts is not money in or out. For each month the other side of those entries is added up by
  account, as the Cash flow report shows it; an account that brought money in counts as cash in,
  one that took money out as cash out. So a month's cash in less its cash out is the Cash flow
  report's "Change in cash", and a riel account counts in US cents, as in every report.
- **New suppliers** are the suppliers added to the Property's list this month (the Property's own
  calendar), each with the person who added it, the day, and the spending recorded with it this
  month: the Expenses (paid at once, from an advance, or as a Supplier bill to pay) not voided.
- **To-do** lists one item a kind that has something waiting, as {key, count, total_cents, link}
  (``link`` is the page id that shows it). The Overview's To-do card ignores a key it does not
  know, so other work can add kinds (agreed with the thread "Tighten ledger money controls").
  The money controls (DL-372 to DL-374) add three: ``expenses_waiting`` (big expenses waiting
  for the Owner, with their total), ``drafts_to_confirm`` (money drafts not yet confirmed or
  refused, by count) and ``cash_counts_waiting`` (cash counts whose difference waits for the
  Owner, with the total difference either way).

It only reads. The count of money drafts comes from ``app.gl_drafts_to_confirm`` (migration
``20271011_498``, DL-377), as the runtime login may not read the drafts themselves. The route
checks ``ledger.read`` first, as for the Financial statements, and the runtime login reads.
"""

from __future__ import annotations

from collections.abc import Iterable, Sequence
from dataclasses import dataclass
from datetime import date
from typing import Any, Final, Protocol
from uuid import UUID

import psycopg

from property_rental.ledger_money_api import LedgerMoneyNotFound, LedgerMoneyUnavailable, _refusal
from property_rental.ledger_reports import month_end, month_start, months_back

MONTHS_SHOWN: Final = 6
NEW_SUPPLIERS_SHOWN: Final = 50
NEW_SUPPLIERS_LINK: Final = "expenses"

# DL-372 to DL-374: what waits for a decision, as (key, count, total cents, page id).
WAITING: Final = """
    SELECT 'expenses_waiting', count(*), coalesce(sum(hold.amount_cents), 0)::bigint, 'expenses'
    FROM app.gl_expense_holds AS hold
    WHERE hold.property_id = %(prop)s
      AND NOT EXISTS (SELECT 1 FROM app.gl_expense_hold_decisions AS decision
                      WHERE decision.hold_id = hold.id)
    UNION ALL
    SELECT 'drafts_to_confirm', app.gl_drafts_to_confirm(%(prop)s), 0::bigint, 'approvals'
    UNION ALL
    SELECT 'cash_counts_waiting', count(*), coalesce(sum(abs(hold.difference_cents)), 0)::bigint,
        'bankcash'
    FROM app.gl_cash_count_holds AS hold
    WHERE hold.property_id = %(prop)s
      AND NOT EXISTS (SELECT 1 FROM app.gl_cash_count_hold_decisions AS decision
                      WHERE decision.hold_id = hold.id)
"""

NEW_SUPPLIERS: Final = """
    SELECT supplier.id, supplier.name,
        timezone(property.timezone_name, supplier.created_at)::date AS added_on,
        adder.display_name AS added_by_name,
        coalesce((SELECT sum(expense.amount_cents) FROM app.gl_expenses AS expense
                  WHERE expense.supplier_id = supplier.id AND expense.status = 'POSTED'
                    AND expense.expense_date BETWEEN %(start)s AND %(today)s), 0)::bigint
            AS spent_cents
    FROM app.gl_suppliers AS supplier
    JOIN app.properties AS property ON property.id = supplier.property_id
    LEFT JOIN app.user_accounts AS adder ON adder.actor_id = supplier.created_by
    WHERE supplier.property_id = %(prop)s
      AND timezone(property.timezone_name, supplier.created_at)::date
          BETWEEN %(start)s AND %(today)s
    ORDER BY supplier.created_at, supplier.name, supplier.id
"""


@dataclass(frozen=True, slots=True)
class CashMonth:
    month: date
    cash_in_cents: int
    cash_out_cents: int


@dataclass(frozen=True, slots=True)
class NewSupplier:
    id: UUID
    name: str
    added_on: date
    added_by_name: str | None
    spent_cents: int


@dataclass(frozen=True, slots=True)
class Waiting:
    """Records of one kind waiting for a decision (DL-372 to DL-374)."""

    key: str
    count: int
    total_cents: int
    link: str


@dataclass(frozen=True, slots=True)
class LedgerOverview:
    today: date
    months: tuple[CashMonth, ...]
    new_suppliers: tuple[NewSupplier, ...]
    new_supplier_count: int
    waiting: tuple[Waiting, ...] = ()

    def as_json(self) -> dict[str, Any]:
        todo: list[dict[str, Any]] = []
        if self.new_supplier_count:
            todo.append(
                {
                    "key": "new_suppliers",
                    "count": self.new_supplier_count,
                    "total_cents": sum(item.spent_cents for item in self.new_suppliers),
                    "link": NEW_SUPPLIERS_LINK,
                }
            )
        todo.extend(
            {
                "key": item.key,
                "count": item.count,
                "total_cents": item.total_cents,
                "link": item.link,
            }
            for item in self.waiting
            if item.count
        )
        return {
            "today": self.today.isoformat(),
            "months": [
                {
                    "month": item.month.isoformat(),
                    "cash_in_cents": item.cash_in_cents,
                    "cash_out_cents": item.cash_out_cents,
                }
                for item in self.months
            ],
            "new_suppliers": [
                {
                    "id": str(item.id),
                    "name": item.name,
                    "added_on": item.added_on.isoformat(),
                    "added_by_name": item.added_by_name,
                    "spent_cents": item.spent_cents,
                }
                for item in self.new_suppliers
            ],
            "todo": todo,
        }


def shown_months(today: date) -> tuple[tuple[date, date], ...]:
    """This month so far and the 5 months before it, oldest first, as (first day, last day)."""
    spans: list[tuple[date, date]] = []
    for back in range(MONTHS_SHOWN - 1, -1, -1):
        start = months_back(today, back)
        spans.append((start, today if back == 0 else month_end(start)))
    return tuple(spans)


def cash_month(month: date, flows: Iterable[int]) -> CashMonth:
    """One month's cash in and out from the Cash flow report's amounts (plus is money in)."""
    amounts = [int(amount) for amount in flows]
    return CashMonth(
        month,
        sum(amount for amount in amounts if amount > 0),
        -sum(amount for amount in amounts if amount < 0),
    )


def overview(
    today: date,
    months: Sequence[tuple[date, Iterable[int]]],
    suppliers: Sequence[NewSupplier],
    waiting: Sequence[Waiting] = (),
) -> LedgerOverview:
    """The Overview's numbers; a month with no money shows 0 in and 0 out."""
    return LedgerOverview(
        today,
        tuple(cash_month(month, flows) for month, flows in months),
        tuple(suppliers[:NEW_SUPPLIERS_SHOWN]),
        len(suppliers),
        tuple(waiting),
    )


class LedgerOverviewFlow(Protocol):
    def overview(self, property_id: UUID) -> LedgerOverview: ...


class PostgresLedgerOverview:
    def __init__(self, database_url: str) -> None:
        self._database_url = database_url

    def overview(self, property_id: UUID) -> LedgerOverview:
        try:
            with psycopg.connect(self._database_url) as connection:
                row = connection.execute(
                    "SELECT timezone(timezone_name, statement_timestamp())::date "
                    "FROM app.properties WHERE id = %s",
                    (property_id,),
                ).fetchone()
                if row is None:
                    raise LedgerMoneyNotFound
                today: date = row[0]
                months = [
                    (
                        start,
                        [
                            int(amount)
                            for (amount,) in connection.execute(
                                "SELECT amount_cents FROM app.gl_cash_flow(%s, %s, %s)",
                                (property_id, start, end),
                            ).fetchall()
                        ],
                    )
                    for start, end in shown_months(today)
                ]
                suppliers = [
                    NewSupplier(UUID(str(item)), str(name), added_on, adder, int(spent))
                    for item, name, added_on, adder, spent in connection.execute(
                        NEW_SUPPLIERS,
                        {"prop": property_id, "start": month_start(today), "today": today},
                    ).fetchall()
                ]
                waiting = [
                    Waiting(str(key), int(count), int(total), str(link))
                    for key, count, total, link in connection.execute(
                        WAITING, {"prop": property_id}
                    ).fetchall()
                ]
        except psycopg.Error as exc:
            raise _refusal(exc) from exc
        return overview(today, months, suppliers, waiting)


class UnavailableLedgerOverview:
    def overview(self, property_id: UUID) -> LedgerOverview:
        raise LedgerMoneyUnavailable
