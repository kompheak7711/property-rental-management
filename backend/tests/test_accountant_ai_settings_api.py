"""HTTP tests for the Accountant AI settings tab and history (DL-281 step 6), in memory."""

from __future__ import annotations

from datetime import datetime
from typing import Any
from uuid import UUID, uuid4

from fastapi.testclient import TestClient

from property_rental.accountant_ai_settings_api import (
    AccountantAiSettingsChange,
    AccountantAiVersionConflict,
    Job,
    UnavailableAccountantAiFlow,
)
from property_rental.app import create_app
from test_unit_api import BROWSER, actor_with

DEFAULTS: dict[str, Any] = {"enabled": False, "monthly_limit_usd_cents": 2000, "version": 0}
CARD: dict[str, Any] = {
    "enabled": True,
    "monthly_limit_usd_cents": 2000,
    "reason": "Start the Accountant AI test",
}
JOBS: tuple[Job, ...] = ("READ_BILL", "BOOKS_CHECK", "MONTH_NOTE")


class InMemoryAccountantAiFlow:
    def __init__(self) -> None:
        self.saved: dict[str, Any] = dict(DEFAULTS)
        self.cost = 16_400_000
        self.saves: list[tuple[str, str]] = []
        self.rows: list[dict[str, Any]] = [
            {
                "id": str(uuid4()),
                "job": JOBS[hour % 3],
                "occurred_at": f"2026-11-25T0{hour}:00:00+07:00",
                "who_name": None if hour % 3 else "Dara",
                "status": "DONE",
                "why": None,
                "cost_micro_usd": 30_000 if hour % 3 == 0 else 0,
                "details": {},
            }
            for hour in range(9, 0, -1)
        ]

    def settings(self, property_id: UUID) -> dict[str, Any]:
        del property_id
        return dict(self.saved)

    def save(
        self,
        property_id: UUID,
        actor_id: str,
        expected_version: int,
        values: AccountantAiSettingsChange,
    ) -> dict[str, Any]:
        del property_id
        if expected_version != self.saved["version"]:
            raise AccountantAiVersionConflict(-1)
        self.saves.append((actor_id, values.reason))
        self.saved = {**values.model_dump(exclude={"reason"}), "version": expected_version + 1}
        return dict(self.saved)

    def month_cost(self, property_id: UUID) -> int:
        del property_id
        return self.cost

    def history(
        self, property_id: UUID, job: Job | None, limit: int, before: datetime | None
    ) -> list[dict[str, Any]]:
        del property_id
        return [
            row
            for row in self.rows
            if (before is None or datetime.fromisoformat(str(row["occurred_at"])) < before)
            and (job is None or row["job"] == job)
        ][:limit]


def client(property_id: UUID, flow: object, *capabilities: str) -> TestClient:
    return TestClient(
        create_app(
            actor_resolver=lambda _: actor_with(property_id, *capabilities),
            accountant_ai_flow=flow,  # type: ignore[arg-type]
        )
    )


def test_only_the_owner_right_reads_and_changes_the_accountant_ai_settings() -> None:
    property_id = uuid4()
    flow = InMemoryAccountantAiFlow()
    owner = client(property_id, flow, "accountant_ai.manage")
    accountant = client(property_id, flow, "accountant_ai.books_check", "settings.manage")
    other = client(uuid4(), flow, "accountant_ai.manage")
    url = f"/properties/{property_id}/accountant-ai"

    for blocked in (accountant, other):
        assert blocked.get(url).status_code == 403
        assert (
            blocked.put(url, headers={**BROWSER, "If-Match": '"0"'}, json=CARD).status_code == 403
        )
        assert blocked.get(url + "/history").status_code == 403
    card = owner.get(url)
    assert card.status_code == 200 and card.headers["ETag"] == '"0"'
    data = card.json()["data"]
    assert (data["enabled"], data["monthly_limit_usd_cents"]) == (False, 2000)
    assert data["month_cost"] == "$16.40" and data["month_used_percent"] == 82
    assert owner.put(url, headers={"If-Match": '"0"'}, json=CARD).status_code == 403  # no browser


def test_saving_the_accountant_ai_needs_the_version_a_reason_and_good_values() -> None:
    property_id = uuid4()
    flow = InMemoryAccountantAiFlow()
    owner = client(property_id, flow, "accountant_ai.manage")
    url = f"/properties/{property_id}/accountant-ai"

    assert owner.put(url, headers=BROWSER, json=CARD).status_code == 412
    assert owner.put(url, headers={**BROWSER, "If-Match": '"3"'}, json=CARD).status_code == 412
    for change in (
        {"reason": "  "},
        {"monthly_limit_usd_cents": 100_001},
        {"monthly_limit_usd_cents": -1},
        {"secret": "x"},
    ):
        answer = owner.put(url, headers={**BROWSER, "If-Match": '"0"'}, json=CARD | change)
        assert answer.status_code == 422, change
    saved = owner.put(url, headers={**BROWSER, "If-Match": '"0"'}, json=CARD)
    assert saved.status_code == 200 and saved.headers["ETag"] == '"1"'
    assert saved.json()["data"]["enabled"] is True
    assert flow.saves[-1][1] == "Start the Accountant AI test"
    assert owner.put(url, headers={**BROWSER, "If-Match": '"0"'}, json=CARD).status_code == 412


def test_the_owner_reads_the_history_by_job_one_page_at_a_time() -> None:
    property_id = uuid4()
    flow = InMemoryAccountantAiFlow()
    owner = client(property_id, flow, "accountant_ai.manage")
    url = f"/properties/{property_id}/accountant-ai/history"

    first = owner.get(url, params={"limit": 4})
    assert first.headers["Cache-Control"] == "private, no-store"
    page = first.json()["data"]
    assert [row["occurred_at"][11:13] for row in page["items"]] == ["09", "08", "07", "06"]
    assert page["items"][0]["cost"] == "$0.03" and page["items"][1]["cost"] == "$0.00"
    second = owner.get(url, params={"limit": 4, "before": page["next_before"]}).json()["data"]
    assert second["items"][0]["occurred_at"][11:13] == "05"
    notes = owner.get(url, params={"job": "READ_BILL"}).json()["data"]
    assert [row["who_name"] for row in notes["items"]] == ["Dara"] * 3
    assert notes["next_before"] is None
    assert owner.get(url, params={"job": "PAYROLL"}).status_code == 422
    assert owner.get(url, params={"limit": 201}).status_code == 422
    assert owner.get(url, params={"before": "2026-11-24T05:00:00"}).status_code == 422


def test_no_database_answers_503_for_the_accountant_ai_pages() -> None:
    property_id = uuid4()
    owner = client(property_id, UnavailableAccountantAiFlow(), "accountant_ai.manage")
    assert owner.get(f"/properties/{property_id}/accountant-ai").status_code == 503
    assert owner.get(f"/properties/{property_id}/accountant-ai/history").status_code == 503
