"""PostgreSQL tests for the AI Manager answers and sending (migration 20270826_452, DL-265).

Owner (AI staff thread, 22 Nov 2026): the AI answers each Owner's question once and the app sends
its own messages to the Owner's Telegram. Each try to send is kept and never changed, and a
message already sent is never sent again.
"""

from __future__ import annotations

from datetime import UTC, datetime, timedelta
from pathlib import Path
from typing import Any
from uuid import UUID, uuid4

import psycopg
import pytest
from alembic.config import Config
from alembic.script import ScriptDirectory

from payment_test_support import seed_payment
from property_rental.ai_manager_report import PostgresWarningSource, morning_report
from property_rental.ai_manager_tools import PostgresAiManagerTools
from test_customer_migration import insert_customer
from test_invoice_migration import runtime_database_url
from test_parking_spaces_migration import Db, connection, migrated_database_url, setup
from test_unit_migration import insert_unit

__all__ = ["connection", "migrated_database_url"]

REVISION = "20270826_452"
RECORD = "SELECT app.record_ai_manager_message(%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s)"
DELIVERY = "SELECT app.record_ai_manager_delivery(%s, %s, %s, %s)"
UNANSWERED = "SELECT app.ai_manager_unanswered(%s, %s)"
UNDELIVERED = "SELECT app.ai_manager_undelivered(%s, %s)"
OWNER_ACCOUNT = 123456789


def _one(connection: Db, statement: str, values: tuple[object, ...]) -> Any:
    row = connection.execute(statement, values).fetchone()
    assert row is not None
    return row[0]


def _refusal(connection: Db, statement: str, values: tuple[object, ...]) -> str:
    connection.execute("SAVEPOINT refusal")
    try:
        connection.execute(statement, values)
    except psycopg.Error as error:
        connection.execute("ROLLBACK TO SAVEPOINT refusal")
        return str(error.sqlstate)
    raise AssertionError("the statement was not refused")


def _record(connection: Db, prop: UUID, kind: str, body: str, reply_to: UUID | None = None) -> UUID:
    message_id = uuid4()
    _one(
        connection,
        RECORD,
        (message_id, prop, kind, OWNER_ACCOUNT, reply_to, body, [], 0, 0, 0, None),
    )
    return message_id


def _since(connection: Db) -> datetime:
    moment = _one(connection, "SELECT statement_timestamp() - interval '1 minute'", ())
    assert isinstance(moment, datetime)
    return moment


def _ids(found: list[dict[str, Any]]) -> list[str]:
    return [item["id"] for item in found]


def test_migration_is_the_single_head_and_forward_only() -> None:
    scripts = ScriptDirectory.from_config(Config(str(Path(__file__).parents[1] / "alembic.ini")))
    assert scripts.get_heads() == ["20270915_472"]  # the own ABA QR (DL-270) follows 452
    revision = scripts.get_revision(REVISION)
    assert revision is not None and revision.down_revision == "20270825_451"


def test_a_question_waits_for_an_answer_only_until_it_has_a_reply(connection: Db) -> None:
    _actor, prop = setup(connection)
    since = _since(connection)
    first = _record(connection, prop, "QUESTION", "Who has not paid?")
    second = _record(connection, prop, "QUESTION", "Free units?")
    _record(connection, prop, "BLOCKED", "A message from Telegram account 5 was not answered.")
    waiting = _one(connection, UNANSWERED, (prop, since))
    assert _ids(waiting) == [str(first), str(second)]
    assert waiting[0]["body"] == "Who has not paid?"
    assert waiting[0]["telegram_user_id"] == OWNER_ACCOUNT
    _record(connection, prop, "ANSWER", "Nobody.", first)
    _record(connection, prop, "LIMIT", "The limit is used up.", second)
    assert _one(connection, UNANSWERED, (prop, since)) == []
    later = since + timedelta(hours=1)
    assert _one(connection, UNANSWERED, (prop, later)) == []


def test_a_message_is_sent_once_and_stops_after_five_failed_tries(connection: Db) -> None:
    _actor, prop = setup(connection)
    since = _since(connection)
    question = _record(connection, prop, "QUESTION", "Money in today?")
    reply = _record(connection, prop, "ANSWER", "$120.00 today.", question)
    notice = _record(connection, prop, "NOTICE", "The AI could not answer now.", question)
    assert _ids(_one(connection, UNDELIVERED, (prop, since))) == [str(reply), str(notice)]
    assert _one(connection, DELIVERY, (reply, "SENT", 77, None)) == "SENT"
    assert _one(connection, DELIVERY, (reply, "SENT", 78, None)) == "ALREADY_SENT"
    for _ in range(4):
        assert _one(connection, DELIVERY, (notice, "FAILED", None, "telegram_http_429")) == "FAILED"
    assert _ids(_one(connection, UNDELIVERED, (prop, since))) == [str(notice)]
    _one(connection, DELIVERY, (notice, "FAILED", None, "telegram_unreachable"))
    assert _one(connection, UNDELIVERED, (prop, since)) == []
    rows = connection.execute(
        "SELECT outcome, telegram_message_id FROM app.ai_manager_deliveries WHERE message_id = %s",
        (reply,),
    ).fetchall()
    assert rows == [("SENT", 77)]


def test_only_the_apps_own_messages_are_sent_and_bad_tries_are_refused(connection: Db) -> None:
    _actor, prop = setup(connection)
    question = _record(connection, prop, "QUESTION", "Who is late?")
    reply = _record(connection, prop, "ANSWER", "Nobody is late.", question)
    assert _refusal(connection, DELIVERY, (question, "SENT", 5, None)) == "22023"
    assert _refusal(connection, DELIVERY, (uuid4(), "SENT", 5, None)) == "P0002"
    assert _refusal(connection, DELIVERY, (reply, "SENT", None, None)) == "22023"
    assert _refusal(connection, DELIVERY, (reply, "FAILED", None, "Bad Code!")) == "22023"
    assert _refusal(connection, DELIVERY, (reply, "MAYBE", None, "x")) == "22023"


def test_tries_are_never_changed_and_the_app_only_reads_them(connection: Db) -> None:
    _actor, prop = setup(connection)
    question = _record(connection, prop, "QUESTION", "Free parking?")
    reply = _record(connection, prop, "ANSWER", "3 spaces are free.", question)
    _one(connection, DELIVERY, (reply, "FAILED", None, "telegram_http_502"))
    for statement in (
        "UPDATE app.ai_manager_deliveries SET error_code = 'x' WHERE message_id = %s",
        "DELETE FROM app.ai_manager_deliveries WHERE message_id = %s",
    ):
        assert _refusal(connection, statement, (reply,)) != ""
    privileges = connection.execute(
        "SELECT has_table_privilege('prm_runtime', 'app.ai_manager_deliveries', 'SELECT'), "
        "has_table_privilege('prm_runtime', 'app.ai_manager_deliveries', 'INSERT'), "
        "has_table_privilege('prm_runtime', 'app.ai_manager_deliveries', 'UPDATE'), "
        "has_table_privilege('prm_runtime', 'app.ai_manager_deliveries', 'DELETE')"
    ).fetchone()
    assert privileges == (True, False, False, False)
    functions = connection.execute(
        "SELECT has_function_privilege('prm_runtime', p.oid, 'EXECUTE'), "
        "has_function_privilege('public', p.oid, 'EXECUTE') FROM pg_proc AS p "
        "JOIN pg_namespace AS n ON n.oid = p.pronamespace WHERE n.nspname = 'app' "
        "AND p.proname IN ('record_ai_manager_delivery', 'ai_manager_unanswered', "
        "'ai_manager_undelivered')"
    ).fetchall()
    assert functions == [(True, False)] * 3


def test_the_report_and_warnings_read_the_app_as_the_owner_account(
    migrated_database_url: str,
) -> None:
    """DL-266: the morning report and the warnings read the app with the app login, as the
    Owner's account, through the same read-only questions and the payment register."""
    with psycopg.connect(migrated_database_url) as setup_connection:
        actor, prop = setup(setup_connection)
        unit = insert_unit(
            setup_connection, actor_id=actor, property_id=prop, unit_number=f"A{uuid4().hex[:5]}"
        )
        payer = insert_customer(setup_connection, actor, legal_name="Big Payer")
        payment = seed_payment(
            setup_connection, actor_id=actor, property_id=prop, customer_id=payer, amount=60000
        )
        small = seed_payment(
            setup_connection, actor_id=actor, property_id=prop, customer_id=payer, amount=100
        )
        problem = setup_connection.execute(
            "INSERT INTO app.problem_reports (property_id, report_number, kind, unit_id, "
            "problem_type_id, description, urgent, source, status, created_by) "
            "VALUES (%s, %s, 'UNIT', %s, (SELECT id FROM app.problem_types ORDER BY sort_order "
            "LIMIT 1), 'Water everywhere', true, 'PHONE', 'RECEIVED', %s) RETURNING id",
            (prop, f"PR{uuid4().int % 10**8:08d}", unit, actor),
        ).fetchone()
        setup_connection.commit()
    assert problem is not None
    source = PostgresWarningSource(runtime_database_url())
    today = datetime.now(UTC).date()
    found = source.big_payments(actor, prop, today - timedelta(days=1), 50000)
    assert payment in [row["payment_id"] for row in found]
    assert small not in [row["payment_id"] for row in found]
    assert next(row for row in found if row["payment_id"] == payment)["amount_usd_cents"] == 60000
    urgent = source.urgent_problems(actor, prop, datetime.now(UTC) - timedelta(hours=1))
    assert problem[0] in [row["id"] for row in urgent]
    with pytest.raises(psycopg.Error):
        source.big_payments(uuid4(), prop, today, 1)
    # Tenant helper step 6 (DL-274): its settings and its cost this month, for the warnings.
    helper, helper_cost = source.tenant_helper_cost(prop)
    assert helper["monthly_limit_usd_cents"] == 3000 and helper_cost >= 0
    text = morning_report(PostgresAiManagerTools(runtime_database_url()), actor, prop, today)
    assert text.startswith("Good morning.") and "could not answer" not in text
    assert "Open problems:" in text and "URGENT" in text
