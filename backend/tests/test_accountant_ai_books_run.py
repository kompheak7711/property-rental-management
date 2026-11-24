"""Accountant AI step 4 (DL-282): the office job starts the Books check night run once a night
from 02:00. When the database asks, Claude writes the reason of each unusual amount the app found
(amounts, supplier and account names only); any failure finishes the run without reasons, and the
lines still show."""

from __future__ import annotations

import json
from collections.abc import Callable
from datetime import UTC, datetime
from typing import Any

import anthropic
import httpx
import psycopg

from property_rental import accountant_ai_books_run as night
from property_rental.accountant_ai_read import Spent
from property_rental.ai_manager_answer import FALLBACK_BETA, MODEL
from property_rental.telegram_pull_job import run_books_check
from test_ai_manager_answer import FakeClient, _response, _text

NOW = datetime(2026, 11, 24, 19, 30, tzinfo=UTC)  # 02:30 in Phnom Penh
KEY = "UNUSUAL:5b0e8f43-1a2b-4c3d-8e9f-0a1b2c3d4e5f"
ASK = {
    "key": KEY,
    "ref": "EXP000042",
    "expense_date": "2026-11-22",
    "amount_cents": 30_000,
    "account": "Repairs and maintenance",
    "supplier": "Sok Heng Hardware",
    "usual_cents": 10_333,
    "compared_with": "SUPPLIER",
    "months": 6,
}
ASKING = {"id": "run-1", "status": "ASKING", "why": None, "fix": 1, "check": 3, "info": 1}


class FakeStore:
    def __init__(self, run: dict[str, Any] | None) -> None:
        self.run = run
        self.starts: list[datetime] = []
        self.finished: list[tuple[str, str, str | None, list[dict[str, str]] | None, Spent]] = []
        self.purged: list[datetime] = []

    def start(self, at: datetime) -> dict[str, Any] | None:
        self.starts.append(at)
        found, self.run = self.run, None
        return found

    def finish(
        self,
        run: str,
        status: str,
        why: str | None,
        reasons: list[dict[str, str]] | None,
        spent: Spent,
    ) -> dict[str, Any]:
        self.finished.append((run, status, why, reasons, spent))
        return {"id": run, "status": status, "reasons": len(reasons or [])}

    def purge(self, at: datetime) -> int:
        self.purged.append(at)
        return 2


def given(client: Any) -> Callable[[], Any]:
    return lambda: client


def asking(*ask: dict[str, Any]) -> dict[str, Any]:
    return {**ASKING, "ask": list(ask or [ASK])}


def answer(reasons: object, stop: str = "end_turn") -> Any:
    return _response(stop, [_text(json.dumps({"reasons": reasons}))])


def test_the_night_run_sends_only_the_unusual_amounts_and_saves_the_reasons() -> None:
    store = FakeStore(asking())
    client = FakeClient(
        [
            answer(
                [
                    {"key": KEY, "reason": " About 3 times the usual\n$103.33 for this supplier. "},
                    {"key": "UNUSUAL:not-asked", "reason": "Not asked"},
                    {"key": KEY, "reason": "   "},
                ]
            )
        ]
    )
    result = night.check_books(store=store, client=lambda: client, now=NOW, log=print)
    assert result is not None
    assert (result.status, result.asked, result.reasons) == ("DONE", 1, 1)
    assert (result.fix, result.check, result.info) == (1, 3, 1)
    assert store.starts == [NOW]
    request = client.requests[0]
    assert request["model"] == MODEL and request["betas"] == [FALLBACK_BETA]
    assert request["fallbacks"] == "default"
    assert request["output_config"] == {
        "effort": "low",
        "format": {"type": "json_schema", "schema": night.SCHEMA},
    }
    words = request["messages"][0]["content"]
    sent = json.loads(words.split("<unusual>")[1].split("</unusual>")[0])
    assert sent == [
        {
            "key": KEY,
            "expense": "EXP000042",
            "date": "2026-11-22",
            "amount": "$300.00",
            "usual": "$103.33",
            "compared_with": "the same supplier",
            "months": 6,
            "account": "Repairs and maintenance",
            "supplier": "Sok Heng Hardware",
        }
    ]
    run, status, why, reasons, spent = store.finished[0]
    assert (run, status, why) == ("run-1", "DONE", None)
    assert reasons == [{"key": KEY, "reason": "About 3 times the usual $103.33 for this supplier."}]
    assert spent.cost > 0 and spent.model == MODEL


def test_a_run_that_does_not_ask_needs_no_client() -> None:
    made: list[int] = []
    assert night.check_books(store=FakeStore(None), client=lambda: made.append(1), now=NOW) is None
    off = {"id": "run-2", "status": "NO_AI", "why": "OFF", "fix": 0, "check": 2, "info": 0}
    result = night.check_books(store=FakeStore(off), client=lambda: made.append(1), now=NOW)
    assert result is not None and (result.status, result.why, result.check) == ("NO_AI", "OFF", 2)
    assert made == []


def test_no_key_a_refusal_a_bad_answer_or_an_api_error_finish_without_reasons() -> None:
    lines: list[str] = []
    no_key = FakeStore(asking())
    result = night.check_books(store=no_key, client=lambda: None, now=NOW, log=lines.append)
    assert result is not None and (result.status, result.why) == ("FAILED", "NO_KEY")
    assert no_key.finished[0][1:4] == ("FAILED", "NO_KEY", None)
    assert "accountant_ai_books:no_api_key" in lines
    for response, why in (
        (_response("refusal", []), "REFUSED"),
        (answer([{"key": KEY, "reason": "Cut"}], stop="max_tokens"), "NO_ANSWER"),
        (_response("end_turn", [_text("not json")]), "NO_ANSWER"),
    ):
        store = FakeStore(asking())
        night.check_books(store=store, client=given(FakeClient([response])), now=NOW)
        assert store.finished[0][1:4] == ("FAILED", why, None)
        assert store.finished[0][4].cost > 0
    broken = FakeStore(asking())
    error = anthropic.APIConnectionError(request=httpx.Request("POST", "https://api.test"))
    night.check_books(store=broken, client=lambda: FakeClient([error]), now=NOW, log=lines.append)
    assert broken.finished[0][1:3] == ("FAILED", "API_ERROR") and broken.finished[0][4].cost == 0
    assert "accountant_ai_books:failed:APIConnectionError" in lines


def test_amounts_go_to_the_ai_as_dollars() -> None:
    assert night.dollars(30_000) == "$300.00"
    assert night.dollars(123_456_789) == "$1,234,567.89"
    assert night.dollars(5) == "$0.05"
    assert night.dollars(None) == "" and night.dollars(True) == ""
    sent = night.unusual_for_ai([{**ASK, "compared_with": "ACCOUNT", "usual_cents": None}])
    assert sent[0]["compared_with"] == "the same account" and sent[0]["usual"] == ""


def test_the_office_job_logs_the_run_and_cleans_up_old_runs() -> None:
    class DownStore(FakeStore):
        def start(self, at: datetime) -> dict[str, Any] | None:
            raise psycopg.OperationalError("down")

    lines: list[str] = []
    assert run_books_check(DownStore(None), lambda: None, lambda: NOW, lines.append) is None
    assert lines == ["accountant_ai_books:failed:database"]
    quiet = FakeStore(None)
    lines = []
    assert run_books_check(quiet, lambda: None, lambda: NOW, lines.append) is None
    assert lines == [] and quiet.purged == []
    store = FakeStore(asking())
    lines = []
    result = run_books_check(
        store,
        lambda: FakeClient([answer([{"key": KEY, "reason": "Three times the usual."}])]),
        lambda: NOW,
        lines.append,
    )
    assert result is not None and result.reasons == 1
    assert store.purged == [NOW]
    assert lines == [
        "accountant_ai_books:done:fix=1,check=3,info=1,asked=1,reasons=1",
        "accountant_ai_books:removed_runs=2",
    ]
