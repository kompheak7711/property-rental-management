"""Accountant AI step 5 (DL-283): the office job writes the note of a month just closed. The app
works out every number and gives the AI only those; the AI writes the words; the app checks every
number in the words. One wrong number, or more than 200 words, and the note is stopped."""

from __future__ import annotations

import json
from datetime import UTC, datetime
from decimal import Decimal
from functools import partial
from typing import Any

import anthropic
import httpx
import psycopg

from property_rental import accountant_ai_month_note as month_note
from property_rental.accountant_ai_read import Spent
from property_rental.ai_manager_answer import FALLBACK_BETA, MODEL
from property_rental.telegram_pull_job import run_month_note
from test_ai_manager_answer import FakeClient, _response, _text

NOW = datetime(2026, 11, 3, 9, 12, tzinfo=UTC)
FACTS: dict[str, Any] = {
    "month": "2026-10-01",
    "last_month": "2026-09-01",
    "month_end": "2026-10-31",
    "written_on": "2026-11-03",
    "income_cents": 1_486_000,
    "costs_cents": 844_000,
    "last_income_cents": 1_400_000,
    "last_costs_cents": 809_000,
    "biggest_income": {"account": "Rent", "cents": 1_290_000},
    "budget": {"income_cents": 1_450_000, "costs_cents": 840_000},
    "cost_changes": [
        {"account": "Electricity", "cents": 124_000, "last_cents": 93_000, "change_cents": 31_000},
        {"account": "Cleaning supplies", "cents": 450, "last_cents": 9_450, "change_cents": -9_000},
    ],
    "money_accounts": [
        {"account": "Cash on hand", "cents": 115_000},
        {"account": "ABA bank", "cents": 1_873_000},
    ],
    "customers_owe_cents": 234_000,
    "old_invoices": {"count": 3, "cents": 120_750},
    "over_budget": [
        {"account": "Repairs", "budget_cents": 20_000, "cents": 38_000, "over_cents": 18_000}
    ],
}
GOOD: dict[str, Any] = {
    "profit": (
        "October 2026 profit was $6,420, up $510 (9%) from September 2026 and $320 above the "
        "budget. Income was $14,860 and costs were $8,440."
    ),
    "cost_changes": [
        "Electricity up $310 ($1,240 against $930).",
        " - Cleaning supplies down $90.",
    ],
    "money": (
        "At month end, cash and bank were $19,880. Customers owed $2,340; 3 Invoices are unpaid "
        "61 days or more, $1,208, as of 3 November 2026."
    ),
    "watch": ["The 3 old Invoices.", "Repairs, $180 over its budget.", "", "x", "y"],
}
ASKING = {"id": "note-1", "month": "2026-10-01", "try_no": 1, "status": "ASKING", "why": None}


class FakeStore:
    def __init__(self, note: dict[str, Any] | None) -> None:
        self.note = note
        self.starts: list[datetime] = []
        self.finished: list[
            tuple[str, str, str | None, str | None, int | None, str | None, Spent]
        ] = []

    def start(self, at: datetime) -> dict[str, Any] | None:
        self.starts.append(at)
        found, self.note = self.note, None
        return found

    def finish(
        self,
        note: str,
        status: str,
        why: str | None,
        words: str | None,
        checked: int | None,
        wrong: str | None,
        spent: Spent,
    ) -> dict[str, Any]:
        self.finished.append((note, status, why, words, checked, wrong, spent))
        return {"id": note, "status": status, "why": why}


def asking(facts: dict[str, Any] | None = None) -> dict[str, Any]:
    return {**ASKING, "facts": facts or FACTS}


def answer(note: object, stop: str = "end_turn") -> Any:
    return _response(stop, [_text(json.dumps(note))])


def test_the_ai_gets_only_the_month_numbers_written_as_it_must_use_them() -> None:
    assert month_note.facts_for_ai(FACTS) == {
        "month": "October 2026",
        "month_end": "31 October 2026",
        "month_before": "September 2026",
        "income": "$14,860",
        "costs": "$8,440",
        "profit": "$6,420",
        "income_month_before": "$14,000",
        "costs_month_before": "$8,090",
        "profit_month_before": "$5,910",
        "profit_change_from_month_before": "up $510 (9%)",
        "biggest_income": {"account": "Rent", "amount": "$12,900"},
        "budget": {
            "income": "$14,500",
            "costs": "$8,400",
            "profit": "$6,100",
            "profit_against_budget": "$320 above the budget",
        },
        "cost_changes": [
            {
                "account": "Electricity",
                "this_month": "$1,240",
                "month_before": "$930",
                "change": "up $310 (33%)",
            },
            {
                "account": "Cleaning supplies",
                "this_month": "$4.50",
                "month_before": "$95",
                "change": "down $90 (95%)",
            },
        ],
        "cash_and_bank_at_month_end": [
            {"account": "Cash on hand", "amount": "$1,150"},
            {"account": "ABA bank", "amount": "$18,730"},
        ],
        "cash_and_bank_total": "$19,880",
        "customers_owed_at_month_end": "$2,340",
        "invoices_unpaid_61_days_or_more": {
            "count": 3,
            "amount": "$1,208",
            "days": "61 days or more",
            "as_of": "3 November 2026",
        },
        "accounts_over_budget_this_month": [
            {"account": "Repairs", "budget": "$200", "actual": "$380", "over": "$180"}
        ],
    }
    # A loss, no approved budget and no old Invoices are said in words.
    lean = {
        **FACTS,
        "income_cents": 100_000,
        "costs_cents": 135_000,
        "last_income_cents": 0,
        "last_costs_cents": 0,
        "budget": None,
        "biggest_income": None,
        "cost_changes": [],
        "old_invoices": {"count": 0, "cents": 0},
        "over_budget": [],
    }
    shown = month_note.facts_for_ai(lean)
    assert shown["profit"] == "a loss of $350"
    assert shown["profit_change_from_month_before"] == "down $350"
    assert shown["budget"] == "no approved budget for this month"
    assert shown["invoices_unpaid_61_days_or_more"] == "none"
    assert "biggest_income" not in shown
    assert month_note.money(5) == "$0.05" and month_note.money(-123_456) == "-$1,235"


def test_the_number_check_reads_dollars_percents_and_plain_numbers() -> None:
    found = month_note.numbers_in("Profit $6,420.00, up 9 %; 3 Invoices, $1,207, (-$5).")
    assert found == [
        ("$6,420.00", ("$", Decimal("642000.00"))),
        ("9 %", ("%", Decimal("9"))),
        ("3", ("n", Decimal("3"))),
        ("$1,207", ("$", Decimal("120700"))),
        ("-$5", ("$", Decimal("500"))),
    ]
    allowed = month_note.allowed_numbers(month_note.facts_for_ai(FACTS))
    assert ("$", Decimal("642000")) in allowed and ("%", Decimal("9")) in allowed
    assert ("n", Decimal("61")) in allowed and ("n", Decimal("2026")) in allowed
    assert month_note.check_numbers(["Profit was $6,420.00 (9%)."], allowed) == (2, None)
    assert month_note.check_numbers(["Up $510, about 8.6%."], allowed) == (2, "8.6%")
    assert month_note.check_numbers(["US$6,420"], allowed) == (1, "6,420")
    assert month_note.check_numbers(["No numbers here."], allowed) == (0, None)


def test_a_note_with_only_the_given_numbers_is_shown() -> None:
    store = FakeStore(asking())
    client = FakeClient([answer(GOOD)])
    result = month_note.write_month_note(store=store, client=lambda: client, now=NOW)
    assert result is not None
    assert (result.status, result.why, result.month, result.numbers) == (
        "SHOWN",
        None,
        "2026-10",
        21,
    )
    assert store.starts == [NOW]
    request = client.requests[0]
    assert request["model"] == MODEL and request["betas"] == [FALLBACK_BETA]
    assert request["fallbacks"] == "default"
    assert request["output_config"] == {
        "effort": "low",
        "format": {"type": "json_schema", "schema": month_note.SCHEMA},
    }
    words = request["messages"][0]["content"]
    assert words.startswith("Write the month note for October 2026.\n<month>")
    sent = json.loads(words.split("<month>")[1].split("</month>")[0])
    assert sent == month_note.facts_for_ai(FACTS)
    assert "cents" not in json.dumps(sent)
    note, status, why, text, checked, wrong, spent = store.finished[0]
    assert (note, status, why, checked, wrong) == ("note-1", "SHOWN", None, 21, None)
    assert text == (
        "October 2026 profit was $6,420, up $510 (9%) from September 2026 and $320 above the "
        "budget. Income was $14,860 and costs were $8,440.\n\n"
        "Biggest cost changes from September:\n"
        "- Electricity up $310 ($1,240 against $930).\n"
        "- Cleaning supplies down $90.\n\n"
        "At month end, cash and bank were $19,880. Customers owed $2,340; 3 Invoices are unpaid "
        "61 days or more, $1,208, as of 3 November 2026.\n\n"
        "To watch:\n- The 3 old Invoices.\n- Repairs, $180 over its budget.\n- x"
    )
    assert spent.cost > 0 and spent.model == MODEL
    assert month_note.telegram_message({"month": "2026-10-01", "words": text, "numbers_checked": 1})
    assert month_note.telegram_message(
        {"month": "2026-10-01", "words": "No numbers.", "numbers_checked": 1}
    ).endswith(
        "The 1 number matches the reports. Also in the app: Administration > Ledger > "
        "Financial statements, Profit and loss, October 2026."
    )


def test_one_wrong_number_or_too_many_words_stops_the_note() -> None:
    wrong = {**GOOD, "money": GOOD["money"].replace("$19,880", "$19,800")}
    store = FakeStore(asking())
    result = month_note.write_month_note(
        store=store, client=lambda: FakeClient([answer(wrong)]), now=NOW
    )
    assert result is not None and (result.status, result.why) == ("STOPPED", "NUMBER")
    _note, status, why, text, checked, number, spent = store.finished[0]
    assert (status, why, checked, number) == ("STOPPED", "NUMBER", 13, "$19,800")
    assert text is not None and "$19,800" in text and spent.cost > 0
    long = {**GOOD, "profit": "Fine. " * 190 + GOOD["profit"]}
    store = FakeStore(asking())
    month_note.write_month_note(store=store, client=lambda: FakeClient([answer(long)]), now=NOW)
    assert store.finished[0][1:3] == ("STOPPED", "TOO_LONG")
    assert store.finished[0][4] == 21 and store.finished[0][5] is None


def test_no_month_waiting_needs_no_client_and_failures_save_no_words() -> None:
    made: list[int] = []
    assert (
        month_note.write_month_note(store=FakeStore(None), client=lambda: made.append(1), now=NOW)
        is None
    )
    off = {**ASKING, "status": "NO_AI", "why": "OFF", "facts": None}
    result = month_note.write_month_note(
        store=FakeStore(off), client=lambda: made.append(1), now=NOW
    )
    assert result is not None and (result.status, result.why) == ("NO_AI", "OFF")
    assert made == []
    lines: list[str] = []
    no_key = FakeStore(asking())
    month_note.write_month_note(store=no_key, client=lambda: None, now=NOW, log=lines.append)
    assert no_key.finished[0][1:6] == ("FAILED", "NO_KEY", None, None, None)
    assert "accountant_ai_month_note:no_api_key" in lines
    for response, why in (
        (_response("refusal", []), "REFUSED"),
        (answer(GOOD, stop="max_tokens"), "NO_ANSWER"),
        (_response("end_turn", [_text("not json")]), "NO_ANSWER"),
        (answer({**GOOD, "profit": "  "}), "NO_ANSWER"),
    ):
        store = FakeStore(asking())
        month_note.write_month_note(store=store, client=partial(FakeClient, [response]), now=NOW)
        assert store.finished[0][1:4] == ("FAILED", why, None)
        assert store.finished[0][6].cost > 0
    broken = FakeStore(asking())
    error = anthropic.APIConnectionError(request=httpx.Request("POST", "https://api.test"))
    month_note.write_month_note(
        store=broken, client=lambda: FakeClient([error]), now=NOW, log=lines.append
    )
    assert broken.finished[0][1:3] == ("FAILED", "API_ERROR")
    assert broken.finished[0][6].cost == 0
    assert "accountant_ai_month_note:failed:APIConnectionError" in lines


def test_the_office_job_logs_the_month_note() -> None:
    class DownStore(FakeStore):
        def start(self, at: datetime) -> dict[str, Any] | None:
            raise psycopg.OperationalError("down")

    lines: list[str] = []
    assert run_month_note(DownStore(None), lambda: None, lambda: NOW, lines.append) is None
    assert lines == ["accountant_ai_month_note:failed:database"]
    lines = []
    assert run_month_note(FakeStore(None), lambda: None, lambda: NOW, lines.append) is None
    assert lines == []
    result = run_month_note(
        FakeStore(asking()), lambda: FakeClient([answer(GOOD)]), lambda: NOW, lines.append
    )
    assert result is not None and result.status == "SHOWN"
    assert lines == ["accountant_ai_month_note:shown:month=2026-10,numbers=21"]
    lines = []
    off = {**ASKING, "status": "NO_AI", "why": "LIMIT", "facts": None}
    run_month_note(FakeStore(off), lambda: None, lambda: NOW, lines.append)
    assert lines == ["accountant_ai_month_note:no_ai:month=2026-10,numbers=0,why=LIMIT"]
