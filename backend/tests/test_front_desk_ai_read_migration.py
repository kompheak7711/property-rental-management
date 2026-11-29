"""The Front desk AI's read-only questions (migration 20270906_462, DL-278).

Owner (Front desk AI thread, 24 Nov 2026): the AI answers new customers from facts only: the
Customer bot FAQ, facts from Settings, which Unit TYPES are free (never a Unit number) and the
short-stay total from the price rules staff use. A linked tenant is sent to the Tenant bot.
"""

from __future__ import annotations

import uuid
from datetime import date, timedelta
from typing import Any

import psycopg
import pytest
from alembic.config import Config
from alembic.script import ScriptDirectory

from test_lease_migration import create_draft, sign_lease
from test_move_in_migration import migrated_database_url as migrated_database_url
from test_telegram_base_migration import TelegramDatabase, refused, run
from test_telegram_base_migration import telegram_database as telegram_database
from test_telegram_tenant_link_migration import add_lease, today

REVISION = "20270906_462"
PERSON = "SELECT app.front_desk_ai_person(%s, %s, %s)"
FACTS = "SELECT app.front_desk_ai_facts(%s, %s)"
FREE = "SELECT app.front_desk_ai_free_types(%s, %s, %s, %s)"
PRICE = "SELECT app.front_desk_ai_short_stay_price(%s, %s, %s, %s, %s)"
TENANT = 9620001
STRANGER = 9620009


def _unit(
    connection: psycopg.Connection[Any],
    db: TelegramDatabase,
    number: str,
    unit_type: str,
    rent: int | None,
    *,
    status: str = "VACANT",
    for_rent: bool = True,
    size: int = 30,
) -> uuid.UUID:
    unit_id = uuid.uuid4()
    connection.execute(
        "INSERT INTO app.units (id, property_id, unit_number, floor, unit_type, status, for_rent, "
        "default_monthly_rent_usd_cents, size_square_metres, bedrooms, bathrooms, created_by, "
        "updated_by) VALUES (%s, %s, %s, '1', %s, %s, %s, %s, %s, 1, 1, %s, %s)",
        (
            unit_id,
            db.property_id,
            number,
            unit_type,
            status,
            for_rent,
            rent,
            size,
            db.owner,
            db.owner,
        ),
    )
    return unit_id


def _item(
    connection: psycopg.Connection[Any],
    db: TelegramDatabase,
    kind: str,
    code: str,
    name_en: str,
    name_km: str | None = None,
) -> uuid.UUID:
    item_id = uuid.uuid4()
    connection.execute(
        "INSERT INTO app.unit_setup_items (id, property_id, list_kind, code, name_en, name_km, "
        "created_by, updated_by) VALUES (%s, %s, %s, %s, %s, %s, %s, %s)",
        (item_id, db.property_id, kind, code, name_en, name_km, db.owner, db.owner),
    )
    return item_id


@pytest.fixture(scope="module")
def place(telegram_database: TelegramDatabase) -> dict[str, Any]:
    db = telegram_database
    day = today(db)
    lease, customer = add_lease(db, name="Chan Sreyneang", phone=None, unit_number="FD901")
    with psycopg.connect(db.owner_url) as connection:
        connection.execute(
            "INSERT INTO app.tenant_telegram_links (property_id, telegram_user_id, customer_id, "
            "lease_id, unit_id, created_by) SELECT %s, %s, %s, lease.id, lease.unit_id, %s "
            "FROM app.leases AS lease WHERE lease.id = %s",
            (db.property_id, TENANT, customer, db.owner, lease),
        )
        # Studio and 1 bedroom names come from Settings > Units (seeded lists).
        air = _item(connection, db, "ROOM_FEATURE", "FD_AIR", "Air conditioner")
        balcony = _item(connection, db, "ROOM_FEATURE", "FD_BALCONY", "Balcony")
        # Studio: one leased for 300 days, one free (the cheaper free one prices the stay).
        leased_studio = _unit(connection, db, "FD101", "STUDIO", 45000, size=28)
        free_studio = _unit(connection, db, "FD102", "STUDIO", 50000, size=32)
        for unit in (leased_studio, free_studio):
            connection.execute(
                "INSERT INTO app.unit_room_features (unit_id, item_id) VALUES (%s, %s)", (unit, air)
            )
        connection.execute(
            "INSERT INTO app.unit_room_features (unit_id, item_id) VALUES (%s, %s)",
            (free_studio, balcony),
        )
        studio_lease = create_draft(
            connection,
            actor_id=db.owner,
            unit_id=leased_studio,
            primary_tenant_id=customer,
            start_date=day - timedelta(days=30),
            end_date=day + timedelta(days=300),
        )
        sign_lease(connection, studio_lease, db.owner)
        # One Bedroom: FD901 (the tenant's Lease) and FD201, booked for the next 3 nights.
        booked = _unit(connection, db, "FD201", "ONE_BEDROOM", 60000)
        # Two Bedroom: in repair. 3 bedroom: not for rent (never shown).
        _unit(connection, db, "FD301", "TWO_BEDROOM", 90000, status="UNDER_MAINTENANCE")
        _unit(connection, db, "FD401", "THREE_BEDROOM", 200000, for_rent=False)
    with psycopg.connect(db.owner_url) as connection:
        booking = uuid.uuid4()
        connection.execute(
            "INSERT INTO app.short_stay_bookings (id, property_id, unit_id, booking_number, "
            "customer_id, guest_count, check_in_on, check_out_on, source, total_usd_cents, "
            "created_by) VALUES (%s, %s, %s, 'ST462001', %s, 1, %s, %s, 'WALK_IN', 9000, %s)",
            (booking, db.property_id, booked, customer, day, day + timedelta(days=3), db.owner),
        )
        connection.execute(
            "INSERT INTO app.short_stay_price_lines (booking_id, price_version, line_position, "
            "kind, quantity, unit_price_usd_cents, amount_usd_cents) "
            "VALUES (%s, 1, 1, 'NIGHTS', 3, 3000, 9000)",
            (booking,),
        )
    return {"day": day}


def _free(result: dict[str, Any]) -> dict[str, bool]:
    assert result["result"] == "OK", result
    return {row["code"]: row["free"] for row in result["types"]}


def test_front_desk_ai_read_migration_follows_461_and_is_forward_only() -> None:
    scripts = ScriptDirectory.from_config(Config("alembic.ini"))
    migration = scripts.get_revision(REVISION)
    assert migration is not None and migration.down_revision == "20270905_461"
    assert scripts.get_heads() == ["20270926_478"]
    with pytest.raises(RuntimeError, match="forward-only"):
        migration.module.downgrade()


def test_front_desk_ai_knows_a_new_customer_from_a_tenant(
    telegram_database: TelegramDatabase, place: dict[str, Any]
) -> None:
    db = telegram_database
    new = run(db.runtime_url, PERSON, db.property_id, STRANGER, db.owner)
    assert new["result"] == "NEW" and new["language"] == "km"
    assert new["today"] == place["day"].isoformat() and len(new["time"]) == 5
    assert isinstance(new["office"]["open"], bool) and new["office"]["next_opens_local"]
    tenant = run(db.runtime_url, PERSON, db.property_id, TENANT, db.owner)
    assert tenant["result"] == "TENANT"
    assert "FD901" not in str(tenant) and "Chan" not in str(tenant)


def test_front_desk_ai_facts_show_types_but_never_unit_numbers(
    telegram_database: TelegramDatabase, place: dict[str, Any]
) -> None:
    db = telegram_database
    facts = run(db.runtime_url, FACTS, db.property_id, db.owner)
    assert facts["office"]["morning"] == "07:00-11:00"
    assert facts["office"]["afternoon"] == "13:00-17:00"
    assert facts["office"]["open_weekdays"] == [1, 2, 3, 4, 5, 6]
    assert facts["short_stay"] == {
        "check_in_time": "14:00",
        "check_out_time": "12:00",
        "max_nights": 29,
    }
    types = {row["code"]: row for row in facts["unit_types"]}
    assert "THREE_BEDROOM" not in types
    studio = types["STUDIO"]
    assert studio["name_en"] == "Studio" and studio["name_km"] == "ស្ទូឌីយោ"
    assert studio["size_square_metres_from"] == 28 and studio["size_square_metres_to"] == 32
    assert studio["in_every_unit"] == ["Air conditioner"]
    assert types["ONE_BEDROOM"]["name_en"] == "1 bedroom"
    assert isinstance(facts["faq"], list)
    assert "FD1" not in str(facts) and "FD2" not in str(facts) and "Chan" not in str(facts)


def test_front_desk_ai_free_types_for_a_lease_month(
    telegram_database: TelegramDatabase, place: dict[str, Any]
) -> None:
    db = telegram_database
    day: date = place["day"]
    # Asked for the month of 5 days from now, so the 3-night booking always ends inside it.
    month = run(db.runtime_url, FREE, db.property_id, day + timedelta(days=5), None, db.owner)
    this_month = _free(month)
    # Studio FD102 is free; One Bedroom FD201 is free once its 3-night booking ends;
    # Two Bedroom is in repair; the 3 bedroom is not for rent.
    assert this_month == {"ONE_BEDROOM": True, "STUDIO": True, "TWO_BEDROOM": False}
    later = run(db.runtime_url, FREE, db.property_id, day + timedelta(days=200), None, db.owner)
    assert later["kind"] == "MONTH" and len(later["month"]) == 7
    past = run(db.runtime_url, FREE, db.property_id, day - timedelta(days=62), None, db.owner)
    assert past["result"] == "BAD_DATES"
    assert "FD" not in str(month)


def test_front_desk_ai_free_types_for_short_stay_dates(
    telegram_database: TelegramDatabase, place: dict[str, Any]
) -> None:
    db = telegram_database
    day: date = place["day"]
    soon = run(
        db.runtime_url,
        FREE,
        db.property_id,
        day + timedelta(days=1),
        day + timedelta(days=2),
        db.owner,
    )
    assert soon["kind"] == "DATES" and soon["nights"] == 1
    assert _free(soon) == {"ONE_BEDROOM": False, "STUDIO": True, "TWO_BEDROOM": False}
    after = run(
        db.runtime_url,
        FREE,
        db.property_id,
        day + timedelta(days=3),
        day + timedelta(days=5),
        db.owner,
    )
    assert _free(after)["ONE_BEDROOM"] is True
    too_long = run(db.runtime_url, FREE, db.property_id, day, day + timedelta(days=30), db.owner)
    assert too_long == {"result": "TOO_LONG", "max_nights": 29}
    backwards = run(db.runtime_url, FREE, db.property_id, day + timedelta(days=2), day, db.owner)
    assert backwards["result"] == "BAD_DATES"


def test_front_desk_ai_short_stay_price_is_the_staff_total_only(
    telegram_database: TelegramDatabase, place: dict[str, Any]
) -> None:
    db = telegram_database
    day: date = place["day"]
    check_in, check_out = day + timedelta(days=1), day + timedelta(days=5)
    price = run(db.runtime_url, PRICE, db.property_id, "STUDIO", check_in, check_out, db.owner)
    staff = run(db.owner_url, "SELECT app.short_stay_price(50000, 4, %s)", check_in)
    assert price["result"] == "OK" and price["nights"] == 4 and price["name_en"] == "Studio"
    assert price["total_usd_cents"] == staff["total_usd_cents"] > 0
    assert price["whole_month_usd_cents"] == 44900
    assert set(price) == {
        "result",
        "code",
        "name_en",
        "name_km",
        "check_in_on",
        "check_out_on",
        "nights",
        "total_usd_cents",
        "whole_month_usd_cents",
        "whole_month_is_cheaper",
    }
    taken = run(
        db.runtime_url,
        PRICE,
        db.property_id,
        "ONE_BEDROOM",
        check_in,
        day + timedelta(days=2),
        db.owner,
    )
    assert taken["result"] == "NOT_FREE"
    assert run(
        db.runtime_url, PRICE, db.property_id, "THREE_BEDROOM", check_in, check_out, db.owner
    ) == {"result": "NO_SUCH_TYPE"}
    past = run(
        db.runtime_url, PRICE, db.property_id, "STUDIO", day - timedelta(days=1), day, db.owner
    )
    assert past["result"] == "BAD_DATES"
    assert "FD" not in str(price) and "FD" not in str(taken)


def test_front_desk_ai_reads_need_the_bot_right_and_never_write(
    telegram_database: TelegramDatabase, place: dict[str, Any]
) -> None:
    db = telegram_database
    day: date = place["day"]
    refused(db.runtime_url, "42501", PERSON, db.property_id, STRANGER, db.staff)
    refused(db.runtime_url, "42501", FACTS, db.property_id, db.staff)
    refused(db.runtime_url, "42501", FREE, db.property_id, day, None, db.staff)
    refused(
        db.runtime_url,
        "42501",
        PRICE,
        db.property_id,
        "STUDIO",
        day,
        day + timedelta(days=1),
        db.staff,
    )
    with psycopg.connect(db.owner_url) as connection:
        rows = connection.execute(
            "SELECT p.oid::regprocedure::text, p.provolatile, "
            "has_function_privilege('prm_runtime', p.oid, 'EXECUTE') FROM pg_proc AS p "
            "WHERE p.pronamespace = 'app'::regnamespace AND p.proname LIKE 'front_desk_ai_%%' "
            "AND p.proname IN ('front_desk_ai_person', 'front_desk_ai_facts', "
            "'front_desk_ai_free_types', 'front_desk_ai_short_stay_price', 'front_desk_ai_units', "
            "'front_desk_ai_type', 'front_desk_ai_free_from', 'front_desk_ai_stay_check')"
        ).fetchall()
    shown = {name: (volatile, runtime) for name, volatile, runtime in rows}
    assert len(shown) == 8
    assert all(volatile == "s" for volatile, _ in shown.values())
    assert sorted(name for name, (_, runtime) in shown.items() if runtime) == [
        "app.front_desk_ai_facts(uuid,uuid)",
        "app.front_desk_ai_free_types(uuid,date,date,uuid)",
        "app.front_desk_ai_person(uuid,bigint,uuid)",
        "app.front_desk_ai_short_stay_price(uuid,text,date,date,uuid)",
    ]
