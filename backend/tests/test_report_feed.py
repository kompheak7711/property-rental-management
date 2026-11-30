"""All reports in one place, step 1 (DL-292): each AI Manager report and warning carries its
topic for the Reports list, saved with the message in one transaction; the night's Books check
line and the tasks not done by the due day are saved on their own.

Owner (30 Nov 2026): all the bots' reports in one place. The database tests of the list are in
test_report_feed_migration.py; these check what the AI Manager hands to it.
"""

from __future__ import annotations

from collections.abc import Mapping
from datetime import date
from pathlib import Path
from types import TracebackType
from typing import Any
from uuid import UUID

import psycopg
import pytest

from property_rental import ai_manager_bot, report_feed
from property_rental import ai_manager_report as report
from test_ai_manager_report import (
    ACTOR,
    OWNER,
    PAYMENT,
    PROBLEM,
    PROPERTY,
    FakeStore,
    FakeTools,
    FakeWarnings,
    cambodia,
)
from test_ai_manager_review import (
    AI_ANSWER,
    TODAY,
    FakeClient,
    FakeSource,
    Store,
    Tools,
    _response,
    _saved,
    _with_manager,
)


class FakeFeed:
    """The reports with no message of their own (report_feed.PostgresReportFeedStore)."""

    def __init__(self) -> None:
        self.saved: list[dict[str, Any]] = []
        self.not_done: list[date] = []
        self.down = False

    def save(self, item: Mapping[str, Any]) -> None:
        if self.down:
            raise psycopg.OperationalError("down")
        self.saved.append(dict(item))

    def tasks_not_done(self, day: date) -> bool:
        if self.down:
            raise psycopg.OperationalError("down")
        self.not_done.append(day)
        return True


def _run(
    store: FakeStore,
    now: Any,
    folder: Path,
    *,
    feed: FakeFeed | None,
    warnings: FakeWarnings | None = None,
    logged: list[str] | None = None,
    review: bool = False,
    client: Any = None,
) -> report.ReportResult:
    return report.run_reports(
        store=store,  # type: ignore[arg-type]
        tools=Tools() if review else FakeTools(),
        warnings=warnings or FakeWarnings(),
        actor_id=ACTOR,
        property_id=PROPERTY,
        now=now,
        status_directory=folder,
        log=(logged.append if logged is not None else lambda _: None),
        reviews=FakeSource() if review else None,
        client=client,
        feed=feed,
    )


def test_a_feed_item_holds_the_topic_kind_words_reader_and_right() -> None:
    item = report_feed.feed_item(
        report_feed.MONEY, "BIG_PAYMENT", en="Big payment", right=report_feed.PAYMENTS_RIGHT
    )
    assert item == {
        "topic": "MONEY",
        "kind": "BIG_PAYMENT",
        "body_en": "Big payment",
        "body_km": None,
        "reader": None,
        "right": "payments.read",
        "source": None,
    }
    assert report_feed.save_values(PROPERTY, "ai-manager:x", item) == (
        PROPERTY,
        "ai-manager:x",
        "MONEY",
        "BIG_PAYMENT",
        "Big payment",
        None,
        None,
        "payments.read",
    )


def test_each_warning_carries_its_topic_and_the_right_it_needs(tmp_path: Path) -> None:
    store, warnings = FakeStore(), FakeWarnings()
    warnings.problems = [
        {
            "id": PROBLEM,
            "report_number": "PR9",
            "kind": "UNIT",
            "unit_number": "U102",
            "problem_type": "Water leak",
        }
    ]
    warnings.payments = [
        {
            "payment_id": PAYMENT,
            "receipt_number": "R0042",
            "payment_date": date(2026, 11, 22),
            "customer_name": "Dara",
            "method_name": "ABA QR",
            "amount_usd_cents": 120000,
            "unit_number": "U101",
        }
    ]
    warnings.notes = [
        {"id": "6d1c2b3a-4e5f-4a6b-8c7d-9e0f1a2b3c4d", "month": "2026-10-01", "words": "Profit."}
    ]
    warnings.helper, warnings.helper_cost = (
        {"enabled": True, "monthly_limit_usd_cents": 1000},
        (10_000_000),
    )
    store.cost = 16_000_000
    _run(store, cambodia(9, 0), tmp_path, feed=None, warnings=warnings)
    feeds = {message["body"].split(" ")[0]: message["feed"] for message in store.saved.values()}
    morning = next(m for m in store.saved.values() if m["kind"] == "MORNING_REPORT")
    assert morning["feed"] == report_feed.feed_item(
        "DAILY", "MORNING_REPORT", en=morning["body"], reader="OWNER"
    )
    assert feeds["Urgent"] | {"body_en": None, "body_km": None} == report_feed.feed_item(
        "URGENT", "URGENT_PROBLEM", right="problem_reports.read"
    )
    assert feeds["Big"]["topic"] == "MONEY" and feeds["Big"]["right"] == "payments.read"
    assert feeds["October"]["kind"] == "MONTH_NOTE" and feeds["October"]["right"] == "ledger.read"
    assert feeds["October"]["body_en"].startswith("October 2026 is closed.")
    # DL-293: the warnings have Khmer words too, for a Reports group in Khmer.
    assert feeds["Urgent"]["body_km"] == (
        "បញ្ហាបន្ទាន់ PR9: Water leak នៅ បន្ទប់ U102។ បើកក្នុងកម្មវិធី: Operations, Problem reports។"
    )
    assert feeds["Big"]["body_km"] == (
        "បានទទួលការបង់ប្រាក់ធំ: $1,200.00 តាម ABA QR ពី Dara សម្រាប់ U101 (បង្កាន់ដៃ R0042, 2026-11-22)។"
    )
    assert feeds["October"]["body_km"].startswith("October 2026 បានបិទ។")
    assert "Profit." in feeds["October"]["body_km"]
    # The AI staff costs: one item each, for the Owner only.
    costs = [m["feed"] for m in store.saved.values() if m["feed"]["kind"] == "AI_COST"]
    assert len(costs) == 3
    assert {(item["topic"], item["reader"], item["right"]) for item in costs} == {
        ("AI_STAFF", "OWNER", None)
    }
    assert all("ដែនកំណត់ខែនេះ" in item["body_km"] for item in costs)
    # Every report carries its own words, in English.
    for message in store.saved.values():
        assert message["feed"]["body_en"] == message["body"]
        assert message["telegram_user_id"] == OWNER


def test_the_books_check_line_is_saved_on_its_own_and_a_failure_never_stops_the_report(
    tmp_path: Path,
) -> None:
    feed, warnings = FakeFeed(), FakeWarnings()
    warnings.books = {"fix": 1, "check": 2, "info": 1}
    assert _run(FakeStore(), cambodia(7, 30), tmp_path, feed=feed, warnings=warnings).morning_report
    assert feed.saved == [
        report_feed.feed_item(
            "MONEY",
            "BOOKS_CHECK",
            en=report.books_check_line(warnings.books),
            km="Books check: 3 ចំណុចត្រូវកែ (1 មុនបិទខែ)\n"
            "បើកក្នុងកម្មវិធី: Administration > Ledger > Books check",
            right="accountant_ai.books_check",
            source="books-check:2026-11-22",
        )
    ]
    # Nothing to fix: no line, nothing saved. Without the day review no tasks list either.
    quiet = FakeFeed()
    _run(FakeStore(), cambodia(7, 30), tmp_path / "quiet", feed=quiet)
    assert quiet.saved == [] and quiet.not_done == []
    # The list cannot be saved: logged, and the morning report still comes.
    down = FakeFeed()
    logged: list[str] = []
    down.down = True
    store = FakeStore()
    assert _run(
        store, cambodia(7, 30), tmp_path / "down", feed=down, warnings=warnings, logged=logged
    ).morning_report
    assert "report_feed:not_saved:BOOKS_CHECK" in logged
    assert [m["kind"] for m in store.saved.values()] == ["MORNING_REPORT"]


def test_the_reviews_are_saved_for_the_owner_in_both_languages_and_the_managers_copy_in_its_own(
    tmp_path: Path,
) -> None:
    store, feed = Store(), FakeFeed()
    _with_manager(store, "km")
    client = FakeClient([_response(AI_ANSWER)])
    assert _run(store, cambodia(18, 0), tmp_path, feed=feed, review=True, client=client).day_review
    [owner] = _saved(store, "DAY_REVIEW")
    [mine] = _saved(store, "DAY_REVIEW", "MANAGER")
    assert owner["feed"]["topic"] == "DAILY" and owner["feed"]["kind"] == "DAY_REVIEW"
    assert owner["feed"]["reader"] == "OWNER" and owner["feed"]["body_en"] == owner["body"]
    assert owner["feed"]["body_km"].startswith("សាយ័ណ្ហសួស្តី។")
    assert mine["feed"] == report_feed.feed_item(
        "DAILY", "DAY_REVIEW", km=mine["body"], reader="MANAGER"
    )
    # At the day review the tasks not done by the due day are listed once.
    assert feed.not_done == [TODAY]
    # The list cannot be made: logged, and the reviews still come.
    later, down = Store(), FakeFeed()
    logged: list[str] = []
    down.down = True
    assert _run(
        later, cambodia(18, 0), tmp_path / "down", feed=down, review=True, logged=logged
    ).day_review
    assert "report_feed:tasks_not_done_not_saved" in logged


def test_an_urgent_repair_nobody_has_taken_is_saved_once_in_both_languages(
    tmp_path: Path,
) -> None:
    store, warnings = Store(), FakeWarnings()
    _with_manager(store)
    warnings.not_taken = [
        {
            "id": "p1",
            "report_number": "UP-0200",
            "kind": "UNIT",
            "unit_number": "U204",
            "place": None,
            "problem_type": "Water leak",
            "created_at": cambodia(10, 0),
        }
    ]
    _run(store, cambodia(11, 1), tmp_path, feed=FakeFeed(), warnings=warnings, review=True)
    [owner] = [m for m in _saved(store, "WARNING") if "nobody has taken" in m["body"]]
    assert owner["feed"]["topic"] == "URGENT" and owner["feed"]["kind"] == "REPAIR_NOT_TAKEN"
    assert owner["feed"]["body_en"] == owner["body"]
    assert owner["feed"]["body_km"].startswith("ការជួសជុលបន្ទាន់ដែលមិនទាន់មាននរណាទទួល")
    # The Manager's copy is the same warning: it is not saved a second time.
    [mine] = _saved(store, "WARNING", "MANAGER")
    assert "feed" not in mine


class _Connection:
    def __init__(self, calls: list[tuple[str, tuple[object, ...]]], answer: object) -> None:
        self.calls = calls
        self.answer = answer

    def __enter__(self) -> _Connection:
        return self

    def __exit__(
        self,
        kind: type[BaseException] | None,
        error: BaseException | None,
        trace: TracebackType | None,
    ) -> None:
        self.calls.append(("COMMIT" if kind is None else "ROLLBACK", ()))

    def execute(self, statement: str, values: tuple[object, ...]) -> _Connection:
        self.calls.append((statement, values))
        return self

    def fetchone(self) -> tuple[object]:
        return (self.answer,)


def test_the_bot_saves_a_reports_feed_item_in_the_same_transaction_as_its_message(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    calls: list[tuple[str, tuple[object, ...]]] = []
    opened: list[str] = []

    def connect(url: str, **_: object) -> _Connection:
        opened.append(url)
        return _Connection(calls, {"id": "m1"})

    monkeypatch.setattr(psycopg, "connect", connect)
    store = ai_manager_bot.PostgresAiManagerBotStore("postgresql://x", PROPERTY)
    message_id = UUID("00000000-0000-4000-8000-0000000000f1")
    item = report_feed.feed_item("URGENT", "URGENT_PROBLEM", en="Urgent problem PR9")
    saved = store.record(
        {"id": message_id, "kind": "WARNING", "telegram_user_id": OWNER, "body": "x", "feed": item}
    )
    assert saved == {"id": "m1"} and opened == ["postgresql://x"]
    [(message, values), (feed, feed_values), (end, _)] = calls
    assert message.startswith("SELECT app.record_ai_manager_chat_message")
    assert values[:4] == (message_id, PROPERTY, "WARNING", "OWNER")
    assert feed == report_feed.SAVE
    assert feed_values == report_feed.save_values(PROPERTY, f"ai-manager:{message_id}", item)
    assert end == "COMMIT"
    # A chat answer has no feed item.
    calls.clear()
    store.record({"id": message_id, "kind": "ANSWER", "body": "Hi"})
    assert [statement for statement, _ in calls][1:] == ["COMMIT"]


def test_the_feed_store_saves_by_source_and_lists_the_tasks_not_done(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    calls: list[tuple[str, tuple[object, ...]]] = []
    monkeypatch.setattr(psycopg, "connect", lambda *_a, **_k: _Connection(calls, True))
    store = report_feed.PostgresReportFeedStore("postgresql://x", PROPERTY)
    item = report_feed.feed_item("MONEY", "BOOKS_CHECK", en="Books", source="books-check:x")
    store.save(item)
    assert calls[0] == (report_feed.SAVE, report_feed.save_values(PROPERTY, "books-check:x", item))
    assert store.tasks_not_done(TODAY) is True
    assert calls[2] == (report_feed.TASKS_NOT_DONE, (PROPERTY, TODAY))
