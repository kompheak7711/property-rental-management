"""HTTP tests for the AI Manager settings card and history (DL-263), the Manager's Telegram
line (DL-288) and the "Day review and needs attention" lines (DL-291), with an in-memory flow."""

from __future__ import annotations

from datetime import datetime
from typing import Any
from uuid import UUID, uuid4

from fastapi.testclient import TestClient

from property_rental.ai_manager_api import (
    AiManagerInvalid,
    AiManagerManagerChange,
    AiManagerReviewChange,
    AiManagerSettingsChange,
    AiManagerVersionConflict,
    UnavailableAiManagerFlow,
    usd_from_micro,
)
from property_rental.app import create_app
from test_unit_api import BROWSER, actor_with

DEFAULTS: dict[str, Any] = {
    "enabled": False,
    "owner_telegram_user_id": None,
    "report_time": "07:30",
    "big_payment_usd_cents": 50000,
    "quiet_from": "22:00",
    "quiet_until": "06:00",
    "monthly_limit_usd_cents": 2000,
    "version": 0,
}
CARD: dict[str, Any] = {
    "enabled": True,
    "owner_telegram_user_id": 123456789,
    "report_time": "07:30",
    "big_payment_usd_cents": 50000,
    "quiet_from": "22:00",
    "quiet_until": "06:00",
    "monthly_limit_usd_cents": 2000,
    "reason": "Owner set up the AI Manager",
}


MANAGER_ACTOR = UUID("6d0f0c3e-8a51-4c1b-9d5e-2f1a0b7c9e11")


class InMemoryAiManagerFlow:
    def __init__(self) -> None:
        self.saved: dict[str, Any] = dict(DEFAULTS)
        self.cost = 1_610_000
        self.saves: list[tuple[str, str]] = []
        self.messages = [
            {
                "id": str(uuid4()),
                "occurred_at": f"2026-11-22T0{hour}:00:00+07:00",
                "kind": "ANSWER" if hour % 2 else "QUESTION",
                "body": f"Message {hour}",
                "cost_micro_usd": 34000 if hour % 2 else 0,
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
        values: AiManagerSettingsChange,
    ) -> dict[str, Any]:
        del property_id
        if expected_version != self.saved["version"]:
            raise AiManagerVersionConflict(-1)
        if values.enabled and values.owner_telegram_user_id is None:
            raise AiManagerInvalid("OWNER_ACCOUNT_NEEDED")
        self.saves.append((actor_id, values.reason))
        self.saved = {
            **values.model_dump(exclude={"reason"}),
            "version": expected_version + 1,
        }
        return dict(self.saved)

    def month_cost(self, property_id: UUID) -> int:
        del property_id
        return self.cost

    def manager_choices(self, property_id: UUID) -> list[dict[str, Any]]:
        del property_id
        return [{"actor_id": MANAGER_ACTOR, "name": "Dara (Manager)"}]

    def save_manager(
        self,
        property_id: UUID,
        actor_id: str,
        expected_version: int,
        values: AiManagerManagerChange,
    ) -> dict[str, Any]:
        del property_id
        if expected_version != self.saved["version"]:
            raise AiManagerVersionConflict(-1)
        manager = values.manager_actor_id
        if manager is not None and manager != MANAGER_ACTOR:
            raise AiManagerInvalid("NOT_A_MANAGER")
        account = values.manager_telegram_user_id
        if account is not None and account == self.saved.get("owner_telegram_user_id"):
            raise AiManagerInvalid("OWNER_ACCOUNT")
        self.saves.append((actor_id, values.reason))
        self.saved = {
            **self.saved,
            "manager_actor_id": None if manager is None else str(manager),
            "manager_name": None if manager is None else "Dara (Manager)",
            "manager_telegram_user_id": values.manager_telegram_user_id,
            "manager_language": None,
            "version": expected_version + 1,
        }
        return dict(self.saved)

    def save_review(
        self,
        property_id: UUID,
        actor_id: str,
        expected_version: int,
        values: AiManagerReviewChange,
    ) -> dict[str, Any]:
        del property_id
        if expected_version != self.saved["version"]:
            raise AiManagerVersionConflict(-1)
        self.saves.append((actor_id, values.reason))
        self.saved = {
            **self.saved,
            **values.model_dump(exclude={"reason"}),
            "version": expected_version + 1,
        }
        return dict(self.saved)

    def history(
        self, property_id: UUID, limit: int, before: datetime | None
    ) -> list[dict[str, Any]]:
        del property_id
        rows = [
            row
            for row in self.messages
            if before is None or datetime.fromisoformat(str(row["occurred_at"])) < before
        ]
        return rows[:limit]


def client(property_id: UUID, flow: object, *capabilities: str) -> TestClient:
    return TestClient(
        create_app(
            actor_resolver=lambda _: actor_with(property_id, *capabilities),
            ai_manager_flow=flow,  # type: ignore[arg-type]
        )
    )


def test_only_the_owner_right_reads_and_changes_the_card() -> None:
    property_id = uuid4()
    flow = InMemoryAiManagerFlow()
    owner = client(property_id, flow, "ai_manager.manage")
    manager = client(property_id, flow, "settings.manage", "reports.read", "audit.view")
    other = client(uuid4(), flow, "ai_manager.manage")
    url = f"/properties/{property_id}/ai-manager"

    for blocked in (manager, other):
        assert blocked.get(url).status_code == 403
        assert blocked.get(f"{url}/history").status_code == 403
        assert (
            blocked.put(url, headers={**BROWSER, "If-Match": '"0"'}, json=CARD).status_code == 403
        )

    card = owner.get(url)
    assert card.status_code == 200 and card.headers["ETag"] == '"0"'
    data = card.json()["data"]
    assert data["enabled"] is False and data["report_time"] == "07:30"
    assert data["month_cost"] == "$1.61" and data["month_used_percent"] == 8
    assert owner.put(url, headers={"If-Match": '"0"'}, json=CARD).status_code == 403  # no browser


def test_saving_needs_the_version_a_reason_and_good_values() -> None:
    property_id = uuid4()
    flow = InMemoryAiManagerFlow()
    owner = client(property_id, flow, "ai_manager.manage")
    url = f"/properties/{property_id}/ai-manager"

    assert owner.put(url, headers=BROWSER, json=CARD).status_code == 412
    assert owner.put(url, headers={**BROWSER, "If-Match": '"3"'}, json=CARD).status_code == 412
    for change in (
        {"reason": "  "},
        {"report_time": "7:30"},
        {"quiet_from": "24:00"},
        {"big_payment_usd_cents": 0},
        {"monthly_limit_usd_cents": 100_001},
        {"owner_telegram_user_id": 0},
        {"secret": "x"},
    ):
        answer = owner.put(url, headers={**BROWSER, "If-Match": '"0"'}, json=CARD | change)
        assert answer.status_code == 422, change
    needs_account = owner.put(
        url, headers={**BROWSER, "If-Match": '"0"'}, json=CARD | {"owner_telegram_user_id": None}
    )
    assert needs_account.status_code == 422
    # The database refuses it too (a second guard).
    flow_only = InMemoryAiManagerFlow()
    try:
        flow_only.save(
            property_id,
            "owner",
            0,
            AiManagerSettingsChange.model_construct(**(CARD | {"owner_telegram_user_id": None})),
        )
    except AiManagerInvalid as exc:
        assert exc.code == "OWNER_ACCOUNT_NEEDED"
    else:
        raise AssertionError("not refused")

    saved = owner.put(url, headers={**BROWSER, "If-Match": '"0"'}, json=CARD)
    assert saved.status_code == 200 and saved.headers["ETag"] == '"1"'
    assert saved.json()["data"]["enabled"] is True
    assert saved.json()["data"]["owner_telegram_user_id"] == 123456789
    assert flow.saves[-1][1] == "Owner set up the AI Manager"
    stale = owner.put(url, headers={**BROWSER, "If-Match": '"0"'}, json=CARD)
    assert stale.status_code == 412


def test_history_pages_newest_first_with_cost_text() -> None:
    property_id = uuid4()
    flow = InMemoryAiManagerFlow()
    owner = client(property_id, flow, "ai_manager.manage")
    url = f"/properties/{property_id}/ai-manager/history"

    first = owner.get(url, params={"limit": 4}).json()["data"]
    assert [row["body"] for row in first["items"]] == [
        "Message 9",
        "Message 8",
        "Message 7",
        "Message 6",
    ]
    assert first["items"][0]["cost"] == "$0.04" and first["items"][1]["cost"] == "$0.00"
    second = owner.get(url, params={"limit": 4, "before": first["next_before"]}).json()["data"]
    assert second["items"][0]["body"] == "Message 5"
    last = owner.get(url, params={"limit": 50}).json()["data"]
    assert len(last["items"]) == 9 and last["next_before"] is None
    assert owner.get(url, params={"limit": 0}).status_code == 422
    assert owner.get(url, params={"limit": 201}).status_code == 422
    assert owner.get(url, params={"before": "2026-11-22T05:00:00"}).status_code == 422


def test_no_database_answers_503_and_micro_dollars_round_up() -> None:
    property_id = uuid4()
    owner = client(property_id, UnavailableAiManagerFlow(), "ai_manager.manage")
    assert owner.get(f"/properties/{property_id}/ai-manager").status_code == 503
    assert usd_from_micro(0) == "$0.00"
    assert usd_from_micro(1) == "$0.01"
    assert usd_from_micro(34000) == "$0.04"
    assert usd_from_micro(20_000_000) == "$20.00"
    assert usd_from_micro(1_234_560_000) == "$1,234.56"


def test_the_owner_sets_and_clears_the_manager_with_the_version_and_a_reason() -> None:
    """DL-288: only the Owner sets the Manager; app user and Telegram account go together."""
    property_id = uuid4()
    flow = InMemoryAiManagerFlow()
    owner = client(property_id, flow, "ai_manager.manage")
    manager = client(property_id, flow, "ai_office.view", "staff_tasks.give", "settings.manage")
    url = f"/properties/{property_id}/ai-manager/manager"
    body = {
        "manager_actor_id": str(MANAGER_ACTOR),
        "manager_telegram_user_id": 5151,
        "reason": "Dara asks the bot",
    }

    card = owner.get(f"/properties/{property_id}/ai-manager").json()["data"]
    assert card["manager_actor_id"] is None and card["manager_telegram_user_id"] is None
    assert card["manager_choices"] == [{"actor_id": str(MANAGER_ACTOR), "name": "Dara (Manager)"}]
    assert manager.put(url, headers={**BROWSER, "If-Match": '"0"'}, json=body).status_code == 403
    assert owner.put(url, headers={"If-Match": '"0"'}, json=body).status_code == 403  # no browser
    assert owner.put(url, headers=BROWSER, json=body).status_code == 412
    for change in (
        {"manager_telegram_user_id": None},
        {"manager_actor_id": None},
        {"manager_telegram_user_id": 0},
        {"reason": " "},
        {"language": "km"},
    ):
        answer = owner.put(url, headers={**BROWSER, "If-Match": '"0"'}, json=body | change)
        assert answer.status_code == 422, change
    stranger = body | {"manager_actor_id": str(uuid4())}
    assert owner.put(url, headers={**BROWSER, "If-Match": '"0"'}, json=stranger).status_code == 422

    saved = owner.put(url, headers={**BROWSER, "If-Match": '"0"'}, json=body)
    assert saved.status_code == 200 and saved.headers["ETag"] == '"1"'
    data = saved.json()["data"]
    assert data["manager_name"] == "Dara (Manager)" and data["manager_telegram_user_id"] == 5151
    assert data["manager_language"] is None
    assert flow.saves[-1][1] == "Dara asks the bot"
    assert owner.put(url, headers={**BROWSER, "If-Match": '"0"'}, json=body).status_code == 412

    cleared = owner.put(
        url,
        headers={**BROWSER, "If-Match": '"1"'},
        json={"manager_actor_id": None, "manager_telegram_user_id": None, "reason": "Dara left"},
    )
    assert cleared.status_code == 200
    assert cleared.json()["data"]["manager_actor_id"] is None


REVIEW: dict[str, Any] = {
    "day_review_time": "18:30",
    "urgent_repair_minutes": 90,
    "repair_urgent_days": 2,
    "repair_normal_days": 5,
    "repeat_problem_count": 4,
    "repeat_problem_days": 45,
    "meter_late_days": 2,
    "late_count_per_week": 3,
    "expense_wait_days": 4,
    "reason": "Evening review a little later",
}


def test_the_owner_sets_the_day_review_lines_with_the_version_and_a_reason() -> None:
    """DL-291: the card shows the 473 defaults; only the Owner saves the review lines."""
    property_id = uuid4()
    flow = InMemoryAiManagerFlow()
    owner = client(property_id, flow, "ai_manager.manage")
    manager = client(property_id, flow, "ai_office.view", "staff_tasks.give", "settings.manage")
    url = f"/properties/{property_id}/ai-manager/review"

    card = owner.get(f"/properties/{property_id}/ai-manager").json()["data"]
    assert card["day_review_time"] == "18:00" and card["urgent_repair_minutes"] == 60
    assert card["repair_normal_days"] == 3 and card["expense_wait_days"] == 2
    assert manager.put(url, headers={**BROWSER, "If-Match": '"0"'}, json=REVIEW).status_code == 403
    assert owner.put(url, headers={"If-Match": '"0"'}, json=REVIEW).status_code == 403  # no browser
    assert owner.put(url, headers=BROWSER, json=REVIEW).status_code == 412
    for change in (
        {"day_review_time": "18.30"},
        {"day_review_time": "24:00"},
        {"urgent_repair_minutes": 14},
        {"urgent_repair_minutes": 1441},
        {"repair_urgent_days": 0},
        {"repair_normal_days": 61},
        {"repeat_problem_count": 1},
        {"repeat_problem_days": 6},
        {"meter_late_days": 16},
        {"late_count_per_week": 8},
        {"expense_wait_days": 31},
        {"reason": "  "},
        {"checklist_time": "09:00"},
    ):
        answer = owner.put(url, headers={**BROWSER, "If-Match": '"0"'}, json=REVIEW | change)
        assert answer.status_code == 422, change
    assert flow.saves == []

    saved = owner.put(url, headers={**BROWSER, "If-Match": '"0"'}, json=REVIEW)
    assert saved.status_code == 200 and saved.headers["ETag"] == '"1"'
    data = saved.json()["data"]
    assert data["day_review_time"] == "18:30" and data["repeat_problem_days"] == 45
    assert data["enabled"] is False  # the other card lines stay as they were
    assert flow.saves[-1][1] == "Evening review a little later"
    assert owner.put(url, headers={**BROWSER, "If-Match": '"0"'}, json=REVIEW).status_code == 412
