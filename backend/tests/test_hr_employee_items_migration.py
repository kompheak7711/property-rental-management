"""Six new employee items and no night shift under 18 (migration 20271005_492, DL-356, DL-357).

Owner 04/12/2026: Add employee also asks the sex, the nationality, an emergency contact and the
contract (UDC, or FDC with its end date; an optional probation end within 3 months), and the ID
end date. Set end date asks why they left. Old staff show what is missing and keep working. The
database refuses a night shift for anyone under 18 on that day (Labour Law Art. 175).
"""

from __future__ import annotations

import json
import uuid
from collections.abc import Iterator
from datetime import date, timedelta
from typing import Any

import psycopg
import pytest
from alembic.config import Config
from alembic.script import ScriptDirectory

from test_hr_employees_migration import (
    ADD,
    IDENTITY,
    NEW_ITEMS,
    STEP,
    HrDatabase,
    add_employee,
    id_document,
    job_id,
    make_hr_database,
    read,
    refused,
    run,
    step,
)
from test_move_in_migration import migrated_database_url as migrated_database_url

REVISION = "20271005_492"
PLAN = "SELECT app.hr_plan_day(%s, %s::jsonb, %s, NULL)"
LIST = "SELECT app.hr_employees_read(%s, %s)"


@pytest.fixture(scope="module")
def hr_database(migrated_database_url: str) -> Iterator[HrDatabase]:
    assert migrated_database_url
    yield from make_hr_database("prm_hr_items")


def test_the_migration_follows_495_and_is_forward_only() -> None:
    scripts = ScriptDirectory.from_config(Config("alembic.ini"))
    assert scripts.get_heads() == ["20271006_493"]  # money controls 496, then the HR overview 493
    migration = scripts.get_revision(REVISION)
    assert migration is not None and migration.down_revision == "20271010_495"
    with pytest.raises(RuntimeError, match="forward-only"):
        migration.module.downgrade()


def years_before(day: date, years: int) -> date:
    try:
        return day.replace(year=day.year - years)
    except ValueError:  # 29 February
        return day.replace(year=day.year - years, day=28)


def form(db: HrDatabase, **change: Any) -> str:
    body: dict[str, Any] = {
        "name_en": "Pich Sopheap",
        "name_km": "ពេជ្រ សុភាព",
        "job_title_id": job_id(db, "CLEANER"),
        "usual_day_off": 7,
        "start_date": str(db.today),
        "identity": IDENTITY | {"id_number": f"T{uuid.uuid4().hex[:12].upper()}"},
        "id_document": id_document(),
        **NEW_ITEMS,
    } | change
    return json.dumps({key: value for key, value in body.items() if value is not None})


def add_refused(db: HrDatabase, **change: Any) -> str:
    return refused(db.runtime_url, "22023", ADD, db.property_id, form(db, **change), db.manager)


def step_refused(db: HrDatabase, person: uuid.UUID, name: str, **body: Any) -> str:
    return refused(
        db.runtime_url,
        "22023",
        STEP,
        db.property_id,
        person,
        None,
        name,
        json.dumps(body),
        db.manager,
    )


def plan(db: HrDatabase, person: uuid.UUID, day: date, shift: str) -> None:
    body = {"employee_id": str(person), "work_date": str(day), "shift_code": shift}
    run(db.runtime_url, PLAN, db.property_id, json.dumps(body), db.manager)


def count(db: HrDatabase, table: str, person: uuid.UUID) -> int:
    return int(
        run(db.owner_url, f"SELECT count(*) FROM app.{table} WHERE employee_id = %s", person)
    )


def old_employee(db: HrDatabase) -> uuid.UUID:
    """An employee saved before the six items: no sex, nationality, contact, contract or ID."""
    person = uuid.uuid4()
    with psycopg.connect(db.owner_url) as connection:
        connection.execute(
            "INSERT INTO app.employees (id, property_id, employee_code, name_en, name_km, "
            "created_by) VALUES (%s, %s, app.hr_next_employee_code(%s), 'Sok Vanna', "
            "'សុខ វណ្ណា', %s)",
            (person, db.property_id, db.property_id, db.owner),
        )
        connection.execute(
            "INSERT INTO app.employment_events (employee_id, event_type, effective_date, "
            "job_title_id, shift_code, reason, created_by) "
            "VALUES (%s, 'HIRED', %s, %s, 'MORNING', 'Sample', %s)",
            (person, db.today - timedelta(days=200), job_id(db, "CARETAKER"), db.owner),
        )
    return person


def test_add_employee_needs_the_new_items(hr_database: HrDatabase) -> None:
    db = hr_database
    contact = NEW_ITEMS["emergency_contact"]
    for change, message in (
        ({"sex": None}, "Choose male or female"),
        ({"sex": "OTHER"}, "Choose male or female"),
        ({"nationality": None}, "Choose the nationality"),
        ({"nationality": "Cambodian"}, "Choose the nationality"),
        ({"emergency_contact": None}, "Enter the emergency contact"),
        ({"emergency_contact": contact | {"name": " "}}, "Enter the emergency contact name"),
        ({"emergency_contact": contact | {"relation": "COUSIN"}}, "Choose how they are related"),
        ({"emergency_contact": contact | {"phone": None}}, "Enter the emergency contact phone"),
        ({"emergency_contact": contact | {"phone": "123"}}, "phone is 6 to 30 letters"),
        ({"contract": None}, "Choose the contract type"),
        ({"contract": {"contract_type": "TEMP"}}, "Choose the contract type"),
        ({"contract": {"contract_type": "FDC"}}, "Enter the contract end date"),
        (
            {"contract": {"contract_type": "UDC", "ends_on": "2030-01-01"}},
            "Only a fixed-term contract (FDC) has an end date",
        ),
        (
            {"contract": {"contract_type": "FDC", "ends_on": str(date(2000, 1, 1))}},
            "The contract ends after it starts",
        ),
        (
            {
                "contract": {
                    "contract_type": "UDC",
                    "probation_ends_on": str(date.today() + timedelta(days=120)),
                }
            },
            "Probation ends within 3 months of the start",
        ),
        ({"id_document": id_document() | {"expires_on": "soon"}}, "ID end date is not a date"),
    ):
        assert message in add_refused(db, **change), change

    start = db.today
    person = uuid.UUID(
        str(
            run(
                db.runtime_url,
                ADD,
                db.property_id,
                form(
                    db,
                    sex="MALE",
                    nationality="TH",
                    emergency_contact={
                        "name": "Pich Sokun",
                        "relation": "WIFE",
                        "phone": "012640118",
                    },
                    contract={
                        "contract_type": "FDC",
                        "ends_on": str(start + timedelta(days=364)),
                        "probation_ends_on": str(start + timedelta(days=30)),
                    },
                    id_document=id_document() | {"expires_on": "2031-03-14"},
                ),
                db.manager,
            )
        )
    )
    # Everyone who opens Employees sees the items; the Manager has no salary right.
    found = read(db, person, db.manager)
    assert (found["sex"], found["nationality"], found["missing"]) == ("MALE", "TH", [])
    assert found["emergency_contact"] | {"at": None} == {
        "name": "Pich Sokun",
        "relation": "WIFE",
        "phone": "012640118",
        "at": None,
    }
    assert [
        (item["contract_type"], item["starts_on"], item["ends_on"], item["probation_ends_on"])
        for item in found["contracts"]
    ] == [
        (
            "FDC",
            str(start),
            str(start + timedelta(days=364)),
            str(start + timedelta(days=30)),
        )
    ]
    assert found["contract"]["contract_type"] == "FDC"
    owner_view = read(db, person)
    assert [(item["kind"], item["expires_on"]) for item in owner_view["documents"]] == [
        ("ID_CARD", "2031-03-14")
    ]
    listed = next(
        item
        for item in run(db.runtime_url, LIST, db.property_id, db.manager)
        if item["employee_id"] == str(person)
    )
    assert (listed["sex"], listed["nationality"], listed["missing"]) == ("MALE", "TH", [])
    assert listed["contract"]["ends_on"] == str(start + timedelta(days=364))


def test_old_staff_show_what_is_missing_and_can_be_completed(hr_database: HrDatabase) -> None:
    db = hr_database
    person = old_employee(db)
    found = read(db, person, db.manager)
    assert found["missing"] == ["SEX", "NATIONALITY", "EMERGENCY_CONTACT", "CONTRACT"]
    assert (found["emergency_contact"], found["contracts"], found["state"]) == (None, [], "ACTIVE")

    assert "Choose male or female" in step_refused(db, person, "DETAILS", sex="X")
    assert "Choose the nationality" in step_refused(db, person, "DETAILS", nationality="kh")
    contact = {"name": "Sok Mealea", "relation": "SISTER", "phone": "011223344"}
    step(
        db, person, "DETAILS", db.manager, sex="FEMALE", nationality="KH", emergency_contact=contact
    )
    found = read(db, person, db.manager)
    assert (found["sex"], found["nationality"], found["missing"]) == ("FEMALE", "KH", ["CONTRACT"])
    # The same contact again adds nothing; a new one is a new row and the old one stays.
    step(db, person, "DETAILS", db.manager, emergency_contact=contact)
    assert count(db, "employee_emergency_contacts", person) == 1
    step(db, person, "DETAILS", db.manager, emergency_contact=contact | {"phone": "099887766"})
    assert count(db, "employee_emergency_contacts", person) == 2
    assert read(db, person)["emergency_contact"]["phone"] == "099887766"
    # Details without the items keep them.
    step(db, person, "DETAILS", db.manager, phone="012345678")
    assert read(db, person)["sex"] == "FEMALE"

    hired = db.today - timedelta(days=200)
    assert "The date is outside the employment" in step_refused(
        db, person, "CONTRACT", effective_date=str(hired - timedelta(days=1)), contract_type="UDC"
    )
    assert "Enter the date the contract starts" in step_refused(
        db, person, "CONTRACT", contract_type="UDC"
    )
    step(
        db,
        person,
        "CONTRACT",
        db.manager,
        effective_date=str(hired),
        contract_type="FDC",
        ends_on=str(hired + timedelta(days=364)),
    )
    renewal = hired + timedelta(days=365)
    step(
        db,
        person,
        "CONTRACT",
        db.manager,
        effective_date=str(renewal),
        contract_type="UDC",
        reason="Renewed with no end date",
    )
    found = read(db, person, db.manager)
    assert found["missing"] == []
    assert [(item["contract_type"], item["reason"]) for item in found["contracts"]] == [
        ("UDC", "Renewed with no end date"),
        ("FDC", "New contract"),
    ]
    assert found["contract"]["starts_on"] == str(renewal)


def test_set_end_date_needs_why_they_left(hr_database: HrDatabase) -> None:
    db = hr_database
    person = add_employee(db, db.manager, job_title_id=job_id(db, "CLEANER"), usual_day_off=7)
    last = str(db.today - timedelta(days=1))
    assert "Choose why they left" in step_refused(db, person, "LEAVE", effective_date=last)
    assert "Choose why they left" in step_refused(
        db, person, "LEAVE", effective_date=last, leave_type="FIRED"
    )
    # The note is optional now: the reason is the leaving type.
    step(db, person, "LEAVE", db.manager, effective_date=last, leave_type="CONTRACT_ENDED")
    found = read(db, person, db.manager)
    left = next(item for item in found["history"] if item["event_type"] == "LEFT")
    assert (left["leave_type"], left["reason"]) == ("CONTRACT_ENDED", "Contract ended")
    hired = next(item for item in found["history"] if item["event_type"] == "HIRED")
    assert hired["leave_type"] is None
    with psycopg.connect(db.owner_url) as connection, pytest.raises(psycopg.Error) as caught:
        connection.execute(
            "INSERT INTO app.employment_events (employee_id, event_type, effective_date, "
            "job_title_id, shift_code, reason, created_by, leave_type) "
            "VALUES (%s, 'JOB_CHANGE', %s, %s, 'OFFICE', 'x', %s, 'RESIGNED')",
            (person, db.today, job_id(db, "CLEANER"), db.owner),
        )
    assert caught.value.sqlstate == "23514"


def test_nobody_under_18_works_the_night_shift(hr_database: HrDatabase) -> None:
    db = hr_database
    caretaker = job_id(db, "CARETAKER")
    seventeen = IDENTITY | {"date_of_birth": str(years_before(db.today, 17))}
    # Add employee: a 17-year-old caretaker may not start on the night shift.
    message = add_refused(
        db, job_title_id=caretaker, shift_code="NIGHT", usual_day_off=None, identity=seventeen
    )
    assert "Someone under 18 does not work the night shift" in message

    # Turns 18 in three days: nights from that day only.
    birthday = db.today + timedelta(days=3)
    young = add_employee(
        db,
        db.manager,
        job_title_id=caretaker,
        shift_code="MORNING",
        start_date=str(db.today - timedelta(days=10)),
        identity=IDENTITY | {"date_of_birth": str(years_before(birthday, 18))},
    )
    assert "under 18" in step_refused(
        db,
        young,
        "JOB",
        effective_date=str(db.today),
        job_title_id=caretaker,
        shift_code="NIGHT",
        reason="Nights",
    )
    with pytest.raises(psycopg.Error) as caught:
        plan(db, young, birthday - timedelta(days=1), "NIGHT")
    assert caught.value.sqlstate == "22023"
    assert "under 18" in str(caught.value)
    plan(db, young, birthday - timedelta(days=1), "MORNING")
    plan(db, young, birthday, "NIGHT")
    step(
        db,
        young,
        "JOB",
        db.manager,
        effective_date=str(birthday),
        job_title_id=caretaker,
        shift_code="NIGHT",
        reason="Nights from the birthday",
    )
    assert read(db, young)["history"][0]["shift_code"] == "NIGHT"

    # No date of birth on file: not blocked.
    unknown = old_employee(db)
    plan(db, unknown, db.today + timedelta(days=1), "NIGHT")
    step(
        db,
        unknown,
        "JOB",
        db.manager,
        effective_date=str(db.today),
        job_title_id=caretaker,
        shift_code="NIGHT",
        reason="Nights",
    )


def test_new_tables_are_append_only_and_hidden_from_runtime(hr_database: HrDatabase) -> None:
    db = hr_database
    person = add_employee(db, db.manager, job_title_id=job_id(db, "CLEANER"), usual_day_off=7)
    for table in ("employee_emergency_contacts", "employee_contracts"):
        assert count(db, table, person) == 1
        for statement in (
            f"UPDATE app.{table} SET created_at = created_at WHERE employee_id = %s",
            f"DELETE FROM app.{table} WHERE employee_id = %s",
        ):
            with (
                psycopg.connect(db.owner_url) as connection,
                pytest.raises(psycopg.Error) as caught,
            ):
                connection.execute(statement, (person,))
            assert caught.value.sqlstate == "55000", statement
        with psycopg.connect(db.runtime_url) as connection, pytest.raises(psycopg.Error) as caught:
            connection.execute(f"SELECT * FROM app.{table}")
        assert caught.value.sqlstate == "42501"
    with psycopg.connect(db.owner_url) as connection:
        assert connection.execute(
            "SELECT tgname FROM pg_trigger WHERE tgname LIKE '%night_age' ORDER BY tgname"
        ).fetchall() == [("employment_events_night_age",), ("shift_plan_entries_night_age",)]
        assert connection.execute(
            "SELECT bool_and(tgdeferrable AND tginitdeferred) FROM pg_trigger "
            "WHERE tgname LIKE '%night_age'"
        ).fetchone() == (True,)


def test_the_migration_lists_earlier_night_shifts_under_18(hr_database: HrDatabase) -> None:
    """Tech plan risk 4: night shifts saved before the check are listed in the migration log."""
    db = hr_database
    scripts = ScriptDirectory.from_config(Config("alembic.ini"))
    migration = scripts.get_revision(REVISION)
    assert migration is not None
    young = add_employee(
        db,
        db.manager,
        job_title_id=job_id(db, "CARETAKER"),
        shift_code="MORNING",
        identity=IDENTITY | {"date_of_birth": str(years_before(db.today, 17))},
    )
    code = read(db, young)["employee_code"]
    connection = psycopg.connect(db.owner_url)
    try:
        # The check runs at commit, so inside this transaction the row is there to be listed.
        connection.execute(
            "INSERT INTO app.shift_plan_entries (employee_id, work_date, shift_code, is_day_off, "
            "created_by) VALUES (%s, %s, 'NIGHT', false, %s)",
            (young, db.today, db.owner),
        )
        assert (code, db.today) in connection.execute(migration.module.OLD_YOUNG_NIGHTS).fetchall()
    finally:
        connection.rollback()
        connection.close()
