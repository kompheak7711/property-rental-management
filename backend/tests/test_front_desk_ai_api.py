"""HTTP tests for the Front desk AI settings tab, office days, photos, history and drafts
(DL-280), with an in-memory flow."""

from __future__ import annotations

import base64
import io
from datetime import datetime
from typing import Any
from uuid import UUID, uuid4

from fastapi.testclient import TestClient
from PIL import Image

from property_rental.app import create_app
from property_rental.front_desk_ai_api import (
    FrontDeskInvalid,
    FrontDeskNotFound,
    FrontDeskSettingsChange,
    FrontDeskVersionConflict,
    OfficeDaysChange,
    UnavailableFrontDeskFlow,
)
from property_rental.front_desk_photo import FrontDeskPhotoError, to_jpeg
from test_unit_api import BROWSER, actor_with

MANAGE = "front_desk_ai.manage"
HISTORY = "front_desk_ai.history"
CARD: dict[str, Any] = {
    "enabled": True,
    "monthly_limit_usd_cents": 2000,
    "daily_answers_per_person": 15,
    "memory_days": 7,
    "keep_months": 12,
    "reason": "Owner turned the Front desk AI on",
}
DAYS: dict[str, Any] = {
    "open_weekdays": [1, 2, 3, 4, 5],
    "morning_opens": "07:30",
    "morning_closes": "11:00",
    "afternoon_opens": "13:00",
    "afternoon_closes": "17:00",
    "reason": "Closed on Saturdays from December",
}


def _picture(width: int, height: int, kind: str = "PNG") -> bytes:
    out = io.BytesIO()
    Image.new("RGB", (width, height), (120, 140, 160)).save(out, format=kind)
    return out.getvalue()


class InMemoryFrontDeskFlow:
    def __init__(self) -> None:
        self.saved: dict[str, Any] = {
            "enabled": False,
            "monthly_limit_usd_cents": 2000,
            "daily_answers_per_person": 15,
            "memory_days": 7,
            "keep_months": 12,
            "version": 0,
        }
        self.days: dict[str, Any] = {
            "open_weekdays": [1, 2, 3, 4, 5, 6],
            "morning_opens": "07:00",
            "morning_closes": "11:00",
            "afternoon_opens": "13:00",
            "afternoon_closes": "17:00",
            "version": 0,
        }
        self.cost = 16_400_000
        self.pictures: dict[str, tuple[str, bytes, int, int]] = {}
        self.removed: list[tuple[str, str]] = []
        self.discarded: list[tuple[str, str, str]] = []
        self.messages = [
            {
                "id": str(uuid4()),
                "occurred_at": f"2026-11-24T0{hour}:00:00+07:00",
                "kind": "ANSWER" if hour % 2 else "QUESTION",
                "language": "zh" if hour > 4 else "km",
                "body": f"Message {hour}",
                "cost_micro_usd": 45000 if hour % 2 else 0,
            }
            for hour in range(9, 0, -1)
        ]

    def settings(self, property_id: UUID) -> dict[str, Any]:
        return dict(self.saved)

    def save(
        self, property_id: UUID, actor_id: str, expected: int, values: FrontDeskSettingsChange
    ) -> dict[str, Any]:
        if expected != self.saved["version"]:
            raise FrontDeskVersionConflict(-1)
        self.saved = {**values.model_dump(exclude={"reason"}), "version": expected + 1}
        return dict(self.saved)

    def month_cost(self, property_id: UUID) -> int:
        return self.cost

    def office_days(self, property_id: UUID) -> dict[str, Any]:
        return dict(self.days)

    def save_office_days(
        self, property_id: UUID, actor_id: str, expected: int, values: OfficeDaysChange
    ) -> dict[str, Any]:
        if values.morning_opens >= values.morning_closes:
            raise FrontDeskInvalid("OUT_OF_RANGE")
        self.days = {
            "open_weekdays": sorted(set(values.open_weekdays)),
            **{
                key: getattr(values, key).strftime("%H:%M")
                for key in (
                    "morning_opens",
                    "morning_closes",
                    "afternoon_opens",
                    "afternoon_closes",
                )
            },
            "version": expected + 1,
        }
        return dict(self.days)

    def photos(self, property_id: UUID) -> list[dict[str, Any]]:
        return [
            {
                "code": code,
                "name_en": code.title(),
                "photos": [
                    {"id": key, "width": width, "height": height}
                    for key, (kind, _jpeg, width, height) in self.pictures.items()
                    if kind == code
                ],
            }
            for code in ("STUDIO", "ONE_BEDROOM")
        ]

    def photo(self, property_id: UUID, photo_id: UUID) -> bytes | None:
        found = self.pictures.get(str(photo_id))
        return None if found is None else found[1]

    def add_photo(
        self,
        property_id: UUID,
        actor_id: str,
        unit_type: str,
        picture: tuple[bytes, int, int],
        reason: str,
    ) -> dict[str, Any]:
        if unit_type not in {"STUDIO", "ONE_BEDROOM"}:
            raise FrontDeskNotFound("type")
        if sum(1 for kind, *_ in self.pictures.values() if kind == unit_type) >= 5:
            raise FrontDeskInvalid("TOO_MANY")
        key = str(uuid4())
        self.pictures[key] = (unit_type, *picture)
        return {"id": key, "unit_type": unit_type, "width": picture[1], "height": picture[2]}

    def remove_photo(
        self, property_id: UUID, actor_id: str, photo_id: UUID, reason: str
    ) -> dict[str, Any]:
        if self.pictures.pop(str(photo_id), None) is None:
            raise FrontDeskNotFound("photo")
        self.removed.append((str(photo_id), reason))
        return {"result": "REMOVED", "id": str(photo_id)}

    def history(
        self, property_id: UUID, language: str | None, limit: int, before: datetime | None
    ) -> list[dict[str, Any]]:
        rows = [
            row
            for row in self.messages
            if (before is None or datetime.fromisoformat(str(row["occurred_at"])) < before)
            and (language is None or row["language"] == language)
        ]
        return rows[:limit]

    def discard_draft(
        self, property_id: UUID, actor_id: str, message_id: UUID, reason: str
    ) -> dict[str, Any]:
        self.discarded.append((actor_id, str(message_id), reason))
        return {"result": "DISCARDED", "id": str(message_id)}


def client(property_id: UUID, flow: object, *capabilities: str) -> TestClient:
    return TestClient(
        create_app(
            actor_resolver=lambda _: actor_with(property_id, *capabilities),
            front_desk_flow=flow,  # type: ignore[arg-type]
        )
    )


def test_only_the_owner_right_reads_and_changes_the_settings_and_office_days() -> None:
    property_id = uuid4()
    flow = InMemoryFrontDeskFlow()
    owner = client(property_id, flow, MANAGE, HISTORY)
    manager = client(property_id, flow, HISTORY, "settings.manage", "telegram.contact")
    url = f"/properties/{property_id}/front-desk-ai"
    for path in ("", "/office-days", "/photos"):
        assert manager.get(url + path).status_code == 403
    assert manager.put(url, headers={**BROWSER, "If-Match": '"0"'}, json=CARD).status_code == 403
    card = owner.get(url)
    assert card.status_code == 200 and card.headers["ETag"] == '"0"'
    data = card.json()["data"]
    assert data["enabled"] is False and data["memory_days"] == 7 and data["keep_months"] == 12
    assert data["month_cost"] == "$16.40" and data["month_used_percent"] == 82
    assert owner.put(url, headers={"If-Match": '"0"'}, json=CARD).status_code == 403  # no browser
    assert owner.put(url, headers=BROWSER, json=CARD).status_code == 412
    for change in (
        {"reason": "  "},
        {"monthly_limit_usd_cents": 100_001},
        {"daily_answers_per_person": 0},
        {"memory_days": 31},
        {"keep_months": 0},
        {"secret": "x"},
    ):
        answer = owner.put(url, headers={**BROWSER, "If-Match": '"0"'}, json=CARD | change)
        assert answer.status_code == 422, change
    saved = owner.put(url, headers={**BROWSER, "If-Match": '"0"'}, json=CARD)
    assert saved.status_code == 200 and saved.headers["ETag"] == '"1"'
    assert saved.json()["data"]["enabled"] is True
    assert owner.put(url, headers={**BROWSER, "If-Match": '"0"'}, json=CARD).status_code == 412

    days = owner.get(url + "/office-days")
    assert days.headers["ETag"] == '"0"' and days.json()["data"]["open_weekdays"] == [
        1,
        2,
        3,
        4,
        5,
        6,
    ]
    put = owner.put(url + "/office-days", headers={**BROWSER, "If-Match": '"0"'}, json=DAYS)
    assert put.status_code == 200 and put.json()["data"]["morning_opens"] == "07:30"
    assert put.json()["data"]["open_weekdays"] == [1, 2, 3, 4, 5]
    late = owner.put(url + "/office-days", headers={**BROWSER, "If-Match": '"0"'}, json=DAYS)
    assert late.status_code == 412
    changes: list[dict[str, Any]] = [
        {"open_weekdays": []},
        {"open_weekdays": [8]},
        {"morning_opens": "25:00"},
        {"morning_opens": "12:00"},
    ]
    for change in changes:
        answer = owner.put(
            url + "/office-days", headers={**BROWSER, "If-Match": '"1"'}, json=DAYS | change
        )
        assert answer.status_code == 422, change


def test_the_owner_adds_shows_and_removes_unit_type_photos() -> None:
    property_id = uuid4()
    flow = InMemoryFrontDeskFlow()
    owner = client(property_id, flow, MANAGE)
    url = f"/properties/{property_id}/front-desk-ai/photos"
    upload = {
        "unit_type": "STUDIO",
        "media_type": "image/png",
        "content_base64": base64.b64encode(_picture(3200, 2400)).decode(),
        "reason": "New Studio photo",
    }
    assert owner.post(url, json=upload).status_code == 403  # no browser
    added = owner.post(url, headers=BROWSER, json=upload)
    assert added.status_code == 201
    photo = added.json()["data"]
    # Made a JPEG of at most 1600 pixels a side.
    assert (photo["width"], photo["height"]) == (1600, 1200)
    shown = owner.get(f"{url}/{photo['id']}")
    assert shown.status_code == 200 and shown.headers["content-type"] == "image/jpeg"
    assert shown.content.startswith(b"\xff\xd8\xff")
    types = {entry["code"]: entry for entry in owner.get(url).json()["data"]["types"]}
    assert [item["id"] for item in types["STUDIO"]["photos"]] == [photo["id"]]
    for change, code in (
        ({"media_type": "image/gif"}, 422),
        ({"content_base64": "not base64!"}, 422),
        ({"media_type": "image/jpeg"}, 422),  # the content is a PNG
        ({"content_base64": base64.b64encode(_picture(80, 600)).decode()}, 422),
        ({"unit_type": "PENTHOUSE"}, 404),
        ({"reason": " "}, 422),
    ):
        assert owner.post(url, headers=BROWSER, json=upload | change).status_code == code, change
    for _ in range(4):
        owner.post(url, headers=BROWSER, json=upload)
    too_many = owner.post(url, headers=BROWSER, json=upload)
    assert too_many.status_code == 422
    assert too_many.json()["error"]["code"] == "FRONT_DESK_PHOTO_TOO_MANY"
    removed = owner.post(
        f"{url}/{photo['id']}/remove", headers=BROWSER, json={"reason": "Old photo"}
    )
    assert removed.status_code == 200 and flow.removed == [(photo["id"], "Old photo")]
    assert owner.get(f"{url}/{photo['id']}").status_code == 404
    again = owner.post(f"{url}/{photo['id']}/remove", headers=BROWSER, json={"reason": "Again"})
    assert again.status_code == 404


def test_the_owner_and_the_manager_read_the_history_by_language() -> None:
    property_id = uuid4()
    flow = InMemoryFrontDeskFlow()
    manager = client(property_id, flow, HISTORY)
    settings_only = client(property_id, flow, MANAGE)
    url = f"/properties/{property_id}/front-desk-ai/history"
    assert settings_only.get(url).status_code == 403
    first = manager.get(url, params={"limit": 4}).json()["data"]
    assert [row["body"] for row in first["items"]] == [f"Message {hour}" for hour in (9, 8, 7, 6)]
    assert first["items"][0]["cost"] == "$0.05" and first["items"][1]["cost"] == "$0.00"
    second = manager.get(url, params={"limit": 4, "before": first["next_before"]}).json()["data"]
    assert second["items"][0]["body"] == "Message 5"
    khmer = manager.get(url, params={"language": "km"}).json()["data"]
    assert [row["language"] for row in khmer["items"]] == ["km"] * 4
    assert khmer["next_before"] is None
    assert manager.get(url, params={"language": "fr"}).status_code == 422
    assert manager.get(url, params={"before": "2026-11-24T05:00:00"}).status_code == 422


def test_the_front_desk_discards_a_draft_with_a_reason() -> None:
    property_id = uuid4()
    flow = InMemoryFrontDeskFlow()
    desk = client(property_id, flow, "telegram.contact")
    message = uuid4()
    url = f"/properties/{property_id}/front-desk-ai/drafts/{message}/discard"
    assert (
        client(property_id, flow, MANAGE)
        .post(url, headers=BROWSER, json={"reason": "x"})
        .status_code
        == 403
    )
    assert desk.post(url, json={"reason": "Wrong price"}).status_code == 403  # no browser
    assert desk.post(url, headers=BROWSER, json={"reason": ""}).status_code == 422
    done = desk.post(url, headers=BROWSER, json={"reason": "Wrong price"})
    assert done.status_code == 200 and done.json()["data"]["result"] == "DISCARDED"
    assert flow.discarded[0][1:] == (str(message), "Wrong price")


def test_no_database_answers_503() -> None:
    property_id = uuid4()
    owner = client(property_id, UnavailableFrontDeskFlow(), MANAGE, HISTORY)
    url = f"/properties/{property_id}/front-desk-ai"
    for path in ("", "/office-days", "/photos", "/history"):
        assert owner.get(url + path).status_code == 503


def test_the_photo_is_made_a_turned_jpeg_without_the_cameras_details() -> None:
    jpeg, width, height = to_jpeg(_picture(900, 1200, "JPEG"), "image/jpeg")
    assert jpeg.startswith(b"\xff\xd8\xff") and (width, height) == (900, 1200)
    webp, *_ = to_jpeg(_picture(400, 300, "WEBP"), "image/webp")
    assert webp.startswith(b"\xff\xd8\xff")
    turned = io.BytesIO()
    exif = Image.Exif()
    exif[0x0112] = 6  # the camera was held sideways
    Image.new("RGB", (600, 300)).save(turned, format="JPEG", exif=exif)
    _jpeg, width, height = to_jpeg(turned.getvalue(), "image/jpeg")
    assert (width, height) == (300, 600)
    with Image.open(io.BytesIO(_jpeg)) as saved:
        assert not saved.getexif()
    for content, kind, code in (
        (b"", "image/png", "file_empty"),
        (b"GIF89a" + b"0" * 50, "image/gif", "file_type_not_allowed"),
        (_picture(200, 200), "image/jpeg", "file_type_mismatch"),
        (b"\x89PNG\r\n\x1a\n" + b"0" * 50, "image/png", "picture_unreadable"),
        (_picture(99, 400), "image/png", "picture_too_small"),
        (_picture(6000, 150), "image/png", "picture_too_thin"),
    ):
        try:
            to_jpeg(content, kind)
        except FrontDeskPhotoError as error:
            assert str(error) == code
        else:
            raise AssertionError(code)
