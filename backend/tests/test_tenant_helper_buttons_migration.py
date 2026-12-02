"""The report the AI fills, Pay with ABA QR and a copy of a sent document (migration
20270831_458, DL-272).

Owner (AI staff thread, 24 Nov 2026, Flows 2 and 3): the AI fills the usual Problem report and
only the tenant's Send makes it (a filled report not sent within 30 minutes is not used); Pay with
ABA QR shows the business's own QR code with the amount and the Invoice number; an Invoice or
Receipt already sent is sent again as the same message.
"""

from __future__ import annotations

import uuid
from typing import Any

import psycopg
import pytest
from alembic.config import Config
from alembic.script import ScriptDirectory

from property_rental.telegram_send_job import send_lock
from test_move_in_migration import migrated_database_url as migrated_database_url
from test_telegram_base_migration import TelegramDatabase, refused, run
from test_telegram_base_migration import telegram_database as telegram_database
from test_telegram_tenant_problem_report_migration import ids, send_form
from test_tenant_helper_answer_migration import _ask
from test_tenant_helper_read_migration import ENDED, OTHER, STRANGER, TENANT
from test_tenant_helper_read_migration import people as people

REVISION = "20270831_458"
TYPES = "SELECT app.tenant_helper_problem_types(%s, %s)"
FILL = "SELECT app.tenant_helper_fill_report(%s, %s, %s, %s, %s, %s, %s)"
SENT = "SELECT app.tenant_helper_report_sent(%s, %s, %s, %s, %s)"
COPY = "SELECT app.tenant_helper_send_copy(%s, %s, %s, %s)"
PAY = "SELECT app.tenant_helper_pay(%s, %s, %s, %s)"
OWED = "SELECT app.tenant_helper_owed(%s, %s, %s)"


def test_tenant_helper_buttons_migration_follows_457_and_is_forward_only() -> None:
    scripts = ScriptDirectory.from_config(Config("alembic.ini"))
    migration = scripts.get_revision(REVISION)
    assert migration is not None and migration.down_revision == "20270830_457"
    assert scripts.get_heads() == ["20271003_483"]
    with pytest.raises(RuntimeError, match="forward-only"):
        migration.module.downgrade()


def test_the_ai_fills_a_report_once_and_a_safety_problem_is_always_urgent(
    telegram_database: TelegramDatabase, people: dict[str, Any]
) -> None:
    db = telegram_database
    types = run(db.runtime_url, TYPES, db.property_id, db.owner)
    codes = {kind["code"]: kind for kind in types}
    assert codes["AIR_CONDITIONER"]["name_en"] and codes["SAFETY"]["always_urgent"] is True
    question, _saved = _ask(db, TENANT, "The air-con in my room is dripping water")
    filled = run(
        db.runtime_url,
        FILL,
        db.property_id,
        db.owner,
        question,
        "UNIT",
        "AIR_CONDITIONER",
        False,
        "  The air-con is dripping water.  ",
    )
    assert filled == {
        "result": "SAVED",
        "question_id": question,
        "kind": "UNIT",
        "type": "AIR_CONDITIONER",
        "type_name_en": codes["AIR_CONDITIONER"]["name_en"],
        "type_name_kh": codes["AIR_CONDITIONER"]["name_kh"],
        "urgent": False,
        "description": "The air-con is dripping water.",
    }
    # Filled once: a second try returns the first.
    again = run(
        db.runtime_url, FILL, db.property_id, db.owner, question, "BUILDING", "NOISE", True, "x"
    )
    assert again == filled
    smoke, _saved = _ask(db, TENANT, "I smell smoke in the corridor")
    urgent = run(
        db.runtime_url, FILL, db.property_id, db.owner, smoke, "BUILDING", "SAFETY", False, "Smoke"
    )
    assert urgent["urgent"] is True
    wrong, _saved = _ask(db, TENANT, "Something is broken")
    for kind, code, words in (
        ("UNIT", "ROCKET", "x"),
        ("ROOM", "OTHER", "x"),
        ("UNIT", "OTHER", " "),
    ):
        assert run(
            db.runtime_url, FILL, db.property_id, db.owner, wrong, kind, code, False, words
        ) == {"result": "INVALID"}
    ended, _saved = _ask(db, ENDED, "My sink leaks")
    assert run(
        db.runtime_url, FILL, db.property_id, db.owner, ended, "UNIT", "WATER", False, "Sink"
    ) == {"result": "NOT_LINKED"}
    refused(
        db.runtime_url,
        "P0002",
        FILL,
        db.property_id,
        db.owner,
        uuid.uuid4(),
        "UNIT",
        "WATER",
        False,
        "Sink",
    )
    refused(
        db.runtime_url,
        "42501",
        FILL,
        db.property_id,
        db.staff,
        question,
        "UNIT",
        "WATER",
        False,
        "x",
    )


def test_the_report_the_tenant_sends_is_linked_to_the_filled_one_within_30_minutes(
    telegram_database: TelegramDatabase, people: dict[str, Any]
) -> None:
    db = telegram_database
    question, _saved = _ask(db, TENANT, "My window does not close")
    run(db.runtime_url, FILL, db.property_id, db.owner, question, "UNIT", "WINDOW", False, "Window")
    form = {
        "kind": "UNIT",
        "problem_type_id": ids(db)["WINDOW"],
        "description": "Window",
        "danger": False,
        "urgent": False,
        "may_enter": True,
        "best_time": "ANY",
    }
    report = send_form(db, TENANT, f"item-{uuid.uuid4().hex[:20]}", form)
    assert report["result"] == "ADDED"
    # Another person cannot claim it; an unknown report is not linked.
    assert run(
        db.runtime_url, SENT, db.property_id, db.owner, question, OTHER, report["report_id"]
    ) == {"result": "NOT_FOUND"}
    assert run(db.runtime_url, SENT, db.property_id, db.owner, question, TENANT, uuid.uuid4()) == {
        "result": "NOT_FOUND"
    }
    sent = run(
        db.runtime_url, SENT, db.property_id, db.owner, question, TENANT, report["report_id"]
    )
    assert sent == {"result": "SENT"}
    assert run(
        db.runtime_url, SENT, db.property_id, db.owner, question, TENANT, report["report_id"]
    ) == {"result": "SENT"}
    # A filled report older than 30 minutes is not used.
    late, _saved = _ask(db, TENANT, "The door lock is stuck")
    run(db.runtime_url, FILL, db.property_id, db.owner, late, "UNIT", "DOOR_LOCK", False, "Lock")
    with psycopg.connect(db.owner_url) as connection:
        connection.execute("ALTER TABLE app.tenant_helper_report_drafts DISABLE TRIGGER USER")
        connection.execute(
            "UPDATE app.tenant_helper_report_drafts SET created_at = created_at - "
            "interval '31 minutes' WHERE question_id = %s",
            (late,),
        )
        connection.execute("ALTER TABLE app.tenant_helper_report_drafts ENABLE TRIGGER USER")
    form["problem_type_id"] = ids(db)["DOOR_LOCK"]
    lock = send_form(db, TENANT, f"item-{uuid.uuid4().hex[:20]}", form)
    assert run(db.runtime_url, SENT, db.property_id, db.owner, late, TENANT, lock["report_id"]) == {
        "result": "TOO_LATE"
    }
    with psycopg.connect(db.owner_url) as connection:
        kept = connection.execute(
            "SELECT count(*) FROM app.tenant_helper_report_sends WHERE question_id IN (%s, %s)",
            (question, late),
        ).fetchone()
        assert kept == (1,)
    refused(
        db.owner_url,
        "55000",
        "UPDATE app.tenant_helper_report_sends SET report_id = report_id WHERE question_id = %s "
        "RETURNING 1",
        question,
    )


def test_pay_with_aba_qr_shows_the_persons_own_unpaid_invoice_only(
    telegram_database: TelegramDatabase, people: dict[str, Any]
) -> None:
    db = telegram_database
    owed = run(db.runtime_url, OWED, db.property_id, TENANT, db.owner)
    number = owed["invoices"][0]["invoice"]
    pay = run(db.runtime_url, PAY, db.property_id, db.owner, TENANT, f" {number} ")
    # No QR code saved in Settings yet: the bot says to pay at the office.
    assert pay == {"result": "OK", "invoice": number, "owed_usd_cents": 80000, "qr": False}
    other = run(db.runtime_url, OWED, db.property_id, OTHER, db.owner)["invoices"][0]["invoice"]
    assert run(db.runtime_url, PAY, db.property_id, db.owner, TENANT, other) == {
        "result": "NOT_OWED",
        "invoice": other,
    }
    assert run(db.runtime_url, PAY, db.property_id, db.owner, STRANGER, number) == {
        "result": "NOT_LINKED"
    }
    refused(db.runtime_url, "42501", PAY, db.property_id, db.staff, TENANT, number)


def test_a_copy_of_a_sent_invoice_is_queued_once_and_goes_as_its_pdf(
    telegram_database: TelegramDatabase, people: dict[str, Any]
) -> None:
    db = telegram_database
    number = run(db.runtime_url, OWED, db.property_id, TENANT, db.owner)["invoices"][0]["invoice"]
    question, _saved = _ask(db, TENANT, "Send my Invoice again")
    copy = run(db.runtime_url, COPY, db.property_id, db.owner, question, number)
    assert copy == {"result": "QUEUED", "document": number}
    assert run(db.runtime_url, COPY, db.property_id, db.owner, question, number) == copy
    with psycopg.connect(db.owner_url) as connection:
        rows = connection.execute(
            "SELECT outbox.text_code, outbox.chat_id, original.text_code, notice.invoice_id "
            "FROM app.tenant_helper_copies AS copy "
            "JOIN app.telegram_outbox AS outbox ON outbox.id = copy.outbox_id "
            "JOIN app.telegram_outbox AS original ON original.id = copy.original_outbox_id "
            "JOIN app.telegram_invoice_notices AS notice ON notice.outbox_id = original.id "
            "WHERE copy.question_id = %s",
            (question,),
        ).fetchall()
        assert len(rows) == 1 and rows[0][0] == rows[0][2] and rows[0][1] == TENANT
        outbox = connection.execute(
            "SELECT outbox_id FROM app.tenant_helper_copies WHERE question_id = %s", (question,)
        ).fetchone()
        assert outbox is not None
    # The send job finds the Invoice of the copy, so it goes as the same PDF.
    found = run(
        db.runtime_url,
        "SELECT app.aba_invoice_for_outbox(%s, %s, %s)",
        db.property_id,
        outbox[0],
        db.owner,
    )
    assert found["invoice_id"] == str(rows[0][3]) and found["to_pay_usd_cents"] == 80000
    # Another tenant's Invoice, or a number never sent: nothing is queued.
    other = run(db.runtime_url, OWED, db.property_id, OTHER, db.owner)["invoices"][0]["invoice"]
    assert run(db.runtime_url, COPY, db.property_id, db.owner, question, other) == {
        "result": "NOT_FOUND"
    }
    assert run(db.runtime_url, COPY, db.property_id, db.owner, question, "INV-NONE") == {
        "result": "NOT_FOUND"
    }


def test_the_app_never_writes_the_tenant_helper_button_tables(
    telegram_database: TelegramDatabase,
) -> None:
    db = telegram_database
    with psycopg.connect(db.runtime_url) as connection:
        for table in (
            "app.tenant_helper_report_drafts",
            "app.tenant_helper_report_sends",
            "app.tenant_helper_copies",
        ):
            privileges = connection.execute(
                "SELECT has_table_privilege(%s, 'SELECT'), has_table_privilege(%s, 'INSERT'), "
                "has_table_privilege(%s, 'UPDATE'), has_table_privilege(%s, 'DELETE')",
                (table, table, table, table),
            ).fetchone()
            assert privileges == (True, False, False, False)


def test_one_telegram_sender_at_a_time(telegram_database: TelegramDatabase) -> None:
    # Owner 28 Nov 2026 (Pay with ABA QR was slow): the pull job sends the AI staff's answers at
    # once; it and the send job never send together, so no message goes twice.
    db = telegram_database
    with send_lock(db.runtime_url, db.property_id) as first:
        with send_lock(db.runtime_url, db.property_id) as second:
            assert first is True and second is False
        # Another Property's sender is not held up.
        with send_lock(db.runtime_url, uuid.uuid4()) as other:
            assert other is True
    # The lock goes with the first sender's connection.
    with send_lock(db.runtime_url, db.property_id) as again:
        assert again is True
