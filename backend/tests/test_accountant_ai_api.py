"""HTTP tests for the bill photos and Read the bill on the Expense forms (Accountant AI step 2,
DL-281), with an in-memory flow. The database checks every right again (see
test_accountant_ai_readings_migration.py)."""

from __future__ import annotations

import base64
import io
from typing import Any
from uuid import UUID, uuid4

from fastapi.testclient import TestClient
from PIL import Image

from property_rental.accountant_ai_api import (
    BillInvalid,
    BillNotFound,
    BillRefused,
    UnavailableBillFlow,
)
from property_rental.app import create_app
from test_unit_api import BROWSER, actor_with

REQUEST = "expenses.request"
RECORD = "expenses.record"


def _png(width: int, height: int) -> bytes:
    out = io.BytesIO()
    Image.new("RGB", (width, height), (120, 140, 160)).save(out, format="PNG")
    return out.getvalue()


class InMemoryBillFlow:
    def __init__(self) -> None:
        self.photos: dict[str, tuple[str, bytes]] = {}
        self.readings: dict[str, dict[str, Any]] = {}
        self.searches: list[dict[str, Any]] = []
        self.enabled = True

    def state(self, property_id: UUID, actor_id: str) -> dict[str, Any]:
        return {"enabled": self.enabled, "limit_used": False}

    def add_photo(
        self, property_id: UUID, actor_id: str, picture: tuple[bytes, int, int]
    ) -> dict[str, Any]:
        if len(self.photos) >= 3:
            raise BillInvalid("TOO_MANY")
        key = str(uuid4())
        self.photos[key] = (actor_id, picture[0])
        return {"id": key, "width": picture[1], "height": picture[2]}

    def photo(self, property_id: UUID, actor_id: str, photo_id: UUID) -> bytes:
        found = self.photos.get(str(photo_id))
        if found is None:
            raise BillNotFound
        if found[0] != actor_id:
            raise BillRefused
        return found[1]

    def ask_reading(
        self, property_id: UUID, actor_id: str, photo_id: UUID, form: str
    ) -> dict[str, Any]:
        if str(photo_id) not in self.photos:
            raise BillInvalid("PHOTO_NOT_FOUND")
        key = str(uuid4())
        self.readings[key] = {
            "id": key,
            "actor": actor_id,
            "photo_id": str(photo_id),
            "form": form,
            "status": "WAITING" if self.enabled else "OFF",
            "result": None,
        }
        return {k: v for k, v in self.readings[key].items() if k != "actor"}

    def reading(self, property_id: UUID, actor_id: str, reading_id: UUID) -> dict[str, Any]:
        found = self.readings.get(str(reading_id))
        if found is None or found["actor"] != actor_id:
            raise BillNotFound
        return {k: v for k, v in found.items() if k != "actor"}

    def repeated(
        self, property_id: UUID, actor_id: str, search: dict[str, Any]
    ) -> list[dict[str, Any]]:
        self.searches.append(search)
        return [{"kind": "EXPENSE", "number": "EXP-0007", "why": "SAME_AMOUNT"}]

    def bill_of(
        self, property_id: UUID, actor_id: str, request_id: UUID | None, expense_id: UUID | None
    ) -> dict[str, Any]:
        return {"photos": [], "no_bill_reason": "Market stall", "request_id": request_id}


def client(property_id: UUID, flow: object, *capabilities: str, actor: Any = None) -> TestClient:
    person = actor or actor_with(property_id, *capabilities)
    return TestClient(
        create_app(
            actor_resolver=lambda _: person,
            bill_flow=flow,  # type: ignore[arg-type]
        )
    )


def test_a_sender_uploads_a_bill_photo_and_reads_it() -> None:
    property_id = uuid4()
    flow = InMemoryBillFlow()
    staff_actor = actor_with(property_id, REQUEST)
    staff = client(property_id, flow, actor=staff_actor)
    base = f"/api/v1/properties/{property_id}/ledger"
    state = staff.get(base + "/bill-reading-state")
    assert state.status_code == 200 and state.json()["data"] == {
        "enabled": True,
        "limit_used": False,
    }
    assert state.headers["Cache-Control"] == "private, no-store"
    upload = {
        "media_type": "image/png",
        "content_base64": base64.b64encode(_png(3200, 2400)).decode(),
    }
    assert staff.post(base + "/bill-photos", json=upload).status_code == 403  # no browser
    added = staff.post(base + "/bill-photos", headers=BROWSER, json=upload)
    assert added.status_code == 201
    photo = added.json()["data"]
    assert (photo["width"], photo["height"]) == (1600, 1200)
    shown = staff.get(f"{base}/bill-photos/{photo['id']}")
    assert shown.status_code == 200 and shown.headers["content-type"] == "image/jpeg"
    assert shown.content.startswith(b"\xff\xd8\xff")
    assert shown.headers["Cache-Control"] == "private, no-store"
    asked = staff.post(
        base + "/bill-readings",
        headers=BROWSER,
        json={"photo_id": photo["id"], "form": "URGENT_REPORT"},
    )
    assert asked.status_code == 201 and asked.json()["data"]["status"] == "WAITING"
    reading = asked.json()["data"]["id"]
    polled = staff.get(f"{base}/bill-readings/{reading}")
    assert polled.status_code == 200 and polled.json()["data"]["form"] == "URGENT_REPORT"
    other = client(property_id, flow, REQUEST)
    assert other.get(f"{base}/bill-readings/{reading}").status_code == 404
    assert other.get(f"{base}/bill-photos/{photo['id']}").status_code == 403
    for wrong in (
        {"photo_id": photo["id"], "form": "PAYROLL"},
        {"photo_id": "not-a-uuid", "form": "URGENT_REPORT"},
        {"photo_id": photo["id"], "form": "URGENT_REPORT", "extra": 1},
    ):
        assert staff.post(base + "/bill-readings", headers=BROWSER, json=wrong).status_code == 422
    missing = staff.post(
        base + "/bill-readings",
        headers=BROWSER,
        json={"photo_id": str(uuid4()), "form": "URGENT_REPORT"},
    )
    assert missing.status_code == 422
    assert missing.json()["error"]["code"] == "BILL_PHOTO_NOT_FOUND"


def test_a_refused_upload_answers_a_bill_code() -> None:
    property_id = uuid4()
    flow = InMemoryBillFlow()
    staff = client(property_id, flow, RECORD)
    url = f"/api/v1/properties/{property_id}/ledger/bill-photos"
    good = {"media_type": "image/png", "content_base64": base64.b64encode(_png(800, 600)).decode()}
    for change, code in (
        ({"media_type": "image/gif"}, None),
        ({"content_base64": "not base64!"}, "BILL_FILE_UNREADABLE"),
        ({"media_type": "image/jpeg"}, "BILL_FILE_TYPE_MISMATCH"),
        ({"media_type": "application/pdf"}, "BILL_FILE_TYPE_MISMATCH"),
        ({"content_base64": base64.b64encode(_png(80, 600)).decode()}, "BILL_PICTURE_TOO_SMALL"),
    ):
        answer = staff.post(url, headers=BROWSER, json=good | change)
        assert answer.status_code == 422, change
        if code is not None:
            assert answer.json()["error"]["code"] == code, change
    for _ in range(3):
        assert staff.post(url, headers=BROWSER, json=good).status_code == 201
    too_many = staff.post(url, headers=BROWSER, json=good)
    assert too_many.status_code == 422
    assert too_many.json()["error"]["code"] == "BILL_TOO_MANY"


def test_only_senders_use_the_bill_routes_and_the_warning_search() -> None:
    property_id = uuid4()
    flow = InMemoryBillFlow()
    base = f"/api/v1/properties/{property_id}/ledger"
    nobody = client(property_id, flow, "ledger.read")
    assert nobody.get(base + "/bill-reading-state").status_code == 403
    assert nobody.get(base + "/repeated-bills?currency=USD&spent_on=2026-11-24").status_code == 403
    upload = {
        "media_type": "image/png",
        "content_base64": base64.b64encode(_png(800, 600)).decode(),
    }
    assert nobody.post(base + "/bill-photos", headers=BROWSER, json=upload).status_code == 403
    manager = client(property_id, flow, RECORD)
    supplier = uuid4()
    found = manager.get(
        base + "/repeated-bills",
        params={
            "currency": "KHR",
            "spent_on": "2026-11-24",
            "supplier_id": str(supplier),
            "riel_amount": 48000,
            "bill_number": "A-1",
        },
    )
    assert found.status_code == 200 and found.json()["meta"]["count"] == 1
    search = flow.searches[0]
    assert (search["currency"], search["riel_amount"], search["supplier_id"]) == (
        "KHR",
        48000,
        supplier,
    )
    assert str(search["spent_on"]) == "2026-11-24" and search["amount_cents"] is None
    for wrong in (
        "currency=EUR&spent_on=2026-11-24",
        "currency=USD",
        "currency=USD&spent_on=2026-11-24&amount_cents=0",
    ):
        assert manager.get(f"{base}/repeated-bills?{wrong}").status_code == 422, wrong
    # The approver's view of a record's bill (the database decides who sees it).
    bill = nobody.get(f"{base}/bills", params={"request_id": str(uuid4())})
    assert bill.status_code == 200 and bill.json()["data"]["no_bill_reason"] == "Market stall"
    assert nobody.get(f"{base}/bills").status_code == 422
    both = {"request_id": str(uuid4()), "expense_id": str(uuid4())}
    assert nobody.get(f"{base}/bills", params=both).status_code == 422


def test_the_bill_routes_answer_503_without_the_database() -> None:
    property_id = uuid4()
    staff = client(property_id, UnavailableBillFlow(), REQUEST)
    assert (
        staff.get(f"/api/v1/properties/{property_id}/ledger/bill-reading-state").status_code == 503
    )
