"""The Tenant helper's read-only questions about one tenant (migration 20270829_456, DL-272).

Owner (AI staff thread, 24 Nov 2026): the AI answers a linked tenant only about that tenant: what
they owe and their Customer Credit, the Invoices and Receipts sent to them, their Lease or short
stay and their parking. The app passes the person who wrote; the database finds their live link.
"""

from __future__ import annotations

import uuid
from datetime import date, timedelta
from typing import Any

import psycopg
import pytest
from alembic.config import Config
from alembic.script import ScriptDirectory

from test_invoice_migration import create_recurring_rent_invoice
from test_lease_migration import create_draft, sign_lease
from test_move_in_migration import migrated_database_url as migrated_database_url
from test_telegram_base_migration import TelegramDatabase, refused, run
from test_telegram_base_migration import telegram_database as telegram_database
from test_telegram_tenant_link_migration import add_lease, today

REVISION = "20270829_456"
PERSON = "SELECT app.tenant_helper_person(%s, %s, %s)"
OWED = "SELECT app.tenant_helper_owed(%s, %s, %s)"
DOCUMENTS = "SELECT app.tenant_helper_documents(%s, %s, %s)"
STAY = "SELECT app.tenant_helper_stay(%s, %s, %s)"
PARKING = "SELECT app.tenant_helper_parking(%s, %s, %s)"
TENANT = 9560001
OTHER = 9560002
ENDED = 9560003
STRANGER = 9560009


def _link(db: TelegramDatabase, user: int, lease: uuid.UUID, customer: uuid.UUID) -> None:
    with psycopg.connect(db.owner_url) as connection:
        connection.execute(
            "INSERT INTO app.tenant_telegram_links (property_id, telegram_user_id, customer_id, "
            "lease_id, unit_id, created_by) SELECT %s, %s, %s, lease.id, lease.unit_id, %s "
            "FROM app.leases AS lease WHERE lease.id = %s",
            (db.property_id, user, customer, db.owner, lease),
        )


@pytest.fixture(scope="module")
def people(telegram_database: TelegramDatabase) -> dict[str, Any]:
    db = telegram_database
    lease, customer = add_lease(db, name="Chan Sreyneang", phone=None, unit_number="TH205")
    other_lease, other_customer = add_lease(db, name="Lim Vuthy", phone=None, unit_number="TH101")
    old_lease, old_customer = add_lease(
        db, name="Keo Sophal", phone=None, unit_number="TH204", ends_in_days=-3
    )
    for user, (at, who) in {
        TENANT: (lease, customer),
        OTHER: (other_lease, other_customer),
        ENDED: (old_lease, old_customer),
    }.items():
        _link(db, user, at, who)
    day = today(db)
    with psycopg.connect(db.owner_url) as connection:
        for at, who in ((lease, customer), (other_lease, other_customer)):
            create_recurring_rent_invoice(
                connection,
                actor_id=db.owner,
                customer_id=who,
                lease_id=at,
                period_start=(date(day.year, day.month, 1) - timedelta(days=40)).replace(day=1),
            )
        # A parking space and a signed parking agreement for the tenant.
        space = uuid.uuid4()
        connection.execute(
            "INSERT INTO app.units (id, property_id, unit_number, floor, unit_type, status, "
            "unit_kind, parking_capacity, created_by, updated_by) "
            "VALUES (%s, %s, 'THP07', 'G', 'COVERED', 'VACANT', 'PARKING', 1, %s, %s)",
            (space, db.property_id, db.owner, db.owner),
        )
        parking = create_draft(
            connection,
            actor_id=db.owner,
            unit_id=space,
            primary_tenant_id=customer,
            start_date=day - timedelta(days=30),
            end_date=day + timedelta(days=300),
        )
        sign_lease(connection, parking, db.owner)
    return {"lease": lease, "customer": customer, "day": day}


def test_tenant_helper_read_migration_follows_455_and_is_forward_only() -> None:
    scripts = ScriptDirectory.from_config(Config("alembic.ini"))
    migration = scripts.get_revision(REVISION)
    assert migration is not None and migration.down_revision == "20270828_455"
    assert scripts.get_heads() == ["20270926_478"]
    with pytest.raises(RuntimeError, match="forward-only"):
        migration.module.downgrade()


def test_tenant_helper_knows_who_wrote(
    telegram_database: TelegramDatabase, people: dict[str, Any]
) -> None:
    db = telegram_database
    person = run(db.runtime_url, PERSON, db.property_id, TENANT, db.owner)
    assert person["result"] == "LINKED" and person["kind"] == "LEASE"
    assert person["unit"] == "TH205" and person["language"] == "km"
    assert person["today"] == people["day"].isoformat()
    assert len(person["time"]) == 5 and person["weekday"]
    assert "Chan" not in str(person)
    ended = run(db.runtime_url, PERSON, db.property_id, ENDED, db.owner)
    assert ended["result"] == "ENDED" and ended["link_id"]
    assert run(db.runtime_url, PERSON, db.property_id, STRANGER, db.owner) == {
        "result": "NOT_LINKED"
    }
    # The ended person gets nothing else.
    for question in (OWED, DOCUMENTS, STAY, PARKING):
        assert run(db.runtime_url, question, db.property_id, ENDED, db.owner) == {
            "result": "NOT_LINKED"
        }


def test_tenant_helper_shows_only_the_tenants_own_money(
    telegram_database: TelegramDatabase, people: dict[str, Any]
) -> None:
    db = telegram_database
    owed = run(db.runtime_url, OWED, db.property_id, TENANT, db.owner)
    assert owed["result"] == "OK"
    [invoice] = owed["invoices"]
    assert invoice["category"] == "RENT" and invoice["owed_usd_cents"] == 80000
    assert invoice["total_usd_cents"] == 80000
    due = date.fromisoformat(invoice["due_date"])
    assert invoice["days_late"] == max((people["day"] - due).days, 0)
    assert owed["total_owed_usd_cents"] == 80000 and owed["credit_usd_cents"] == 0
    other = run(db.runtime_url, OWED, db.property_id, OTHER, db.owner)
    assert other["invoices"][0]["invoice"] != invoice["invoice"]
    assert "Lim" not in str(owed) and "Chan" not in str(owed)


def test_tenant_helper_reads_the_lease_documents_and_parking(
    telegram_database: TelegramDatabase, people: dict[str, Any]
) -> None:
    db = telegram_database
    stay = run(db.runtime_url, STAY, db.property_id, TENANT, db.owner)
    assert stay["kind"] == "LEASE" and stay["unit"] == "TH205" and stay["status"] == "SIGNED"
    assert stay["monthly_rent_usd_cents"] == 80000 and stay["deposit_held_usd_cents"] == 0
    assert stay["end_date"] == (people["day"] + timedelta(days=300)).isoformat()
    documents = run(db.runtime_url, DOCUMENTS, db.property_id, TENANT, db.owner)
    assert documents["result"] == "OK"
    # The issued Invoice was sent to the linked tenant on Telegram; only theirs is listed.
    owed = run(db.runtime_url, OWED, db.property_id, TENANT, db.owner)
    [sent] = documents["invoices"]
    assert sent["invoice"] == owed["invoices"][0]["invoice"] and sent["category"] == "RENT"
    assert sent["sent_on"] == people["day"].isoformat()
    assert documents["receipts"] == []
    parking = run(db.runtime_url, PARKING, db.property_id, TENANT, db.owner)
    [space] = parking["parking"]
    assert space["space"] == "THP07" and space["monthly_fee_usd_cents"] == 80000
    assert space["owed_usd_cents"] == 0
    assert run(db.runtime_url, PARKING, db.property_id, OTHER, db.owner)["parking"] == []


def test_tenant_helper_questions_need_the_telegram_right(
    telegram_database: TelegramDatabase, people: dict[str, Any]
) -> None:
    db = telegram_database
    for question in (PERSON, OWED, DOCUMENTS, STAY, PARKING):
        refused(db.runtime_url, "42501", question, db.property_id, TENANT, uuid.uuid4())
    with psycopg.connect(db.owner_url) as connection:
        rows = connection.execute(
            "SELECT p.proname, has_function_privilege('prm_runtime', p.oid, 'EXECUTE'), "
            "has_function_privilege('public', p.oid, 'EXECUTE') FROM pg_proc AS p "
            "JOIN pg_namespace AS n ON n.oid = p.pronamespace "
            "WHERE n.nspname = 'app' AND p.proname IN ('tenant_helper_person', "
            "'tenant_helper_owed', 'tenant_helper_documents', 'tenant_helper_stay', "
            "'tenant_helper_parking', 'tenant_helper_invoice_owed', 'tenant_helper_link_invoices')"
        ).fetchall()
    allowed = {name: (runtime, public) for name, runtime, public in rows}
    assert len(allowed) == 7
    assert all(public is False for _runtime, public in allowed.values())
    assert allowed["tenant_helper_invoice_owed"][0] is False
    assert allowed["tenant_helper_link_invoices"][0] is False
    assert allowed["tenant_helper_owed"][0] is True
