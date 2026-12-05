"""One Invoice page for the Invoices screen and the Tenant bot (migration 20271004_484, U9, DL-302).

The page's Customer, Unit and building come from one database function for both; an Invoice
with no Lease takes the Unit of the Customer's newest Lease that is not Drafted or Cancelled.
Each Invoice PDF the send job makes records the Invoice QR upload it printed, or none.
"""

from __future__ import annotations

import hashlib
import uuid
from collections.abc import Iterator
from typing import Any

import psycopg
import pytest
from alembic.config import Config
from alembic.script import ScriptDirectory
from psycopg.types.json import Jsonb

from property_rental import aba_qr
from test_aba_invoice_qr_migration import outbox_of
from test_hr_employees_migration import HrDatabase, make_hr_database, refused, run
from test_move_in_migration import migrated_database_url as migrated_database_url
from test_telegram_tenant_invoices_migration import invoice, lease

__all__ = ["lease", "migrated_database_url"]

REVISION = "20271004_484"
SOURCE = "SELECT app.invoice_document_source(%s)"
QR_FOR_PDF = "SELECT app.invoice_qr_for_pdf(%s, %s)"
PNG = b"\x89PNG\r\n\x1a\n" + b"\0" * 200


@pytest.fixture(scope="module")
def invoice_database(migrated_database_url: str) -> Iterator[HrDatabase]:
    assert migrated_database_url
    yield from make_hr_database("prm_invoice_document")


def test_the_migration_follows_483_and_is_forward_only() -> None:
    scripts = ScriptDirectory.from_config(Config("alembic.ini"))
    # DL-340's 490 follows 484, DL-372's 495 follows 490, DL-356's 492 follows 495,
    # DL-373's 496 follows 492, DL-355's 493 follows 496, DL-375's 497 and DL-377's 498
    # follow, and DL-362's 494 follows 498.
    assert scripts.get_heads() == ["20271012_494"]
    migration = scripts.get_revision(REVISION)
    assert migration is not None and migration.down_revision == "20271003_483"
    with pytest.raises(RuntimeError, match="forward-only"):
        migration.module.downgrade()


def test_the_page_shows_the_invoice_with_its_customer_and_its_leases_unit(
    invoice_database: HrDatabase, lease: dict[str, Any]
) -> None:
    db = invoice_database
    invoice_id = invoice(db, lease, 1, issue=True)
    source = run(db.runtime_url, SOURCE, invoice_id)
    snapshot = run(db.owner_url, "SELECT app.invoice_resource_snapshot(%s)", invoice_id)
    assert source == {
        "invoice_id": str(invoice_id),
        "property_id": str(db.property_id),
        "invoice": snapshot,
        "customer_name": "Sok Dara",
        "customer_phone": "012 888 999",
        "unit": "Unit 306",
        "building": None,  # one building: the page names none
    }
    assert run(db.runtime_url, SOURCE, uuid.uuid4()) is None


def test_an_invoice_with_no_lease_shows_the_unit_of_the_customers_signed_lease(
    invoice_database: HrDatabase, lease: dict[str, Any]
) -> None:
    db = invoice_database
    items = [
        {
            "charge_id": str(uuid.uuid4()),
            "description": "Key copy",
            "quantity": 1,
            "unit_price_usd_cents": 500,
        }
    ]
    with psycopg.connect(db.financial_url) as connection:
        draft = connection.execute(
            "SELECT app.create_items_invoice_draft(%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s)",
            (
                db.property_id,
                db.owner,
                uuid.uuid4(),
                hashlib.sha256(b"no-lease").hexdigest(),
                uuid.uuid4(),
                uuid.uuid4(),
                uuid.uuid4(),
                lease["customer"],
                None,
                "Key copy",
                "Front desk log",
                Jsonb(items),
            ),
        ).fetchone()
    assert draft is not None
    source = run(db.runtime_url, SOURCE, draft[0]["id"])
    assert source["invoice"]["lease_id"] is None
    assert source["unit"] == "Unit 306"
    assert source["customer_name"] == "Sok Dara"


def test_each_pdf_records_the_invoice_qr_it_printed(
    invoice_database: HrDatabase, lease: dict[str, Any]
) -> None:
    db = invoice_database
    outbox = outbox_of(db, invoice(db, lease, 2, issue=True))

    def recorded() -> list[tuple[object, ...]]:
        with psycopg.connect(db.owner_url) as connection:
            return connection.execute(
                "SELECT invoice_qr_picture_id FROM app.invoice_pdf_qrs WHERE outbox_id = %s "
                "ORDER BY made_at, id",
                (outbox,),
            ).fetchall()

    # No Invoice QR saved: no picture, and the PDF is recorded as made with none.
    assert run(db.runtime_url, QR_FOR_PDF, db.property_id, outbox) is None
    assert recorded() == [(None,)]
    saved, bot = uuid.uuid4(), uuid.uuid4()
    with psycopg.connect(db.owner_url) as connection:
        for picture_id, purpose in ((saved, "invoice"), (bot, "tenant_bot")):
            connection.execute(
                "INSERT INTO app.invoice_qr_pictures "
                "(id, property_id, picture, source_type, saved_by, purpose) "
                "VALUES (%s, %s, %s, 'image/png', %s, %s)",
                (picture_id, db.property_id, PNG, db.owner, purpose),
            )
    # The Invoice QR, never the Tenant bot's.
    store = aba_qr.PostgresAbaStore(db.runtime_url, property_id=db.property_id, actor_id=db.manager)
    assert store.invoice_qr_for_pdf(str(outbox)) == PNG
    assert recorded() == [(None,), (saved,)]
    refused(db.owner_url, "55000", "UPDATE app.invoice_pdf_qrs SET made_at = made_at RETURNING 1")
    refused(db.owner_url, "55000", "DELETE FROM app.invoice_pdf_qrs RETURNING 1")


def test_the_store_reads_the_page_source_as_the_app(
    invoice_database: HrDatabase, lease: dict[str, Any]
) -> None:
    db = invoice_database
    invoice_id = invoice(db, lease, 3, issue=True)
    store = aba_qr.PostgresAbaStore(db.runtime_url, property_id=db.property_id, actor_id=db.manager)
    found = store.invoice_document_source(str(invoice_id))
    assert found is not None and found["unit"] == "Unit 306"
    assert store.invoice_document_source(str(uuid.uuid4())) is None


def test_only_the_app_runs_the_functions_and_reads_no_table(
    invoice_database: HrDatabase,
) -> None:
    db = invoice_database
    for signature in ("app.invoice_document_source(uuid)", "app.invoice_qr_for_pdf(uuid,uuid)"):
        check = "SELECT has_function_privilege(%s, %s, 'EXECUTE')"
        assert run(db.owner_url, check, "prm_runtime", signature) is True
        assert run(db.owner_url, check, "public", signature) is False
    assert (
        run(
            db.owner_url,
            "SELECT has_table_privilege('prm_runtime', 'app.invoice_pdf_qrs', 'SELECT')",
        )
        is False
    )
