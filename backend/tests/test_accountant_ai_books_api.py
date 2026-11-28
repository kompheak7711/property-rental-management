"""HTTP tests for the Books check page (Accountant AI step 4, DL-282), with an in-memory flow.
The database checks every right again (see test_accountant_ai_books_check_migration.py)."""

from __future__ import annotations

from typing import Any
from uuid import UUID, uuid4

from fastapi.testclient import TestClient

from property_rental.accountant_ai_books_api import (
    BooksCheckConflict,
    BooksCheckInvalid,
    BooksCheckRefused,
    UnavailableBooksCheckFlow,
)
from property_rental.app import create_app
from test_unit_api import BROWSER, actor_with

RIGHT = "accountant_ai.books_check"
UNUSUAL = "UNUSUAL:5b0e8f43-1a2b-4c3d-8e9f-0a1b2c3d4e5f"


class InMemoryBooksCheckFlow:
    def __init__(self) -> None:
        self.checked: dict[str, dict[str, Any]] = {}
        self.refuse = False

    def lines(self, property_id: UUID, actor_id: str) -> dict[str, Any]:
        if self.refuse:
            raise BooksCheckRefused
        lines: list[dict[str, Any]] = [
            {"key": "NEEDS_CHECK", "group": "FIX", "kind": "NEEDS_CHECK", "details": {"count": 2}},
            {"key": UNUSUAL, "group": "CHECK", "kind": "UNUSUAL", "amount_cents": 30_000},
        ]
        return {
            "today": "2027-02-14",
            "last_run": None,
            "lines": [line for line in lines if line["key"] not in self.checked],
            "checked": list(self.checked.values()),
        }

    def mark(
        self, property_id: UUID, actor_id: str, line_key: str, note: str, request_id: UUID
    ) -> dict[str, Any]:
        if line_key == "NEEDS_CHECK":
            raise BooksCheckInvalid("FIX_FIRST")
        if line_key != UNUSUAL:
            raise BooksCheckInvalid("LINE_GONE")
        kept = self.checked.get(line_key)
        if kept is not None:
            if kept["request_id"] == str(request_id):
                return {"id": kept["id"], "key": line_key}
            raise BooksCheckConflict
        self.checked[line_key] = {
            "id": str(uuid4()),
            "key": line_key,
            "note": note,
            "request_id": str(request_id),
        }
        return {"id": self.checked[line_key]["id"], "key": line_key}


def client(property_id: UUID, flow: object, *capabilities: str) -> TestClient:
    person = actor_with(property_id, *capabilities)
    return TestClient(
        create_app(
            actor_resolver=lambda _: person,
            books_check_flow=flow,  # type: ignore[arg-type]
        )
    )


def test_the_books_check_lists_the_lines_and_keeps_a_checked_note() -> None:
    property_id = uuid4()
    flow = InMemoryBooksCheckFlow()
    owner = client(property_id, flow, RIGHT)
    base = f"/api/v1/properties/{property_id}/ledger/books-check/lines"
    found = owner.get(base)
    assert found.status_code == 200
    assert found.headers["Cache-Control"] == "private, no-store"
    assert [line["key"] for line in found.json()["data"]["lines"]] == ["NEEDS_CHECK", UNUSUAL]

    request_id = str(uuid4())
    body = {"line_key": UNUSUAL, "note": "  Three taps this time  ", "request_id": request_id}
    assert owner.post(base + "/checked", json=body).status_code == 403  # no browser
    marked = owner.post(base + "/checked", headers=BROWSER, json=body)
    assert marked.status_code == 201 and marked.json()["data"]["key"] == UNUSUAL
    assert flow.checked[UNUSUAL]["note"] == "Three taps this time"
    again = owner.post(base + "/checked", headers=BROWSER, json=body)
    assert again.status_code == 201
    assert again.json()["data"]["id"] == marked.json()["data"]["id"]
    other = owner.post(
        base + "/checked", headers=BROWSER, json={**body, "request_id": str(uuid4())}
    )
    assert other.status_code == 409
    assert other.json()["error"]["code"] == "BOOKS_CHECK_ALREADY_CHECKED"
    after = owner.get(base).json()["data"]
    assert [line["key"] for line in after["lines"]] == ["NEEDS_CHECK"]
    assert after["checked"][0]["note"] == "Three taps this time"


def test_a_mark_needs_a_note_and_a_line_that_may_be_marked() -> None:
    property_id = uuid4()
    flow = InMemoryBooksCheckFlow()
    owner = client(property_id, flow, RIGHT)
    base = f"/api/v1/properties/{property_id}/ledger/books-check/lines/checked"

    def mark(key: str, note: str) -> Any:
        return owner.post(
            base,
            headers=BROWSER,
            json={"line_key": key, "note": note, "request_id": str(uuid4())},
        )

    empty = mark(UNUSUAL, "   ")
    assert empty.status_code == 422
    assert empty.json()["error"]["code"] == "BOOKS_CHECK_NOTE_NEEDED"
    assert empty.json()["error"]["message"] == "Write a short note, so others know why it is fine"
    fix = mark("NEEDS_CHECK", "Fine")
    assert fix.status_code == 422 and fix.json()["error"]["code"] == "BOOKS_CHECK_FIX_FIRST"
    gone = mark("UNUSUAL:gone", "Fine")
    assert gone.status_code == 422 and gone.json()["error"]["code"] == "BOOKS_CHECK_LINE_GONE"
    assert mark(UNUSUAL, "x" * 501).status_code == 422
    assert flow.checked == {}


def test_only_people_with_the_books_check_right_open_the_page() -> None:
    property_id = uuid4()
    flow = InMemoryBooksCheckFlow()
    base = f"/api/v1/properties/{property_id}/ledger/books-check/lines"
    assert client(property_id, flow, "ledger.read").get(base).status_code == 403
    assert client(uuid4(), flow, RIGHT).get(base).status_code == 403
    flow.refuse = True
    assert client(property_id, flow, RIGHT).get(base).status_code == 403
    down = client(property_id, UnavailableBooksCheckFlow(), RIGHT)
    assert down.get(base).status_code == 503
    signed_out = TestClient(create_app(actor_resolver=lambda _: None, books_check_flow=flow))
    assert signed_out.get(base).status_code == 401
