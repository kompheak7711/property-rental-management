"""A second QR picture for the Tenant bot (migration 20271002_482, DL-298).

Against a throwaway database at head, as the migration owner in one transaction that is rolled
back: the Tenant bot's QR ("Pay with ABA QR") is saved in the same append-only table as the
Invoice QR, marked ``tenant_bot``; each is read and changed only through its own functions, so a
change to one never changes the other. Rows saved before this migration are Invoice QRs.
"""

from __future__ import annotations

from collections.abc import Iterator
from pathlib import Path
from typing import Any
from uuid import UUID, uuid4

import psycopg
import pytest
from alembic.config import Config
from alembic.script import ScriptDirectory
from psycopg import Connection, Error

from property_rental.invoice_qr_api import InvoiceQrUnavailable, PostgresTenantBotQrFlow
from test_lease_migration import migrated_database_url as migrated_database_url
from test_lease_migration import setup_sources
from test_move_in_migration import runtime_database_url

__all__ = ["migrated_database_url"]

SETTINGS = "settings.manage"
INVOICE_PNG = b"\x89PNG\r\n\x1a\n" + b"\0" * 200
BOT_PNG = b"\x89PNG\r\n\x1a\n" + b"\1" * 300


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
    function: str,
    property_id: UUID,
    actor_id: UUID,
    picture: bytes | None,
    source_type: str | None,
    authorization: str = SETTINGS,
) -> Any:
    return value(
        connection,
        f"SELECT app.{function}(%s,%s,%s,%s,%s,%s)",
        property_id,
        actor_id,
        uuid4(),
        picture,
        source_type,
        authorization,
    )


def picture(connection: Connection[tuple[object, ...]], function: str, property_id: UUID) -> Any:
    found = value(connection, f"SELECT app.{function}(%s)", property_id)
    return None if found is None else bytes(found)


def refused(connection: Connection[tuple[object, ...]], sql: str, *parameters: object) -> str:
    with connection.transaction():
        with pytest.raises(Error) as failure:
            with connection.transaction():
                connection.execute(sql, parameters)
    return str(failure.value.sqlstate)


def test_the_migration_follows_481_and_is_forward_only() -> None:
    scripts = ScriptDirectory.from_config(Config(str(Path(__file__).parents[1] / "alembic.ini")))
    assert scripts.get_heads() == ["20271003_483"]
    migration = scripts.get_revision("20271002_482")
    assert migration is not None and migration.down_revision == "20271001_481"
    with pytest.raises(RuntimeError, match="forward-only"):
        migration.module.downgrade()


def test_the_tenant_bot_qr_and_the_invoice_qr_are_kept_apart(
    owner: Connection[tuple[object, ...]],
) -> None:
    actor_id, property_id, *_ = setup_sources(owner)
    assert picture(owner, "tenant_bot_qr_picture", property_id) is None
    assert value(owner, "SELECT app.tenant_bot_qr_picture_details(%s)", property_id) is None
    # Removing when nothing is saved changes nothing.
    assert save(owner, "save_tenant_bot_qr_picture", property_id, actor_id, None, None) is None

    save(owner, "save_invoice_qr_picture", property_id, actor_id, INVOICE_PNG, "image/png")
    # An Invoice QR is not the bot's QR.
    assert value(owner, "SELECT app.tenant_bot_qr_picture_details(%s)", property_id) is None
    assert picture(owner, "tenant_bot_qr_picture", property_id) is None

    bot = save(
        owner, "save_tenant_bot_qr_picture", property_id, actor_id, BOT_PNG, "application/pdf"
    )
    assert bot["source_type"] == "application/pdf"
    assert bot["bytes"] == len(BOT_PNG)
    assert bot["saved_by_name"] == "Lease Tester"
    assert picture(owner, "tenant_bot_qr_picture", property_id) == BOT_PNG
    # The newer bot upload does not replace the Invoice QR.
    assert picture(owner, "invoice_qr_picture", property_id) == INVOICE_PNG
    assert value(owner, "SELECT app.invoice_qr_picture_details(%s)", property_id)["bytes"] == len(
        INVOICE_PNG
    )

    # Removing the Invoice QR leaves the bot's QR, and the other way round.
    assert save(owner, "save_invoice_qr_picture", property_id, actor_id, None, None) is None
    assert picture(owner, "invoice_qr_picture", property_id) is None
    assert picture(owner, "tenant_bot_qr_picture", property_id) == BOT_PNG
    save(owner, "save_invoice_qr_picture", property_id, actor_id, INVOICE_PNG, "image/png")
    assert save(owner, "save_tenant_bot_qr_picture", property_id, actor_id, None, None) is None
    assert picture(owner, "tenant_bot_qr_picture", property_id) is None
    assert value(owner, "SELECT app.tenant_bot_qr_picture_details(%s)", property_id) is None
    assert picture(owner, "invoice_qr_picture", property_id) == INVOICE_PNG

    actions = owner.execute(
        "SELECT action FROM app.audit_events WHERE entity_type = 'invoice_qr_picture' "
        "AND property_id = %s",
        (property_id,),
    ).fetchall()
    assert sorted(str(action) for (action,) in actions) == [
        "invoice_qr.removed",
        "invoice_qr.uploaded",
        "invoice_qr.uploaded",
        "tenant_bot_qr.removed",
        "tenant_bot_qr.uploaded",
    ]
    purposes = owner.execute(
        "SELECT purpose, count(*) FROM app.invoice_qr_pictures WHERE property_id = %s "
        "GROUP BY purpose ORDER BY purpose",
        (property_id,),
    ).fetchall()
    assert purposes == [("invoice", 3), ("tenant_bot", 2)]


def test_rows_saved_without_a_purpose_are_invoice_qrs(
    owner: Connection[tuple[object, ...]],
) -> None:
    """Rows saved before this migration had no purpose: they are the Invoice QR."""
    actor_id, property_id, *_ = setup_sources(owner)
    owner.execute(
        "INSERT INTO app.invoice_qr_pictures (id, property_id, picture, source_type, saved_by) "
        "VALUES (%s, %s, %s, 'image/png', %s)",
        (uuid4(), property_id, INVOICE_PNG, actor_id),
    )
    assert (
        value(
            owner, "SELECT purpose FROM app.invoice_qr_pictures WHERE property_id = %s", property_id
        )
        == "invoice"
    )
    assert picture(owner, "invoice_qr_picture", property_id) == INVOICE_PNG
    assert picture(owner, "tenant_bot_qr_picture", property_id) is None


def test_only_settings_save_the_tenant_bot_qr_and_only_as_a_png(
    owner: Connection[tuple[object, ...]],
) -> None:
    actor_id, property_id, *_ = setup_sources(owner)
    call = "SELECT app.save_tenant_bot_qr_picture(%s,%s,%s,%s,%s,%s)"
    assert refused(owner, call, property_id, actor_id, uuid4(), BOT_PNG, "image/png", "x") == (
        "42501"
    )
    jpg = b"\xff\xd8\xff\xe0" + b"\0" * 200
    assert refused(owner, call, property_id, actor_id, uuid4(), jpg, "image/jpeg", SETTINGS) == (
        "22023"
    )
    assert refused(owner, call, property_id, actor_id, uuid4(), BOT_PNG, "image/gif", SETTINGS) == (
        "22023"
    )
    assert refused(owner, call, property_id, actor_id, uuid4(), BOT_PNG, None, SETTINGS) == "22023"
    assert refused(owner, call, property_id, actor_id, None, BOT_PNG, "image/png", SETTINGS) == (
        "22023"
    )
    assert (
        refused(
            owner,
            "INSERT INTO app.invoice_qr_pictures "
            "(id, property_id, picture, source_type, saved_by, purpose) "
            "VALUES (%s, %s, %s, 'image/png', %s, 'other')",
            uuid4(),
            property_id,
            BOT_PNG,
            actor_id,
        )
        == "23514"
    )

    save(owner, "save_tenant_bot_qr_picture", property_id, actor_id, BOT_PNG, "image/png")
    assert refused(owner, "UPDATE app.invoice_qr_pictures SET purpose = 'invoice'") == "55000"
    assert refused(owner, "DELETE FROM app.invoice_qr_pictures") == "55000"


def test_the_app_reads_and_saves_the_tenant_bot_qr_only_through_its_functions(
    owner: Connection[tuple[object, ...]],
) -> None:
    assert (
        value(
            owner, "SELECT has_table_privilege('prm_runtime', 'app.invoice_qr_pictures', 'SELECT')"
        )
        is False
    )
    for signature in (
        "app.save_tenant_bot_qr_picture(uuid,uuid,uuid,bytea,text,text)",
        "app.tenant_bot_qr_picture_details(uuid)",
        "app.tenant_bot_qr_picture(uuid)",
    ):
        assert (
            value(owner, "SELECT has_function_privilege('prm_runtime', %s, 'EXECUTE')", signature)
            is True
        )
        assert (
            value(owner, "SELECT has_function_privilege('public', %s, 'EXECUTE')", signature)
            is False
        )


def test_the_app_flow_runs_the_tenant_bot_functions_as_the_runtime_role(
    migrated_database_url: str,
) -> None:
    """The API's database flow calls the functions above by name, as the app's own role: an
    unknown Property has no QR, and a save for it reaches the save function, which refuses it
    (nothing is saved)."""
    del migrated_database_url
    flow = PostgresTenantBotQrFlow(runtime_database_url())
    property_id = uuid4()
    assert flow.details(property_id) is None
    assert flow.picture(property_id) is None
    with pytest.raises(InvoiceQrUnavailable) as failure:
        flow.save(property_id, actor_id=str(uuid4()), picture=BOT_PNG, source_type="image/png")
    cause = str(failure.value.__cause__)
    assert "Invoice Property was not found" in cause
    assert "save_tenant_bot_qr_picture" in cause
