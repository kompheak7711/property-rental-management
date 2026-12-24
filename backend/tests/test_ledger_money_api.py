"""General Ledger money records API (phase 6 step 3).

The route checks the main right for the Property and the browser mutation checks; the checked
database function decides the rest (a Manager approves up to the Expense limit, owner 03/11/2026
07:03; nobody approves their own). A Staff member sees only their own Expense requests.
"""

from __future__ import annotations

from dataclasses import dataclass, field
from types import SimpleNamespace
from typing import Any
from uuid import UUID, uuid4

import psycopg
import pytest
from fastapi.testclient import TestClient

from property_rental.app import create_app
from property_rental.identity import AuthenticatedActor, CapabilityGrant
from property_rental.ledger_money_api import (
    ACTIONS,
    HOLD_TABLES,
    KEYED,
    TARGET_ANSWERS,
    LedgerMoneyConflict,
    LedgerMoneyFlow,
    LedgerMoneyInvalid,
    LedgerMoneyKeyReused,
    LedgerMoneyNotFound,
    LedgerMoneyRefused,
    PostgresLedgerMoneyFlow,
    Saved,
)

HEADERS = {
    "Origin": "https://localhost",
    "Cookie": "__Host-prm_csrf=ledger-token",
    "X-CSRF-Token": "ledger-token",
}
REQUEST = {
    "kind": "REQUEST",
    "account_code": "6050",
    "description": "Pipe repair",
    "reason": "The pipe leaks",
    "amount_cents": 5000,
    "paid_how": "ADVANCE",
}


@dataclass
class InMemoryMoney:
    property_id: UUID = field(default_factory=uuid4)
    writes: list[tuple[str, str, dict[str, Any], UUID | None]] = field(default_factory=list)
    requests: list[dict[str, Any]] = field(default_factory=list)
    refuse: Exception | None = None
    # The forms whose record waits for the Owner (DL-373, DL-374).
    held: set[str] = field(default_factory=set)
    # The key that came with each save that reached the flow (DL-397).
    keys: list[UUID | None] = field(default_factory=list)

    def write(
        self,
        action: str,
        property_id: UUID,
        actor_id: str,
        values: dict[str, Any],
        target_id: UUID | None = None,
        key: UUID | None = None,
    ) -> Saved:
        self.keys.append(key)
        if property_id != self.property_id:
            raise LedgerMoneyNotFound
        if self.refuse is not None:
            raise self.refuse
        # The bill of a form (DL-281) is joined by the flow, not passed to the function.
        assert set(values) - {"bill"} == set(ACTIONS[action].fields)
        self.writes.append((action, actor_id, values, target_id))
        if action == "submit_request":
            self.requests.append({"id": str(uuid4()), "requested_by": actor_id})
        return Saved(
            target_id if action in TARGET_ANSWERS else uuid4(),
            action in self.held if action in HOLD_TABLES else None,
        )

    def expense_requests(
        self, property_id: UUID, *, requested_by: str | None
    ) -> tuple[dict[str, Any], ...]:
        assert property_id == self.property_id
        return tuple(row for row in self.requests if requested_by in (None, row["requested_by"]))

    def rows(self, view: str, property_id: UUID) -> tuple[dict[str, Any], ...]:
        assert property_id == self.property_id
        return ({"view": view},)


def client(flow: InMemoryMoney, *capabilities: str) -> TestClient:
    return client_of(flow, flow.property_id, *capabilities)


def client_of(flow: LedgerMoneyFlow, property_id: UUID, *capabilities: str) -> TestClient:
    who = AuthenticatedActor(
        actor_id=str(uuid4()),
        capability_grants=frozenset(
            CapabilityGrant(capability=name, property_ids=frozenset({str(property_id)}))
            for name in capabilities
        ),
    )
    return TestClient(create_app(actor_resolver=lambda _: who, ledger_money_flow=flow))


def test_each_change_needs_its_right_and_the_browser_checks() -> None:
    flow = InMemoryMoney()
    base = f"/api/v1/properties/{flow.property_id}"
    target = uuid4()
    for path, right, body in (
        ("/expense-requests", "expenses.request", REQUEST),
        (f"/expense-requests/{target}/decision", "expenses.approve", {"approve": True}),
        (
            f"/expense-requests/{target}/advance",
            "expenses.record",
            {"from_code": "1010", "paid_on": "2027-01-05"},
        ),
        (
            "/ledger/money-moves",
            "ledger.money_move",
            {"moved_on": "2027-01-05", "from_code": "1010", "to_code": "1020", "amount_cents": 1},
        ),
        (
            "/ledger/owner-money",
            "ledger.owner_money",
            {
                "direction": "IN",
                "moved_on": "2027-01-05",
                "account_code": "1010",
                "amount_cents": 100,
            },
        ),
        (
            "/ledger/petty-cash-top-ups",
            "ledger.petty_cash",
            {"topped_up_on": "2027-01-05", "from_code": "1010", "amount_cents": 100},
        ),
        (
            "/ledger/cash-counts",
            "ledger.cash_count",
            {"account_code": "1010", "counted_on": "2027-01-05", "counted_cents": 0},
        ),
        (
            "/ledger/refund-riel",
            "ledger.money_move",
            {"refund_id": str(target), "riel_minor": 410_000},
        ),
        (
            f"/ledger/supplier-bills/{target}/payments",
            "supplier_bills.pay",
            {"from_code": "1020", "paid_on": "2027-01-05", "amount_cents": 100},
        ),
    ):
        assert (
            client(flow, "ledger.read").post(base + path, json=body, headers=HEADERS).status_code
            == 403
        )
        holder = client(flow, right)
        assert holder.post(base + path, json=body).status_code == 403
        answer = holder.post(base + path, json=body, headers=HEADERS)
        assert answer.status_code in (200, 201), (path, answer.text)
    actions = [write[0] for write in flow.writes]
    assert actions == [
        "submit_request",
        "decide_request",
        "give_advance",
        "move_money",
        "owner_money",
        "top_up_petty_cash",
        "count_cash",
        "refund_riel",
        "pay_bill",
    ]
    # A decision and an advance answer with the request they act on.
    assert flow.writes[1][3] == target
    other = f"/api/v1/properties/{uuid4()}/expense-requests"
    assert (
        client(flow, "expenses.request").post(other, json=REQUEST, headers=HEADERS).status_code
        == 403
    )


def test_bodies_are_strict_and_database_refusals_keep_their_meaning() -> None:
    flow = InMemoryMoney()
    url = f"/api/v1/properties/{flow.property_id}/expense-requests"
    staff = client(flow, "expenses.request")
    for bad in (
        {**REQUEST, "extra": 1},
        {**REQUEST, "amount_cents": "50"},
        {**REQUEST, "amount_cents": 0},
        {**REQUEST, "account_code": "60"},
        {**REQUEST, "kind": "OTHER"},
        {**REQUEST, "paid_how": "CARD"},
        {**REQUEST, "spent_on": "05/01/2027"},
    ):
        assert staff.post(url, json=bad, headers=HEADERS).status_code == 422, bad
    for error, code in (
        (LedgerMoneyRefused("Nobody approves their own Expense request"), 403),
        (LedgerMoneyInvalid("The amount is more than zero"), 422),
        (LedgerMoneyConflict("The month of 05/01/2027 is closed"), 409),
        (LedgerMoneyNotFound(), 404),
    ):
        flow.refuse = error
        answer = staff.post(url, json=REQUEST, headers=HEADERS)
        assert answer.status_code == code
        if code != 404:
            assert answer.json()["error"]["message"] == str(error)
            assert answer.json()["error"]["code"].startswith("LEDGER_MONEY_")
    flow.refuse = None


def test_a_form_with_money_spent_carries_its_bill() -> None:
    """Accountant AI (DL-281): an Expense report, a bill brought back and an expense recorded
    straight carry their bill (photos, or No bill with the reason); a request before spending
    has none yet."""
    flow = InMemoryMoney()
    base = f"/api/v1/properties/{flow.property_id}"
    person = client(flow, "expenses.request", "expenses.record")
    photo = str(uuid4())
    report = {**REQUEST, "kind": "URGENT_REPORT", "paid_how": "OWN_MONEY"}
    brought = {"spent_cents": 4_800, "spent_on": "2027-01-05"}
    expense = {
        "expense_date": "2027-01-05",
        "account_code": "6050",
        "description": "Paint",
        "amount_cents": 900,
        "paid_from_code": "1010",
    }
    target = uuid4()
    for path, body in (
        ("/expense-requests", report),
        (f"/expense-requests/{target}/bill", brought),
        ("/ledger/expenses", expense),
    ):
        assert person.post(base + path, json=body, headers=HEADERS).status_code == 422, path
        for bill in (
            {"photo_ids": [photo] * 6},
            {"photo_ids": ["not-a-uuid"]},
            {"photo_ids": [photo], "extra": 1},
            {"no_bill_reason": "x" * 501},
        ):
            sent = person.post(base + path, json=body | {"bill": bill}, headers=HEADERS)
            assert sent.status_code == 422, (path, bill)
        sent = person.post(
            base + path, json=body | {"bill": {"photo_ids": [photo]}}, headers=HEADERS
        )
        assert sent.status_code == 201, path
        assert flow.writes[-1][2]["bill"]["photo_ids"] == [UUID(photo)]
    # A request before spending has no bill yet.
    with_bill = {**REQUEST, "bill": {"no_bill_reason": "Not yet"}}
    assert (
        person.post(base + "/expense-requests", json=with_bill, headers=HEADERS).status_code == 422
    )
    assert flow.writes[0][2]["bill"]["no_bill_reason"] is None
    # The database's bill refusals keep their code for the form.
    for code in ("BILL_NEEDED", "BILL_PHOTO_NOT_FOUND", "BILL_REPEATED"):
        flow.refuse = LedgerMoneyInvalid("Refused bill", code)
        answer = person.post(
            base + "/ledger/expenses",
            json=expense | {"bill": {"photo_ids": [photo]}},
            headers=HEADERS,
        )
        assert answer.status_code == 422 and answer.json()["error"]["code"] == code
    flow.refuse = None


def test_staff_see_their_own_requests_and_approvers_see_all() -> None:
    flow = InMemoryMoney()
    url = f"/api/v1/properties/{flow.property_id}/expense-requests"
    first, second = client(flow, "expenses.request"), client(flow, "expenses.request")
    assert first.post(url, json=REQUEST, headers=HEADERS).status_code == 201
    assert second.post(url, json=REQUEST, headers=HEADERS).status_code == 201
    mine = first.get(url)
    assert mine.status_code == 200 and mine.headers["Cache-Control"] == "private, no-store"
    assert mine.json()["meta"]["count"] == 1
    assert (
        client(flow, "expenses.request", "expenses.approve").get(url).json()["meta"]["count"] == 2
    )
    assert client(flow, "ledger.read").get(url).status_code == 403
    base = f"/api/v1/properties/{flow.property_id}/ledger"
    assert first.get(f"{base}/suppliers").json()["data"] == [{"view": "suppliers"}]
    for view in ("expenses", "supplier-bills"):
        assert first.get(f"{base}/{view}").status_code == 403
        assert client(flow, "ledger.read").get(f"{base}/{view}").json()["data"] == [{"view": view}]


def test_a_big_expense_or_cash_count_answers_that_it_waits_for_the_owner() -> None:
    """DL-373, DL-374: an expense typed straight in above the Expense limit, or a cash count
    difference above the Cash count limit, waits for the Owner; the answer says so. The Owner's
    own big expense carries a note."""
    flow = InMemoryMoney()
    base = f"/api/v1/properties/{flow.property_id}"
    person = client(flow, "expenses.record", "ledger.cash_count")
    expense = {
        "expense_date": "2027-01-05",
        "account_code": "6050",
        "description": "EDC bill",
        "amount_cents": 24_000,
        "paid_from_code": "1020",
        "bill": {"no_bill_reason": "Paid online"},
    }
    count = {"account_code": "1010", "counted_on": "2027-01-31", "counted_cents": 39_800}
    answer = person.post(base + "/ledger/expenses", json=expense, headers=HEADERS)
    assert answer.status_code == 201 and answer.json()["data"]["waiting"] is False
    flow.held = {"record_expense", "count_cash"}
    answer = person.post(
        base + "/ledger/expenses", json=expense | {"note": "Checked the bill"}, headers=HEADERS
    )
    assert answer.status_code == 201 and answer.json()["data"]["waiting"] is True
    assert flow.writes[-1][2]["note"] == "Checked the bill"
    answer = person.post(base + "/ledger/cash-counts", json=count, headers=HEADERS)
    assert answer.status_code == 201 and answer.json()["data"]["waiting"] is True
    too_long = expense | {"note": "x" * 501}
    assert person.post(base + "/ledger/expenses", json=too_long, headers=HEADERS).status_code == 422
    flow.refuse = LedgerMoneyInvalid("Write a note", "EXPENSE_OWNER_NOTE_NEEDED")
    answer = person.post(base + "/ledger/expenses", json=expense, headers=HEADERS)
    assert answer.status_code == 422
    assert answer.json()["error"]["code"] == "EXPENSE_OWNER_NOTE_NEEDED"
    flow.refuse = None
    # A move of money never waits, so its answer has no "waiting".
    moved = client(flow, "ledger.money_move").post(
        base + "/ledger/money-moves",
        json={"moved_on": "2027-01-05", "from_code": "1010", "to_code": "1020", "amount_cents": 1},
        headers=HEADERS,
    )
    assert "waiting" not in moved.json()["data"]


def test_only_the_owner_decides_a_waiting_expense_or_cash_count() -> None:
    """DL-373: a waiting expense needs expenses.approve_over_limit; DL-374: a waiting cash count
    needs ledger.close. Both answer with the waiting record; anyone with ledger.read lists them."""
    flow = InMemoryMoney()
    base = f"/api/v1/properties/{flow.property_id}"
    hold = uuid4()
    for path, right, action in (
        (
            f"/ledger/expense-holds/{hold}/decision",
            "expenses.approve_over_limit",
            "decide_expense_hold",
        ),
        (f"/ledger/cash-count-holds/{hold}/decision", "ledger.close", "decide_cash_count_hold"),
    ):
        body = {"approve": False, "note": "Count it again"}
        manager = client(flow, "expenses.approve", "expenses.record", "ledger.cash_count")
        assert manager.post(base + path, json=body, headers=HEADERS).status_code == 403
        owner = client(flow, right)
        assert owner.post(base + path, json=body).status_code == 403
        answer = owner.post(base + path, json=body, headers=HEADERS)
        assert answer.status_code == 200 and answer.json()["data"] == {"id": str(hold)}
        assert flow.writes[-1] == (action, flow.writes[-1][1], body, hold)
    reader = client(flow, "ledger.read")
    for view in ("expense-holds", "cash-count-holds"):
        listed = reader.get(base + f"/ledger/{view}")
        assert listed.status_code == 200 and listed.json()["data"] == [{"view": view}]
        assert listed.headers["Cache-Control"] == "private, no-store"
        assert client(flow, "expenses.record").get(base + f"/ledger/{view}").status_code == 403


EXPENSE = {
    "expense_date": "2027-01-05",
    "account_code": "6050",
    "description": "Paint",
    "amount_cents": 900,
    "paid_from_code": "1010",
    "bill": {"no_bill_reason": "No bill given"},
}


def test_the_ledger_routes_take_a_key_and_answer_a_reused_one() -> None:
    """DL-397: the 12 saves of Supplier bills, Expenses and Expense requests, and money moves,
    owner money and petty cash top-ups pass their key on; a save without one is taken as before; a
    key used for another save answers 409. The right is checked before any answer, so a repeat
    shows nothing to a person who lost it."""
    flow = InMemoryMoney()
    base = f"/api/v1/properties/{flow.property_id}"
    target = uuid4()
    request, ledger = f"/expense-requests/{target}", "/ledger"
    paid = {"from_code": "1010", "paid_on": "2027-01-05"}
    reason = {"reason": "Typed twice"}
    brought = {"spent_cents": 900, "spent_on": "2027-01-05", "bill": {"no_bill_reason": "Lost"}}
    routes: tuple[tuple[str, str, str, dict[str, Any]], ...] = (
        ("add_supplier", f"{ledger}/suppliers", "expenses.request", {"name": "Paint shop"}),
        ("submit_request", "/expense-requests", "expenses.request", REQUEST),
        ("decide_request", f"{request}/decision", "expenses.approve", {"approve": True}),
        ("give_advance", f"{request}/advance", "expenses.record", paid),
        ("record_bill", f"{request}/bill", "expenses.record", brought),
        ("pay_back_staff", f"{request}/pay-back", "expenses.record", paid),
        ("void_request", f"{request}/void", "expenses.request", reason),
        ("record_expense", f"{ledger}/expenses", "expenses.record", EXPENSE),
        (
            "decide_expense_hold",
            f"{ledger}/expense-holds/{target}/decision",
            "expenses.approve_over_limit",
            {"approve": True},
        ),
        ("void_expense", f"{ledger}/expenses/{target}/void", "expenses.record", reason),
        (
            "pay_bill",
            f"{ledger}/supplier-bills/{target}/payments",
            "supplier_bills.pay",
            paid | {"amount_cents": 100},
        ),
        (
            "reverse_bill_payment",
            f"{ledger}/bill-payments/{target}/reversal",
            "supplier_bills.pay",
            reason,
        ),
        (
            "move_money",
            f"{ledger}/money-moves",
            "ledger.money_move",
            {"moved_on": "2027-01-05", "from_code": "1010", "to_code": "1020", "amount_cents": 1},
        ),
        (
            "owner_money",
            f"{ledger}/owner-money",
            "ledger.owner_money",
            {
                "direction": "OUT",
                "moved_on": "2027-01-05",
                "account_code": "1010",
                "amount_cents": 100,
            },
        ),
        (
            "top_up_petty_cash",
            f"{ledger}/petty-cash-top-ups",
            "ledger.petty_cash",
            {"topped_up_on": "2027-01-05", "from_code": "1010", "amount_cents": 100},
        ),
    )
    assert {action for action, *_ in routes} == set(KEYED)
    for action, path, right, body in routes:
        person, key = client(flow, right), uuid4()
        keyed = HEADERS | {"Idempotency-Key": str(key)}
        answer = person.post(base + path, json=body, headers=keyed)
        # The status kept with the key is the status of the route.
        assert answer.status_code == KEYED[action], (action, answer.text)
        assert (flow.writes[-1][0], flow.keys[-1]) == (action, key)
        assert person.post(base + path, json=body, headers=HEADERS).status_code == KEYED[action]
        assert (flow.writes[-1][0], flow.keys[-1]) == (action, None)
        reached = len(flow.keys)
        bad = HEADERS | {"Idempotency-Key": "not-a-uuid"}
        assert person.post(base + path, json=body, headers=bad).status_code == 422, action
        other = client(flow, "ledger.read")
        assert other.post(base + path, json=body, headers=keyed).status_code == 403, action
        assert len(flow.keys) == reached, action
        flow.refuse = LedgerMoneyKeyReused()
        answer = person.post(base + path, json=body, headers=keyed)
        flow.refuse = None
        assert answer.status_code == 409, action
        assert answer.json()["error"]["code"] == "IDEMPOTENCY_KEY_REUSED", action


class OneConnection:
    """A database that answers one connection only: the second one is refused."""

    def __init__(self, made: UUID) -> None:
        self.made = made
        self.opened = 0
        self.row: tuple[Any, ...] | None = None

    def connect(self, *_: object, **__: object) -> OneConnection:
        self.opened += 1
        if self.opened > 1:
            raise psycopg.OperationalError("The connection is lost")
        return self

    def __enter__(self) -> OneConnection:
        return self

    def __exit__(self, *_: object) -> None:
        return None

    def execute(self, query: str, _: object = None) -> OneConnection:
        answers: dict[str, tuple[Any, ...]] = {
            "app.properties": (1,),
            "app.gl_find_save_key": (None,),
            "app.gl_record_expense": (self.made,),
            "app.gl_expense_holds": (True,),
        }
        self.row = next((row for name, row in answers.items() if name in query), (None,))
        return self

    def fetchone(self) -> tuple[Any, ...] | None:
        return self.row


def test_a_saved_expense_opens_no_second_connection(monkeypatch: pytest.MonkeyPatch) -> None:
    """LED-02 (DL-397): "waiting" is read in the transaction of the save. A connection lost after
    the save was kept can no longer turn a recorded expense into an error."""
    property_id, made = uuid4(), uuid4()
    sent: tuple[dict[str, str], ...] = ({}, {"Idempotency-Key": str(uuid4())})
    for key in sent:
        database = OneConnection(made)
        flow = PostgresLedgerMoneyFlow("postgresql://unused")
        person = client_of(flow, property_id, "expenses.record")
        with monkeypatch.context() as patch:
            patch.setattr(psycopg, "connect", database.connect)
            answer = person.post(
                f"/api/v1/properties/{property_id}/ledger/expenses",
                json=EXPENSE,
                headers=HEADERS | key,
            )
        assert answer.status_code == 201, answer.text
        assert answer.json()["data"] == {"id": str(made), "waiting": True}
        assert database.opened == 1


RATE_FAR = "The dollars are more than 5% away from the riel rate of 05/01/2027, 4,100 riel for $1"


class RateFar(psycopg.errors.InvalidParameterValue):
    """The database's refusal of a transfer far from the rate of its day (SQLSTATE 22023)."""

    @property
    def diag(self) -> Any:
        return SimpleNamespace(message_primary=RATE_FAR, message_hint="TRANSFER_RATE_FAR")


class RefusingTransfer(OneConnection):
    """A database that refuses the transfer, and keeps the name of each function that was called."""

    def __init__(self) -> None:
        super().__init__(uuid4())
        self.called: list[str] = []

    def execute(self, query: str, parameters: object = None) -> OneConnection:
        self.called += [
            name
            for name in ("gl_find_save_key", "gl_move_money", "gl_keep_save_key")
            if f"app.{name}(" in query
        ]
        if "app.gl_move_money(" in query:
            raise RateFar
        return super().execute(query, parameters)


def test_a_transfer_far_from_the_rate_keeps_its_own_code(monkeypatch: pytest.MonkeyPatch) -> None:
    """DL-411: a Fund transfer whose dollars are far from the riel rate of its day answers 422 with
    a code of its own and the sentence of the database, and its key is not kept."""
    property_id = uuid4()
    transfer = {
        "moved_on": "2027-01-05",
        "from_code": "1011",
        "to_code": "1020",
        "amount_cents": 10_000,
        "received_cents": 100_000,
        "riel_amount_minor": 410_000,
        "exchange_rate_record_id": str(uuid4()),
    }
    person = client_of(
        PostgresLedgerMoneyFlow("postgresql://unused"), property_id, "ledger.money_move"
    )
    sent: tuple[tuple[dict[str, str], list[str]], ...] = (
        ({}, ["gl_move_money"]),
        ({"Idempotency-Key": str(uuid4())}, ["gl_find_save_key", "gl_move_money"]),
    )
    for key, called in sent:
        database = RefusingTransfer()
        with monkeypatch.context() as patch:
            patch.setattr(psycopg, "connect", database.connect)
            answer = person.post(
                f"/api/v1/properties/{property_id}/ledger/money-moves",
                json=transfer,
                headers=HEADERS | key,
            )
        assert database.called == called
        error = answer.json()["error"]
        assert (answer.status_code, error["message"]) == (422, RATE_FAR)
        assert error["code"] == "TRANSFER_RATE_FAR", (
            f"a transfer far from the rate answers {error['code']}; expected TRANSFER_RATE_FAR"
        )
