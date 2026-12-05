"""PostgreSQL tests for the AI Manager's 8 read-only questions (migration 20270824_450, DL-262).

Owner (AI staff thread, phase 5 agreed 21 Nov 2026): the AI asks the app fixed questions only and
never writes SQL; the answers never hold phone numbers, ID numbers, bank details or notes.
"""

from __future__ import annotations

from datetime import date, timedelta
from pathlib import Path
from typing import Any, cast
from uuid import UUID, uuid4

import psycopg
import pytest
from alembic.config import Config
from alembic.script import ScriptDirectory

from payment_test_support import seed_payment
from property_rental.ai_manager_tools import (
    TOOL_NAMES,
    TOOLS,
    AiManagerToolForbiddenError,
    AiManagerToolInputError,
    PostgresAiManagerTools,
    answer,
    usd,
)
from test_customer_migration import insert_customer
from test_invoice_migration import create_recurring_rent_invoice, runtime_database_url
from test_lease_migration import create_draft, sign_lease
from test_parking_spaces_migration import (
    HOLD,
    Db,
    add_vehicle,
    agreement,
    connection,
    hold,
    insert_space,
    migrated_database_url,
    setup,
)
from test_unit_migration import insert_unit

__all__ = ["connection", "migrated_database_url"]

REVISION = "20270824_450"
SECRET_PHONE = "+855 12 345 678"


def _today(connection: Db) -> date:
    row = connection.execute(
        "SELECT timezone('Asia/Phnom_Penh', statement_timestamp())::date"
    ).fetchone()
    assert row is not None
    return cast(date, row[0])


def _ask(connection: Db, actor: UUID, prop: UUID, name: str, **inputs: object) -> dict[str, Any]:
    return answer(connection, actor, prop, name, inputs)


def _building(connection: Db, actor: UUID, prop: UUID) -> str:
    name = f"AI Test {uuid4().hex[:8]}"
    connection.execute(
        "INSERT INTO app.buildings (id, property_id, name_en, created_by, updated_by) "
        "VALUES (%s, %s, %s, %s, %s)",
        (uuid4(), prop, name, actor, actor),
    )
    return name


def _unit(connection: Db, actor: UUID, prop: UUID, building: str, status: str = "VACANT") -> UUID:
    unit_id = insert_unit(
        connection,
        actor_id=actor,
        property_id=prop,
        unit_number=f"AI{uuid4().hex[:6].upper()}",
        status=status,
    )
    connection.execute(
        "UPDATE app.units SET building_id = (SELECT id FROM app.buildings WHERE name_en = %s), "
        "default_monthly_rent_usd_cents = 45000, version = version + 1 WHERE id = %s",
        (building, unit_id),
    )
    return unit_id


def _unit_number(connection: Db, unit_id: UUID) -> str:
    row = connection.execute(
        "SELECT unit_number FROM app.units WHERE id = %s", (unit_id,)
    ).fetchone()
    assert row is not None
    return str(row[0])


def _signed_lease(
    connection: Db, actor: UUID, unit_id: UUID, start: date, end: date, tenant: str
) -> tuple[UUID, UUID]:
    customer = insert_customer(connection, actor, legal_name=tenant, phone_number=SECRET_PHONE)
    lease = create_draft(
        connection,
        actor_id=actor,
        unit_id=unit_id,
        primary_tenant_id=customer,
        start_date=start,
        end_date=end,
    )
    sign_lease(connection, lease, actor)
    return lease, customer


def test_migration_is_the_single_head_and_forward_only() -> None:
    scripts = ScriptDirectory.from_config(Config(str(Path(__file__).parents[1] / "alembic.ini")))
    assert scripts.get_heads() == ["20271006_493"]  # AI Manager step 5 follows 451
    revision = scripts.get_revision(REVISION)
    assert revision is not None and revision.down_revision == "20270823_449"


def test_there_are_thirteen_fixed_questions_with_closed_inputs() -> None:
    # 8 from migration 450 (DL-262), 4 from the AI Manager upgrade step 2 and the staff tasks
    # from step 3 (DL-289).
    assert TOOL_NAMES == (
        "unpaid_rent",
        "free_units",
        "money_received",
        "leases_ending",
        "open_problems",
        "staff_reports",
        "todays_moves",
        "parking",
        "needs_attention",
        "staff_work",
        "repairs",
        "ai_staff_work",
        "staff_tasks",
    )
    for tool in TOOLS:
        assert tool.input_schema["type"] == "object"
        assert tool.input_schema["additionalProperties"] is False
        assert 20 < len(tool.description) < 300
    assert usd(123450) == "$1,234.50"
    assert usd(5) == "$0.05"
    assert usd(-2500) == "-$25.00"
    assert usd(None) is None


def test_rent_free_units_and_leases_of_one_building(connection: Db) -> None:
    actor, prop = setup(connection)
    today = _today(connection)
    building = _building(connection, actor, prop)
    free = _unit(connection, actor, prop, building)
    broken = _unit(connection, actor, prop, building, status="UNDER_MAINTENANCE")
    rented = _unit(connection, actor, prop, building)
    lease, customer = _signed_lease(
        connection, actor, rented, date(2026, 1, 1), today + timedelta(days=20), "Sok Pisey"
    )
    create_recurring_rent_invoice(
        connection,
        actor_id=actor,
        customer_id=customer,
        lease_id=lease,
        period_start=date(2026, 10, 1),
    )

    unpaid = _ask(connection, actor, prop, "unpaid_rent", building=building.upper())
    assert unpaid["question"] == "unpaid_rent" and unpaid["today"] == today.isoformat()
    [row] = unpaid["rows"]
    assert row["unit"] == _unit_number(connection, rented)
    assert row["building"] == building and row["tenant"] == "Sok Pisey"
    assert row["owed"] == "$800.00" and unpaid["total_owed"] == "$800.00"
    assert row["due_date"] == "2026-10-05"
    assert row["days_late"] == (today - date(2026, 10, 5)).days
    assert SECRET_PHONE not in str(unpaid)
    assert (
        _ask(connection, actor, prop, "unpaid_rent", building=building, month="2026-10")["count"]
        == 1
    )
    assert (
        _ask(connection, actor, prop, "unpaid_rent", building=building, month="2026-09")["count"]
        == 0
    )

    now_free = _ask(connection, actor, prop, "free_units", building=building)
    assert [row["unit"] for row in now_free["rows"]] == [_unit_number(connection, free)]
    assert now_free["rows"][0]["free_from"] == today.isoformat()
    assert now_free["rows"][0]["monthly_rent"] == "$450.00"
    assert now_free["not_ready_units"] == [
        {"unit": _unit_number(connection, broken), "status": "UNDER_MAINTENANCE"}
    ]
    soon = _ask(connection, actor, prop, "free_units", building=building, within_days=30)
    assert {row["unit"]: row["free_from"] for row in soon["rows"]} == {
        _unit_number(connection, free): today.isoformat(),
        _unit_number(connection, rented): (today + timedelta(days=21)).isoformat(),
    }
    # A next Lease already signed: the Unit is not free after the first one ends.
    _signed_lease(
        connection,
        actor,
        rented,
        today + timedelta(days=21),
        today + timedelta(days=400),
        "Next Tenant",
    )
    again = _ask(connection, actor, prop, "free_units", building=building, within_days=30)
    assert [row["unit"] for row in again["rows"]] == [_unit_number(connection, free)]

    ending = _ask(connection, actor, prop, "leases_ending", building=building, within_days=30)
    [row] = ending["rows"]
    assert row["tenant"] == "Sok Pisey" and row["days_left"] == 20
    assert row["monthly_rent"] == "$800.00" and row["renewal_drafted"] is False
    assert (
        _ask(connection, actor, prop, "leases_ending", building=building, within_days=10)["rows"]
        == []
    )


def _problem(
    connection: Db, actor: UUID, prop: UUID, unit_id: UUID, *, urgent: bool, status: str
) -> str:
    number = f"PR{uuid4().int % 10**8:08d}"
    connection.execute(
        "INSERT INTO app.problem_reports (property_id, report_number, kind, unit_id, "
        "problem_type_id, description, urgent, source, status, created_by) "
        "VALUES (%s, %s, 'UNIT', %s, (SELECT id FROM app.problem_types ORDER BY sort_order "
        "LIMIT 1), %s, %s, 'PHONE', %s, %s)",
        (prop, number, unit_id, f"Tenant phone {SECRET_PHONE}", urgent, status, actor),
    )
    return number


def test_open_problems_moves_and_money_received(connection: Db) -> None:
    actor, prop = setup(connection)
    today = _today(connection)
    building = _building(connection, actor, prop)
    room = _unit(connection, actor, prop, building)
    urgent = _problem(connection, actor, prop, room, urgent=True, status="RECEIVED")
    later = _problem(connection, actor, prop, room, urgent=False, status="PLANNED")
    _problem(connection, actor, prop, room, urgent=True, status="DONE")
    problems = _ask(connection, actor, prop, "open_problems", building=building)
    assert [row["number"] for row in problems["rows"]] == [urgent, later]
    assert problems["urgent"] == 1
    first = problems["rows"][0]
    assert first["where"] == f"Unit {_unit_number(connection, room)}"
    assert first["urgent"] is True and first["days_open"] == 0 and first["type"]
    assert SECRET_PHONE not in str(problems)
    only = _ask(connection, actor, prop, "open_problems", building=building, urgent_only=True)
    assert [row["number"] for row in only["rows"]] == [urgent]

    starting = _unit(connection, actor, prop, building)
    _signed_lease(connection, actor, starting, today, today + timedelta(days=365), "New Tenant")
    leaving = _unit(connection, actor, prop, building)
    _signed_lease(connection, actor, leaving, today - timedelta(days=365), today, "Old Tenant")
    moves = _ask(connection, actor, prop, "todays_moves")
    assert {
        "unit": _unit_number(connection, starting),
        "building": building,
        "tenant": "New Tenant",
    } in moves["leases_starting"]
    assert {
        "unit": _unit_number(connection, leaving),
        "building": building,
        "tenant": "Old Tenant",
        "ended_early": False,
    } in moves["leases_ending"]
    tomorrow = _ask(
        connection, actor, prop, "todays_moves", date=(today + timedelta(days=1)).isoformat()
    )
    assert "New Tenant" not in str(tomorrow) and "Old Tenant" not in str(tomorrow)

    def total_cents(result: dict[str, Any]) -> int:
        return int(str(result["total"]).replace("$", "").replace(",", "").replace(".", ""))

    before = _ask(connection, actor, prop, "money_received")
    payer = insert_customer(connection, actor, legal_name="Payer Dara")
    seed_payment(connection, actor_id=actor, property_id=prop, customer_id=payer, amount=12345)
    after = _ask(connection, actor, prop, "money_received")
    assert total_cents(after) - total_cents(before) == 12345
    assert after["payments"] == before["payments"] + 1
    assert after["date_from"] == after["date_to"] == today.isoformat()
    old = _ask(
        connection, actor, prop, "money_received", date_from="2024-01-01", date_to="2024-01-31"
    )
    assert old["total"] == "$0.00" and old["rows"] == []


def test_staff_reports_and_parking(connection: Db) -> None:
    actor, prop = setup(connection)
    today = _today(connection)
    staff = _ask(connection, actor, prop, "staff_reports")
    assert staff["date"] == today.isoformat() and staff["day_is_over"] is False
    assert [check["kind"] for check in staff["daily_checks"]] == ["CLEANING", "TECHNICAL"]
    assert set(staff["caretakers"]) >= {"rounds_planned", "rounds_done", "rounds_missed"}
    assert set(staff["housekeeping"]) == {"to_do", "done", "skipped", "not_done"}
    yesterday = _ask(
        connection, actor, prop, "staff_reports", date=(today - timedelta(days=1)).isoformat()
    )
    assert yesterday["day_is_over"] is True

    building = _building(connection, actor, prop)
    space = insert_space(connection, actor, prop, capacity=2)
    connection.execute(
        "UPDATE app.units SET building_id = (SELECT id FROM app.buildings WHERE name_en = %s), "
        "version = version + 1 WHERE id = %s",
        (building, space),
    )
    customer = insert_customer(connection, actor, legal_name="Car Owner", phone_number=SECRET_PHONE)
    car = add_vehicle(connection, actor, prop, customer)
    lease = agreement(connection, actor, space, customer)
    connection.execute(
        HOLD, hold(connection, actor, prop, space, lease, car, today, today + timedelta(days=10))
    )
    parking = _ask(connection, actor, prop, "parking", within_days=15)
    [mine] = [row for row in parking["buildings"] if row["building"] == building]
    assert mine == {"building": building, "spaces": 1, "places": 2, "taken": 1, "free": 1}
    [ending] = [row for row in parking["ending"] if row["building"] == building]
    assert ending["customer"] == "Car Owner" and ending["days_left"] == 10
    assert ending["kind"] == "PARKING_AGREEMENT"
    assert SECRET_PHONE not in str(parking) and "2A-1234" not in str(parking)
    short = _ask(connection, actor, prop, "parking", within_days=5)
    assert all(row["building"] != building for row in short["ending"])


@pytest.mark.parametrize(
    ("name", "inputs", "message"),
    [
        ("sell_units", {}, "Unknown question"),
        ("unpaid_rent", {"sql": "SELECT 1"}, "Unknown input sql"),
        ("unpaid_rent", {"building": "Nowhere"}, "Unknown building"),
        ("unpaid_rent", {"month": "2026-13"}, "month must be"),
        ("unpaid_rent", {"include_not_yet_due": "yes"}, "true or false"),
        ("free_units", {"within_days": 999}, "from 0 to 365"),
        ("leases_ending", {"within_days": 0}, "from 1 to 365"),
        ("money_received", {"date_from": "22/11/2026"}, "YYYY-MM-DD"),
        ("money_received", {"date_from": "2026-02-30"}, "not a real day"),
        ("money_received", {"date_from": "2026-11-10", "date_to": "2026-11-01"}, "on or after"),
        ("staff_reports", {"date": "2099-01-01"}, "within 3 years"),
        ("open_problems", {"urgent_only": 1}, "true or false"),
    ],
)
def test_inputs_outside_the_question_are_refused(
    connection: Db, name: str, inputs: dict[str, object], message: str
) -> None:
    actor, prop = setup(connection)
    with pytest.raises(AiManagerToolInputError, match=message):
        answer(connection, actor, prop, name, inputs)


def test_only_an_active_person_of_the_property_may_ask(connection: Db) -> None:
    actor, prop = setup(connection)
    for who, where in ((uuid4(), prop), (actor, uuid4())):
        connection.execute("SAVEPOINT ask")
        with pytest.raises(psycopg.errors.InsufficientPrivilege):
            answer(connection, who, where, "free_units", {})
        connection.execute("ROLLBACK TO SAVEPOINT ask")


def test_the_app_login_runs_every_question_read_only(migrated_database_url: str) -> None:
    with psycopg.connect(migrated_database_url) as setup_connection:
        actor, prop = setup(setup_connection)
        setup_connection.commit()
    tools = PostgresAiManagerTools(runtime_database_url())
    for name in TOOL_NAMES:
        result = tools.run(actor, prop, name, {})
        assert result["question"] == name
    with pytest.raises(AiManagerToolForbiddenError):
        tools.run(uuid4(), prop, "parking", {})
    with psycopg.connect(migrated_database_url) as check:
        functions = check.execute(
            "SELECT has_function_privilege('prm_runtime', p.oid, 'EXECUTE'), "
            "has_function_privilege('public', p.oid, 'EXECUTE') FROM pg_proc AS p "
            "JOIN pg_namespace AS n ON n.oid = p.pronamespace "
            "WHERE n.nspname = 'app' AND p.proname LIKE 'ai\\_manager\\_tool\\_%%'"
        ).fetchall()
    assert functions == [(True, False), (True, False)]


def test_the_definer_reads_never_write() -> None:
    source = (
        Path(__file__).parents[1]
        / "migrations"
        / "versions"
        / "20270824_450_ai_manager_read_tools.py"
    ).read_text()
    body = source.split('SQL = r"""', 1)[1].split('"""', 1)[0].upper()
    for word in ("INSERT ", "UPDATE ", "DELETE ", "TRUNCATE "):
        assert word not in body
    assert body.count("STABLE SECURITY DEFINER") == 2
