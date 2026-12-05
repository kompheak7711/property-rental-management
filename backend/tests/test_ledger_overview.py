"""Ledger Overview (Ledger design, DL-344): the builder's months and To-do, and the route.

Owner 4 Dec 2026 (thread "Improve Ledger design"): a 6-month cash chart (PRD answer 3) and the
suppliers added this month on the To-do card (finance review fix 4). The database read is tested
on PostgreSQL in ``test_gl_reports_migration.py``.
"""

from __future__ import annotations

from dataclasses import dataclass, field
from datetime import date
from uuid import UUID, uuid4

from fastapi.testclient import TestClient

from property_rental.app import create_app
from property_rental.identity import AuthenticatedActor, CapabilityGrant
from property_rental.ledger_money_api import LedgerMoneyNotFound
from property_rental.ledger_overview import (
    NEW_SUPPLIERS_SHOWN,
    LedgerOverview,
    NewSupplier,
    Waiting,
    cash_month,
    overview,
    shown_months,
)


def supplier(name: str, spent: int) -> NewSupplier:
    return NewSupplier(uuid4(), name, date(2027, 9, 3), "Chan Dara", spent)


def test_the_overview_shows_this_month_so_far_and_the_5_months_before_it_oldest_first() -> None:
    assert shown_months(date(2027, 2, 14)) == (
        (date(2026, 9, 1), date(2026, 9, 30)),
        (date(2026, 10, 1), date(2026, 10, 31)),
        (date(2026, 11, 1), date(2026, 11, 30)),
        (date(2026, 12, 1), date(2026, 12, 31)),
        (date(2027, 1, 1), date(2027, 1, 31)),
        (date(2027, 2, 1), date(2027, 2, 14)),
    )


def test_cash_in_and_out_come_from_the_cash_flow_amounts_and_a_month_with_no_money_is_zero() -> (
    None
):
    month = date(2027, 9, 1)
    # Rent in, a supplier paid, and a riel sale (already in US cents, as in every report).
    made = cash_month(month, [1_710_000, -42_000, 2_000, -1_240])
    assert (made.cash_in_cents, made.cash_out_cents) == (1_712_000, 43_240)
    empty = cash_month(month, [])
    assert (empty.cash_in_cents, empty.cash_out_cents) == (0, 0)


def test_the_new_suppliers_make_one_to_do_item_with_what_was_spent_with_them() -> None:
    made = overview(
        date(2027, 9, 24),
        [(date(2027, 9, 1), [500])],
        [supplier("Sokha Hardware", 12_000), supplier("Mekong Water Pumps", 0)],
    )
    answer = made.as_json()
    assert answer["today"] == "2027-09-24"
    assert answer["months"] == [{"month": "2027-09-01", "cash_in_cents": 500, "cash_out_cents": 0}]
    assert [item["name"] for item in answer["new_suppliers"]] == [
        "Sokha Hardware",
        "Mekong Water Pumps",
    ]
    assert answer["new_suppliers"][0]["added_on"] == "2027-09-03"
    assert answer["new_suppliers"][0]["added_by_name"] == "Chan Dara"
    assert answer["todo"] == [
        {"key": "new_suppliers", "count": 2, "total_cents": 12_000, "link": "expenses"}
    ]
    # Nothing waiting: no To-do item.
    assert overview(date(2027, 9, 24), [], []).as_json()["todo"] == []


def test_records_waiting_for_a_decision_are_to_do_items_and_none_waiting_is_left_out() -> None:
    """DL-377: big expenses, money drafts and cash counts that wait (DL-372 to DL-374)."""
    waiting = [
        Waiting("expenses_waiting", 2, 45_000, "expenses"),
        Waiting("drafts_to_confirm", 0, 0, "approvals"),
        Waiting("cash_counts_waiting", 1, 1_400, "bankcash"),
    ]
    answer = overview(date(2027, 9, 24), [], [], waiting).as_json()
    assert answer["todo"] == [
        {"key": "expenses_waiting", "count": 2, "total_cents": 45_000, "link": "expenses"},
        {"key": "cash_counts_waiting", "count": 1, "total_cents": 1_400, "link": "bankcash"},
    ]


def test_a_long_list_of_new_suppliers_is_cut_but_the_count_is_whole() -> None:
    many = [supplier(f"Supplier {number}", 100) for number in range(NEW_SUPPLIERS_SHOWN + 5)]
    answer = overview(date(2027, 9, 24), [], many).as_json()
    assert len(answer["new_suppliers"]) == NEW_SUPPLIERS_SHOWN
    assert answer["todo"][0]["count"] == NEW_SUPPLIERS_SHOWN + 5


@dataclass
class InMemoryOverview:
    property_id: UUID = field(default_factory=uuid4)
    asked: list[UUID] = field(default_factory=list)
    missing: bool = False

    def overview(self, property_id: UUID) -> LedgerOverview:
        self.asked.append(property_id)
        if self.missing:
            raise LedgerMoneyNotFound
        return overview(
            date(2027, 9, 24),
            [(start, [1_000, -400]) for start, _ in shown_months(date(2027, 9, 24))],
            [supplier("Sokha Hardware", 12_000)],
        )


def client(flow: InMemoryOverview, *capabilities: str) -> TestClient:
    who = AuthenticatedActor(
        actor_id=str(uuid4()),
        capability_grants=frozenset(
            CapabilityGrant(capability=name, property_ids=frozenset({str(flow.property_id)}))
            for name in capabilities
        ),
    )
    return TestClient(create_app(actor_resolver=lambda _: who, ledger_overview_flow=flow))


def test_the_overview_needs_the_ledger_right_takes_no_values_and_is_not_cached() -> None:
    flow = InMemoryOverview()
    path = f"/api/v1/properties/{flow.property_id}/ledger/overview"
    # Staff (who may only ask for an Expense) are refused, and nothing is read.
    assert client(flow, "expenses.request").get(path).status_code == 403
    assert flow.asked == []
    reader = client(flow, "ledger.read")
    answer = reader.get(path)
    assert answer.status_code == 200
    assert answer.headers["cache-control"] == "private, no-store"
    data = answer.json()["data"]
    assert [item["month"] for item in data["months"]] == [
        "2027-04-01",
        "2027-05-01",
        "2027-06-01",
        "2027-07-01",
        "2027-08-01",
        "2027-09-01",
    ]
    assert data["months"][-1]["cash_in_cents"] == 1_000
    assert data["months"][-1]["cash_out_cents"] == 400
    assert data["todo"][0]["key"] == "new_suppliers"
    assert flow.asked == [flow.property_id]
    assert reader.get(path, params={"month": "2027-09-01"}).status_code == 422
    other = f"/api/v1/properties/{uuid4()}/ledger/overview"
    assert reader.get(other).status_code == 403
    flow.missing = True
    assert reader.get(path).status_code == 404
