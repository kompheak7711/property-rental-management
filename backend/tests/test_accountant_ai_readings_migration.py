"""Accountant AI step 2: Read the bill (migration 20270912_469, DL-281).

Owner (Accountant AI thread, phases 1 to 5 agreed 24 Nov 2026): the person taps Read the bill on
an Expense form; the office job reads the photo with Claude and the form fills. The app checks
what the AI read: whole cents, no minus amount, no future date, a supplier, account and Unit that
exist; a field that fails stays empty. Off or at the month's limit nothing is read ("AI limit
reached, please type it"). Readings are kept 12 months; only supplier names, account names and
Unit numbers go to the AI, never a tenant's name.
"""

from __future__ import annotations

import json
from collections.abc import Iterator
from datetime import timedelta
from typing import Any
from uuid import UUID, uuid4

import psycopg
import pytest
from alembic.config import Config
from alembic.script import ScriptDirectory

from test_accountant_ai_bills_migration import add_photo, attach, report, supplier
from test_gl_money_records_migration import Books
from test_move_in_migration import migrated_database_url as migrated_database_url
from test_move_in_migration import runtime_database_url
from test_unit_migration import insert_actor, insert_property

SETTINGS = "SELECT app.accountant_ai_settings(%s)"
SAVE = "SELECT app.set_accountant_ai_settings(%s, %s, %s, %s, %s, %s)"
STATE = "SELECT app.gl_bill_reading_state(%s, %s)"
ASK = "SELECT app.gl_request_bill_reading(%s, %s, %s, %s)"
POLL = "SELECT app.gl_bill_reading(%s, %s, %s)"
CLAIM = "SELECT app.accountant_ai_claim_readings(%s, %s, statement_timestamp() + %s, %s)"
PHOTO = "SELECT app.accountant_ai_reading_photo(%s, %s, %s)"
LISTS = "SELECT app.accountant_ai_bill_lists(%s, %s)"
FINISH = "SELECT app.accountant_ai_finish_reading(%s, %s, %s, %s, %s, %s::jsonb, %s, %s, %s, %s)"
COST = "SELECT app.accountant_ai_month_cost(%s, NULL)"
NOW = timedelta(0)


@pytest.fixture
def books(migrated_database_url: str) -> Iterator[Books]:
    with psycopg.connect(migrated_database_url) as connection:
        existing = connection.execute("SELECT id FROM app.properties").fetchone()
        if existing:
            property_id = UUID(str(existing[0]))
        else:
            property_id = insert_property(connection, insert_actor(connection))
        yield Books(connection, property_id)
        connection.rollback()


@pytest.fixture
def bot(books: Books) -> UUID:
    """The account the office jobs run as."""
    return books._person("manager", {"telegram.operate"})


def turn_on(books: Books, enabled: bool = True, limit: int = 2000) -> None:
    version = books.scalar(SETTINGS, (books.property_id,))["version"]
    books.scalar(SAVE, (books.property_id, books.owner, version, enabled, limit, "Test"))


def ask(books: Books, actor: UUID, photo: UUID, form: str = "URGENT_REPORT") -> dict[str, Any]:
    return dict(books.scalar(ASK, (books.property_id, actor, photo, form)))


def claim(books: Books, bot: UUID, later: timedelta = NOW, limit: int = 3) -> list[Any]:
    return list(books.scalar(CLAIM, (books.property_id, bot, later, limit)))


def finish(
    books: Books,
    bot: UUID,
    reading: str,
    status: str = "DONE",
    why: str | None = None,
    read: dict[str, Any] | None = None,
    cost: int = 45_000,
) -> dict[str, Any]:
    if status == "DONE" and read is None:
        read = {}
    return dict(
        books.scalar(
            FINISH,
            (
                books.property_id,
                bot,
                reading,
                status,
                why,
                None if read is None else json.dumps(read),
                3000,
                400,
                cost,
                "claude-opus-5-5",
            ),
        )
    )


def refused(books: Books, sqlstate: str, query: str, values: tuple[Any, ...]) -> psycopg.Error:
    with pytest.raises(psycopg.Error) as caught:
        with books.connection.transaction():
            books.connection.execute(query, values)
    assert caught.value.sqlstate == sqlstate, caught.value
    return caught.value


def unit_number(books: Books) -> str:
    found = books.connection.execute(
        "SELECT unit_number FROM app.units WHERE property_id = %s ORDER BY unit_number LIMIT 1",
        (books.property_id,),
    ).fetchone()
    if found is not None:
        return str(found[0])
    books.connection.execute(
        "INSERT INTO app.units (id, property_id, unit_number, floor, unit_type, status, "
        "created_by, updated_by) VALUES (%s, %s, 'U204', '2', 'STUDIO', 'VACANT', %s, %s)",
        (uuid4(), books.property_id, books.owner, books.owner),
    )
    return "U204"


def test_accountant_ai_migration_469_follows_468_and_is_forward_only() -> None:
    script = ScriptDirectory.from_config(Config("alembic.ini"))
    revision = script.get_revision("20270912_469")
    assert revision is not None and revision.down_revision == "20270911_468"
    assert script.get_current_head() == "20270912_469"
    text = open(revision.path, encoding="utf-8").read()
    assert 'raise RuntimeError("Accountant AI migration 20270912_469 is forward-only")' in text


def test_read_the_bill_waits_for_the_office_job_and_fills_the_checked_fields(
    books: Books, bot: UUID
) -> None:
    turn_on(books)
    shop = supplier(books, "Lucky Hardware")
    unit = unit_number(books)
    assert books.scalar(STATE, (books.property_id, books.staff)) == {
        "enabled": True,
        "limit_used": False,
    }
    photo = add_photo(books, books.staff, 60)
    asked = ask(books, books.staff, photo)
    assert (asked["status"], asked["form"], asked["result"]) == ("WAITING", "URGENT_REPORT", None)
    # A second tap gives the same reading, never a second cost.
    assert ask(books, books.staff, photo)["id"] == asked["id"]
    taken = claim(books, bot)
    assert [item["id"] for item in taken] == [asked["id"]]
    assert claim(books, bot) == []
    picture = books.scalar(PHOTO, (books.property_id, bot, asked["id"]))
    assert bytes(picture).startswith(b"\xff\xd8\xff")
    lists = books.scalar(LISTS, (books.property_id, bot))
    assert "Lucky Hardware" in lists["suppliers"]
    assert unit in lists["units"]
    codes = {account["code"]: account["type"] for account in lists["accounts"]}
    assert codes.get("6050") == "EXPENSE"
    cash = {
        str(row[0])
        for row in books.connection.execute(
            "SELECT code FROM app.gl_accounts WHERE property_id = %s AND cash_kind IS NOT NULL",
            (books.property_id,),
        ).fetchall()
    }
    assert cash and not cash & set(codes)
    done = finish(
        books,
        bot,
        asked["id"],
        read={
            "supplier_name": "LUCKY HARDWARE CO.",
            "supplier_match": "lucky hardware",
            "bill_date": str(books.today - timedelta(1)),
            "bill_number": "INV-0042",
            "currency": "USD",
            "total_minor": 250,
            "items": ["Tap washer x2", "  "],
            "account_code": "6050",
            "account_reason": "Parts to fix a tap",
            "unit_number": unit.lower(),
            "dropped": [],
        },
    )
    assert done["status"] == "DONE"
    seen = books.scalar(POLL, (books.property_id, books.staff, asked["id"]))
    result = seen["result"]
    assert (seen["status"], result["supplier_id"], result["supplier_name"]) == (
        "DONE",
        str(shop),
        "Lucky Hardware",
    )
    assert result["supplier_read"] == "LUCKY HARDWARE CO."
    assert (result["bill_date"], result["bill_number"]) == (
        str(books.today - timedelta(1)),
        "INV-0042",
    )
    assert (result["currency"], result["total_minor"], result["items"]) == (
        "USD",
        250,
        ["Tap washer x2"],
    )
    assert (result["account_code"], result["account_reason"]) == ("6050", "Parts to fix a tap")
    assert (result["unit_number"], result["dropped"]) == (unit, [])
    assert books.scalar(COST, (books.property_id,)) >= 45_000
    # Only the person who asked sees the reading.
    refused(books, "P0002", POLL, (books.property_id, books.other_staff, asked["id"]))


def test_a_field_that_fails_the_checks_stays_empty(books: Books, bot: UUID) -> None:
    turn_on(books)
    photo = add_photo(books, books.manager, 61)
    asked = ask(books, books.manager, photo, "RECORD_EXPENSE")
    claim(books, bot)
    finish(
        books,
        bot,
        asked["id"],
        read={
            "supplier_name": "Corner Market",
            "supplier_match": "Corner Market",
            "bill_date": str(books.today + timedelta(2)),
            "bill_number": "X" * 81,
            "currency": "KHR",
            "total_minor": 12.5,
            "items": [],
            "account_code": "1010",
            "account_reason": "Cash",
            "unit_number": "Z999",
            "dropped": ["total", "something else"],
        },
    )
    result = books.scalar(POLL, (books.property_id, books.manager, asked["id"]))["result"]
    assert result["supplier_id"] is None and result["supplier_read"] == "Corner Market"
    assert result["bill_date"] is None and result["bill_number"] is None
    assert (result["currency"], result["total_minor"]) == ("KHR", None)
    assert result["account_code"] is None and result["account_reason"] is None
    assert result["unit_id"] is None
    assert result["dropped"] == [
        "account",
        "bill_date",
        "bill_number",
        "supplier",
        "total",
        "unit",
    ]
    # An unreadable bill keeps why, and no fields.
    other = ask(books, books.manager, add_photo(books, books.manager, 62), "SUPPLIER_BILL")
    claim(books, bot)
    blurred = finish(books, bot, other["id"], "UNREADABLE", "BLURRED")
    assert (blurred["status"], blurred["why"], blurred["result"]) == ("UNREADABLE", "BLURRED", None)
    for status, why in (("DONE", "BLURRED"), ("UNREADABLE", None), ("DONE", None)):
        refused(
            books,
            "22023",
            FINISH,
            (books.property_id, bot, other["id"], status, why, None, 0, 0, 0, None),
        )


def test_off_or_at_the_limit_nothing_is_read(books: Books, bot: UUID) -> None:
    turn_on(books, enabled=False)
    assert books.scalar(STATE, (books.property_id, books.staff))["enabled"] is False
    off = ask(books, books.staff, add_photo(books, books.staff, 63))
    assert off["status"] == "OFF" and off["finished_at"] is not None
    # Asked again once on, the photo is read.
    turn_on(books, limit=1)
    photo = add_photo(books, books.staff, 64)
    first = ask(books, books.staff, photo)
    assert first["status"] == "WAITING"
    claim(books, bot)
    finish(books, bot, first["id"], cost=10_000)
    # $0.01 used of a $0.01 limit: the limit is used.
    assert books.scalar(STATE, (books.property_id, books.staff))["limit_used"] is True
    limited = ask(books, books.staff, add_photo(books, books.staff, 65))
    assert limited["status"] == "LIMIT"
    # A reading waiting when the limit is used, or when the AI is turned off, is not read.
    turn_on(books, limit=2000)
    waiting = ask(books, books.staff, add_photo(books, books.staff, 66))
    turn_on(books, enabled=False)
    assert claim(books, bot) == []
    assert books.scalar(POLL, (books.property_id, books.staff, waiting["id"]))["status"] == "OFF"


def test_an_old_or_unanswered_reading_fails_so_the_person_types_it(books: Books, bot: UUID) -> None:
    turn_on(books)
    old = ask(books, books.staff, add_photo(books, books.staff, 67))
    claim(books, bot, timedelta(minutes=6))
    assert books.scalar(POLL, (books.property_id, books.staff, old["id"]))["why"] == "TOO_OLD"
    stuck = ask(books, books.staff, add_photo(books, books.staff, 68))
    assert [item["id"] for item in claim(books, bot)] == [stuck["id"]]
    # Taken again after 10 minutes with no answer, then failed.
    assert [item["id"] for item in claim(books, bot, timedelta(minutes=11))] == [stuck["id"]]
    assert claim(books, bot, timedelta(minutes=22)) == []
    failed = books.scalar(POLL, (books.property_id, books.staff, stuck["id"]))
    assert (failed["status"], failed["why"]) == ("FAILED", "NO_ANSWER")
    # A late answer keeps only its cost.
    before = books.scalar(COST, (books.property_id,))
    late = finish(books, bot, stuck["id"], read={"currency": "USD", "total_minor": 100})
    assert (late["status"], late["result"]) == ("FAILED", None)
    assert books.scalar(COST, (books.property_id,)) == before + 45_000


def test_only_the_office_job_reads_photos_and_only_senders_ask(books: Books, bot: UUID) -> None:
    turn_on(books)
    photo = add_photo(books, books.staff, 69)
    # Record expense and supplier bill forms need expenses.record.
    refused(books, "42501", ASK, (books.property_id, books.staff, photo, "RECORD_EXPENSE"))
    # Someone else's photo is not found.
    refused(books, "22023", ASK, (books.property_id, books.other_staff, photo, "URGENT_REPORT"))
    refused(books, "22023", ASK, (books.property_id, books.staff, photo, "PAYROLL"))
    asked = ask(books, books.staff, photo, "BRING_BILL")
    for query, values in (
        (CLAIM, (books.property_id, books.staff, NOW, 3)),
        (PHOTO, (books.property_id, books.staff, asked["id"])),
        (LISTS, (books.property_id, books.owner)),
        (
            FINISH,
            (books.property_id, books.owner, asked["id"], "FAILED", "OTHER", None, 0, 0, 0, None),
        ),
    ):
        refused(books, "42501", query, values)
    refused(books, "22023", CLAIM, (books.property_id, bot, NOW, 11))
    # Five readings at a time for one person.
    for mark in range(70, 74):
        ask(books, books.staff, add_photo(books, books.staff, mark))
    error = refused(
        books,
        "22023",
        ASK,
        (books.property_id, books.staff, add_photo(books, books.staff, 74), "URGENT_REPORT"),
    )
    assert error.diag.message_hint == "TOO_MANY"


def test_readings_are_kept_12_months_and_a_removed_photo_keeps_the_cost(
    books: Books, bot: UUID
) -> None:
    turn_on(books)
    connection = books.connection
    asked = ask(books, books.staff, add_photo(books, books.staff, 75))
    claim(books, bot)
    finish(books, bot, asked["id"], cost=30_000)
    cost = books.scalar(COST, (books.property_id,))
    # The photo was never sent with a form: removed after 30 days, the reading stays.
    removed = books.scalar(
        "SELECT app.gl_purge_unlinked_bill_photos(%s, statement_timestamp() + interval '31 days')",
        (books.property_id,),
    )
    assert removed >= 1
    kept = books.scalar(POLL, (books.property_id, books.staff, asked["id"]))
    assert kept["photo_id"] is None and kept["status"] == "DONE"
    assert books.scalar(COST, (books.property_id,)) == cost
    old = uuid4()
    connection.execute(
        "INSERT INTO app.accountant_ai_readings (id, property_id, form, status, requested_by, "
        "requested_at, finished_at) VALUES (%s, %s, 'URGENT_REPORT', 'OFF', %s, "
        "statement_timestamp() - interval '13 months', "
        "statement_timestamp() - interval '13 months')",
        (old, books.property_id, books.staff),
    )
    purged = books.scalar(
        "SELECT app.purge_accountant_ai_readings(%s, statement_timestamp())", (books.property_id,)
    )
    assert purged == 1
    left = connection.execute(
        "SELECT id FROM app.accountant_ai_readings WHERE id IN (%s, %s)", (old, asked["id"])
    ).fetchall()
    assert [UUID(str(row[0])) for row in left] == [UUID(asked["id"])]


def test_the_runtime_login_uses_only_the_functions() -> None:
    with psycopg.connect(runtime_database_url()) as connection:
        with pytest.raises(psycopg.Error) as caught:
            connection.execute("SELECT count(*) FROM app.accountant_ai_readings").fetchone()
        assert caught.value.sqlstate == "42501"
        connection.rollback()
        for signature in (
            "app.gl_request_bill_reading(uuid,uuid,uuid,text)",
            "app.accountant_ai_claim_readings(uuid,uuid,timestamp with time zone,integer)",
            "app.accountant_ai_finish_reading(uuid,uuid,uuid,text,text,jsonb,integer,integer,"
            "bigint,text)",
        ):
            allowed = connection.execute(
                "SELECT has_function_privilege(current_user, %s, 'EXECUTE')", (signature,)
            ).fetchone()
            assert allowed == (True,), signature
        helper = connection.execute(
            "SELECT has_function_privilege(current_user, "
            "'app.accountant_ai_limit_used(uuid)', 'EXECUTE')"
        ).fetchone()
        assert helper == (False,)


def test_the_approver_sees_what_the_ai_read_from_the_bill(books: Books, bot: UUID) -> None:
    turn_on(books)
    ai_read = "SELECT app.gl_bill_ai_read(%s, %s, %s, %s)"
    photo = add_photo(books, books.staff, 70)
    reading = ask(books, books.staff, photo)["id"]
    assert [row["id"] for row in claim(books, bot)] == [reading]
    finish(books, bot, reading, read={"bill_number": "Z-1", "currency": "USD", "total_minor": 2500})
    spent = report(books, books.staff, 2_500, None, 0)
    attach(books, books.staff, request=spent, photos=[photo])
    for person in (books.staff, books.manager):
        seen = books.scalar(ai_read, (books.property_id, person, spent, None))
        assert seen["reading_id"] == reading and seen["form"] == "URGENT_REPORT"
        assert seen["result"]["bill_number"] == "Z-1" and seen["result"]["total_minor"] == 2500
    refused(books, "42501", ai_read, (books.property_id, books.other_staff, spent, None))
    # A bill typed by hand, or with No bill, has nothing the AI read.
    typed = report(books, books.staff, 990, None, 0)
    attach(books, books.staff, request=typed, no_bill="Taxi")
    assert books.scalar(
        "SELECT app.gl_bill_ai_read(%s, %s, %s, %s) IS NULL",
        (books.property_id, books.manager, typed, None),
    )
