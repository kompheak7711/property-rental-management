"""Accountant AI step 2 (DL-281): the office job reads each waiting bill photo with Claude, in
fixed fields only, makes the total whole cents or whole riel, and finishes every reading at once:
read, could not be read (blurred, not a bill, two totals) or failed (no key, no photo, the API, a
refusal), so the person never waits longer than one run. Only supplier names, account names and
Unit numbers go with the photo."""

from __future__ import annotations

import base64
import io
import json
from datetime import UTC, datetime
from types import SimpleNamespace
from typing import Any

import anthropic
import httpx
import psycopg
import pytest
from PIL import Image

from property_rental import accountant_ai_read as reader
from property_rental.ai_manager_answer import FALLBACK_BETA, MODEL
from property_rental.bill_photo import to_bill_jpeg
from property_rental.front_desk_photo import FrontDeskPhotoError
from property_rental.telegram_pull_job import run_bill_readings
from test_ai_manager_answer import FakeClient, _response, _text

NOW = datetime(2026, 11, 24, 3, 0, tzinfo=UTC)
PICTURE = b"\xff\xd8\xff\xe0" + b"\x01" * 300
LISTS = {
    "today": "2026-11-24",
    "suppliers": ["Lucky Hardware", "Clean Water Co."],
    "accounts": [{"code": "6050", "name": "Repairs and maintenance", "type": "EXPENSE"}],
    "units": ["U101", "U204"],
}
READ = {
    "readable": True,
    "why_not": "",
    "supplier_name": "LUCKY HARDWARE",
    "supplier_match": "Lucky Hardware",
    "bill_date": "2026-11-23",
    "bill_number": " INV-0042 ",
    "currency": "USD",
    "total": "12.5",
    "items": ["Tap washer x2", "", "Tape"],
    "account_code": "6050",
    "account_reason": "Parts to fix a tap",
    "unit_number": "U204",
}


class FakeStore:
    def __init__(self, waiting: int = 1, picture: bytes | None = PICTURE) -> None:
        self.waiting = [{"id": f"reading-{n}", "form": "URGENT_REPORT"} for n in range(waiting)]
        self.picture = picture
        self.finished: list[tuple[str, str, str | None, dict[str, Any] | None, Any]] = []
        self.claims: list[tuple[datetime, int]] = []
        self.cleaned: list[datetime] = []
        self.lists_read = 0

    def claim(self, at: datetime, limit: int) -> list[dict[str, Any]]:
        self.claims.append((at, limit))
        taken, self.waiting = self.waiting[:limit], self.waiting[limit:]
        return taken

    def photo(self, reading: str) -> bytes | None:
        return self.picture

    def lists(self) -> dict[str, Any]:
        self.lists_read += 1
        return LISTS

    def finish(
        self,
        reading: str,
        status: str,
        why: str | None,
        read: dict[str, Any] | None,
        spent: reader.Spent,
    ) -> dict[str, Any]:
        self.finished.append((reading, status, why, read, spent))
        return {"id": reading, "status": status}

    def clean_up(self, at: datetime) -> tuple[int, int]:
        self.cleaned.append(at)
        return 2, 1


def answer(fields: dict[str, Any], stop: str = "end_turn") -> SimpleNamespace:
    return _response(stop, [SimpleNamespace(type="thinking"), _text(json.dumps(fields))])


def run(store: FakeStore, client: Any, lines: list[str] | None = None) -> reader.ReadResult:
    return reader.read_bills(
        store=store, client=lambda: client, now=NOW, log=(lines if lines is not None else []).append
    )


def test_a_waiting_bill_is_read_with_the_photo_and_the_lists_only() -> None:
    store = FakeStore()
    client = FakeClient([answer(READ)])
    result = run(store, client)
    assert (result.read, result.unreadable, result.failed) == (1, 0, 0)
    assert store.claims == [(NOW, reader.PER_RUN)]
    request = client.requests[0]
    assert request["model"] == MODEL and request["betas"] == [FALLBACK_BETA]
    assert request["fallbacks"] == "default"
    assert request["output_config"]["effort"] == "low"
    assert request["output_config"]["format"] == {"type": "json_schema", "schema": reader.SCHEMA}
    image, words = request["messages"][0]["content"]
    assert image["source"] == {
        "type": "base64",
        "media_type": "image/jpeg",
        "data": base64.standard_b64encode(PICTURE).decode("ascii"),
    }
    assert "an Expense report" in words["text"]
    sent = json.loads(words["text"].split("<lists>")[1].split("</lists>")[0])
    assert sent == LISTS
    assert "tool_choice" not in request and "tools" not in request
    reading, status, why, read, spent = store.finished[0]
    assert (reading, status, why) == ("reading-0", "DONE", None)
    assert read == {
        "supplier_name": "LUCKY HARDWARE",
        "supplier_match": "Lucky Hardware",
        "bill_date": "2026-11-23",
        "bill_number": "INV-0042",
        "currency": "USD",
        "total_minor": 1250,
        "items": ["Tap washer x2", "Tape"],
        "account_code": "6050",
        "account_reason": "Parts to fix a tap",
        "unit_number": "U204",
        "dropped": [],
    }
    assert (spent.input_tokens, spent.output_tokens, spent.model) == (1000, 200, MODEL)
    assert spent.cost > 0


def test_totals_become_whole_cents_or_whole_riel_and_others_are_dropped() -> None:
    assert reader.total_minor("12.5", "USD") == 1250
    assert reader.total_minor("1,250.05", "USD") == 125005
    assert reader.total_minor("48,000", "KHR") == 48000
    assert reader.total_minor("48000.00", "KHR") == 48000
    for printed, currency in (
        ("12.505", "USD"),
        ("-5.00", "USD"),
        ("0", "USD"),
        ("48000.50", "KHR"),
        ("12.50", ""),
        ("about 12", "USD"),
    ):
        assert reader.total_minor(printed, currency) is None, printed
    shaped = reader.shape({**READ, "total": "12.505", "items": ["x" * 200] * 12})
    assert shaped["total_minor"] is None and shaped["dropped"] == ["total"]
    assert len(shaped["items"]) == reader.MAX_ITEMS and len(shaped["items"][0]) == 120
    assert reader.shape({**READ, "total": "", "currency": "EUR"})["dropped"] == []


def test_none_null_and_n_a_count_as_no_answer() -> None:
    """DL-383 (app test 06/12/2026 bug 5): a bill with no shop name was saved with the supplier
    "None". Such words leave the field empty for a person to type; a real name stays."""
    for word in ("None", "none", " NULL ", "n/a", "N/A"):
        shaped = reader.shape(
            {**READ, "supplier_name": word, "supplier_match": word, "bill_number": word}
        )
        assert shaped["supplier_name"] == "", word
        assert shaped["supplier_match"] == "", word
        assert shaped["bill_number"] == "", word
    assert reader.shape({**READ, "items": ["None", "Tape"]})["items"] == ["Tape"]
    assert reader.shape({**READ, "supplier_name": "None Such Shop"})["supplier_name"] == (
        "None Such Shop"
    )


def test_a_riel_total_is_read_as_cambodian_bills_print_it() -> None:
    """T61 (DL-281): a riel bill with a clear total left Amount empty. Whole riel is read with a
    riel sign or word, in Khmer digits, and with a comma, a dot or a space between groups of three
    digits. Riel with cents, a minus and mixed separators stay refused; dollars do not change."""
    wrong: list[str] = []
    for printed, currency, expected in (
        ("48,000", "KHR", 48000),
        ("48.000", "KHR", 48000),
        ("48 000", "KHR", 48000),
        ("48000", "KHR", 48000),
        ("1,250,000", "KHR", 1250000),
        ("1.250.000", "KHR", 1250000),
        ("1 250 000", "KHR", 1250000),
        ("48,000 ៛", "KHR", 48000),
        ("៛48.000", "KHR", 48000),
        ("KHR 48,000", "KHR", 48000),
        ("48,000 riel", "KHR", 48000),
        ("48,000 រៀល", "KHR", 48000),
        ("៤៨០០០", "KHR", 48000),
        ("៤៨,០០០ ៛", "KHR", 48000),
        # ".00" after the whole riel is no real cents: read today, and still read.
        ("48,000.00", "KHR", 48000),
        ("48000.50", "KHR", None),
        ("48,000.50", "KHR", None),
        # Not groups of three digits: the total is not clear, so it is not guessed.
        ("48,00", "KHR", None),
        ("48 00", "KHR", None),
        ("48,00,000", "KHR", None),
        ("48.00.000", "KHR", None),
        ("-48,000", "KHR", None),
        ("-48.000 ៛", "KHR", None),
        ("1,250.000", "KHR", None),
        ("1.250,000", "KHR", None),
        ("0", "KHR", None),
        ("12.50", "USD", 1250),
        ("1,250.05", "USD", 125005),
        ("48.000", "USD", None),
    ):
        found = reader.total_minor(printed, currency)
        if found != expected:
            wrong.append(f"{printed} {currency} was read as {found}, expected {expected}")
    assert not wrong, "; ".join(wrong)
    shaped = reader.shape({**READ, "currency": "KHR", "total": "48.000"})
    assert shaped["total_minor"] == 48000 and shaped["dropped"] == []


def test_a_dollar_total_is_never_read_as_more_than_the_bill_prints() -> None:
    """T62 (DL-281): a bill that prints 12,50 was read as $1,250.00, because every comma and space
    was deleted first. A comma or a dot before exactly two last digits marks the cents, and groups
    have three digits and one kind of separator. A form that is not clear is refused, not guessed.
    Every amount here is made up."""
    wrong: list[str] = []
    for printed, expected in (
        ("1250", 125000),
        # A comma.
        ("12,5", None),
        ("12,50", 1250),
        ("0,50", 50),
        ("1250,00", 125000),
        ("1,250", 125000),
        ("0,500", None),
        ("12,3456", None),
        (",50", None),
        ("12,", None),
        # A dot.
        ("12.5", 1250),
        ("12.50", 1250),
        ("1.250", None),
        ("12.505", None),
        (".50", None),
        ("12.", None),
        # Both separators.
        ("1,250.50", 125050),
        ("1,250.5", 125050),
        ("1.250,50", 125050),
        ("1.250,5", None),
        ("1,250.000", None),
        ("1.250,000", None),
        # More than one group.
        ("1,250,000", 125000000),
        ("1,250,000.00", 125000000),
        ("1.250.000,00", 125000000),
        ("1.250.000", None),
        ("1,250,50", None),
        ("1,25,000", None),
        ("1.250.50", None),
        # Spaces.
        ("1 250", 125000),
        ("1 250.00", 125000),
        ("1 250,00", 125000),
        ("12 50", None),
        ("12 5", None),
        ("1250 00", None),
        ("1,250 000", None),
        ("12 .50", None),
        ("12. 50", None),
        ("1, 250.00", None),
        # A dollar sign or word before or after; a riel sign or word is never dollars.
        ("$12.50", 1250),
        ("$ 12,50", 1250),
        ("12.50$", 1250),
        ("US$12.50", 1250),
        ("USD 12.50", 1250),
        ("USD $12.50", 1250),
        ("12.50 USD", 1250),
        ("12.50 dollars", 1250),
        ("12.50 ដុល្លារ", 1250),
        ("$1,250", 125000),
        ("48,000 ៛", None),
        ("KHR 48,000", None),
        ("48,000 riel", None),
        # Khmer digits.
        ("១២.៥០", 1250),
        ("១២,៥០", 1250),
        ("១២.៥០ ដុល្លារ", 1250),
        ("១,២៥០.០០", 125000),
        ("១២ ៥០", None),
        # Not a plain amount more than 0.
        ("-12.50", None),
        ("(12.50)", None),
        ("12-50", None),
        ("about 12", None),
        ("0", None),
        ("0.00", None),
    ):
        found = reader.total_minor(printed, "USD")
        if found != expected:
            wrong.append(f"{printed} USD was read as {found}, expected {expected}")
    assert not wrong, "; ".join(wrong)
    shaped = reader.shape({**READ, "total": "12,50"})
    assert shaped["total_minor"] == 1250 and shaped["dropped"] == []
    shaped = reader.shape({**READ, "total": "12 50"})
    assert shaped["total_minor"] is None and shaped["dropped"] == ["total"]


def test_a_bill_that_cannot_be_read_or_a_refusal_finishes_at_once() -> None:
    store = FakeStore(waiting=4)
    client = FakeClient(
        [
            answer({**READ, "readable": False, "why_not": "BLURRED"}),
            answer({**READ, "readable": False, "why_not": "SMUDGED"}),
            _response("refusal", []),
            answer(READ, stop="max_tokens"),
        ]
    )
    lines: list[str] = []
    result = run(store, client, lines)
    assert (result.read, result.unreadable, result.failed) == (0, 2, 1)
    # Three a run: the fourth waits for the next run.
    assert [entry[1:3] for entry in store.finished] == [
        ("UNREADABLE", "BLURRED"),
        ("UNREADABLE", "OTHER"),
        ("FAILED", "REFUSED"),
    ]
    assert all(entry[3] is None for entry in store.finished)
    # The cost of each answer is kept.
    assert all(entry[4].cost > 0 for entry in store.finished)
    assert "accountant_ai_read:unreadable:BLURRED" in lines
    second = run(store, client)
    assert second.failed == 1 and store.finished[-1][1:3] == ("FAILED", "NO_ANSWER")


def test_no_key_no_photo_or_an_api_error_fails_the_reading() -> None:
    empty = FakeStore(waiting=0)
    asked: list[int] = []
    reader.read_bills(store=empty, client=lambda: asked.append(1), now=NOW, log=print)
    # Nothing waits: no client is made.
    assert asked == [] and empty.finished == []
    no_key = FakeStore(waiting=2)
    lines: list[str] = []
    reader.read_bills(store=no_key, client=lambda: None, now=NOW, log=lines.append)
    assert [entry[1:3] for entry in no_key.finished] == [("FAILED", "NO_KEY")] * 2
    assert "accountant_ai_read:no_api_key" in lines
    no_photo = FakeStore(picture=None)
    run(no_photo, FakeClient([]))
    assert no_photo.finished[0][1:3] == ("FAILED", "NO_PHOTO")
    broken = FakeStore()
    error = anthropic.APIConnectionError(request=httpx.Request("POST", "https://api.test"))
    lines = []
    run(broken, FakeClient([error]), lines)
    assert broken.finished[0][1:3] == ("FAILED", "API_ERROR")
    assert broken.finished[0][4].cost == 0
    assert "accountant_ai_read:failed:APIConnectionError" in lines


def test_the_office_job_logs_a_database_failure_and_cleans_up_each_run() -> None:
    class DownStore(FakeStore):
        def claim(self, at: datetime, limit: int) -> list[dict[str, Any]]:
            raise psycopg.OperationalError("down")

    lines: list[str] = []
    assert run_bill_readings(DownStore(), lambda: None, lambda: NOW, lines.append) is None
    assert lines == ["accountant_ai_read:failed:database"]
    store = FakeStore()
    lines = []
    result = run_bill_readings(store, lambda: FakeClient([answer(READ)]), lambda: NOW, lines.append)
    assert result is not None and result.read == 1
    assert store.cleaned == [NOW]
    assert lines == [
        "accountant_ai_read:read=1,unreadable=0,failed=0",
        "accountant_ai_read:removed_readings=2,removed_photos=1",
    ]


def _png(width: int, height: int) -> bytes:
    out = io.BytesIO()
    Image.new("RGB", (width, height), (200, 200, 200)).save(out, format="PNG")
    return out.getvalue()


def test_a_bill_photo_or_pdf_becomes_one_jpeg() -> None:
    jpeg, width, height = to_bill_jpeg(_png(3000, 2000), "image/png")
    assert jpeg.startswith(b"\xff\xd8\xff") and (width, height) == (1600, 1067)
    out = io.BytesIO()
    Image.new("RGB", (600, 800), (255, 255, 255)).save(out, format="PDF")
    jpeg, width, height = to_bill_jpeg(out.getvalue(), "application/pdf")
    assert jpeg.startswith(b"\xff\xd8\xff") and max(width, height) == 1600
    for content, code in ((b"", "file_empty"), (b"not a pdf", "file_type_mismatch")):
        with pytest.raises(FrontDeskPhotoError, match=code):
            to_bill_jpeg(content, "application/pdf")
    with pytest.raises(FrontDeskPhotoError, match="picture_unreadable"):
        to_bill_jpeg(b"%PDF-1.4 broken", "application/pdf")
