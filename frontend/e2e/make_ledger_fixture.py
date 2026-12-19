"""Makes e2e/fixtures/ledger.har.json: made-up server answers for every Ledger page.

The screen check (e2e/screens.spec.ts) replays this file, so the Ledger pages show a full,
busy month without a database: September 2027, open, with January to August closed, as if the
Ledger had run since 1 January 2027 (Ledger design, phase 6, DL-341). The numbers match the
owner's mock-up (04/12/2026). Every name and number here is made up.

The sign-in answers come from e2e/fixtures/administration.har.json. The reports are built by
the server's own report builders (backend property_rental.ledger_reports), so their shape is
the one the app really gets.

Run from the backend folder, then commit the new file:
    cd backend && uv run python ../frontend/e2e/make_ledger_fixture.py
"""

from __future__ import annotations

import importlib.util
import json
import uuid
from collections.abc import Iterable
from datetime import date
from pathlib import Path
from typing import Any

from property_rental import ledger_overview
from property_rental import ledger_reports as reports

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent.parent
PROPERTY = "aca23090-bbd6-4e7d-a2cb-ea4f3b55130d"
ORIGIN = "https://127.0.0.1:5173"
API = f"/api/v1/properties/{PROPERTY}"
TODAY = date(2027, 9, 24)
STAMP = "2027-09-24T02:10:00.000Z"
OWNER = "Owner"
MANAGER = "Chan Dara"
CARETAKER = "Sok Vanna"
DESK = "Lim Sreypov"
CLEANER = "Keo Rithy"
KHR_PER_USD = 4050
# Sign-in and menu answers the app asks for on every page (from the administration fixture).
BOOT = (
    "/api/v1/auth/session",
    "/api/v1/auth/recovery-codes",
    "/api/v1/identity/me/access",
    "/api/v1/financial-workspaces",
    "/api/v1/lease-enforcement-workspaces",
    f"{API}/billing-capabilities",
    f"{API}/expense-requests/form",
)


def made_id(name: str) -> str:
    """A fixed id for a made-up record, so the file is the same each run."""
    return str(uuid.uuid5(uuid.NAMESPACE_URL, f"chetana-ledger-fixture/{name}"))


def chart() -> list[tuple[str, str, str, str, dict[str, object]]]:
    """The starter chart (migration 262), with 1021 (migration 320) and 4110 (migration 444)."""
    path = ROOT / "backend/migrations/versions/20270412_262_gl_starter_chart.py"
    spec = importlib.util.spec_from_file_location("starter_chart", path)
    assert spec is not None and spec.loader is not None
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    rows = list(module.CHART)
    rows.append(("1021", "ABA Bank · KHR account", "ធនាគារ ABA · រៀល", "ASSET", {"cash": "BANK_KHR"}))
    rows.append(("4110", "Parking", "ចំណត", "INCOME", {}))
    return sorted(rows, key=lambda row: row[0])


CHART = chart()
NAMES = {code: name for code, name, _km, _type, _flags in CHART}
KM = {code: km for code, _name, km, _type, _flags in CHART}
TYPES = {code: kind for code, _name, _km, kind, _flags in CHART}
FLAGS = {code: flags for code, _name, _km, _type, flags in CHART}

# Profit and loss, in cents: (this month = 1 to 24 September, last month = August,
# January to August). Income and costs both as positive balances.
PNL: dict[str, tuple[int, int, int]] = {
    "4010": (1_710_000, 1_980_000, 15_420_000),
    "4020": (118_000, 132_000, 1_024_000),
    "4030": (228_000, 241_000, 1_912_000),
    "4040": (59_000, 64_000, 498_000),
    "4050": (6_500, 8_500, 42_500),
    "4080": (27_000, 31_000, 226_000),
    "4100": (-500, -1_240, -2_472),
    "5010": (16_500, 19_000, 141_000),
    "6010": (205_000, 218_000, 1_734_000),
    "6020": (52_000, 56_000, 438_000),
    "6030": (540_000, 540_000, 4_320_000),
    "6040": (14_100, 14_100, 112_800),
    "6050": (4_400, 124_000, 1_145_000),
    "6060": (0, 31_000, 236_000),
    "6070": (9_500, 9_500, 76_000),
    "6140": (0, 42_000, 336_000),
}
# Everything else on 24 September 2027, as a debit (+) or credit (-) balance.
BALANCES: dict[str, int] = {
    "1010": 124_000,
    "1011": 60_494,
    "1020": 1_865_240,
    "1021": 200_494,
    "1030": 18_500,
    "1100": 582_000,
    "1110": 13_500,
    "1200": 120_000,
    "1400": 15_000,
    "1520": 1_240_000,
    "1530": 280_000,
    "1590": -336_000,
    "2010": -177_000,
    "2100": -1_960_000,
    "2110": -30_000,
    "2200": -24_000,
    "2310": -4_500,
    "3000": -500_000,
    "3100": 10_400_000,
}
for code, (month, _last, before) in PNL.items():
    year = month + before
    BALANCES[code] = -year if TYPES[code] == "INCOME" else year
assert sum(BALANCES.values()) == 0, sum(BALANCES.values())
CASH_CODES = ("1010", "1011", "1020", "1021", "1030")


def envelope(data: Any, **meta: Any) -> str:
    return json.dumps(
        {"data": data, "meta": {"request_id": made_id("request"), **meta}},
        ensure_ascii=False,
        separators=(",", ":"),
    )


def entry(path: str, body: str, method: str = "GET") -> dict[str, Any]:
    return {
        "startedDateTime": STAMP,
        "request": {"method": method, "url": f"{ORIGIN}{path}"},
        "response": {
            "status": 200,
            "headers": [{"name": "content-type", "value": "application/json"}],
            "content": {
                "size": len(body.encode()),
                "mimeType": "application/json",
                "compression": 0,
                "text": body,
            },
        },
    }


def boot_entries() -> list[dict[str, Any]]:
    """The sign-in answers, with the Books check right added (the Owner has it)."""
    source = json.loads((HERE / "fixtures/administration.har.json").read_text())
    found: dict[str, dict[str, Any]] = {}
    for item in source["log"]["entries"]:
        url = item["request"]["url"].removeprefix(ORIGIN)
        path = url.split("?")[0]
        if path in BOOT and path not in found and item["request"]["method"] == "GET":
            found[path] = item
    out = []
    for path in BOOT:
        item = json.loads(json.dumps(found[path]))
        content = item["response"]["content"]
        body = json.loads(content["text"])
        if path.endswith("/identity/me/access"):
            names = {row["capability"] for row in body["data"]["capabilities"]}
            for name in ("accountant_ai.books_check", "accountant_ai.manage"):
                if name not in names:
                    body["data"]["capabilities"].append(
                        {"capability": name, "property_ids": [PROPERTY]}
                    )
            body["data"]["capabilities"].sort(key=lambda row: row["capability"])
        if path.endswith("/expense-requests/form"):
            body["data"] |= spending_form()
        content["text"] = json.dumps(body, ensure_ascii=False, separators=(",", ":"))
        content["size"] = len(content["text"].encode())
        item["startedDateTime"] = STAMP
        out.append(item)
    return out


def account_row(code: str) -> dict[str, Any]:
    return {
        "code": code,
        "name_en": NAMES[code],
        "name_km": KM[code],
        "account_type": TYPES[code],
    }


SUPPLIERS = (
    "Bright Clean Supplies",
    "Sokha Hardware",
    "Mekong Water Pumps",
    "Phnom Penh Print House",
    "Angkor Lift Service",
    "EDC",
    "Phnom Penh Water Supply",
)


def spending_form() -> dict[str, Any]:
    spend = [code for code in NAMES if code[0] in "56" or code in ("1520", "1530", "1200")]
    return {
        "today": TODAY.isoformat(),
        "expense_limit_cents": 10_000,
        "asset_limit_cents": 50_000,
        "report_days": 3,
        "bill_days": 30,
        "rate": {"id": made_id("rate"), "khr_per_usd": KHR_PER_USD},
        "accounts": [account_row(code) for code in spend],
        "money_accounts": [account_row(code) for code in CASH_CODES],
        "suppliers": [{"id": made_id(name), "name": name} for name in SUPPLIERS],
    }


def expense_requests() -> list[dict[str, Any]]:
    def one(
        number: str,
        *,
        status: str,
        by: str,
        code: str,
        what: str,
        why: str,
        cents: int,
        made: str,
        kind: str = "REQUEST",
        paid_how: str = "CASH",
        **more: Any,
    ) -> dict[str, Any]:
        row = {
            "id": made_id(number),
            "request_number": number,
            "kind": kind,
            "status": status,
            "requested_by": made_id(by),
            "requested_by_name": by,
            "account_code": code,
            "account_name": NAMES[code],
            "account_name_km": KM[code],
            "description": what,
            "reason": why,
            "amount_cents": cents,
            "original_currency": "USD",
            "original_amount_minor": None,
            "paid_how": paid_how,
            "paid_from_code": "1030" if paid_how in ("CASH", "ADVANCE") else None,
            "paid_from_name": NAMES["1030"] if paid_how in ("CASH", "ADVANCE") else None,
            "paid_from_name_km": KM["1030"] if paid_how in ("CASH", "ADVANCE") else None,
            "supplier_name": None,
            "unit_number": None,
            "spent_on": None,
            "decided_at": None,
            "decision_note": None,
            "own_spending_note": None,
            "void_reason": None,
            "created_at": f"{made}T02:30:00Z",
            "is_late": False,
            "advance_late": False,
            "owed_to_staff_cents": 0,
        }
        row.update(more)
        return row

    return [
        one(
            "ER270033",
            status="WAITING",
            by=CLEANER,
            code="6060",
            what="Cleaning cloths",
            why="The old cloths are worn out",
            cents=9_500,
            made="2027-09-24",
        ),
        one(
            "ER270031",
            status="WAITING",
            by=CARETAKER,
            code="6050",
            what="Lift door repair",
            why="The lift door does not close fully",
            cents=24_000,
            made="2027-09-23",
            paid_how="PAY_LATER",
            supplier_name="Angkor Lift Service",
        ),
        one(
            "ER270030",
            status="APPROVED",
            by=DESK,
            code="6130",
            what="Paper and ink for the front desk",
            why="Receipts printer is out of ink",
            cents=3_800,
            made="2027-09-22",
            decided_at="2027-09-22T04:00:00Z",
        ),
        one(
            "ER270028",
            status="PAID_OUT",
            by=CARETAKER,
            code="6050",
            what="Water pump part",
            why="The pump on the roof makes noise",
            cents=6_500,
            made="2027-09-18",
            paid_how="ADVANCE",
            unit_number=None,
            decided_at="2027-09-18T03:00:00Z",
            is_late=True,
            advance_late=True,
        ),
        one(
            "ER270029",
            status="DONE",
            by=CLEANER,
            code="6050",
            what="Light bulbs, 3rd floor",
            why="Six bulbs are broken in the hall",
            cents=1_250,
            made="2027-09-17",
            spent_on="2027-09-17",
            decided_at="2027-09-17T03:00:00Z",
        ),
        one(
            "ER270027",
            status="REFUSED",
            by=DESK,
            code="1530",
            what="New office chair",
            why="The chair at the front desk is broken",
            cents=18_000,
            made="2027-09-12",
            decided_at="2027-09-13T02:00:00Z",
            decision_note="Not this month; fix the old chair first",
        ),
        one(
            "ER270026",
            status="DONE",
            by=CARETAKER,
            code="6050",
            what="Burst water pipe",
            why="Water leaked into the room below",
            cents=8_500,
            made="2027-09-08",
            kind="URGENT_REPORT",
            paid_how="OWN_MONEY",
            unit_number="U305",
            spent_on="2027-09-08",
            decided_at="2027-09-08T09:00:00Z",
        ),
    ]


def expense_rows() -> list[dict[str, Any]]:
    def one(
        number: str,
        day: str,
        code: str,
        what: str,
        cents: int,
        paid_from: str | None,
        entry_number: str,
        **more: Any,
    ) -> dict[str, Any]:
        row = {
            "id": made_id(number),
            "expense_number": number,
            "expense_date": day,
            "status": "POSTED",
            "account_code": code,
            "account_name": NAMES[code],
            "account_name_km": KM[code],
            "description": what,
            "amount_cents": cents,
            "paid_from_code": paid_from,
            "paid_from_name": None if paid_from is None else NAMES[paid_from],
            "paid_from_name_km": None if paid_from is None else KM[paid_from],
            "bill_number": None,
            "supplier_name": None,
            "unit_number": None,
            "request_number": None,
            "void_reason": None,
            "entry_number": entry_number,
            "supplier_bill_number": None,
            "voided_by_name": None,
            "voided_at": None,
            "void_entry_number": None,
            "bill_has_payments": False,
        }
        row.update(more)
        return row

    return [
        one(
            "EX270118",
            "2027-09-21",
            "6070",
            "Internet, September",
            9_500,
            "1020",
            "JE270915",
            bill_number="MN-0921",
            supplier_name="Mekong Net",
        ),
        one(
            "EX270117",
            "2027-09-20",
            "6010",
            "Electricity bill, August",
            205_000,
            None,
            "JE270912",
            supplier_name="EDC",
            supplier_bill_number="SB270044",
            bill_number="EDC 08/2027",
        ),
        one(
            "EX270116",
            "2027-09-17",
            "6050",
            "Light bulbs, 3rd floor",
            1_250,
            "1030",
            "JE270905",
            request_number="ER270029",
            bill_number="SH-2210",
            supplier_name="Sokha Hardware",
        ),
        one(
            "EX270115",
            "2027-09-15",
            "6020",
            "Water bill, August",
            52_000,
            "1020",
            "JE270899",
            bill_number="PW 08/2027",
            supplier_name="Phnom Penh Water Supply",
        ),
        one(
            "EX270114",
            "2027-09-12",
            "5010",
            "Drinking water for sale",
            16_500,
            "1010",
            "JE270893",
            supplier_name="Bright Clean Supplies",
            bill_number="BC-1182",
        ),
        one(
            "EX270113",
            "2027-09-08",
            "6050",
            "Burst water pipe",
            8_500,
            None,
            "JE270880",
            request_number="ER270026",
            unit_number="U305",
            status="VOID",
            void_reason="Typed twice; the right one is EX270112",
            voided_by_name=OWNER,
            voided_at="2027-09-09T03:00:00Z",
            void_entry_number="JE270884",
        ),
        one(
            "EX270112",
            "2027-09-08",
            "6050",
            "Burst water pipe",
            3_150,
            None,
            "JE270879",
            request_number="ER270026",
            unit_number="U305",
            bill_number="SH-2197",
            supplier_name="Sokha Hardware",
        ),
    ]


def supplier_bills() -> list[dict[str, Any]]:
    def one(
        number: str,
        supplier: str,
        reference: str,
        billed: str,
        due: str,
        code: str,
        cents: int,
        still: int,
        entry_number: str,
        payments: Iterable[dict[str, Any]] = (),
    ) -> dict[str, Any]:
        return {
            "id": made_id(number),
            "bill_number": number,
            "status": "OPEN" if still else "PAID",
            "supplier_name": supplier,
            "supplier_reference": reference,
            "bill_date": billed,
            "due_date": due,
            "amount_cents": cents,
            "still_to_pay_cents": still,
            "account_code": code,
            "account_name": NAMES[code],
            "account_name_km": KM[code],
            "entry_number": entry_number,
            "payments": list(payments),
        }

    def paid(day: str, cents: int, entry_number: str) -> dict[str, Any]:
        return {
            "id": made_id(f"payment-{entry_number}"),
            "paid_on": day,
            "amount_cents": cents,
            "paid_from_code": "1020",
            "paid_from_name": NAMES["1020"],
            "paid_from_name_km": KM["1020"],
            "entry_number": entry_number,
            "reversed": False,
            "reversal_reason": None,
            "reversed_at": None,
            "reversed_by_name": None,
            "reversal_entry_number": None,
        }

    return [
        one("SB270047", "Phnom Penh Print House", "PP-3318", "2027-09-15", "2027-10-15",
            "6120", 44_000, 44_000, "JE270900"),
        one("SB270046", "Mekong Water Pumps", "MW-0412", "2027-09-10", "2027-10-10",
            "6050", 60_000, 60_000, "JE270889"),
        one("SB270045", "Bright Clean Supplies", "BC-1201", "2027-08-31", "2027-09-30",
            "6060", 42_000, 42_000, "JE270861"),
        one("SB270044", "EDC", "EDC 08/2027", "2027-09-05", "2027-09-20",
            "6010", 205_000, 0, "JE270870", [paid("2027-09-20", 205_000, "JE270913")]),
        one("SB270043", "Sokha Hardware", "SH-2186", "2027-08-21", "2027-09-20",
            "6050", 46_000, 31_000, "JE270842", [paid("2027-09-05", 15_000, "JE270871")]),
        one("SB270042", "Angkor Lift Service", "AL-0907", "2027-08-12", "2027-09-11",
            "6150", 90_000, 0, "JE270820", [paid("2027-09-11", 90_000, "JE270890")]),
    ]


def accounts() -> dict[str, Any]:
    rows = []
    for code, name, km, kind, flags in CHART:
        debit_side = kind in ("ASSET", "EXPENSE", "COST_OF_SALES")
        if flags.get("contra"):
            debit_side = not debit_side
        natural = BALANCES.get(code, 0)
        rows.append(
            {
                "code": code,
                "name_en": name,
                "name_km": km,
                "account_type": kind,
                "normal_side": "DEBIT" if debit_side else "CREDIT",
                "control_source": flags.get("control"),
                "tax_locked": bool(flags.get("tax")),
                "active": True,
                "postable": True,
                "used": code in BALANCES,
                "cash_kind": flags.get("cash"),
                "balance_cents": natural if debit_side else -natural,
            }
        )
    return {"as_of": TODAY.isoformat(), "accounts": rows}


JOURNAL = (
    # number, day, kind, description, source, source number, cents
    ("JE270921", "2027-09-24", "AUTO", "Payment for U204 rent", "PAYMENT", "PY270412", 42_000),
    ("JE270920", "2027-09-24", "AUTO", "Payment for U311 rent", "PAYMENT", "PY270411", 38_000),
    ("JE270918", "2027-09-23", "AUTO", "Cash count, petty cash", "CASH_COUNT", None, 0),
    ("JE270917", "2027-09-23", "AUTO", "Invoice for U105 water", "INVOICE", "IN2709-0188", 1_450),
    ("JE270915", "2027-09-21", "AUTO", "Expense EX270118: Internet, September", "EXPENSE",
     "EX270118", 9_500),
    ("JE270913", "2027-09-20", "AUTO", "Supplier bill SB270044 paid", "BILL_PAYMENT",
     "SB270044", 205_000),
    ("JE270910", "2027-09-20", "AUTO", "Salaries, September", "EXPENSE", "EX270111", 540_000),
    ("JE270906", "2027-09-18", "AUTO", "Advance for ER270028: Water pump part", "EXPENSE_REQUEST",
     "ER270028", 6_500),
    ("JE270905", "2027-09-17", "AUTO", "Expense EX270116 for ER270029: Light bulbs, 3rd floor",
     "EXPENSE", "EX270116", 1_250),
    ("JE270897", "2027-09-14", "AUTO", "Owner took money out", "OWNER_MONEY", None, 184_000),
    ("JE270884", "2027-09-09", "REVERSAL", "Reverses JE270880: Expense EX270113 void",
     "EXPENSE", "EX270113", 8_500),
    ("JE270880", "2027-09-08", "AUTO", "Expense EX270113 for ER270026: Burst water pipe",
     "EXPENSE", "EX270113", 8_500),
    ("JE270868", "2027-09-05", "AUTO", "Payment for U302 rent", "PAYMENT", "PY270377", 45_000),
    ("JE270860", "2027-09-01", "AUTO", "Top up petty cash", "PETTY_CASH_TOPUP", None, 20_000),
)


def journal() -> dict[str, Any]:
    months = [date(2027, month, 1).isoformat() for month in range(9, 0, -1)]
    rows = []
    for number, day, kind, what, source, source_number, cents in JOURNAL:
        rows.append(
            {
                "entry_number": number,
                "entry_date": day,
                "entry_kind": kind,
                "description": what,
                "source_type": source,
                "source_number": source_number,
                "source_link": None,
                "amount_cents": cents,
                "reverses": "JE270880" if number == "JE270884" else None,
                "reversed_by": "JE270884" if number == "JE270880" else None,
            }
        )
    return {"month": "2027-09-01", "months": months, "newest_only": False, "entries": rows}


def needs_check() -> list[dict[str, Any]]:
    def one(number: str, day: str, problem: str) -> dict[str, Any]:
        return {
            "posting_key": f"PAYMENT:{made_id(number)}",
            "source_type": "PAYMENT",
            "source_id": made_id(number),
            "event_date": day,
            "problem": problem,
            "first_seen_at": f"{day}T13:00:00Z",
            "source_number": number,
            "source_link": None,
        }

    method = "No ledger account is set for the Payment Method"
    return [
        one("PY270413", "2027-09-24", f"{method} Wing transfer"),
        one("PY270409", "2027-09-23", f"{method} Wing transfer"),
        one("PY270402", "2027-09-22", "Type the riel paid for this Refund"),
    ]


def method_accounts() -> list[dict[str, Any]]:
    def one(kind: str, code: str, name: str, account: str | None, riel: str | None):
        return {
            "kind": kind,
            "method_id": made_id(f"{kind}-{code}"),
            "code": code,
            "name": name,
            "account_code": account,
            "account_name": None if account is None else NAMES[account],
            "effective_from": None if account is None else "2027-01-01",
            "riel_account_code": riel,
            "riel_account_name": None if riel is None else NAMES[riel],
        }

    return [
        one("PAYMENT", "CASH", "Cash", "1010", "1011"),
        one("PAYMENT", "ABA_TRANSFER", "ABA transfer", "1020", "1021"),
        one("PAYMENT", "ABA_QR", "ABA QR", "1020", "1021"),
        one("PAYMENT", "WING", "Wing transfer", None, None),
        one("REFUND", "CASH", "Cash", "1010", "1011"),
        one("REFUND", "ABA_TRANSFER", "ABA transfer", "1020", "1021"),
    ]


def pnl_report() -> dict[str, Any]:
    section = {"INCOME": "INCOME", "COST_OF_SALES": "COST_OF_SALES", "EXPENSE": "EXPENSE"}
    amounts: dict[str, list[tuple[str, str, str, int]]] = {
        column: [] for column in reports.P_AND_L_COLUMNS
    }
    for code, (month, last, before) in PNL.items():
        kind = section[TYPES[code]]
        amounts["this_month"].append((kind, code, NAMES[code], month))
        amounts["last_month"].append((kind, code, NAMES[code], last))
        amounts["year_to_date"].append((kind, code, NAMES[code], month + before))
    profit = -sum(BALANCES[code] for code in PNL)
    return reports.profit_and_loss(
        amounts,
        book_profit=profit,
        period="September 2027 (01/09/2027 to 30/09/2027)",
        state=reports.OPEN,
    ).as_json()


def section_of(code: str) -> str | None:
    if TYPES[code] in ("ASSET", "LIABILITY"):
        return "NON_CURRENT" if FLAGS[code].get("long") else "CURRENT"
    return None


def balance_rows() -> list[tuple[str, str, str, str | None, int, int]]:
    rows = []
    for code in sorted(BALANCES):
        balance = BALANCES[code]
        rows.append(
            (code, NAMES[code], TYPES[code], section_of(code), max(balance, 0), max(-balance, 0))
        )
    return rows


def balance_report() -> dict[str, Any]:
    return reports.balance_sheet(
        balance_rows(),
        period="As at 24/09/2027",
        state=reports.OPEN,
        riel={"1011": 2_450_000, "1021": 8_120_000},
    ).as_json()


def trial_report() -> dict[str, Any]:
    return reports.trial_balance(
        ((code, name, debit, credit) for code, name, _t, _s, debit, credit in balance_rows()),
        period="As at 24/09/2027",
        state=reports.OPEN,
    ).as_json()


CASH_FLOWS = (
    ("OPERATING", "1100", 2_080_000),
    ("OPERATING", "2100", 60_000),
    ("OPERATING", "2200", 8_000),
    ("OPERATING", "2010", -310_000),
    ("OPERATING", "6010", -205_000),
    ("OPERATING", "6020", -52_000),
    ("OPERATING", "6030", -540_000),
    ("OPERATING", "6040", -14_100),
    ("OPERATING", "6050", -4_400),
    ("OPERATING", "6070", -9_500),
    ("OPERATING", "1400", -15_000),
    ("OPERATING", "5010", -16_500),
    ("OPERATING", "2100", -40_000),
    ("FINANCING", "3100", -184_000),
)


def cash_report() -> dict[str, Any]:
    end = sum(BALANCES[code] for code in CASH_CODES)
    flows: dict[tuple[str, str], int] = {}
    for group, code, cents in CASH_FLOWS:
        flows[(group, code)] = flows.get((group, code), 0) + cents
    change = sum(flows.values())
    return reports.cash_flow(
        end - change,
        ((group, code, NAMES[code], cents) for (group, code), cents in flows.items()),
        end,
        period="01/09/2027 to 24/09/2027",
        state=reports.OPEN,
    ).as_json()


CUSTOMER_DEBT = (
    ("Chhay Sophea", "U101", "2027-10-05", 46_000),
    ("Heng Bunthoeun", "U203", "2027-10-05", 52_000),
    ("Kim Leakhena", "U206", "2027-10-05", 48_000),
    ("Mao Pisey", "U302", "2027-10-05", 55_000),
    ("Nuon Chanthy", "U304", "2027-10-05", 49_000),
    ("Ouk Sambath", "U401", "2027-10-05", 62_000),
    ("Pich Rachana", "U403", "2027-10-05", 58_000),
    ("Ros Visal", "U405", "2027-10-05", 51_000),
    ("Seng Monika", "U406", "2027-10-05", 61_000),
    ("Mao Pisey", "U302", "2027-09-30", 4_000),
    ("Tep Sokunthea", "U205", "2027-09-05", 42_000),
    ("Tep Sokunthea", "U205", "2027-09-15", 4_200),
    ("Vong Dalin", "U103", "2027-09-05", 37_300),
    ("Yim Chenda", "U305", "2027-08-05", 30_000),
)


def customer_aging() -> dict[str, Any]:
    items = [(name, unit, date.fromisoformat(due), cents) for name, unit, due, cents in
             CUSTOMER_DEBT]
    return reports.customer_aging(items, TODAY, BALANCES["1100"] + BALANCES["1110"]).as_json()


def bills_aging() -> dict[str, Any]:
    bills = [
        (row["supplier_name"], date.fromisoformat(row["due_date"]), row["still_to_pay_cents"])
        for row in supplier_bills()
        if row["still_to_pay_cents"]
    ]
    return reports.bills_aging(
        bills, TODAY, -BALANCES["2010"], BALANCES["1400"], -BALANCES["2310"]
    ).as_json()


BUDGET_MONTH = {
    "4010": 1_950_000,
    "4020": 125_000,
    "4030": 250_000,
    "4040": 62_000,
    "4080": 30_000,
    "5010": 18_000,
    "6010": 225_000,
    "6020": 55_000,
    "6030": 540_000,
    "6040": 14_100,
    "6050": 120_000,
    "6060": 30_000,
    "6070": 9_500,
    "6140": 42_000,
}


def budget_report() -> dict[str, Any]:
    lines = [
        (code, NAMES[code], month, cents)
        for code, cents in BUDGET_MONTH.items()
        for month in range(1, 13)
    ]
    month_actual = {code: values[0] for code, values in PNL.items()}
    year_actual = {code: values[0] + values[2] for code, values in PNL.items()}
    return reports.budget_against_actual(
        lines,
        month_actual,
        year_actual,
        NAMES,
        month_no=9,
        percent_hundredths=1_000,
        smallest=5_000,
        approved_version=1,
        period="September 2027 and the year to date",
        state=reports.OPEN,
    ).as_json()


def books_check() -> list[dict[str, Any]]:
    debt = BALANCES["1100"] + BALANCES["1110"]
    rows = [
        ("CUSTOMER_DEBT", "1100 + 1110", debt, debt),
        ("RENT_IN_ADVANCE", "2050", 0, 0),
        ("SECURITY_DEPOSITS", "2100", -BALANCES["2100"], -BALANCES["2100"]),
        ("PET_DEPOSITS", "2110", -BALANCES["2110"], -BALANCES["2110"]),
        ("CUSTOMER_CREDIT", "2200", -BALANCES["2200"], -BALANCES["2200"]),
        ("MONEY_NOT_USED", "2210", 0, 0),
        ("EVERY_RECORD_POSTED", None, 3, 0),
        ("EVERY_ENTRY_BALANCED", None, 0, 0),
    ]
    return [
        {
            "check_code": code,
            "accounts": accounts_text,
            "in_books": in_books,
            "in_list": in_list,
            "ok": in_books == in_list,
        }
        for code, accounts_text, in_books, in_list in rows
    ]


def books_lines() -> dict[str, Any]:
    lines = [
        {
            "key": "NEEDS_CHECK",
            "group": "FIX",
            "kind": "NEEDS_CHECK",
            "ref": None,
            "amount_cents": None,
            "since": "2027-09-22",
            "details": {"count": 3},
            "ai_reason": None,
        },
        {
            "key": "LATE_ADVANCE:ER270028",
            "group": "FIX",
            "kind": "LATE_ADVANCE",
            "ref": "ER270028",
            "amount_cents": 6_500,
            "since": "2027-09-18",
            "details": {
                "description": "Water pump part",
                "given_to": CARETAKER,
                "days": 6,
                "rule_days": 3,
            },
            "ai_reason": None,
        },
        {
            "key": "BILL_LATE:SB270043",
            "group": "CHECK",
            "kind": "BILL_LATE",
            "ref": "SB270043",
            "amount_cents": 31_000,
            "since": "2027-09-20",
            "details": {"days": 4, "supplier": "Sokha Hardware", "reference": "SH-2186"},
            "ai_reason": None,
        },
        {
            "key": "BILL_DUE:SB270045",
            "group": "INFO",
            "kind": "BILL_DUE",
            "ref": "SB270045",
            "amount_cents": 42_000,
            "since": "2027-09-30",
            "details": {"days": 6, "supplier": "Bright Clean Supplies", "reference": "BC-1201"},
            "ai_reason": None,
        },
    ]
    return {
        "today": TODAY.isoformat(),
        "last_run": {
            "run_on": "2027-09-23",
            "started_at": "2027-09-23T16:00:00Z",
            "finished_at": "2027-09-23T16:02:10Z",
            "status": "DONE",
            "why": None,
        },
        "lines": lines,
        "checked": [
            {
                "key": "UNUSUAL:EX270117",
                "kind": "UNUSUAL",
                "ref": "EX270117",
                "amount_cents": 205_000,
                "note": "August was hot; the air conditioners ran more",
                "by_name": OWNER,
                "at": "2027-09-21T03:00:00Z",
            }
        ],
    }


def periods() -> list[dict[str, Any]]:
    rows = []
    closed = {month: f"2027-{month + 1:02d}-03T03:00:00Z" for month in range(1, 9)}
    for month in range(1, 13):
        start = date(2027, month, 1)
        end = (reports.month_end(start)).isoformat()
        rows.append(
            {
                "id": made_id(f"period-{month}"),
                "starts_on": start.isoformat(),
                "ends_on": end,
                "status": "CLOSED" if month in closed else "OPEN",
                "fiscal_year": 2027,
                "closed_by_name": OWNER if month in closed else None,
                "closed_at": closed.get(month),
            }
        )
    return rows


def budget_sheet() -> dict[str, Any]:
    plan = [code for code in NAMES if TYPES[code] in ("INCOME", "COST_OF_SALES", "EXPENSE")]
    return {
        "today": TODAY.isoformat(),
        "years": [{"fiscal_year": 2027, "status": "OPEN"}],
        "year": 2027,
        "accounts": [account_row(code) for code in plan],
        "budgets": [
            {
                "id": made_id("budget-2027-1"),
                "version": 1,
                "status": "APPROVED",
                "created_by": made_id(MANAGER),
                "created_by_name": MANAGER,
                "created_at": "2026-12-15T03:00:00Z",
                "approved_by_name": OWNER,
                "approved_at": "2026-12-20T03:00:00Z",
                "decision_note": None,
                "own_note": None,
                "lines": [
                    {"account_code": code, "month_no": month, "amount_cents": cents}
                    for code, cents in BUDGET_MONTH.items()
                    for month in range(1, 13)
                ],
            }
        ],
        "earlier_lines": [],
    }


ASSETS = (
    # number, item, account, unit, cost, bought, years, expense, request
    ("FA270001", "Air conditioners for 6 Units", "1520", None, 540_000, "2027-01-15", 3,
     "EX270004", None),
    ("FA270002", "Fridges for 4 Units", "1520", None, 360_000, "2027-01-20", 3, "EX270007", None),
    ("FA270003", "Beds and wardrobes", "1520", "U206", 340_000, "2027-02-03", 3, "EX270019",
     None),
    ("FA270004", "Front desk computer", "1530", None, 160_000, "2027-01-10", 3, "EX270002",
     None),
    ("FA270005", "Receipt printer and cash drawer", "1530", None, 120_000, "2027-03-04", 3,
     "EX270031", "ER270009"),
)


def asset_register() -> dict[str, Any]:
    rows = []
    for number, item, code, unit, cost, bought, years, expense, request in ASSETS:
        monthly = cost // (years * 12)
        start = date.fromisoformat(bought)
        months = (2027 - start.year) * 12 + 8 - start.month + 1
        used = monthly * months
        rows.append(
            {
                "id": made_id(number),
                "asset_number": number,
                "item": item,
                "account_code": code,
                "account_name": NAMES[code],
                "account_name_km": KM[code],
                "unit_number": unit,
                "cost_cents": cost,
                "bought_on": bought,
                "useful_life_years": years,
                "status": "IN_USE",
                "monthly_cents": monthly,
                "depreciation_cents": used,
                "value_cents": cost - used,
                "expense_number": expense,
                "request_number": request,
                "expense_id": made_id(expense),
                # Money controls 5b (DL-375, DL-376): none came from the opening or was sold.
                "from_opening": False,
                "disposal": None,
            }
        )
    return {
        "today": TODAY.isoformat(),
        "assets": rows,
        "accumulated_cents": sum(row["depreciation_cents"] for row in rows),
        "asset_limit_cents": 50_000,
        "years": {"1510": 20, "1520": 3, "1530": 3},
        "last_depreciation": {"entry_date": "2027-08-31", "entry_number": "JE270851"},
    }


def bank_cash() -> dict[str, Any]:
    months = [
        {
            "id": row["id"],
            "starts_on": row["starts_on"],
            "ends_on": row["ends_on"],
            "status": row["status"],
            "matched": row["status"] == "CLOSED",
            "counted": row["status"] == "CLOSED",
        }
        for row in periods()[:9]
    ]

    def bank_line(number: str, day: str, what: str, debit: int, credit: int) -> dict[str, Any]:
        return {
            "line_id": made_id(f"line-{number}"),
            "entry_number": number,
            "entry_date": day,
            "description": what,
            "memo": None,
            "debit_cents": debit,
            "credit_cents": credit,
            "riel_minor": None,
        }

    usd_lines = [
        bank_line("JE270868", "2027-09-05", "Payment for U302 rent", 45_000, 0),
        bank_line("JE270897", "2027-09-14", "Owner took money out", 0, 184_000),
        bank_line("JE270913", "2027-09-20", "Supplier bill SB270044 paid", 0, 205_000),
        bank_line("JE270915", "2027-09-21", "Expense EX270118: Internet, September", 0, 9_500),
        bank_line("JE270920", "2027-09-24", "Payment for U311 rent", 38_000, 0),
        bank_line("JE270921", "2027-09-24", "Payment for U204 rent", 42_000, 0),
    ]
    return {
        "today": TODAY.isoformat(),
        "months": months,
        "month": months[-1],
        "rate": {"id": made_id("rate"), "khr_per_usd": KHR_PER_USD},
        "petty": {
            "code": "1030",
            "float_cents": 20_000,
            "balance_cents": BALANCES["1030"],
            "waiting": [{"request_number": "ER270030", "amount_cents": 3_800}],
        },
        "riel": {
            "code": "1011",
            "held_riel": 2_450_000,
            "book_cents": BALANCES["1011"],
            "last_month_end": "2027-08-31",
            "last_entry_number": "JE270852",
        },
        "riel_bank": {
            "code": "1021",
            "held_riel": 8_120_000,
            "book_cents": BALANCES["1021"],
            "last_month_end": "2027-08-31",
            "last_entry_number": "JE270852",
        },
        "money_accounts": [
            {
                "code": code,
                "name_en": NAMES[code],
                "name_km": KM[code],
                "cash_kind": FLAGS[code]["cash"],
                "balance_cents": BALANCES[code],
            }
            for code in CASH_CODES
        ],
        "banks": [
            {
                "code": "1020",
                "name_en": NAMES["1020"],
                "name_km": KM["1020"],
                "cash_kind": "BANK",
                "book_cents": BALANCES["1020"],
                "riel_held": None,
                "lines": usd_lines,
                "match": None,
            },
            {
                "code": "1021",
                "name_en": NAMES["1021"],
                "name_km": KM["1021"],
                "cash_kind": "BANK_KHR",
                "book_cents": BALANCES["1021"],
                "riel_held": 8_120_000,
                "lines": [],
                "match": None,
            },
        ],
        "cash": [
            {
                "code": code,
                "name_en": NAMES[code],
                "name_km": KM[code],
                "cash_kind": FLAGS[code]["cash"],
                "book_cents": BALANCES[code],
                "count": {
                    "counted_on": counted_on,
                    "counted_cents": BALANCES[code],
                    "book_cents": BALANCES[code],
                    "counted_riel": riel,
                    "note": None,
                    "entry_number": None,
                    "by_name": MANAGER,
                    "at": f"{counted_on}T10:00:00Z",
                },
            }
            for code, counted_on, riel in (
                ("1010", "2027-09-23", None),
                ("1011", "2027-09-23", 2_450_000),
                ("1030", "2027-09-20", None),
            )
        ],
    }


def month_end() -> dict[str, Any]:
    months = periods()
    checks = [
        ("BOOKS_CHECK", False, 1),
        ("NOTHING_WAITING", False, 3),
        ("NO_LATE_ADVANCE", False, 1),
        ("BANK_MATCHED", False, 2),
        ("CASH_COUNTED", True, 0),
        ("DEPRECIATION_DONE", False, 1),
        ("RIEL_VALUED", False, 2),
        ("PAYROLL_APPROVED", True, 0),
    ]
    return {
        "today": TODAY.isoformat(),
        "months": months,
        "years": [
            {
                "id": made_id("year-2027"),
                "fiscal_year": 2027,
                "status": "OPEN",
                "entry_number": None,
                "profit_cents": 0,
                "december_closed": False,
            }
        ],
        "month": months[8],
        "checks": [{"code": code, "ok": ok, "open_items": items} for code, ok, items in checks],
        "depreciation_entry": None,
        "riel": None,
        "riel_accounts": [
            {
                "code": code,
                "name_en": NAMES[code],
                "name_km": KM[code],
                "cash_kind": FLAGS[code]["cash"],
                "riel_held": riel,
                "khr_per_usd": KHR_PER_USD,
                "before_cents": BALANCES[code],
                "after_cents": BALANCES[code],
                "gain_cents": 0,
                "entry_number": None,
            }
            for code, riel in (("1011", 2_450_000), ("1021", 8_120_000))
        ],
    }


# Ledger design 5 (DL-345): cash in and out of April to August 2027 (made up, as in the mock-up);
# September is the Cash flow report's own amounts, so the chart and the report agree.
EARLIER_CASH = (
    (date(2027, 4, 1), 2_410_000, 1_790_000),
    (date(2027, 5, 1), 2_365_000, 1_942_000),
    (date(2027, 6, 1), 2_530_000, 1_805_000),
    (date(2027, 7, 1), 2_488_000, 2_261_000),
    (date(2027, 8, 1), 2_602_000, 1_833_000),
)
# Suppliers added to the list in September 2027: name, day added, who added it.
NEW_SUPPLIERS = (
    ("Mekong Water Pumps", date(2027, 9, 10), OWNER),
    ("Phnom Penh Water Supply", date(2027, 9, 15), MANAGER),
)


def overview() -> dict[str, Any]:
    """The Ledger Overview's own read, built by the server's own builder (ledger_overview)."""
    flows: dict[str, int] = {}
    for _, code, cents in CASH_FLOWS:
        flows[code] = flows.get(code, 0) + cents
    months: list[tuple[date, list[int]]] = [
        (start, [cash_in, -cash_out]) for start, cash_in, cash_out in EARLIER_CASH
    ]
    months.append((date(2027, 9, 1), list(flows.values())))
    spent = {
        name: sum(
            row["amount_cents"]
            for row in expense_rows()
            if row["supplier_name"] == name
            and row["status"] == "POSTED"
            and row["void_reason"] is None
            and row["expense_date"] >= "2027-09-01"
        )
        for name, _, _ in NEW_SUPPLIERS
    }
    suppliers = [
        ledger_overview.NewSupplier(
            uuid.UUID(made_id(f"supplier/{name}")), name, added, by, spent[name]
        )
        for name, added, by in NEW_SUPPLIERS
    ]
    return ledger_overview.overview(TODAY, months, suppliers).as_json()


# The opening balances as at 31 December 2026, in cents: (account, debit, credit, memo).
OPENING_LINES: tuple[tuple[str, int, int, str | None], ...] = (
    ("1010", 85_000, 0, None),
    ("1020", 1_420_000, 0, None),
    ("1100", 410_000, 0, "Unpaid Invoices on 31 December 2026"),
    ("1530", 1_240_000, 0, "Office computers and printer"),
    ("2100", 0, 1_760_000, "Security Deposits held for 21 Leases"),
    ("3000", 0, 1_395_000, None),
)
assert sum(line[1] for line in OPENING_LINES) == sum(line[2] for line in OPENING_LINES)


def opening_sheet() -> dict[str, Any]:
    """Opening balances posted on 1 January 2027: the Overview shows no Getting started."""
    return {
        "today": TODAY.isoformat(),
        "first_year": 2027,
        "opening": {
            "id": made_id("opening"),
            "start_date": "2027-01-01",
            "status": "POSTED",
            "entry_number": "JE270001",
            "posted_by_name": OWNER,
            "posted_at": "2027-01-02T03:00:00Z",
        },
        "accounts": [],
        "typed": [],
        "worked_out": [],
        # Ledger design 6 (DL-346): the posted lines, for the screen check of the Opening tab.
        "posted": [
            {
                "account_code": code,
                "account_name": NAMES[code],
                "account_name_km": KM[code],
                "debit_cents": debit,
                "credit_cents": credit,
                "memo": memo,
            }
            for code, debit, credit, memo in OPENING_LINES
        ],
        "needs_check": 3,
        # Money controls 5b (DL-375): no old items were typed in the Assets list.
        "assets": [],
    }


def main() -> None:
    entries = boot_entries()
    entries.append(
        entry(
            f"/properties/{PROPERTY}/buildings",
            envelope(
                {
                    "items": [
                        {
                            "building_id": made_id("building"),
                            "property_id": PROPERTY,
                            "name_en": "Main building",
                            "name_km": "អគារធំ",
                            "address_text": None,
                            "description": None,
                            "takes_short_stays": True,
                            "sort_order": 1,
                            "removed": False,
                            "unit_count": 23,
                            "version": 1,
                        }
                    ],
                    "can_manage": True,
                }
            ),
        )
    )
    requests = expense_requests()
    answers: list[tuple[str, Any, dict[str, Any]]] = [
        ("/expense-requests", requests, {"count": len(requests)}),
        ("/ledger/expenses", expense_rows(), {}),
        ("/ledger/expense-holds", [], {}),
        ("/ledger/supplier-bills", supplier_bills(), {}),
        ("/ledger/accounts", accounts(), {}),
        ("/ledger/entries", journal(), {}),
        (
            "/ledger/needs-check",
            needs_check(),
            {
                "last_pass": {
                    "at": "2027-09-24T02:05:00Z",
                    "posted": 12,
                    "needs_check": 3,
                    "stale": False,
                },
                "max_age_minutes": 30,
            },
        ),
        ("/ledger/method-accounts", method_accounts(), {}),
        ("/ledger/reports/profit-and-loss", pnl_report(), {}),
        ("/ledger/reports/balance-sheet", balance_report(), {}),
        ("/ledger/reports/cash-flow", cash_report(), {}),
        ("/ledger/reports/trial-balance", trial_report(), {}),
        ("/ledger/reports/customer-aging", customer_aging(), {}),
        ("/ledger/reports/bills-aging", bills_aging(), {}),
        ("/ledger/reports/budget", budget_report(), {}),
        ("/ledger/books-check", books_check(), {}),
        ("/ledger/books-check/lines", books_lines(), {}),
        (
            "/ledger/month-note",
            {
                "month": "2027-09-01",
                "closed": False,
                "closed_at": None,
                "enabled": True,
                "limit_used": False,
                "note": None,
            },
            {},
        ),
        ("/ledger/budget-sheet", budget_sheet(), {}),
        ("/ledger/asset-register", asset_register(), {}),
        ("/ledger/bank-cash", bank_cash(), {}),
        ("/ledger/cash-count-holds", [], {}),
        ("/ledger/month-end", month_end(), {}),
        ("/ledger/overview", overview(), {}),
        ("/ledger/opening-sheet", opening_sheet(), {}),
    ]
    for path, data, meta in answers:
        entries.append(entry(f"{API}{path}", envelope(data, **meta)))
    har = {
        "log": {
            "version": "1.2",
            "creator": {"name": "make_ledger_fixture.py", "version": "1"},
            "entries": entries,
        }
    }
    out = HERE / "fixtures/ledger.har.json"
    out.write_text(json.dumps(har, ensure_ascii=False, indent=1) + "\n")
    print(f"wrote {out.relative_to(ROOT)}: {len(entries)} answers")


if __name__ == "__main__":
    main()
