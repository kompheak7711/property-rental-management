"""The Tenant bot sends its own QR, else the Invoice QR (migration 20271003_483, DL-299).

Owner (29 Nov 2026, plan item F1, step 2): when a tenant taps "Pay with ABA QR", the bot sends
the QR saved for the Tenant bot in Settings; with none, the Invoice QR picture, as before; with
neither, "Please pay at the office". ``app.tenant_helper_pay`` says whether either QR is saved,
and ``app.tenant_bot_pay_qr_picture`` gives the picture the bot sends.
"""

from __future__ import annotations

import uuid
from typing import Any

import psycopg
import pytest
from alembic.config import Config
from alembic.script import ScriptDirectory

from property_rental.aba_qr import PostgresAbaStore
from test_move_in_migration import migrated_database_url as migrated_database_url
from test_telegram_base_migration import TelegramDatabase, run
from test_telegram_base_migration import telegram_database as telegram_database
from test_tenant_helper_read_migration import TENANT
from test_tenant_helper_read_migration import people as people

__all__ = ["migrated_database_url", "people", "telegram_database"]

REVISION = "20271003_483"
PAY = "SELECT app.tenant_helper_pay(%s, %s, %s, %s)"
OWED = "SELECT app.tenant_helper_owed(%s, %s, %s)"
PICTURE = "SELECT app.tenant_bot_pay_qr_picture(%s)"
INVOICE_PNG = b"\x89PNG\r\n\x1a\n" + b"\0" * 200
BOT_PNG = b"\x89PNG\r\n\x1a\n" + b"\1" * 300


def test_the_migration_follows_482_and_is_forward_only() -> None:
    scripts = ScriptDirectory.from_config(Config("alembic.ini"))
    assert scripts.get_heads() == ["20271011_498"]
    migration = scripts.get_revision(REVISION)
    assert migration is not None and migration.down_revision == "20271002_482"
    with pytest.raises(RuntimeError, match="forward-only"):
        migration.module.downgrade()


def _save(db: TelegramDatabase, purpose: str, picture: bytes | None) -> None:
    """A Settings upload (a picture) or removal (none) of one QR, saved as the owner."""
    with psycopg.connect(db.owner_url) as connection:
        connection.execute(
            "INSERT INTO app.invoice_qr_pictures "
            "(id, property_id, picture, source_type, saved_by, purpose) "
            "VALUES (%s, %s, %s, %s, %s, %s)",
            (
                uuid.uuid4(),
                db.property_id,
                picture,
                None if picture is None else "image/png",
                db.owner,
                purpose,
            ),
        )


def _sent(db: TelegramDatabase) -> bytes | None:
    found = run(db.runtime_url, PICTURE, db.property_id)
    return None if found is None else bytes(found)


def test_the_bot_sends_its_own_qr_else_the_invoice_qr_else_none(
    telegram_database: TelegramDatabase, people: dict[str, Any]
) -> None:
    db = telegram_database
    number = run(db.runtime_url, OWED, db.property_id, TENANT, db.owner)["invoices"][0]["invoice"]
    store = PostgresAbaStore(db.runtime_url, property_id=db.property_id, actor_id=db.owner)

    def qr() -> bool:
        pay = run(db.runtime_url, PAY, db.property_id, db.owner, TENANT, number)
        assert pay["result"] == "OK"
        return bool(pay["qr"])

    # Neither QR saved: "Please pay at the office".
    assert qr() is False
    assert _sent(db) is None
    assert store.tenant_bot_pay_picture() is None
    # Only the Tenant bot's QR.
    _save(db, "tenant_bot", BOT_PNG)
    assert qr() is True
    assert _sent(db) == BOT_PNG
    # Both: the bot's own QR; the Invoice QR is still the Invoices' QR.
    _save(db, "invoice", INVOICE_PNG)
    assert qr() is True
    assert _sent(db) == BOT_PNG
    assert store.tenant_bot_pay_picture() == BOT_PNG
    assert store.invoice_qr_picture() == INVOICE_PNG
    # Only the Invoice QR (the bot's removed): the Invoice QR picture, as before DL-298.
    _save(db, "tenant_bot", None)
    assert qr() is True
    assert _sent(db) == INVOICE_PNG
    assert store.tenant_bot_pay_picture() == INVOICE_PNG
    # Neither again.
    _save(db, "invoice", None)
    assert qr() is False
    assert _sent(db) is None


def test_only_the_app_reads_the_picture_the_bot_sends(
    telegram_database: TelegramDatabase,
) -> None:
    db = telegram_database
    signature = "app.tenant_bot_pay_qr_picture(uuid)"
    check = "SELECT has_function_privilege(%s, %s, 'EXECUTE')"
    assert run(db.owner_url, check, "prm_runtime", signature) is True
    assert run(db.owner_url, check, "public", signature) is False
