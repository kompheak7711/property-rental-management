"""The business's own ABA QR code on every Invoice (migration 20270827_453, DL-270).

Against a throwaway database at head, as the migration owner in one transaction that is rolled
back: an upload in Settings is the QR in use, a newer upload replaces it, a removal leaves none,
each change writes an audit event, and the saved rows can never be changed.
"""

from __future__ import annotations

from collections.abc import Iterator
from typing import Any
from uuid import UUID, uuid4

import psycopg
import pytest
from psycopg import Connection, Error

from test_lease_migration import migrated_database_url as migrated_database_url
from test_lease_migration import setup_sources

__all__ = ["migrated_database_url"]

SETTINGS = "settings.manage"
PNG = b"\x89PNG\r\n\x1a\n" + b"\0" * 200


@pytest.fixture
def owner(migrated_database_url: str) -> Iterator[Connection[tuple[object, ...]]]:
    with psycopg.connect(migrated_database_url) as connection:
        yield connection
        connection.rollback()


def value(connection: Connection[tuple[object, ...]], sql: str, *parameters: object) -> Any:
    row = connection.execute(sql, parameters).fetchone()
    assert row is not None
    return row[0]


def save(
    connection: Connection[tuple[object, ...]],
    property_id: UUID,
    actor_id: UUID,
    picture: bytes | None,
    source_type: str | None,
    authorization: str = SETTINGS,
) -> Any:
    return value(
        connection,
        "SELECT app.save_invoice_qr_picture(%s,%s,%s,%s,%s,%s)",
        property_id,
        actor_id,
        uuid4(),
        picture,
        source_type,
        authorization,
    )


def refused(connection: Connection[tuple[object, ...]], sql: str, *parameters: object) -> str:
    with connection.transaction():
        with pytest.raises(Error) as failure:
            with connection.transaction():
                connection.execute(sql, parameters)
    return str(failure.value.sqlstate)


def test_upload_replace_and_remove_the_invoice_qr(owner: Connection[tuple[object, ...]]) -> None:
    actor_id, property_id, *_ = setup_sources(owner)
    assert value(owner, "SELECT app.invoice_qr_picture(%s)", property_id) is None
    assert value(owner, "SELECT app.invoice_qr_picture_details(%s)", property_id) is None
    # Removing when nothing is saved changes nothing.
    assert save(owner, property_id, actor_id, None, None) is None

    first = save(owner, property_id, actor_id, PNG, "application/pdf")
    assert first["source_type"] == "application/pdf"
    assert first["bytes"] == len(PNG)
    assert first["saved_by_name"] == "Lease Tester"
    assert bytes(value(owner, "SELECT app.invoice_qr_picture(%s)", property_id)) == PNG

    newer = PNG + b"\1"
    second = save(owner, property_id, actor_id, newer, "image/jpeg")
    assert second["id"] != first["id"]
    assert bytes(value(owner, "SELECT app.invoice_qr_picture(%s)", property_id)) == newer

    assert save(owner, property_id, actor_id, None, None) is None
    assert value(owner, "SELECT app.invoice_qr_picture(%s)", property_id) is None
    assert value(owner, "SELECT app.invoice_qr_picture_details(%s)", property_id) is None

    actions = owner.execute(
        "SELECT action FROM app.audit_events WHERE entity_type = 'invoice_qr_picture' "
        "AND property_id = %s ORDER BY occurred_at, action",
        (property_id,),
    ).fetchall()
    assert sorted(str(action) for (action,) in actions) == [
        "invoice_qr.removed",
        "invoice_qr.uploaded",
        "invoice_qr.uploaded",
    ]
    assert value(owner, "SELECT count(*) FROM app.invoice_qr_pictures") == 3


def test_only_settings_and_only_png_pictures_are_saved_and_rows_never_change(
    owner: Connection[tuple[object, ...]],
) -> None:
    actor_id, property_id, *_ = setup_sources(owner)
    call = "SELECT app.save_invoice_qr_picture(%s,%s,%s,%s,%s,%s)"
    assert refused(owner, call, property_id, actor_id, uuid4(), PNG, "image/png", "x") == "42501"
    # A JPG is turned into a PNG by the app first; other bytes are refused.
    jpg = b"\xff\xd8\xff\xe0" + b"\0" * 200
    assert refused(owner, call, property_id, actor_id, uuid4(), jpg, "image/jpeg", SETTINGS) == (
        "22023"
    )
    assert refused(owner, call, property_id, actor_id, uuid4(), PNG, "image/gif", SETTINGS) == (
        "22023"
    )
    assert refused(owner, call, property_id, actor_id, uuid4(), PNG, None, SETTINGS) == "22023"

    save(owner, property_id, actor_id, PNG, "image/png")
    assert refused(owner, "UPDATE app.invoice_qr_pictures SET source_type = 'image/jpeg'") == (
        "55000"
    )
    assert refused(owner, "DELETE FROM app.invoice_qr_pictures") == "55000"


def test_the_app_reads_and_saves_only_through_the_functions(
    owner: Connection[tuple[object, ...]],
) -> None:
    assert (
        value(
            owner, "SELECT has_table_privilege('prm_runtime', 'app.invoice_qr_pictures', 'SELECT')"
        )
        is False
    )
    for signature in (
        "app.save_invoice_qr_picture(uuid,uuid,uuid,bytea,text,text)",
        "app.invoice_qr_picture_details(uuid)",
        "app.invoice_qr_picture(uuid)",
    ):
        assert (
            value(owner, "SELECT has_function_privilege('prm_runtime', %s, 'EXECUTE')", signature)
            is True
        )
        assert (
            value(owner, "SELECT has_function_privilege('public', %s, 'EXECUTE')", signature)
            is False
        )
