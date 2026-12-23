"""General Ledger money records API (phase 6 step 3).

Owner decisions: the expense flow of 02/11/2026, D4 (nobody approves their own; the Owner's own
spending goes in at once with a note), the round 21 and 22 screens of DESIGN.md, and the rights
table of 03/11/2026 (06:56 plan L1; 07:03 a Manager approves up to the Expense limit).

Every change goes through one checked database function (migration `20270416_266`), which checks
the actor's right for the Property again, writes the record, its journal entry and one audit
event. The route checks the main right first so a signed-in user without it gets 403 at once.

Reads (`private, no-store`):

- `GET /api/v1/properties/{property_id}/expense-requests` (`expenses.request`): a Staff member sees
  their own; anyone who approves or records Expenses sees all. An Expense report sent more than
  `EXP_REPORT_DAYS` after the spending is marked late.
- `GET .../ledger/suppliers` (`expenses.request`), `GET .../ledger/expenses` and
  `GET .../ledger/supplier-bills` (`ledger.read`).

Changes (browser mutation checks): Expense requests and reports, decisions, advances, bills, pay
back staff, voids, expenses recorded straight, supplier bill payments and their reversal, money
moves, owner money, petty cash top-ups, cash counts and the riel paid for a Refund from a riel
account (`POST .../ledger/refund-riel`, `ledger.money_move`, DL-161).

Accountant AI (DL-281): an Expense report, a bill brought back and an expense recorded straight
(so also a supplier bill) carry `bill`: the photos uploaded first, or "No bill" with the reason,
and the reason to send a bill like one already recorded. `app.gl_attach_bill` joins it to the
record in the same transaction; a refused bill answers `BILL_NEEDED`, `BILL_PHOTO_NOT_FOUND` or
`BILL_REPEATED`, and nothing is written.

Money controls (DL-373, DL-374): an expense typed straight in above the Expense limit, or a cash
count difference above the Cash count limit, waits for the Owner (the answer says `waiting:
true`); the Owner's own big expense needs `note`. `GET .../ledger/expense-holds` and
`.../ledger/cash-count-holds` (`ledger.read`) list them; the Owner decides at
`POST .../ledger/expense-holds/{id}/decision` (`expenses.approve_over_limit`) and
`.../ledger/cash-count-holds/{id}/decision` (`ledger.close`).

A key against a repeat (DL-397): the saves of Supplier bills, Expenses and Expense requests, and
money moves, owner money and petty cash top-ups take an optional `Idempotency-Key`. The same save
sent twice with one key counts once and gets the first answer again; another save with that key
answers 409 `IDEMPOTENCY_KEY_REUSED`.
"""

from __future__ import annotations

import hashlib
import json
from dataclasses import dataclass
from datetime import date, datetime
from decimal import Decimal
from typing import Annotated, Any, Literal, Protocol
from uuid import UUID, uuid4

import psycopg
from fastapi import APIRouter, Header, HTTPException, Request, Response, status
from pydantic import BaseModel, BeforeValidator, ConfigDict, Field, model_validator

from property_rental.api_refusals import IDEMPOTENCY_KEY_REUSED, Refusal, RefusedRequest
from property_rental.browser_security import require_browser_mutation
from property_rental.identity import (
    ActorResolver,
    AuthenticatedActor,
    AuthorizationRequirement,
    is_authorized,
)
from property_rental.settings import Settings

EXPENSES_REQUEST = "expenses.request"
EXPENSES_APPROVE = "expenses.approve"
EXPENSES_RECORD = "expenses.record"
LEDGER_READ = "ledger.read"


class LedgerMoneyNotFound(LookupError):
    """The Property or the record is not there."""


class LedgerMoneyRefused(PermissionError):
    """The database refused the actor (a right, or their own request)."""


class LedgerMoneyInvalid(ValueError):
    """The values are refused; `code` names a bill refusal the form answers (DL-281)."""

    def __init__(self, message: str = "", code: str = "LEDGER_MONEY_INVALID") -> None:
        super().__init__(message)
        self.code = code


class LedgerMoneyConflict(RuntimeError):
    """The record is not in a step that allows this (closed month, already paid, ...)."""


class LedgerMoneyKeyReused(LedgerMoneyConflict):
    """The key of this save was already used for another save (DL-397)."""


class LedgerMoneyUnavailable(RuntimeError):
    """Persistence is unavailable."""


def _iso_date(raw: object) -> object:
    return date.fromisoformat(raw) if isinstance(raw, str) else raw


def _uuid_from_text(raw: object) -> object:
    return UUID(raw) if isinstance(raw, str) else raw


IsoDate = Annotated[date, BeforeValidator(_iso_date)]
Id = Annotated[UUID, BeforeValidator(_uuid_from_text)]
Cents = Annotated[int, Field(ge=1, le=10**13)]
Code = Annotated[str, Field(pattern=r"^[0-9]{4}$")]
Words = Annotated[str, Field(min_length=1, max_length=500)]
Note = Annotated[str, Field(max_length=500)]
Key = Annotated[UUID | None, Header(alias="Idempotency-Key")]


class Body(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)


class SupplierBody(Body):
    name: Annotated[str, Field(min_length=1, max_length=200)]
    phone: Annotated[str, Field(max_length=40)] | None = None
    note: Note | None = None


class BillAttach(Body):
    """The bill of an Expense report, a bill brought back or an expense (Accountant AI, DL-281):
    the photos uploaded first, or "No bill" with the reason. A bill like one already recorded
    needs a reason. The bill number here is for an Expense report only; a bill brought back or
    an expense keeps its own."""

    photo_ids: Annotated[list[Id], Field(max_length=5)] = []
    no_bill_reason: Note | None = None
    repeat_reason: Note | None = None
    bill_number: Annotated[str, Field(max_length=80)] | None = None


class ExpenseRequestBody(Body):
    kind: Literal["REQUEST", "URGENT_REPORT"]
    account_code: Code
    description: Words
    reason: Words
    amount_cents: Cents
    currency: Literal["USD", "KHR"] = "USD"
    original_amount_minor: Cents | None = None
    exchange_rate_record_id: Id | None = None
    supplier_id: Id | None = None
    unit_id: Id | None = None
    spent_on: IsoDate | None = None
    paid_how: Literal["ADVANCE", "CASH", "PAY_LATER", "OWN_MONEY"]
    paid_from_code: Code | None = None
    # An Expense report (money already spent) comes with its bill; a request before spending
    # has none yet: the bill comes when it is brought back (owner 24/11/2026, DL-281).
    bill: BillAttach | None = None

    @model_validator(mode="after")
    def _bill_with_a_report(self) -> ExpenseRequestBody:
        if (self.kind == "URGENT_REPORT") != (self.bill is not None):
            raise ValueError("An Expense report has a bill; a request before spending has none")
        return self


class DecisionBody(Body):
    approve: bool
    note: Note | None = None


class PaidFromBody(Body):
    from_code: Code
    paid_on: IsoDate


class BillBody(Body):
    spent_cents: Cents
    spent_on: IsoDate
    bill_number: Annotated[str, Field(max_length=80)] | None = None
    supplier_id: Id | None = None
    due_date: IsoDate | None = None
    bill: BillAttach


class ReasonBody(Body):
    reason: Words


class ExpenseBody(Body):
    expense_date: IsoDate
    account_code: Code
    description: Words
    amount_cents: Cents
    currency: Literal["USD", "KHR"] = "USD"
    original_amount_minor: Cents | None = None
    exchange_rate_record_id: Id | None = None
    paid_from_code: Code | None = None
    supplier_id: Id | None = None
    bill_number: Annotated[str, Field(max_length=80)] | None = None
    due_date: IsoDate | None = None
    unit_id: Id | None = None
    bill: BillAttach
    # Above the Expense limit the Owner's own expense needs a note; anyone else's waits for the
    # Owner (DL-373).
    note: Note | None = None


class BillPaymentBody(Body):
    from_code: Code
    paid_on: IsoDate
    amount_cents: Cents


class MoneyMoveBody(Body):
    moved_on: IsoDate
    from_code: Code
    to_code: Code
    amount_cents: Cents
    received_cents: Cents | None = None
    riel_amount_minor: Cents | None = None
    exchange_rate_record_id: Id | None = None
    note: Note | None = None


class OwnerMoneyBody(Body):
    direction: Literal["IN", "OUT"]
    moved_on: IsoDate
    account_code: Code
    amount_cents: Cents
    note: Note | None = None


class PettyCashBody(Body):
    topped_up_on: IsoDate
    from_code: Code
    amount_cents: Cents


class RefundRielBody(Body):
    refund_id: Id
    riel_minor: Annotated[int, Field(ge=1, le=10**15)]


class CashCountBody(Body):
    account_code: Code
    counted_on: IsoDate
    counted_cents: Annotated[int, Field(ge=0, le=10**13)] | None = None
    counted_riel: Annotated[int, Field(ge=0, le=10**15)] | None = None
    exchange_rate_record_id: Id | None = None
    reason: Note | None = None


@dataclass(frozen=True, slots=True)
class Action:
    """One checked database function: the record it acts on and its arguments in order."""

    function: str
    target: str | None
    fields: tuple[str, ...]


# The target table proves the record belongs to the Property in the path.
ACTIONS: dict[str, Action] = {
    "add_supplier": Action("gl_add_supplier", None, ("name", "phone", "note")),
    "submit_request": Action(
        "gl_submit_expense_request",
        None,
        (
            "kind",
            "account_code",
            "description",
            "reason",
            "amount_cents",
            "currency",
            "original_amount_minor",
            "exchange_rate_record_id",
            "supplier_id",
            "unit_id",
            "spent_on",
            "paid_how",
            "paid_from_code",
        ),
    ),
    "decide_request": Action(
        "gl_decide_expense_request", "gl_expense_requests", ("approve", "note")
    ),
    "give_advance": Action("gl_give_advance", "gl_expense_requests", ("from_code", "paid_on")),
    "record_bill": Action(
        "gl_record_request_bill",
        "gl_expense_requests",
        ("spent_cents", "spent_on", "bill_number", "supplier_id", "due_date"),
    ),
    "pay_back_staff": Action("gl_pay_back_staff", "gl_expense_requests", ("from_code", "paid_on")),
    "void_request": Action("gl_void_expense_request", "gl_expense_requests", ("reason",)),
    "record_expense": Action(
        "gl_record_expense",
        None,
        (
            "expense_date",
            "account_code",
            "description",
            "amount_cents",
            "currency",
            "original_amount_minor",
            "exchange_rate_record_id",
            "paid_from_code",
            "supplier_id",
            "bill_number",
            "due_date",
            "unit_id",
            "note",
        ),
    ),
    # A waiting big expense or cash count: the Owner approves or refuses (DL-373, DL-374).
    "decide_expense_hold": Action(
        "gl_decide_expense_hold", "gl_expense_holds", ("approve", "note")
    ),
    "decide_cash_count_hold": Action(
        "gl_decide_cash_count_hold", "gl_cash_count_holds", ("approve", "note")
    ),
    "void_expense": Action("gl_void_expense", "gl_expenses", ("reason",)),
    "pay_bill": Action(
        "gl_pay_supplier_bill", "gl_supplier_bills", ("from_code", "paid_on", "amount_cents")
    ),
    "reverse_bill_payment": Action("gl_reverse_bill_payment", "gl_bill_payments", ("reason",)),
    "move_money": Action(
        "gl_move_money",
        None,
        (
            "moved_on",
            "from_code",
            "to_code",
            "amount_cents",
            "received_cents",
            "riel_amount_minor",
            "exchange_rate_record_id",
            "note",
        ),
    ),
    "owner_money": Action(
        "gl_record_owner_money",
        None,
        ("direction", "moved_on", "account_code", "amount_cents", "note"),
    ),
    "top_up_petty_cash": Action(
        "gl_top_up_petty_cash", None, ("topped_up_on", "from_code", "amount_cents")
    ),
    # A Refund paid from a riel account: the riel that left it (owner 05/11/2026, DL-161).
    "refund_riel": Action("gl_record_refund_riel", None, ("refund_id", "riel_minor")),
    "count_cash": Action(
        "gl_count_cash",
        None,
        (
            "account_code",
            "counted_on",
            "counted_cents",
            "counted_riel",
            "exchange_rate_record_id",
            "reason",
        ),
    ),
}


# The saves that take a key against a repeat, with the HTTP status of their answer (DL-397).
KEYED = {
    "add_supplier": 201,
    "submit_request": 201,
    "decide_request": 200,
    "give_advance": 201,
    "record_bill": 201,
    "pay_back_staff": 201,
    "void_request": 200,
    "record_expense": 201,
    "decide_expense_hold": 200,
    "void_expense": 200,
    "pay_bill": 201,
    "reverse_bill_payment": 200,
    "move_money": 201,
    "owner_money": 201,
    "top_up_petty_cash": 201,
}


@dataclass(frozen=True, slots=True)
class Saved:
    """The answer of a save: the record, and if it waits for the Owner (None: it never does)."""

    record_id: UUID | None
    waiting: bool | None = None


class LedgerMoneyFlow(Protocol):
    def write(
        self,
        action: str,
        property_id: UUID,
        actor_id: str,
        values: dict[str, Any],
        target_id: UUID | None = None,
        key: UUID | None = None,
    ) -> Saved: ...

    def expense_requests(
        self, property_id: UUID, *, requested_by: str | None
    ) -> tuple[dict[str, Any], ...]: ...

    def rows(self, view: str, property_id: UUID) -> tuple[dict[str, Any], ...]: ...


class UnavailableLedgerMoneyFlow:
    def write(self, action: str, property_id: UUID, *_: object, **__: object) -> Saved:
        del action, property_id
        raise LedgerMoneyUnavailable

    def expense_requests(self, property_id: UUID, **_: object) -> tuple[dict[str, Any], ...]:
        del property_id
        raise LedgerMoneyUnavailable

    def rows(self, view: str, property_id: UUID) -> tuple[dict[str, Any], ...]:
        del view, property_id
        raise LedgerMoneyUnavailable


REQUESTS_QUERY = """
    SELECT request.id, request.request_number, request.request_kind AS kind, request.status,
        request.requested_by, account.code AS account_code, account.name_en AS account_name,
        request.description, request.reason, request.amount_cents, request.original_currency,
        request.original_amount_minor, request.paid_how, paid_from.code AS paid_from_code,
        request.supplier_id, supplier.name AS supplier_name, request.unit_id, request.spent_on,
        request.decided_by, request.decided_at, request.decision_note, request.own_spending_note,
        request.void_reason, request.created_at,
        requester.display_name AS requested_by_name, account.name_km AS account_name_km,
        paid_from.name_en AS paid_from_name, paid_from.name_km AS paid_from_name_km,
        unit.unit_number, out_entry.entry_number AS advance_entry_number,
        out_entry.entry_date AS advance_date,
        (request.status = 'PAID_OUT' AND out_entry.entry_date
            + coalesce(app.business_rule_value('EXP_REPORT_DAYS', out_entry.entry_date), 3)::int
            < timezone(property.timezone_name, now())::date) AS advance_late,
        (request.request_kind = 'URGENT_REPORT'
            AND timezone(property.timezone_name, request.created_at)::date - request.spent_on
                > coalesce(app.business_rule_value('EXP_REPORT_DAYS', request.spent_on), 3))
            AS is_late,
        coalesce((SELECT sum(line.credit_cents - line.debit_cents)
                  FROM app.gl_journal_lines AS line
                  JOIN app.gl_accounts AS owed ON owed.id = line.account_id
                  WHERE line.expense_request_id = request.id AND owed.code = '2310'), 0)::bigint
            AS owed_to_staff_cents
    FROM app.gl_expense_requests AS request
    JOIN app.properties AS property ON property.id = request.property_id
    JOIN app.gl_accounts AS account ON account.id = request.account_id
    LEFT JOIN app.gl_accounts AS paid_from ON paid_from.id = request.paid_from_account_id
    LEFT JOIN app.gl_suppliers AS supplier ON supplier.id = request.supplier_id
    LEFT JOIN app.user_accounts AS requester ON requester.actor_id = request.requested_by
    LEFT JOIN app.units AS unit ON unit.id = request.unit_id
    LEFT JOIN app.gl_journal_entries AS out_entry ON out_entry.id = request.paid_out_entry_id
    WHERE request.property_id = %(prop)s
      AND (%(mine)s::uuid IS NULL OR request.requested_by = %(mine)s::uuid)
    ORDER BY request.created_at DESC, request.request_number DESC
    LIMIT 500
"""
VIEWS = {
    "suppliers": """
        SELECT supplier.id, supplier.name, supplier.phone, supplier.note, supplier.is_active
        FROM app.gl_suppliers AS supplier WHERE supplier.property_id = %(prop)s
        ORDER BY supplier.name, supplier.id
    """,
    "expenses": """
        SELECT expense.id, expense.expense_number, expense.expense_date, expense.status,
            account.code AS account_code, account.name_en AS account_name, expense.description,
            expense.amount_cents, expense.original_currency, expense.original_amount_minor,
            paid_from.code AS paid_from_code, expense.bill_number, expense.supplier_id,
            supplier.name AS supplier_name, expense.unit_id, expense.expense_request_id,
            request.request_number, expense.void_reason, expense.created_at,
            account.name_km AS account_name_km, paid_from.name_en AS paid_from_name,
            paid_from.name_km AS paid_from_name_km, unit.unit_number,
            entry.entry_number, bill.bill_number AS supplier_bill_number,
            voider.display_name AS voided_by_name, expense.voided_at,
            void_entry.entry_number AS void_entry_number,
            (SELECT own.note FROM app.gl_expense_owner_notes AS own
             WHERE own.expense_id = expense.id) AS owner_note,
            EXISTS (SELECT 1 FROM app.gl_bill_payments AS payment
                    WHERE payment.supplier_bill_id = bill.id
                      AND NOT EXISTS (SELECT 1 FROM app.gl_bill_payment_reversals AS reversal
                                      WHERE reversal.bill_payment_id = payment.id))
                AS bill_has_payments
        FROM app.gl_expenses AS expense
        LEFT JOIN app.user_accounts AS voider ON voider.actor_id = expense.voided_by
        LEFT JOIN app.gl_journal_entries AS void_entry ON void_entry.id = expense.void_entry_id
        LEFT JOIN app.units AS unit ON unit.id = expense.unit_id
        LEFT JOIN app.gl_journal_entries AS entry ON entry.id = expense.entry_id
        LEFT JOIN app.gl_supplier_bills AS bill ON bill.expense_id = expense.id
        JOIN app.gl_accounts AS account ON account.id = expense.account_id
        LEFT JOIN app.gl_accounts AS paid_from ON paid_from.id = expense.paid_from_account_id
        LEFT JOIN app.gl_suppliers AS supplier ON supplier.id = expense.supplier_id
        LEFT JOIN app.gl_expense_requests AS request ON request.id = expense.expense_request_id
        WHERE expense.property_id = %(prop)s
        ORDER BY expense.expense_date DESC, expense.expense_number DESC
        LIMIT 500
    """,
    # DL-373: big expenses typed straight in that wait for the Owner, and the decided ones.
    "expense-holds": """
        SELECT hold.id, hold.expense_date, account.code AS account_code,
            account.name_en AS account_name, account.name_km AS account_name_km,
            hold.description, hold.amount_cents, hold.original_currency,
            hold.original_amount_minor, paid_from.code AS paid_from_code,
            paid_from.name_en AS paid_from_name, paid_from.name_km AS paid_from_name_km,
            hold.supplier_id, supplier.name AS supplier_name, hold.bill_number, hold.due_date,
            hold.unit_id, unit.unit_number, hold.note, hold.expense_limit_cents,
            hold.created_at, hold.created_by, maker.display_name AS created_by_name,
            CASE WHEN decision.hold_id IS NULL THEN 'WAITING'
                WHEN decision.approved THEN 'APPROVED' ELSE 'REFUSED' END AS status,
            decision.reason AS decision_note, decision.decided_at,
            decider.display_name AS decided_by_name, decision.expense_id,
            expense.expense_number, bill.photo_ids, bill.no_bill_reason, bill.repeat_reason
        FROM app.gl_expense_holds AS hold
        JOIN app.gl_accounts AS account ON account.id = hold.account_id
        LEFT JOIN app.gl_accounts AS paid_from ON paid_from.id = hold.paid_from_account_id
        LEFT JOIN app.gl_suppliers AS supplier ON supplier.id = hold.supplier_id
        LEFT JOIN app.units AS unit ON unit.id = hold.unit_id
        LEFT JOIN app.user_accounts AS maker ON maker.actor_id = hold.created_by
        LEFT JOIN app.gl_expense_hold_decisions AS decision ON decision.hold_id = hold.id
        LEFT JOIN app.user_accounts AS decider ON decider.actor_id = decision.decided_by
        LEFT JOIN app.gl_expenses AS expense ON expense.id = decision.expense_id
        LEFT JOIN app.gl_expense_hold_bills AS bill ON bill.hold_id = hold.id
        WHERE hold.property_id = %(prop)s
        ORDER BY (decision.hold_id IS NULL) DESC, hold.created_at DESC
        LIMIT 500
    """,
    # DL-374: cash counts with a difference above the Cash count limit.
    "cash-count-holds": """
        SELECT hold.id, hold.counted_on, account.code AS account_code,
            account.name_en AS account_name, account.name_km AS account_name_km,
            hold.counted_minor AS counted_cents, hold.book_minor AS book_cents,
            hold.difference_cents, hold.counted_riel, hold.reason, hold.limit_cents,
            hold.created_at, hold.created_by, maker.display_name AS created_by_name,
            CASE WHEN decision.hold_id IS NULL THEN 'WAITING'
                WHEN decision.approved THEN 'APPROVED' ELSE 'REFUSED' END AS status,
            decision.reason AS decision_note, decision.decided_at,
            decider.display_name AS decided_by_name, decision.cash_count_id
        FROM app.gl_cash_count_holds AS hold
        JOIN app.gl_accounts AS account ON account.id = hold.account_id
        LEFT JOIN app.user_accounts AS maker ON maker.actor_id = hold.created_by
        LEFT JOIN app.gl_cash_count_hold_decisions AS decision ON decision.hold_id = hold.id
        LEFT JOIN app.user_accounts AS decider ON decider.actor_id = decision.decided_by
        WHERE hold.property_id = %(prop)s
        ORDER BY (decision.hold_id IS NULL) DESC, hold.created_at DESC
        LIMIT 500
    """,
    "supplier-bills": """
        SELECT bill.id, bill.bill_number, bill.status, bill.supplier_id,
            supplier.name AS supplier_name, bill.supplier_reference, bill.bill_date,
            bill.due_date, bill.amount_cents, bill.expense_id,
            bill.amount_cents - coalesce((
                SELECT sum(payment.amount_cents) FROM app.gl_bill_payments AS payment
                WHERE payment.supplier_bill_id = bill.id
                  AND NOT EXISTS (SELECT 1 FROM app.gl_bill_payment_reversals AS reversal
                                  WHERE reversal.bill_payment_id = payment.id)), 0)
                ::bigint AS still_to_pay_cents,
            account.code AS account_code, account.name_en AS account_name,
            account.name_km AS account_name_km, entry.entry_number,
            coalesce((
                SELECT jsonb_agg(jsonb_build_object(
                    'id', payment.id, 'paid_on', payment.paid_on,
                    'amount_cents', payment.amount_cents, 'paid_from_code', paid_from.code,
                    'paid_from_name', paid_from.name_en, 'paid_from_name_km', paid_from.name_km,
                    'entry_number', paid_entry.entry_number,
                    'reversed', reversal.id IS NOT NULL,
                    'reversal_reason', reversal.reason,
                    'reversed_at', reversal.created_at,
                    'reversed_by_name', reverser.display_name,
                    'reversal_entry_number', reversal_entry.entry_number)
                    ORDER BY payment.paid_on, payment.created_at)
                FROM app.gl_bill_payments AS payment
                JOIN app.gl_accounts AS paid_from ON paid_from.id = payment.paid_from_account_id
                LEFT JOIN app.gl_journal_entries AS paid_entry
                    ON paid_entry.id = payment.entry_id
                LEFT JOIN app.gl_bill_payment_reversals AS reversal
                    ON reversal.bill_payment_id = payment.id
                LEFT JOIN app.user_accounts AS reverser ON reverser.actor_id = reversal.created_by
                LEFT JOIN app.gl_journal_entries AS reversal_entry
                    ON reversal_entry.id = reversal.entry_id
                WHERE payment.supplier_bill_id = bill.id), '[]'::jsonb) AS payments
        FROM app.gl_supplier_bills AS bill
        JOIN app.gl_suppliers AS supplier ON supplier.id = bill.supplier_id
        LEFT JOIN app.gl_expenses AS expense ON expense.id = bill.expense_id
        LEFT JOIN app.gl_accounts AS account ON account.id = expense.account_id
        LEFT JOIN app.gl_journal_entries AS entry ON entry.id = expense.entry_id
        WHERE bill.property_id = %(prop)s
        ORDER BY bill.due_date, bill.bill_number
        LIMIT 500
    """,
}


# The forms that hold a bill and the record their function makes (DL-281).
BILL_RECORDS = {"submit_request": "request", "record_bill": "expense", "record_expense": "expense"}


def _attach_bill(
    connection: psycopg.Connection[Any],
    property_id: UUID,
    actor_id: str,
    action: str,
    made: UUID,
    bill: dict[str, Any],
) -> None:
    """Joins the bill to the record made in the same transaction (`app.gl_attach_bill`)."""
    record = BILL_RECORDS[action]
    connection.execute(
        "SELECT app.gl_attach_bill(%s, %s, %s, %s, %s, %s, %s, %s, %s)",
        (
            property_id,
            UUID(actor_id),
            made if record == "request" else None,
            made if record == "expense" else None,
            [UUID(str(photo)) for photo in bill.get("photo_ids") or []],
            bill.get("no_bill_reason"),
            bill.get("bill_number") if record == "request" else None,
            bill.get("repeat_reason"),
            uuid4(),
        ),
    )


# The forms whose record may wait for the Owner, and the table of the waiting ones.
HOLD_TABLES = {"record_expense": "gl_expense_holds", "count_cash": "gl_cash_count_holds"}


def _held(connection: psycopg.Connection[Any], action: str, record_id: UUID) -> bool | None:
    """True when the form made a record that waits for the Owner (DL-373, DL-374); None for a form
    whose record never waits."""
    table = HOLD_TABLES.get(action)
    if table is None:
        return None
    row = connection.execute(
        f"SELECT EXISTS (SELECT 1 FROM app.{table} WHERE id = %s)", (record_id,)
    ).fetchone()
    return bool(row and row[0])


def _hold_bill(
    connection: psycopg.Connection[Any],
    property_id: UUID,
    actor_id: str,
    hold: UUID,
    bill: dict[str, Any],
) -> None:
    """Keeps the bill of a waiting expense; it joins the expense when approved (DL-373)."""
    connection.execute(
        "SELECT app.gl_hold_expense_bill(%s, %s, %s, %s, %s, %s, %s)",
        (
            property_id,
            UUID(actor_id),
            hold,
            [UUID(str(photo)) for photo in bill.get("photo_ids") or []],
            bill.get("no_bill_reason"),
            bill.get("repeat_reason"),
            uuid4(),
        ),
    )


def _digest(action: str, target_id: UUID | None, values: dict[str, Any]) -> str:
    """A SHA-256 of the whole save: the command, the record it acts on and every field sent, with
    the bill photos and reasons (DL-397)."""
    whole = {"command": action, "target": target_id, "values": values}
    return hashlib.sha256(json.dumps(whole, sort_keys=True, default=str).encode()).hexdigest()


def _json(value: Any) -> Any:
    if isinstance(value, datetime | date):
        return value.isoformat()
    if isinstance(value, UUID):
        return str(value)
    # A SQL sum of cents is numeric: send it as a whole number, never as a string.
    if isinstance(value, Decimal) and value == value.to_integral_value():
        return int(value)
    return value


class PostgresLedgerMoneyFlow:
    def __init__(self, database_url: str) -> None:
        self._database_url = database_url

    def _property(self, connection: psycopg.Connection[Any], property_id: UUID) -> None:
        if (
            connection.execute(
                "SELECT 1 FROM app.properties WHERE id = %s", (property_id,)
            ).fetchone()
            is None
        ):
            raise LedgerMoneyNotFound

    def write(
        self,
        action: str,
        property_id: UUID,
        actor_id: str,
        values: dict[str, Any],
        target_id: UUID | None = None,
        key: UUID | None = None,
    ) -> Saved:
        """One save in one transaction: the record, its bill, "waiting" and, with a key, the key
        and the answer. So the answer needs no read after the commit, and a refused save keeps
        no key (DL-397)."""
        step = ACTIONS[action]
        arguments = [values.get(name) for name in step.fields]
        digest = _digest(action, target_id, values)
        try:
            with psycopg.connect(self._database_url) as connection:
                self._property(connection, property_id)
                if key is not None:
                    # Waits for a first send of this key that still runs, at most 3 seconds.
                    first = connection.execute(
                        "SELECT app.gl_find_save_key(%s, %s, %s, %s)",
                        (property_id, UUID(actor_id), key, digest),
                    ).fetchone()
                    if first is not None and first[0] is not None:
                        return Saved(UUID(first[0]["id"]), first[0]["waiting"])
                if step.target is None:
                    leading: list[Any] = [property_id, UUID(actor_id)]
                else:
                    owner = connection.execute(
                        f"SELECT property_id FROM app.{step.target} WHERE id = %s",
                        (target_id,),
                    ).fetchone()
                    if owner is None or owner[0] != property_id:
                        raise LedgerMoneyNotFound
                    leading = [target_id, UUID(actor_id)]
                parameters = [*leading, *arguments, uuid4()]
                marks = ", ".join(["%s"] * len(parameters))
                row = connection.execute(
                    f"SELECT app.{step.function}({marks})", parameters
                ).fetchone()
                made = row[0] if row is not None and isinstance(row[0], UUID) else None
                waiting = None if made is None else _held(connection, action, made)
                bill = values.get("bill")
                if isinstance(bill, dict) and made is not None:
                    if waiting:
                        _hold_bill(connection, property_id, actor_id, made, bill)
                    else:
                        _attach_bill(connection, property_id, actor_id, action, made, bill)
                saved = Saved(target_id if action in TARGET_ANSWERS else made, waiting)
                if key is not None:
                    connection.execute(
                        "SELECT app.gl_keep_save_key(%s, %s, %s, %s, %s, %s, %s, %s)",
                        (
                            property_id,
                            UUID(actor_id),
                            key,
                            action,
                            digest,
                            KEYED[action],
                            saved.record_id,
                            saved.waiting,
                        ),
                    )
        except psycopg.Error as exc:
            raise _refusal(exc) from exc
        return saved

    def _select(self, query: str, parameters: dict[str, Any]) -> tuple[dict[str, Any], ...]:
        try:
            with psycopg.connect(self._database_url) as connection:
                self._property(connection, parameters["prop"])
                cursor = connection.execute(query, parameters)
                names = [column.name for column in cursor.description or ()]
                return tuple(
                    {name: _json(value) for name, value in zip(names, row, strict=True)}
                    for row in cursor.fetchall()
                )
        except psycopg.Error as exc:
            raise LedgerMoneyUnavailable from exc

    def expense_requests(
        self, property_id: UUID, *, requested_by: str | None
    ) -> tuple[dict[str, Any], ...]:
        return self._select(
            REQUESTS_QUERY,
            {"prop": property_id, "mine": None if requested_by is None else UUID(requested_by)},
        )

    def rows(self, view: str, property_id: UUID) -> tuple[dict[str, Any], ...]:
        return self._select(VIEWS[view], {"prop": property_id})


# The ledger functions raise their own plain sentences for the screen (SQLSTATE 42501, 22023 and
# 55000). Any other database refusal (a table check) answers a fixed sentence, never its text.
OWN_SENTENCES = frozenset({"42501", "22023", "55000"})


# The bill refusals the forms answer: a photo or "No bill" is needed, a photo is not the
# sender's, or the bill looks like one already recorded (the form shows the repeats again).
BILL_HINTS = {
    "BILL_NEEDED": "BILL_NEEDED",
    "PHOTO_NOT_FOUND": "BILL_PHOTO_NOT_FOUND",
    "REPEATED_BILL": "BILL_REPEATED",
    # DL-373: the Owner's own expense above the Expense limit needs a note.
    "OWNER_NOTE_NEEDED": "EXPENSE_OWNER_NOTE_NEEDED",
    # DL-411: the dollars of a Fund transfer are far from the riel rate of its day.
    "TRANSFER_RATE_FAR": "TRANSFER_RATE_FAR",
}


def _refusal(exc: psycopg.Error) -> Exception:
    state = exc.sqlstate or ""
    message = (exc.diag.message_primary or "Refused") if state in OWN_SENTENCES else ""
    hint = exc.diag.message_hint or ""
    if state == "22023" and hint in BILL_HINTS:
        return LedgerMoneyInvalid(message, BILL_HINTS[hint])
    if state == "42501":
        return LedgerMoneyRefused(message)
    if state == "P5305":
        return LedgerMoneyKeyReused()
    if state in ("55000", "23505"):
        return LedgerMoneyConflict(message or "This record is already there")
    if state in ("22023", "23514", "22P02", "23502", "23503"):
        return LedgerMoneyInvalid(message or "These values are refused")
    if state == "P0002":
        # A V1 record the change names is not there (a Final Settlement correction).
        return LedgerMoneyNotFound()
    return LedgerMoneyUnavailable()


def _require(
    request: Request, resolver: ActorResolver, capability: str, property_id: UUID
) -> AuthenticatedActor:
    actor = resolver(request)
    if actor is None:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED)
    if not _holds(actor, capability, property_id):
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN)
    return actor


def _holds(actor: AuthenticatedActor, capability: str, property_id: UUID) -> bool:
    return is_authorized(
        actor, AuthorizationRequirement(capability=capability, property_id=str(property_id))
    )


def _http(exc: Exception) -> Exception:
    if isinstance(exc, LedgerMoneyNotFound):
        return HTTPException(status_code=status.HTTP_404_NOT_FOUND)
    if isinstance(exc, LedgerMoneyKeyReused):
        return RefusedRequest(IDEMPOTENCY_KEY_REUSED)
    for kind, status_code, code in (
        (LedgerMoneyRefused, status.HTTP_403_FORBIDDEN, "LEDGER_MONEY_REFUSED"),
        (LedgerMoneyInvalid, status.HTTP_422_UNPROCESSABLE_CONTENT, "LEDGER_MONEY_INVALID"),
        (LedgerMoneyConflict, status.HTTP_409_CONFLICT, "LEDGER_MONEY_CONFLICT"),
    ):
        if isinstance(exc, kind):
            if isinstance(exc, LedgerMoneyInvalid):
                code = exc.code
            return RefusedRequest(Refusal(status_code, code, str(exc) or "Refused"))
    return HTTPException(status_code=status.HTTP_503_SERVICE_UNAVAILABLE)


# These answer with the record they act on; the others with the record they make.
TARGET_ANSWERS = frozenset(
    {
        "decide_request",
        "give_advance",
        "void_request",
        "void_expense",
        "reverse_bill_payment",
        "decide_expense_hold",
        "decide_cash_count_hold",
    }
)
FLOW_ERRORS = (
    LedgerMoneyNotFound,
    LedgerMoneyRefused,
    LedgerMoneyInvalid,
    LedgerMoneyConflict,
    LedgerMoneyUnavailable,
)


def create_ledger_money_router(
    resolver: ActorResolver, flow: LedgerMoneyFlow, settings: Settings
) -> APIRouter:
    router = APIRouter(prefix="/api/v1/properties/{property_id}", tags=["ledger"])

    def run(
        request: Request,
        property_id: UUID,
        capability: str,
        action: str,
        body: BaseModel,
        target_id: UUID | None = None,
        key: UUID | None = None,
    ) -> dict[str, object]:
        # The right is checked before any answer, also before the first answer of a repeat.
        actor = _require(request, resolver, capability, property_id)
        require_browser_mutation(request, settings)
        try:
            saved = flow.write(
                action, property_id, actor.actor_id, body.model_dump(), target_id, key
            )
        except FLOW_ERRORS as exc:
            raise _http(exc) from exc
        data: dict[str, object] = {"id": str(saved.record_id)}
        if saved.waiting is not None:
            # DL-373, DL-374: true when the record waits for the Owner (nothing posted yet).
            data["waiting"] = saved.waiting
        return {"data": data, "meta": {"request_id": request.state.request_id}}

    def listing(request: Request, rows: tuple[dict[str, Any], ...]) -> dict[str, object]:
        return {
            "data": list(rows),
            "meta": {"request_id": request.state.request_id, "count": len(rows)},
        }

    @router.get("/expense-requests")
    def list_expense_requests(
        property_id: UUID, request: Request, response: Response
    ) -> dict[str, object]:
        actor = _require(request, resolver, EXPENSES_REQUEST, property_id)
        response.headers["Cache-Control"] = "private, no-store"
        sees_all = _holds(actor, EXPENSES_APPROVE, property_id) or _holds(
            actor, EXPENSES_RECORD, property_id
        )
        try:
            rows = flow.expense_requests(
                property_id, requested_by=None if sees_all else actor.actor_id
            )
        except FLOW_ERRORS as exc:
            raise _http(exc) from exc
        return listing(request, rows)

    def read_view(view: str, capability: str) -> None:
        def handler(property_id: UUID, request: Request, response: Response) -> dict[str, object]:
            _require(request, resolver, capability, property_id)
            response.headers["Cache-Control"] = "private, no-store"
            try:
                rows = flow.rows(view, property_id)
            except FLOW_ERRORS as exc:
                raise _http(exc) from exc
            return listing(request, rows)

        handler.__name__ = f"list_ledger_{view.replace('-', '_')}"
        router.add_api_route(f"/ledger/{view}", handler, methods=["GET"])

    read_view("suppliers", EXPENSES_REQUEST)
    read_view("expenses", LEDGER_READ)
    read_view("supplier-bills", LEDGER_READ)
    read_view("expense-holds", LEDGER_READ)
    read_view("cash-count-holds", LEDGER_READ)

    @router.post("/ledger/suppliers", status_code=status.HTTP_201_CREATED)
    def add_supplier(
        property_id: UUID, body: SupplierBody, request: Request, key: Key = None
    ) -> dict[str, object]:
        return run(request, property_id, EXPENSES_REQUEST, "add_supplier", body, key=key)

    @router.post("/expense-requests", status_code=status.HTTP_201_CREATED)
    def submit_expense_request(
        property_id: UUID, body: ExpenseRequestBody, request: Request, key: Key = None
    ) -> dict[str, object]:
        return run(request, property_id, EXPENSES_REQUEST, "submit_request", body, key=key)

    @router.post("/expense-requests/{request_id}/decision")
    def decide_expense_request(
        property_id: UUID, request_id: UUID, body: DecisionBody, request: Request, key: Key = None
    ) -> dict[str, object]:
        return run(request, property_id, EXPENSES_APPROVE, "decide_request", body, request_id, key)

    @router.post("/expense-requests/{request_id}/advance", status_code=status.HTTP_201_CREATED)
    def give_advance(
        property_id: UUID, request_id: UUID, body: PaidFromBody, request: Request, key: Key = None
    ) -> dict[str, object]:
        return run(request, property_id, EXPENSES_RECORD, "give_advance", body, request_id, key)

    @router.post("/expense-requests/{request_id}/bill", status_code=status.HTTP_201_CREATED)
    def record_request_bill(
        property_id: UUID, request_id: UUID, body: BillBody, request: Request, key: Key = None
    ) -> dict[str, object]:
        return run(request, property_id, EXPENSES_RECORD, "record_bill", body, request_id, key)

    @router.post("/expense-requests/{request_id}/pay-back", status_code=status.HTTP_201_CREATED)
    def pay_back_staff(
        property_id: UUID, request_id: UUID, body: PaidFromBody, request: Request, key: Key = None
    ) -> dict[str, object]:
        return run(request, property_id, EXPENSES_RECORD, "pay_back_staff", body, request_id, key)

    @router.post("/expense-requests/{request_id}/void")
    def void_expense_request(
        property_id: UUID, request_id: UUID, body: ReasonBody, request: Request, key: Key = None
    ) -> dict[str, object]:
        # The sender takes back a waiting request; the database asks an approver otherwise.
        return run(request, property_id, EXPENSES_REQUEST, "void_request", body, request_id, key)

    @router.post("/ledger/expenses", status_code=status.HTTP_201_CREATED)
    def record_expense(
        property_id: UUID, body: ExpenseBody, request: Request, key: Key = None
    ) -> dict[str, object]:
        return run(request, property_id, EXPENSES_RECORD, "record_expense", body, key=key)

    @router.post("/ledger/expense-holds/{hold_id}/decision")
    def decide_expense_hold(
        property_id: UUID, hold_id: UUID, body: DecisionBody, request: Request, key: Key = None
    ) -> dict[str, object]:
        # DL-373: only the Owner (above the Expense limit) approves or refuses.
        return run(
            request,
            property_id,
            "expenses.approve_over_limit",
            "decide_expense_hold",
            body,
            hold_id,
            key,
        )

    @router.post("/ledger/cash-count-holds/{hold_id}/decision")
    def decide_cash_count_hold(
        property_id: UUID, hold_id: UUID, body: DecisionBody, request: Request
    ) -> dict[str, object]:
        # DL-374: only the Owner (who closes the month) approves or refuses.
        return run(request, property_id, "ledger.close", "decide_cash_count_hold", body, hold_id)

    @router.post("/ledger/expenses/{expense_id}/void")
    def void_expense(
        property_id: UUID, expense_id: UUID, body: ReasonBody, request: Request, key: Key = None
    ) -> dict[str, object]:
        return run(request, property_id, EXPENSES_RECORD, "void_expense", body, expense_id, key)

    @router.post("/ledger/supplier-bills/{bill_id}/payments", status_code=status.HTTP_201_CREATED)
    def pay_supplier_bill(
        property_id: UUID, bill_id: UUID, body: BillPaymentBody, request: Request, key: Key = None
    ) -> dict[str, object]:
        return run(request, property_id, "supplier_bills.pay", "pay_bill", body, bill_id, key)

    @router.post("/ledger/bill-payments/{payment_id}/reversal")
    def reverse_bill_payment(
        property_id: UUID, payment_id: UUID, body: ReasonBody, request: Request, key: Key = None
    ) -> dict[str, object]:
        return run(
            request,
            property_id,
            "supplier_bills.pay",
            "reverse_bill_payment",
            body,
            payment_id,
            key,
        )

    @router.post("/ledger/money-moves", status_code=status.HTTP_201_CREATED)
    def move_money(
        property_id: UUID, body: MoneyMoveBody, request: Request, key: Key = None
    ) -> dict[str, object]:
        return run(request, property_id, "ledger.money_move", "move_money", body, key=key)

    @router.post("/ledger/owner-money", status_code=status.HTTP_201_CREATED)
    def record_owner_money(
        property_id: UUID, body: OwnerMoneyBody, request: Request, key: Key = None
    ) -> dict[str, object]:
        return run(request, property_id, "ledger.owner_money", "owner_money", body, key=key)

    @router.post("/ledger/petty-cash-top-ups", status_code=status.HTTP_201_CREATED)
    def top_up_petty_cash(
        property_id: UUID, body: PettyCashBody, request: Request, key: Key = None
    ) -> dict[str, object]:
        return run(request, property_id, "ledger.petty_cash", "top_up_petty_cash", body, key=key)

    @router.post("/ledger/refund-riel", status_code=status.HTTP_201_CREATED)
    def record_refund_riel(
        property_id: UUID, body: RefundRielBody, request: Request
    ) -> dict[str, object]:
        return run(request, property_id, "ledger.money_move", "refund_riel", body)

    @router.post("/ledger/cash-counts", status_code=status.HTTP_201_CREATED)
    def count_cash(property_id: UUID, body: CashCountBody, request: Request) -> dict[str, object]:
        return run(request, property_id, "ledger.cash_count", "count_cash", body)

    return router
