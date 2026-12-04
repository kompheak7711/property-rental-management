"""The photos of each Unit type for the Front desk AI (migration 20270908_464, DL-278).

Owner (Front desk AI thread, 24 Nov 2026): the Owner adds photos of each Unit type in Settings;
the AI may send them to a new customer. A photo shows a type, never a Unit number. At most 5
shown photos a type; Remove hides one and keeps who and when; every change is in the history.
"""

from __future__ import annotations

import uuid
from typing import Any

import psycopg
import pytest
from alembic.config import Config
from alembic.script import ScriptDirectory

from test_front_desk_ai_read_migration import place as place
from test_move_in_migration import migrated_database_url as migrated_database_url
from test_telegram_base_migration import TelegramDatabase, refused, run
from test_telegram_base_migration import telegram_database as telegram_database

REVISION = "20270908_464"
ADD = "SELECT app.add_front_desk_ai_photo(%s, %s, %s, %s, %s, %s, %s)"
REMOVE = "SELECT app.remove_front_desk_ai_photo(%s, %s, %s, %s)"
LIST = "SELECT app.front_desk_ai_photo_list(%s)"
PHOTO = "SELECT app.front_desk_ai_photo(%s, %s)"
TYPE_PHOTOS = "SELECT app.front_desk_ai_type_photos(%s, %s, %s)"


def _jpeg(mark: int) -> bytes:
    return b"\xff\xd8\xff\xe0" + bytes([mark]) * 300


def test_front_desk_ai_photos_migration_follows_463_and_is_forward_only() -> None:
    scripts = ScriptDirectory.from_config(Config("alembic.ini"))
    migration = scripts.get_revision(REVISION)
    assert migration is not None and migration.down_revision == "20270907_463"
    assert scripts.get_heads() == ["20271006_493"]
    with pytest.raises(RuntimeError, match="forward-only"):
        migration.module.downgrade()


def test_the_owner_adds_at_most_five_photos_a_type_and_the_ai_reads_them(
    telegram_database: TelegramDatabase, place: dict[str, Any]
) -> None:
    db = telegram_database
    url, prop, owner = db.runtime_url, db.property_id, db.owner
    first = run(url, ADD, prop, owner, "STUDIO", _jpeg(1), 1200, 900, "Studio photos")
    assert first["unit_type"] == "STUDIO" and first["size_bytes"] == 304
    assert (first["width"], first["height"]) == (1200, 900)
    # The same picture twice on one type, a picture that is not a JPEG, too large a side, an
    # unknown type, no reason: refused.
    refused(url, "22023", ADD, prop, owner, "STUDIO", _jpeg(1), 1200, 900, "Again")
    refused(url, "22023", ADD, prop, owner, "STUDIO", b"\x89PNG" + b"0" * 300, 800, 600, "PNG")
    refused(url, "22023", ADD, prop, owner, "STUDIO", _jpeg(9), 4000, 900, "Huge")
    refused(url, "P0002", ADD, prop, owner, "PENTHOUSE", _jpeg(9), 800, 600, "No type")
    refused(url, "22023", ADD, prop, owner, "STUDIO", _jpeg(9), 800, 600, "  ")
    # The same picture may show another type.
    run(url, ADD, prop, owner, "ONE_BEDROOM", _jpeg(1), 1200, 900, "Same view")
    for mark in range(2, 6):
        run(url, ADD, prop, owner, "STUDIO", _jpeg(mark), 800, 600, "More")
    refused(url, "22023", ADD, prop, owner, "STUDIO", _jpeg(6), 800, 600, "Sixth")

    listed = {entry["code"]: entry for entry in run(url, LIST, prop)}
    studio = listed["STUDIO"]["photos"]
    assert len(studio) == 5 and studio[0]["id"] == first["id"]
    assert set(studio[0]) == {"id", "width", "height", "size_bytes", "added_at", "added_by"}
    assert listed["TWO_BEDROOM"]["photos"] == []
    assert bytes(run(url, PHOTO, prop, first["id"])) == _jpeg(1)

    # The AI's read: the type's names and its photo ids, in the order they were added; it
    # needs the bot jobs' right.
    found = run(url, TYPE_PHOTOS, prop, owner, "STUDIO")
    assert found["code"] == "STUDIO" and found["photo_ids"] == [entry["id"] for entry in studio]
    assert run(url, TYPE_PHOTOS, prop, owner, "TWO_BEDROOM")["photo_ids"] == []
    refused(url, "42501", TYPE_PHOTOS, prop, db.staff, "STUDIO")

    # Remove hides it from the list, the AI and the send job; who and when are kept.
    assert run(url, REMOVE, prop, owner, first["id"], "Old photo") == {
        "result": "REMOVED",
        "id": first["id"],
    }
    refused(url, "P0002", REMOVE, prop, owner, first["id"], "Again")
    refused(url, "P0002", REMOVE, prop, owner, str(uuid.uuid4()), "Unknown")
    assert first["id"] not in run(url, TYPE_PHOTOS, prop, owner, "STUDIO")["photo_ids"]
    with psycopg.connect(url) as connection:
        assert connection.execute(PHOTO, (prop, first["id"])).fetchone() == (None,)
    # Now there is room for one more.
    run(url, ADD, prop, owner, "STUDIO", _jpeg(1), 1200, 900, "Back again")

    with psycopg.connect(db.owner_url) as connection:
        removed = connection.execute(
            "SELECT removed_by IS NOT NULL AND removed_at IS NOT NULL "
            "FROM app.front_desk_ai_photos WHERE id = %s",
            (first["id"],),
        ).fetchone()
        assert removed == (True,)
        actions = connection.execute(
            "SELECT action, count(*) FROM app.audit_events WHERE entity_type = "
            "'front_desk_ai_photo' AND property_id = %s GROUP BY action ORDER BY action",
            (prop,),
        ).fetchall()
        assert actions == [("front_desk_ai.photo.added", 7), ("front_desk_ai.photo.removed", 1)]
        history = connection.execute(
            "SELECT previous_state, resulting_state FROM app.audit_events WHERE entity_id = %s "
            "AND action = 'front_desk_ai.photo.removed'",
            (first["id"],),
        ).fetchone()
        assert history is not None and history[1] is None
        assert "picture" not in history[0] and history[0]["unit_type"] == "STUDIO"


def test_a_photo_is_never_changed_or_deleted_and_the_app_reads_only_through_functions(
    telegram_database: TelegramDatabase, place: dict[str, Any]
) -> None:
    db = telegram_database
    run(db.runtime_url, ADD, db.property_id, db.owner, "TWO_BEDROOM", _jpeg(7), 900, 900, "Room")
    for statement in (
        "UPDATE app.front_desk_ai_photos SET width = 901",
        "DELETE FROM app.front_desk_ai_photos",
        "TRUNCATE app.front_desk_ai_photos",
    ):
        with pytest.raises(psycopg.Error) as caught, psycopg.connect(db.owner_url) as connection:
            connection.execute(statement)
        assert caught.value.sqlstate == "55000"
    with pytest.raises(psycopg.Error) as caught, psycopg.connect(db.runtime_url) as connection:
        connection.execute("SELECT id FROM app.front_desk_ai_photos")
    assert caught.value.sqlstate == "42501"
