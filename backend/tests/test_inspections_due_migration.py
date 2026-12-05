"""Inspections redesign (migration 20271010_490, DL-340): what is due, and the move-in photos.

The Inspections page lists the Leases that start or end around today with their live move-in and
move-out Joint Inspections, so staff can see what is due and start it from the page. A move-out
line shows the photos taken of the same line at move-in.
"""

from __future__ import annotations

import json
import uuid
from typing import Any

import pytest
from alembic.config import Config
from alembic.script import ScriptDirectory

from test_joint_inspections_migration import (
    ADD_FILE,
    START,
    call,
    finish,
    mark_all,
    read,
    sign,
)
from test_move_in_migration import migrated_database_url as migrated_database_url
from test_problem_reports_migration import ProblemDatabase, refused
from test_problem_reports_migration import problem_database as problem_database

REVISION = "20271010_490"
PAGE = "SELECT app.property_inspections_read(%s, %s)"

__all__ = ["migrated_database_url", "problem_database"]


def test_migration_490_follows_484_and_is_forward_only() -> None:
    scripts = ScriptDirectory.from_config(Config("alembic.ini"))
    migration = scripts.get_revision(REVISION)
    assert migration is not None and migration.down_revision == "20271004_484"
    # Money controls (DL-372) 495 follows this one, HR design 2 (DL-356) 492 follows 495,
    # money controls 3 (DL-373) 496 follows 492, HR design 3 (DL-355) 493 follows 496, then
    # money controls 497 and 498, and the HR overview fix (DL-362) 494 follows 498.
    assert scripts.get_heads() == ["20271012_494"]
    with pytest.raises(NotImplementedError, match="forward-only"):
        migration.module.downgrade()


def lease_row(db: ProblemDatabase) -> dict[str, Any]:
    page = call(db, PAGE, db.property_id, db.staff)
    assert isinstance(page, dict)
    [row] = [row for row in page["leases"] if row["lease_id"] == str(db.lease)]
    assert isinstance(row, dict)
    return row


def photo(db: ProblemDatabase, inspection: uuid.UUID, line: str) -> uuid.UUID:
    body = {
        "role": "PHOTO",
        "line_id": line,
        "media_type": "image/jpeg",
        "byte_size": 2048,
        "sha256": "c" * 64,
        "storage_key": f"inspections/{inspection}/{uuid.uuid4()}.jpg",
    }
    version = read(db, inspection)["version"]
    return uuid.UUID(
        str(call(db, ADD_FILE, db.property_id, inspection, version, json.dumps(body), db.staff))
    )


def test_the_page_lists_the_lease_and_the_move_out_shows_the_move_in_photos(
    problem_database: ProblemDatabase,
) -> None:
    db = problem_database
    # Read Units is needed, like the rest of the page.
    refused(db.runtime_url, "42501", PAGE, db.property_id, uuid.uuid4())

    row = lease_row(db)
    assert row["status"] == "SIGNED" and row["unit_number"] == "U101"
    assert row["tenant_name"] == "Sok Dara"
    assert row["move_in"] is None and row["move_out"] is None
    assert row["renewal"] is False and row["renewed"] is False
    assert row["start_date"] and row["move_out_date"]

    move_in = uuid.UUID(
        str(call(db, START, db.property_id, db.lease, "MOVE_IN", None, None, db.staff))
    )
    assert lease_row(db)["move_in"]["status"] == "DRAFT"
    bedroom = read(db, move_in)["lines"][0]
    # A move-in line has no move-in photos of its own to compare with.
    assert bedroom["move_in_photos"] == []
    taken = photo(db, move_in, bedroom["line_id"])
    mark_all(db, move_in, db.staff)
    sign(db, move_in, "TENANT_SIGNATURE", db.staff)
    sign(db, move_in, "STAFF_SIGNATURE", db.staff)
    finish(db, move_in, db.staff)
    found = lease_row(db)
    assert found["move_in"]["status"] == "DONE"
    assert found["move_in"]["inspection_number"] == read(db, move_in)["inspection_number"]

    move_out = uuid.UUID(
        str(call(db, START, db.property_id, db.lease, "MOVE_OUT", None, None, db.staff))
    )
    assert lease_row(db)["move_out"] == {
        "inspection_id": str(move_out),
        "inspection_number": read(db, move_out)["inspection_number"],
        "status": "DRAFT",
    }
    [line] = read(db, move_out)["lines"]
    assert line["move_in_photos"] == [{"file_id": str(taken), "media_type": "image/jpeg"}]
    # The move-out's own photos stay apart from the move-in ones.
    own = photo(db, move_out, line["line_id"])
    [line] = read(db, move_out)["lines"]
    assert [entry["file_id"] for entry in line["photos"]] == [str(own)]
    assert [entry["file_id"] for entry in line["move_in_photos"]] == [str(taken)]
