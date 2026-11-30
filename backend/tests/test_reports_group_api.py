"""HTTP tests for the Reports group card on Settings, AI staff (All reports in one place, step 2,
DL-293), with an in-memory flow.

Owner (30 Nov 2026): the bots post every report into one private Telegram group with Topics.
Only the Owner sees the card and may turn the group off or on, pick its language or forget it,
with the current version; the database checks the right again and audits each change.
"""

from __future__ import annotations

from typing import Any
from uuid import UUID, uuid4

import psycopg
import pytest
from fastapi.testclient import TestClient

from property_rental.app import create_app
from property_rental.reports_group_api import (
    PostgresReportsGroupFlow,
    ReportsGroupChange,
    ReportsGroupInvalid,
    ReportsGroupNotFound,
    ReportsGroupRefused,
    ReportsGroupUnavailable,
    ReportsGroupVersionConflict,
    UnavailableReportsGroupFlow,
    _raise,
)
from test_unit_api import BROWSER, actor_with


class InMemoryReportsGroupFlow:
    def __init__(self) -> None:
        self.state: dict[str, Any] = {
            "state": "LINKED",
            "enabled": True,
            "title": "CHETANA reports",
            "language": "en",
            "linked_at": "2026-11-30T05:00:00+00:00",
            "linked_by_owner": True,
            "broken_reason": None,
            "broken_at": None,
            "ai_manager_on": True,
            "manager_set": True,
            "manager_name": "Sophea",
            "check": {
                "checked_at": "2026-11-30T05:30:00+00:00",
                "owner_in": True,
                "manager_in": True,
                "others": 0,
            },
            "joined": [],
            "last_post": {"at": "2026-11-30T05:40:00+00:00", "topic": "MONEY"},
            "topics": ["AI_STAFF", "DAILY", "MONEY", "TASKS", "URGENT"],
            "time_zone": "Asia/Phnom_Penh",
            "version": 2,
        }
        self.calls: list[tuple[str, str, Any]] = []
        self.fail: Exception | None = None
        self.race = False

    def card(self, actor_id: str, property_id: UUID) -> dict[str, Any]:
        del property_id
        self.calls.append(("card", actor_id, None))
        return dict(self.state)

    def save(
        self, actor_id: str, property_id: UUID, version: int, change: ReportsGroupChange
    ) -> dict[str, Any]:
        del property_id
        self.calls.append(("save", actor_id, (version, change.enabled, change.language)))
        if self.fail is not None:
            raise self.fail
        if self.race:
            self.state["version"] += 1
            raise ReportsGroupVersionConflict(-1)
        if self.state["state"] != "LINKED":
            raise ReportsGroupInvalid("NOT_LINKED")
        self.state |= {
            "enabled": change.enabled,
            "language": change.language,
            "version": version + 1,
        }
        return dict(self.state)

    def forget(self, actor_id: str, property_id: UUID, version: int) -> dict[str, Any]:
        del property_id
        self.calls.append(("forget", actor_id, version))
        if self.state["state"] == "NOT_LINKED":
            raise ReportsGroupInvalid("NOT_LINKED")
        self.state = {
            "state": "NOT_LINKED",
            "ai_manager_on": True,
            "manager_set": True,
            "manager_name": "Sophea",
            "version": version + 1,
        }
        return dict(self.state)


def client(property_id: UUID, flow: object, *capabilities: str) -> TestClient:
    return TestClient(
        create_app(
            actor_resolver=lambda _: actor_with(property_id, *capabilities),
            reports_group_flow=flow,  # type: ignore[arg-type]
        )
    )


def test_only_the_owner_reads_and_changes_the_reports_group_card() -> None:
    property_id = uuid4()
    flow = InMemoryReportsGroupFlow()
    url = f"/properties/{property_id}/reports-group"
    manager = client(property_id, flow, "ai_office.view", "settings.manage", "audit.view")
    other = client(uuid4(), flow, "ai_manager.manage")
    for blocked in (manager, other):
        assert blocked.get(url).status_code == 403
        changed = blocked.put(
            url, headers={**BROWSER, "If-Match": '"2"'}, json={"enabled": False, "language": "en"}
        )
        assert changed.status_code == 403
        forgot = blocked.post(f"{url}/forget", headers={**BROWSER, "If-Match": '"2"'})
        assert forgot.status_code == 403
    assert flow.calls == []

    owner = client(property_id, flow, "ai_manager.manage")
    card = owner.get(url)
    assert card.status_code == 200 and card.headers["ETag"] == '"2"'
    data = card.json()["data"]
    assert data["state"] == "LINKED" and data["title"] == "CHETANA reports"
    assert data["check"]["others"] == 0 and data["last_post"]["topic"] == "MONEY"
    # A change needs the browser guard.
    no_browser = owner.put(
        url, headers={"If-Match": '"2"'}, json={"enabled": False, "language": "en"}
    )
    assert no_browser.status_code == 403
    assert [call[0] for call in flow.calls] == ["card"]


def test_turn_off_on_and_the_language_need_the_version_and_good_values() -> None:
    property_id = uuid4()
    flow = InMemoryReportsGroupFlow()
    owner = client(property_id, flow, "ai_manager.manage")
    url = f"/properties/{property_id}/reports-group"
    off = {"enabled": False, "language": "en"}

    assert owner.put(url, headers=BROWSER, json=off).status_code == 412
    stale = owner.put(url, headers={**BROWSER, "If-Match": '"1"'}, json=off)
    assert stale.status_code == 412 and stale.json()["error"]["current_version"] == 2
    for bad in ({"enabled": False}, {"enabled": False, "language": "fr"}, off | {"x": 1}):
        assert owner.put(url, headers={**BROWSER, "If-Match": '"2"'}, json=bad).status_code == 422
    assert not [call for call in flow.calls if call[0] == "save"]

    turned = owner.put(url, headers={**BROWSER, "If-Match": '"2"'}, json=off)
    assert turned.status_code == 200 and turned.headers["ETag"] == '"3"'
    assert turned.json()["data"]["enabled"] is False
    khmer = owner.put(
        url, headers={**BROWSER, "If-Match": '"3"'}, json={"enabled": True, "language": "km"}
    )
    assert khmer.status_code == 200 and khmer.json()["data"]["language"] == "km"
    assert [call[2] for call in flow.calls if call[0] == "save"] == [
        (2, False, "en"),
        (3, True, "km"),
    ]

    # Someone saved first, between the read and the save: 412 with the newest version.
    flow.race = True
    raced = owner.put(url, headers={**BROWSER, "If-Match": '"4"'}, json=off)
    assert raced.status_code == 412 and raced.json()["error"]["current_version"] == 5


def test_forget_and_a_change_without_a_linked_group_is_refused_with_a_code() -> None:
    property_id = uuid4()
    flow = InMemoryReportsGroupFlow()
    owner = client(property_id, flow, "ai_manager.manage")
    url = f"/properties/{property_id}/reports-group"

    forgotten = owner.post(f"{url}/forget", headers={**BROWSER, "If-Match": '"2"'})
    assert forgotten.status_code == 200 and forgotten.headers["ETag"] == '"3"'
    assert forgotten.json()["data"]["state"] == "NOT_LINKED"
    again = owner.post(f"{url}/forget", headers={**BROWSER, "If-Match": '"3"'})
    assert again.status_code == 409
    assert again.json()["error"]["code"] == "REPORTS_GROUP_NOT_LINKED"
    changed = owner.put(
        url, headers={**BROWSER, "If-Match": '"3"'}, json={"enabled": True, "language": "en"}
    )
    assert changed.status_code == 409

    flow.fail = ReportsGroupRefused("refused")
    flow.state |= {"state": "LINKED"}
    refused = owner.put(
        url, headers={**BROWSER, "If-Match": '"3"'}, json={"enabled": True, "language": "en"}
    )
    assert refused.status_code == 403
    flow.fail = ReportsGroupInvalid("NOT_VALID")
    invalid = owner.put(
        url, headers={**BROWSER, "If-Match": '"3"'}, json={"enabled": True, "language": "en"}
    )
    assert invalid.status_code == 422


def test_the_reports_group_card_without_a_database_answers_503() -> None:
    property_id = uuid4()
    owner = client(property_id, UnavailableReportsGroupFlow(), "ai_manager.manage")
    assert owner.get(f"/properties/{property_id}/reports-group").status_code == 503


class _Diag:
    def __init__(self, hint: str | None) -> None:
        self.message_hint = hint


class _Refusal(psycopg.Error):
    def __init__(self, sqlstate: str, hint: str | None = None) -> None:
        self._state = sqlstate
        self._diag = _Diag(hint)
        super().__init__("refused")

    @property
    def sqlstate(self) -> str | None:  # type: ignore[override]
        return self._state

    @property
    def diag(self) -> Any:
        return self._diag


def test_database_refusals_map_to_the_card_errors() -> None:
    cases: list[tuple[psycopg.Error, type[Exception]]] = [
        (_Refusal("42501"), ReportsGroupRefused),
        (_Refusal("40001", "VERSION_CHANGED"), ReportsGroupVersionConflict),
        (_Refusal("22023"), ReportsGroupNotFound),
        (_Refusal("22023", "NOT_LINKED"), ReportsGroupInvalid),
        (_Refusal("08006"), ReportsGroupUnavailable),
    ]
    for error, expected in cases:
        with pytest.raises(expected):
            _raise(error)
    with pytest.raises(ReportsGroupInvalid) as caught:
        _raise(_Refusal("22023", "NOT_LINKED"))
    assert caught.value.code == "NOT_LINKED"
    # Without a database the Postgres flow answers "unavailable", never a crash.
    with pytest.raises(ReportsGroupUnavailable):
        PostgresReportsGroupFlow("postgresql://nobody@127.0.0.1:1/none").card(str(uuid4()), uuid4())
