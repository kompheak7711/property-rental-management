"""HTTP tests for the Month note on the Financial statements (Accountant AI step 5, DL-283), with
an in-memory flow. The database checks every right again (see
test_accountant_ai_month_note_migration.py)."""

from __future__ import annotations

from datetime import date
from typing import Any
from uuid import UUID, uuid4

from fastapi.testclient import TestClient

from property_rental.accountant_ai_month_note_api import (
    MonthNoteInvalid,
    MonthNoteRefused,
    UnavailableMonthNoteFlow,
)
from property_rental.app import create_app
from test_unit_api import BROWSER, actor_with

READ = "accountant_ai.books_check"
MANAGE = "accountant_ai.manage"


class InMemoryMonthNoteFlow:
    def __init__(self) -> None:
        self.asked: list[tuple[date, UUID]] = []
        self.months: list[date] = []
        self.refuse = False
        self.problem: str | None = None

    def note(self, property_id: UUID, actor_id: str, month: date) -> dict[str, Any]:
        if self.refuse:
            raise MonthNoteRefused
        self.months.append(month)
        return {
            "month": month,
            "closed": True,
            "enabled": True,
            "limit_used": False,
            "note": {"id": "n1", "status": "STOPPED", "why": "NUMBER", "wrong_number": "$1,510"},
        }

    def again(
        self, property_id: UUID, actor_id: str, month: date, request_id: UUID
    ) -> dict[str, Any]:
        if self.problem is not None:
            raise MonthNoteInvalid(self.problem)
        for _kept_month, kept_request in self.asked:
            if kept_request == request_id:
                return {"id": str(kept_request), "try_no": 2, "status": "WAITING"}
        self.asked.append((month, request_id))
        return {"id": str(request_id), "try_no": 2, "status": "WAITING"}


def client(property_id: UUID, flow: object, *capabilities: str) -> TestClient:
    person = actor_with(property_id, *capabilities)
    return TestClient(
        create_app(
            actor_resolver=lambda _: person,
            month_note_flow=flow,  # type: ignore[arg-type]
        )
    )


def test_the_month_note_reads_the_month_and_the_owner_may_ask_again() -> None:
    property_id = uuid4()
    flow = InMemoryMonthNoteFlow()
    owner = client(property_id, flow, READ, MANAGE)
    base = f"/api/v1/properties/{property_id}/ledger/month-note"
    found = owner.get(base, params={"month": "2026-10-17"})
    assert found.status_code == 200
    assert found.headers["Cache-Control"] == "private, no-store"
    assert found.json()["data"]["month"] == "2026-10-01"
    assert found.json()["data"]["note"]["wrong_number"] == "$1,510"
    assert flow.months == [date(2026, 10, 1)]
    assert owner.get(base).status_code == 422  # the month is needed

    request_id = str(uuid4())
    body = {"month": "2026-10-01", "request_id": request_id}
    assert owner.post(base + "/again", json=body).status_code == 403  # no browser
    again = owner.post(base + "/again", headers=BROWSER, json=body)
    assert again.status_code == 201 and again.json()["data"]["status"] == "WAITING"
    same = owner.post(base + "/again", headers=BROWSER, json=body)
    assert same.json()["data"]["id"] == again.json()["data"]["id"]
    assert flow.asked == [(date(2026, 10, 1), UUID(request_id))]


def test_write_again_says_why_it_is_refused() -> None:
    property_id = uuid4()
    flow = InMemoryMonthNoteFlow()
    owner = client(property_id, flow, READ, MANAGE)
    base = f"/api/v1/properties/{property_id}/ledger/month-note/again"
    for problem, code, http in (
        ("NOT_CLOSED", "MONTH_NOTE_NOT_CLOSED", 422),
        ("AI_OFF", "MONTH_NOTE_AI_OFF", 422),
        ("LIMIT", "MONTH_NOTE_LIMIT", 422),
        ("NOTE_SHOWN", "MONTH_NOTE_NOTE_SHOWN", 422),
        ("TOO_MANY", "MONTH_NOTE_TOO_MANY", 422),
        ("WRITING", "MONTH_NOTE_WRITING", 409),
    ):
        flow.problem = problem
        refused = owner.post(
            base, headers=BROWSER, json={"month": "2026-10-01", "request_id": str(uuid4())}
        )
        assert refused.status_code == http
        assert refused.json()["error"]["code"] == code
    flow.problem = "AI_OFF"
    refused = owner.post(
        base, headers=BROWSER, json={"month": "2026-10-01", "request_id": str(uuid4())}
    )
    assert refused.json()["error"]["message"] == (
        "The Accountant AI is off. Turn it on in Settings first"
    )
    bad = owner.post(base, headers=BROWSER, json={"month": "October", "request_id": "x"})
    assert bad.status_code == 422


def test_only_the_right_people_read_the_note_and_only_the_owner_asks_again() -> None:
    property_id = uuid4()
    flow = InMemoryMonthNoteFlow()
    base = f"/api/v1/properties/{property_id}/ledger/month-note"
    month = {"month": "2026-10-01"}
    body = {"month": "2026-10-01", "request_id": str(uuid4())}
    reader = client(property_id, flow, READ)
    assert reader.get(base, params=month).status_code == 200
    assert reader.post(base + "/again", headers=BROWSER, json=body).status_code == 403
    assert client(property_id, flow, "ledger.read").get(base, params=month).status_code == 403
    assert client(uuid4(), flow, READ).get(base, params=month).status_code == 403
    flow.refuse = True
    assert client(property_id, flow, READ).get(base, params=month).status_code == 403
    down = client(property_id, UnavailableMonthNoteFlow(), READ, MANAGE)
    assert down.get(base, params=month).status_code == 503
    assert down.post(base + "/again", headers=BROWSER, json=body).status_code == 503
    signed_out = TestClient(create_app(actor_resolver=lambda _: None, month_note_flow=flow))
    assert signed_out.get(base, params=month).status_code == 401
    assert flow.asked == []
