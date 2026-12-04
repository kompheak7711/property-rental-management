"""PostgreSQL tests for the Tenant helper settings and saved chats (migration 20270828_455, DL-272).

Owner (AI staff thread, 24 Nov 2026): the Tenant helper is AI inside the Tenant bot. Its settings
are saved with a reason and audited; every tenant question and reply is kept and never changed,
tied to the tenant's Telegram link; the month's AI cost and each person's AI replies today are
counted from the saved messages.
"""

from __future__ import annotations

from datetime import datetime
from pathlib import Path
from typing import Any, cast
from uuid import UUID, uuid4

import psycopg
import pytest
from alembic.config import Config
from alembic.script import ScriptDirectory

from test_customer_migration import insert_customer
from test_lease_migration import create_draft
from test_parking_spaces_migration import Db, connection, migrated_database_url, setup
from test_unit_migration import insert_unit

__all__ = ["connection", "migrated_database_url"]

REVISION = "20270828_455"
SETTINGS = "SELECT app.tenant_helper_settings(%s)"
SAVE = "SELECT app.set_tenant_helper_settings(%s, %s, %s, %s, %s, %s, %s)"
RECORD = "SELECT app.record_tenant_helper_message(" + ", ".join(["%s"] * 14) + ")"
HISTORY = "SELECT app.tenant_helper_history(%s, %s, %s, %s)"
COST = "SELECT app.tenant_helper_month_cost(%s, %s)"
TODAY = "SELECT app.tenant_helper_answers_today(%s, %s, %s)"
MODEL = "claude-opus-5-5"


def _one(connection: Db, statement: str, values: tuple[object, ...]) -> Any:
    row = connection.execute(statement, values).fetchone()
    assert row is not None
    return row[0]


def _refusal(connection: Db, statement: str, values: tuple[object, ...]) -> tuple[str, str]:
    connection.execute("SAVEPOINT refusal")
    try:
        connection.execute(statement, values)
    except psycopg.Error as error:
        connection.execute("ROLLBACK TO SAVEPOINT refusal")
        return str(error.sqlstate), str(error.diag.message_hint or "")
    raise AssertionError("the statement was not refused")


def _link(connection: Db, actor: UUID, prop: UUID, person: int, name: str) -> tuple[UUID, UUID]:
    """A tenant with a Lease on a new Unit, linked to the Tenant bot: (link, Unit)."""
    unit = insert_unit(
        connection, actor_id=actor, property_id=prop, unit_number=f"TH{uuid4().hex[:6].upper()}"
    )
    customer = insert_customer(connection, actor, legal_name=name)
    lease = create_draft(connection, actor_id=actor, unit_id=unit, primary_tenant_id=customer)
    link_id = uuid4()
    connection.execute(
        "INSERT INTO app.tenant_telegram_links (id, property_id, telegram_user_id, customer_id, "
        "lease_id, unit_id, created_by) VALUES (%s, %s, %s, %s, %s, %s, %s)",
        (link_id, prop, person, customer, lease, unit, actor),
    )
    return link_id, unit


def _values(
    prop: UUID,
    kind: str,
    link: UUID,
    person: int,
    body: str,
    *,
    message_id: UUID | None = None,
    reply_to: UUID | None = None,
    reason: str | None = None,
    cost: int = 0,
    model: str | None = None,
) -> tuple[object, ...]:
    return (
        message_id or uuid4(),
        prop,
        kind,
        link,
        person,
        "en",
        reply_to,
        body,
        reason,
        ["tenant_owed"] if cost else [],
        900 if cost else 0,
        200 if cost else 0,
        cost,
        model,
    )


def _record(connection: Db, *values: Any, **options: Any) -> dict[str, Any]:
    return cast(dict[str, Any], _one(connection, RECORD, _values(*values, **options)))


def test_tenant_helper_records_migration_is_the_single_head() -> None:
    scripts = ScriptDirectory.from_config(Config(str(Path(__file__).parents[1] / "alembic.ini")))
    assert scripts.get_heads() == ["20271004_484"]
    revision = scripts.get_revision(REVISION)
    assert revision is not None and revision.down_revision == "20270827_453"
    with pytest.raises(RuntimeError, match="forward-only"):
        revision.module.downgrade()


def test_tenant_helper_settings_start_off_with_the_owner_defaults(connection: Db) -> None:
    _actor, prop = setup(connection)
    settings = _one(connection, SETTINGS, (prop,))
    assert settings["enabled"] is False
    assert settings["monthly_limit_usd_cents"] == 3000
    assert settings["daily_answers_per_tenant"] == 20
    assert settings["version"] == 0


def test_tenant_helper_settings_are_versioned_and_audited(connection: Db) -> None:
    actor, prop = setup(connection)
    first = _one(connection, SAVE, (prop, actor, 0, True, 3000, 20, "Start the Tenant helper"))
    assert first["enabled"] is True and first["version"] == 1
    second = _one(connection, SAVE, (prop, actor, 1, True, 4500, 25, "More answers"))
    assert (second["version"], second["monthly_limit_usd_cents"]) == (2, 4500)
    assert second["daily_answers_per_tenant"] == 25
    audit = connection.execute(
        "SELECT reason, authorization_reference, previous_state ->> 'monthly_limit_usd_cents', "
        "resulting_state ->> 'monthly_limit_usd_cents' FROM app.audit_events "
        "WHERE action = 'tenant_helper.settings.updated' AND entity_id = %s "
        "ORDER BY occurred_at DESC, reason LIMIT 1",
        (prop,),
    ).fetchone()
    assert audit == ("More answers", "tenant_helper.manage", "3000", "4500")
    assert _refusal(connection, SAVE, (prop, actor, 1, False, 3000, 20, "Old page")) == (
        "40001",
        "VERSION_CHANGED",
    )


@pytest.mark.parametrize(
    ("limit", "daily", "reason", "state"),
    [
        (-1, 20, "Bad limit", "22023"),
        (100001, 20, "Too high", "22023"),
        (3000, 0, "No answers", "22023"),
        (3000, 201, "Too many", "22023"),
        (3000, 20, "   ", "22023"),
    ],
)
def test_tenant_helper_settings_refuse_bad_values(
    connection: Db, limit: int, daily: int, reason: str, state: str
) -> None:
    actor, prop = setup(connection)
    assert _refusal(connection, SAVE, (prop, actor, 0, True, limit, daily, reason))[0] == state
    assert _refusal(connection, SAVE, (uuid4(), actor, 0, True, 3000, 20, "No Property"))[0] == (
        "P0002"
    )


def test_tenant_helper_messages_are_kept_once_and_never_changed(connection: Db) -> None:
    actor, prop = setup(connection)
    link, _unit = _link(connection, actor, prop, 7710001, "Chan Sreyneang")
    question_id = uuid4()
    question = _record(
        connection, prop, "QUESTION", link, 7710001, "How much do I owe?", message_id=question_id
    )
    again = _record(
        connection, prop, "QUESTION", link, 7710001, "How much do I owe?", message_id=question_id
    )
    assert again == question
    reused = _values(prop, "QUESTION", link, 7710001, "Other words", message_id=question_id)
    assert _refusal(connection, RECORD, reused)[0] == "23505"
    answer = _record(
        connection,
        prop,
        "ANSWER",
        link,
        7710001,
        "You have 2 unpaid Invoices.",
        reply_to=question_id,
        cost=41000,
        model=MODEL,
    )
    assert answer["cost_micro_usd"] == 41000
    for statement in (
        "UPDATE app.tenant_helper_messages SET body = 'x' WHERE id = %s",
        "DELETE FROM app.tenant_helper_messages WHERE id = %s",
    ):
        assert _refusal(connection, statement, (question_id,))[0] == "55000"


def test_tenant_helper_message_shape_is_checked(connection: Db) -> None:
    actor, prop = setup(connection)
    link, _unit = _link(connection, actor, prop, 7710002, "Sok Dara")
    other, _ = _link(connection, actor, prop, 7710003, "Lim Vuthy")
    question = uuid4()
    _record(connection, prop, "QUESTION", link, 7710002, "Can I pay later?", message_id=question)
    refused = {
        # a reply needs its question, a question replies to nothing
        "no question": _values(prop, "ANSWER", link, 7710002, "Text"),
        "question replies": _values(prop, "QUESTION", link, 7710002, "Text", reply_to=question),
        # a hand-over keeps its reason, and only a hand-over has one
        "no reason": _values(prop, "HANDOFF", link, 7710002, "Passed on", reply_to=question),
        "reason on answer": _values(
            prop, "ANSWER", link, 7710002, "Text", reply_to=question, reason="LEGAL"
        ),
        "unknown reason": _values(
            prop, "HANDOFF", link, 7710002, "Text", reply_to=question, reason="GOSSIP"
        ),
        "cost without model": _values(
            prop, "ANSWER", link, 7710002, "Text", reply_to=question, cost=10
        ),
        "unknown kind": _values(prop, "GOSSIP", link, 7710002, "Text", reply_to=question),
    }
    for name, values in refused.items():
        assert _refusal(connection, RECORD, values) == ("22023", "OUT_OF_RANGE"), name
    # The person must be the link's, and a reply must answer a question of the same link.
    assert _refusal(connection, RECORD, _values(prop, "QUESTION", link, 7710003, "Hi"))[0] == (
        "P0002"
    )
    assert _refusal(
        connection, RECORD, _values(prop, "ANSWER", other, 7710003, "Text", reply_to=question)
    )[0] == ("P0002")
    assert _refusal(connection, RECORD, _values(uuid4(), "QUESTION", link, 7710002, "Hi"))[0] == (
        "P0002"
    )
    handed = _record(
        connection,
        prop,
        "HANDOFF",
        link,
        7710002,
        "I have passed your message to our office.",
        reply_to=question,
        reason="MONEY_DISPUTE",
        cost=12000,
        model=MODEL,
    )
    assert handed["kind"] == "HANDOFF"


def test_tenant_helper_history_month_cost_and_answers_today(connection: Db) -> None:
    actor, prop = setup(connection)
    link_a, unit_a = _link(connection, actor, prop, 7710004, "Keo Sophal")
    link_b, _unit_b = _link(connection, actor, prop, 7710005, "Meas Rina")
    start = cast(int, _one(connection, COST, (prop, None)))
    asked = uuid4()
    _record(connection, prop, "QUESTION", link_a, 7710004, "Is my parking paid?", message_id=asked)
    _record(
        connection,
        prop,
        "ANSWER",
        link_a,
        7710004,
        "Your parking is paid.",
        reply_to=asked,
        cost=30000,
        model=MODEL,
    )
    # A limit message is made without the AI: no model, so it is not one of the day's answers.
    _record(connection, prop, "LIMIT", link_a, 7710004, "Please use the buttons.", reply_to=asked)
    other = uuid4()
    _record(
        connection,
        prop,
        "QUESTION",
        link_b,
        7710005,
        "When is the plumber coming?",
        message_id=other,
    )
    assert _one(connection, COST, (prop, None)) == start + 30000
    assert _one(connection, COST, (prop, datetime(2020, 1, 15))) == 0
    assert _one(connection, TODAY, (prop, 7710004, None)) == 1
    assert _one(connection, TODAY, (prop, 7710005, None)) == 0
    assert _one(connection, TODAY, (prop, 7710004, datetime(2020, 1, 15))) == 0
    page = cast(list[dict[str, Any]], _one(connection, HISTORY, (prop, unit_a, 200, None)))
    assert {row["body"] for row in page} == {
        "Please use the buttons.",
        "Your parking is paid.",
        "Is my parking paid?",
    }
    assert [row["occurred_at"] for row in page] == sorted(
        (row["occurred_at"] for row in page), reverse=True
    )
    assert {row["tenant_name"] for row in page} == {"Keo Sophal"}
    assert all(row["unit_id"] == str(unit_a) for row in page)
    everyone = cast(list[dict[str, Any]], _one(connection, HISTORY, (prop, None, 200, None)))
    assert "When is the plumber coming?" in {row["body"] for row in everyone}
    assert len(_one(connection, HISTORY, (prop, None, 1, None))) == 1
    assert _one(connection, HISTORY, (uuid4(), None, 10, None)) == []


def test_the_app_never_writes_the_tenant_helper_tables(connection: Db) -> None:
    for table in ("app.tenant_helper_settings", "app.tenant_helper_messages"):
        privileges = connection.execute(
            "SELECT has_table_privilege('prm_runtime', %s, 'SELECT'), "
            "has_table_privilege('prm_runtime', %s, 'INSERT'), "
            "has_table_privilege('prm_runtime', %s, 'UPDATE'), "
            "has_table_privilege('prm_runtime', %s, 'DELETE')",
            (table, table, table, table),
        ).fetchone()
        assert privileges == (True, False, False, False)
    functions = connection.execute(
        "SELECT p.oid::regprocedure::text, has_function_privilege('prm_runtime', p.oid, "
        "'EXECUTE'), has_function_privilege('public', p.oid, 'EXECUTE') FROM pg_proc AS p "
        "JOIN pg_namespace AS n ON n.oid = p.pronamespace "
        "WHERE n.nspname = 'app' AND p.proname IN ('tenant_helper_settings', "
        "'set_tenant_helper_settings', 'record_tenant_helper_message', 'tenant_helper_history', "
        "'tenant_helper_month_cost', 'tenant_helper_answers_today')"
    ).fetchall()
    assert len(functions) == 6
    assert all(row[1] is True and row[2] is False for row in functions)
