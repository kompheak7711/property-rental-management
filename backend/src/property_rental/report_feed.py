"""All reports in one place, step 1 (DL-292): each report saved once with its topic.

Owner (30 Nov 2026): all the bots' reports in one place, a Telegram group with five topics
(step 2) and a Reports list on the AI office page. The AI Manager's reports, warnings and month
notes carry a feed item (`feed_item`), which `PostgresAiManagerBotStore.record` saves with the
message in one transaction; the night's Books check line and the tasks not done by the due day
are saved on their own (`PostgresReportFeedStore`). The staff summary, the staff tasks and the
hand-overs are copied by the database when they are saved (migration 20270928_479).
"""

from __future__ import annotations

from collections.abc import Mapping
from dataclasses import dataclass
from datetime import date
from typing import Any, Final, Protocol
from uuid import UUID

import psycopg

DAILY: Final = "DAILY"
URGENT: Final = "URGENT"
MONEY: Final = "MONEY"
TASKS: Final = "TASKS"
AI_STAFF: Final = "AI_STAFF"
OWNER: Final = "OWNER"
MANAGER: Final = "MANAGER"

PROBLEMS_RIGHT: Final = "problem_reports.read"
PAYMENTS_RIGHT: Final = "payments.read"
LEDGER_RIGHT: Final = "ledger.read"
BOOKS_RIGHT: Final = "accountant_ai.books_check"

SAVE: Final = "SELECT app.save_report_feed_item(%s, %s, %s, %s, %s, %s, %s, %s)"
TASKS_NOT_DONE: Final = "SELECT app.report_feed_tasks_not_done(%s, %s)"


def feed_item(
    topic: str,
    kind: str,
    *,
    en: str | None = None,
    km: str | None = None,
    reader: str | None = None,
    right: str | None = None,
    source: str | None = None,
) -> dict[str, Any]:
    """One report for the Reports list and the group: its topic and kind, the words in English
    and Khmer (one may be empty), who may read it (None: everyone with the right) and the right
    needed. A report with a message takes the message's id as its source."""
    return {
        "topic": topic,
        "kind": kind,
        "body_en": en,
        "body_km": km,
        "reader": reader,
        "right": right,
        "source": source,
    }


def save_values(property_id: UUID, source: str, item: Mapping[str, Any]) -> tuple[object, ...]:
    return (
        property_id,
        source,
        item["topic"],
        item["kind"],
        item.get("body_en"),
        item.get("body_km"),
        item.get("reader"),
        item.get("right"),
    )


class ReportFeedStore(Protocol):
    def save(self, item: Mapping[str, Any]) -> None: ...

    def tasks_not_done(self, day: date) -> bool: ...


@dataclass(frozen=True, slots=True)
class PostgresReportFeedStore:
    """Saves the reports that have no message of their own (migration 20270928_479)."""

    database_url: str
    property_id: UUID

    def save(self, item: Mapping[str, Any]) -> None:
        with psycopg.connect(self.database_url, connect_timeout=5) as connection:
            connection.execute(SAVE, save_values(self.property_id, str(item["source"]), item))

    def tasks_not_done(self, day: date) -> bool:
        with psycopg.connect(self.database_url, connect_timeout=5) as connection:
            row = connection.execute(TASKS_NOT_DONE, (self.property_id, day)).fetchone()
        return bool(row and row[0])
