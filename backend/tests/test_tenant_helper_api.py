"""HTTP tests for the Tenant helper settings tab and history (DL-274), with an in-memory flow."""

from __future__ import annotations

from datetime import datetime
from typing import Any
from uuid import UUID, uuid4

from fastapi.testclient import TestClient

from property_rental.app import create_app
from property_rental.tenant_helper_api import (
    TenantHelperSettingsChange,
    TenantHelperVersionConflict,
    UnavailableTenantHelperFlow,
)
from test_unit_api import BROWSER, actor_with

DEFAULTS: dict[str, Any] = {
    "enabled": False,
    "monthly_limit_usd_cents": 3000,
    "daily_answers_per_tenant": 20,
    "version": 0,
}
CARD: dict[str, Any] = {
    "enabled": True,
    "monthly_limit_usd_cents": 3000,
    "daily_answers_per_tenant": 20,
    "reason": "Owner turned the Tenant helper on",
}
UNIT_A = str(uuid4())
UNIT_B = str(uuid4())


class InMemoryTenantHelperFlow:
    def __init__(self) -> None:
        self.saved: dict[str, Any] = dict(DEFAULTS)
        self.cost = 24_500_000
        self.saves: list[tuple[str, str]] = []
        self.messages = [
            {
                "id": str(uuid4()),
                "occurred_at": f"2026-11-24T0{hour}:00:00+07:00",
                "kind": "ANSWER" if hour % 2 else "QUESTION",
                "unit_id": UNIT_A if hour > 4 else UNIT_B,
                "unit_number": "TH205" if hour > 4 else "TH101",
                "body": f"Message {hour}",
                "cost_micro_usd": 45000 if hour % 2 else 0,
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
        values: TenantHelperSettingsChange,
    ) -> dict[str, Any]:
        del property_id
        if expected_version != self.saved["version"]:
            raise TenantHelperVersionConflict(-1)
        self.saves.append((actor_id, values.reason))
        self.saved = {**values.model_dump(exclude={"reason"}), "version": expected_version + 1}
        return dict(self.saved)

    def month_cost(self, property_id: UUID) -> int:
        del property_id
        return self.cost

    def history(
        self, property_id: UUID, unit_id: UUID | None, limit: int, before: datetime | None
    ) -> list[dict[str, Any]]:
        del property_id
        rows = [
            row
            for row in self.messages
            if (before is None or datetime.fromisoformat(str(row["occurred_at"])) < before)
            and (unit_id is None or row["unit_id"] == str(unit_id))
        ]
        return rows[:limit]

    def units(self, property_id: UUID) -> list[dict[str, Any]]:
        del property_id
        return [
            {"unit_id": UNIT_B, "unit_number": "TH101"},
            {"unit_id": UNIT_A, "unit_number": "TH205"},
        ]


def client(property_id: UUID, flow: object, *capabilities: str) -> TestClient:
    return TestClient(
        create_app(
            actor_resolver=lambda _: actor_with(property_id, *capabilities),
            tenant_helper_flow=flow,  # type: ignore[arg-type]
        )
    )


def test_only_the_owner_right_reads_and_changes_the_settings() -> None:
    property_id = uuid4()
    flow = InMemoryTenantHelperFlow()
    owner = client(property_id, flow, "tenant_helper.manage", "tenant_helper.history")
    manager = client(property_id, flow, "tenant_helper.history", "settings.manage")
    other = client(uuid4(), flow, "tenant_helper.manage")
    url = f"/properties/{property_id}/tenant-helper"

    for blocked in (manager, other):
        assert blocked.get(url).status_code == 403
        assert (
            blocked.put(url, headers={**BROWSER, "If-Match": '"0"'}, json=CARD).status_code == 403
        )
    card = owner.get(url)
    assert card.status_code == 200 and card.headers["ETag"] == '"0"'
    data = card.json()["data"]
    assert data["enabled"] is False and data["daily_answers_per_tenant"] == 20
    assert data["month_cost"] == "$24.50" and data["month_used_percent"] == 81
    assert owner.put(url, headers={"If-Match": '"0"'}, json=CARD).status_code == 403  # no browser


def test_saving_the_tenant_helper_needs_the_version_a_reason_and_good_values() -> None:
    property_id = uuid4()
    flow = InMemoryTenantHelperFlow()
    owner = client(property_id, flow, "tenant_helper.manage")
    url = f"/properties/{property_id}/tenant-helper"

    assert owner.put(url, headers=BROWSER, json=CARD).status_code == 412
    assert owner.put(url, headers={**BROWSER, "If-Match": '"3"'}, json=CARD).status_code == 412
    for change in (
        {"reason": "  "},
        {"monthly_limit_usd_cents": 100_001},
        {"monthly_limit_usd_cents": -1},
        {"daily_answers_per_tenant": 0},
        {"daily_answers_per_tenant": 201},
        {"secret": "x"},
    ):
        answer = owner.put(url, headers={**BROWSER, "If-Match": '"0"'}, json=CARD | change)
        assert answer.status_code == 422, change
    saved = owner.put(url, headers={**BROWSER, "If-Match": '"0"'}, json=CARD)
    assert saved.status_code == 200 and saved.headers["ETag"] == '"1"'
    assert saved.json()["data"]["enabled"] is True
    assert flow.saves[-1][1] == "Owner turned the Tenant helper on"
    stale = owner.put(url, headers={**BROWSER, "If-Match": '"0"'}, json=CARD)
    assert stale.status_code == 412


def test_the_owner_and_the_manager_read_the_history_by_unit() -> None:
    property_id = uuid4()
    flow = InMemoryTenantHelperFlow()
    manager = client(property_id, flow, "tenant_helper.history")
    settings_only = client(property_id, flow, "tenant_helper.manage")
    url = f"/properties/{property_id}/tenant-helper/history"

    assert settings_only.get(url).status_code == 403
    first = manager.get(url, params={"limit": 4}).json()["data"]
    assert [row["body"] for row in first["items"]] == [
        "Message 9",
        "Message 8",
        "Message 7",
        "Message 6",
    ]
    assert first["items"][0]["cost"] == "$0.05" and first["items"][1]["cost"] == "$0.00"
    assert [unit["unit_number"] for unit in first["units"]] == ["TH101", "TH205"]
    second = manager.get(url, params={"limit": 4, "before": first["next_before"]}).json()["data"]
    assert second["items"][0]["body"] == "Message 5"
    only_b = manager.get(url, params={"unit_id": UNIT_B}).json()["data"]
    assert [row["unit_number"] for row in only_b["items"]] == ["TH101"] * 4
    assert only_b["next_before"] is None
    assert manager.get(url, params={"unit_id": "TH101"}).status_code == 422
    assert manager.get(url, params={"limit": 201}).status_code == 422
    assert manager.get(url, params={"before": "2026-11-24T05:00:00"}).status_code == 422


def test_no_database_answers_503() -> None:
    property_id = uuid4()
    owner = client(
        property_id, UnavailableTenantHelperFlow(), "tenant_helper.manage", "tenant_helper.history"
    )
    assert owner.get(f"/properties/{property_id}/tenant-helper").status_code == 503
    assert owner.get(f"/properties/{property_id}/tenant-helper/history").status_code == 503
