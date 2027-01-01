"""The HR overview answer (migration 20271006_493, DL-355, DL-358, owner 04/12/2026).

One read-only answer for the first page of Human resources: what needs this person, who is at
work today, pay, and the next 30 days. Each card and each line goes only to the people whose
right it needs; a Manager never gets pay, an Accountant never gets birthdays, and a birthday
never shows the year of birth.
"""

from __future__ import annotations

import json
import uuid
from collections.abc import Iterator
from datetime import date, datetime, time, timedelta
from typing import Any
from zoneinfo import ZoneInfo

import psycopg
import pytest
from alembic.config import Config
from alembic.script import ScriptDirectory

from test_hr_employees_migration import (
    IDENTITY,
    HrDatabase,
    add_employee,
    make_hr_database,
    read,
    refused,
    run,
    step,
)
from test_move_in_migration import migrated_database_url as migrated_database_url
from test_role_bundle_migration import add_account
from test_settings_access_migration import add_sign_in_code

REVISION = "20271006_493"
OVERVIEW = "SELECT app.hr_overview(%s, %s)"
ADD_LOAN = "SELECT app.hr_add_loan(%s, %s::jsonb, %s, NULL)"
DECIDE = "SELECT app.hr_decide_loan(%s, %s, %s::jsonb, %s, NULL)"
MAKE = "SELECT app.hr_make_payroll(%s, %s, %s, NULL)"
PAYROLL_STEP = "SELECT app.hr_payroll_step(%s, %s, %s, %s::jsonb, %s, NULL)"
ENTRY = "SELECT app.hr_attendance_entry(%s, %s::jsonb, %s, NULL)"
PLAN = "SELECT app.hr_plan_day(%s, %s::jsonb, %s, NULL)"
ASK_OT = "SELECT app.hr_request_overtime(%s, %s::jsonb, %s, NULL)"
STAFF_REQUEST = "SELECT app.hr_record_staff_request(%s, %s, %s, %s, NULL, %s)"


@pytest.fixture(scope="module")
def hr_database(migrated_database_url: str) -> Iterator[HrDatabase]:
    assert migrated_database_url
    for db in make_hr_database("prm_hr_overview"):
        with psycopg.connect(db.owner_url) as setup:
            month = (db.today.replace(day=1) - timedelta(days=1)).replace(day=1)
            for year in sorted({month.year, db.today.year}):
                setup.execute(
                    "SELECT app.gl_start_ledger(%s, %s::smallint, %s)",
                    (db.property_id, year, db.owner),
                )
            setup.commit()
        yield db


@pytest.fixture(scope="module")
def clerk(hr_database: HrDatabase) -> uuid.UUID:
    """An Accountant as the app seeds one: the salary right, but not See employees."""
    db = hr_database
    role = uuid.uuid4()
    with psycopg.connect(db.owner_url) as setup:
        person = add_account(setup, "staff")
        setup.execute(
            "INSERT INTO app.role_bundles (role_bundle_id, property_id, name, name_kh, "
            "version, settings_access, provenance) "
            "VALUES (%s, %s, 'Payroll clerk', 'បុគ្គលិកប្រាក់ខែ', 1, false, 'test')",
            (role, db.property_id),
        )
        setup.execute(
            "INSERT INTO app.role_bundle_capabilities (role_bundle_id, version, capability_id)"
            " SELECT %s, 1, capability_id FROM app.permission_capabilities "
            "WHERE permission_code IN ('BASIC', 'HR_SALARIES')",
            (role,),
        )
        setup.execute(
            "INSERT INTO app.user_role_assignments (assignment_id, actor_id, "
            "role_bundle_id, property_id, provenance) VALUES (%s, %s, %s, %s, 'test')",
            (uuid.uuid4(), person, role, db.property_id),
        )
        # DL-447: a Staff account sees salaries only with its sign-in code set up.
        add_sign_in_code(setup, person)
    return uuid.UUID(str(person))


def overview(db: HrDatabase, actor: uuid.UUID) -> dict[str, Any]:
    found = run(db.runtime_url, OVERVIEW, db.property_id, actor)
    assert isinstance(found, dict)
    return found


def do(db: HrDatabase, sql: str, *params: Any) -> Any:
    return run(db.runtime_url, sql, *params)


def needs(found: dict[str, Any], kind: str) -> list[dict[str, Any]]:
    return [line for line in found["needs"] if line["kind"] == kind]


def years_before(day: date, years: int) -> date:
    try:
        return day.replace(year=day.year - years)
    except ValueError:  # 29 February
        return day.replace(year=day.year - years, day=28)


def test_the_migration_follows_496_and_is_forward_only() -> None:
    scripts = ScriptDirectory.from_config(Config("alembic.ini"))
    assert scripts.get_heads() == ["20271018_504"]  # the HR overview fix (DL-362) follows 498
    migration = scripts.get_revision(REVISION)
    assert migration is not None and migration.down_revision == "20271011_496"
    with pytest.raises(RuntimeError, match="forward-only"):
        migration.module.downgrade()


def test_the_make_payroll_fix_follows_498_and_is_forward_only() -> None:
    fix = ScriptDirectory.from_config(Config("alembic.ini")).get_revision("20271012_494")
    assert fix is not None and fix.down_revision == "20271011_498"
    with pytest.raises(RuntimeError, match="forward-only"):
        fix.module.downgrade()


def test_the_absent_today_migration_follows_499_and_is_forward_only() -> None:
    absent = ScriptDirectory.from_config(Config("alembic.ini")).get_revision("20271014_500")
    assert absent is not None and absent.down_revision == "20271013_499"
    with pytest.raises(RuntimeError, match="forward-only"):
        absent.module.downgrade()


def test_each_person_gets_only_the_cards_of_their_rights(
    hr_database: HrDatabase, clerk: uuid.UUID
) -> None:
    db = hr_database
    refused(db.runtime_url, "42501", OVERVIEW, db.property_id, db.staff)
    owner = overview(db, db.owner)
    assert owner["today"] == str(db.today)
    assert {"needs", "today_sheet", "pay", "coming_up"} <= owner.keys()
    assert owner["can_add_employee"] is True
    # Manager: employees and attendance, never pay.
    manager = overview(db, db.manager)
    assert {"needs", "today_sheet", "coming_up"} <= manager.keys()
    assert "pay" not in manager
    assert manager["can_add_employee"] is True
    # An Accountant with only the salary right: pay, never birthdays or who is at work.
    accountant = overview(db, clerk)
    assert "pay" in accountant
    assert "coming_up" not in accountant and "today_sheet" not in accountant
    assert accountant["can_add_employee"] is False
    # The pay day is day 5 (the PAY_DAY rule); it pays the month before it.
    pay_day = date.fromisoformat(owner["pay"]["pay_day"])
    assert pay_day.day == 5 and pay_day >= db.today
    assert pay_day - db.today < timedelta(days=32)
    assert date.fromisoformat(owner["pay"]["salary_month"]) == (
        pay_day.replace(day=1) - timedelta(days=1)
    ).replace(day=1)


def test_coming_up_lists_the_next_30_days(hr_database: HrDatabase) -> None:
    db = hr_database
    # Starts in 10 days.
    far = IDENTITY | {"date_of_birth": str(years_before(db.today + timedelta(days=100), 30))}
    new = add_employee(
        db,
        name_en="Sample Start",
        name_km="គំរូ ចាប់ផ្ដើម",
        start_date=str(db.today + timedelta(days=10)),
        identity=far,
    )
    # Hired 2 years ago less 5 days: the work anniversary is in 5 days.
    hired = years_before(db.today + timedelta(days=5), 2)
    # Born 30 years ago, the birthday in 3 days; a fixed-term contract that ends in 20 days and
    # probation that ends in 15 days do not fit someone hired 2 years ago, so they go on a
    # second person hired 20 days ago.
    born = years_before(db.today + timedelta(days=3), 30)
    old = add_employee(
        db,
        name_en="Sample Year",
        name_km="គំរូ ឆ្នាំ",
        start_date=str(hired),
        identity=IDENTITY | {"date_of_birth": str(born)},
    )
    recent_start = db.today - timedelta(days=20)
    recent = add_employee(
        db,
        name_en="Sample Contract",
        name_km="គំរូ កិច្ចសន្យា",
        start_date=str(recent_start),
        identity=far,
        contract={
            "contract_type": "FDC",
            "ends_on": str(db.today + timedelta(days=20)),
            "probation_ends_on": str(db.today + timedelta(days=15)),
        },
        id_document={
            "original_name": "id-card.jpg",
            "media_type": "image/jpeg",
            "byte_size": 1234,
            "sha256": "a" * 64,
            "storage_key": f"hr/documents/new/{uuid.uuid4()}.jpg",
            "expires_on": str(db.today + timedelta(days=7)),
        },
    )
    # Leaves in 12 days; a birthday 40 days away is too far.
    leaving = add_employee(
        db,
        name_en="Sample Leave",
        name_km="គំរូ ឈប់",
        identity=IDENTITY | {"date_of_birth": str(years_before(db.today + timedelta(days=40), 25))},
    )
    step(
        db,
        leaving,
        "LEAVE",
        effective_date=str(db.today + timedelta(days=12)),
        leave_type="RESIGNED",
    )

    def items(actor: uuid.UUID) -> list[tuple[str, str, str]]:
        return [
            (item["day"], item["kind"], item["employee_id"])
            for item in overview(db, actor)["coming_up"]
            if item["employee_id"] in {str(new), str(old), str(recent), str(leaving)}
        ]

    def day(days: int) -> str:
        return str(db.today + timedelta(days=days))

    expected = [
        (day(3), "BIRTHDAY", str(old)),
        (day(5), "ANNIVERSARY", str(old)),
        (day(7), "FILE_EXPIRES", str(recent)),
        (day(10), "START", str(new)),
        (day(12), "LAST_DAY", str(leaving)),
        (day(15), "PROBATION_ENDS", str(recent)),
        (day(20), "CONTRACT_ENDS", str(recent)),
    ]
    assert sorted(items(db.owner)) == sorted(expected)
    # DL-358: the Manager sees the birthday (day and month only) but not the ID card's end date,
    # which belongs to the ID details (salary right), as on the employee page.
    assert sorted(items(db.manager)) == sorted(
        item for item in expected if item[1] != "FILE_EXPIRES"
    )
    found = {item["kind"]: item for item in overview(db, db.owner)["coming_up"]}
    assert found["ANNIVERSARY"]["years"] == 2
    assert found["START"]["job_en"] == "Property Caretaker"
    assert found["FILE_EXPIRES"]["document_kind"] == "ID_CARD"
    birthday = next(
        item
        for item in overview(db, db.manager)["coming_up"]
        if item["kind"] == "BIRTHDAY" and item["employee_id"] == str(old)
    )
    assert set(birthday) == {"day", "kind", "employee_id", "employee_code", "name_en", "name_km"}
    assert str(born.year) not in json.dumps(birthday)
    assert read(db, recent)["contract"]["contract_type"] == "FDC"


def zone(db: HrDatabase) -> ZoneInfo:
    name = run(
        db.owner_url, "SELECT timezone_name FROM app.properties WHERE id = %s", db.property_id
    )
    return ZoneInfo(str(name))


def test_today_shows_who_is_at_work_and_the_open_check_outs(hr_database: HrDatabase) -> None:
    db = hr_database
    names = ("In", "Late", "Sick", "Off", "Waiting")
    people = {
        name: add_employee(db, name_en=f"Today {name}", name_km=f"ថ្ងៃនេះ {name}") for name in names
    }

    def entry(name: str, **body: Any) -> None:
        do(
            db,
            ENTRY,
            db.property_id,
            json.dumps(
                {"employee_id": str(people[name]), "work_date": str(db.today), "reason": "Test"}
                | body
            ),
            db.manager,
        )

    # The morning shift starts at 06:30; more than 10 minutes after it is late.
    entry("In", status="WORKED", check_in="06:30", check_out="15:30")
    entry("Late", status="WORKED", check_in="07:00", check_out="15:30")
    entry("Sick", status="LEAVE_SICK")
    do(
        db,
        PLAN,
        db.property_id,
        json.dumps(
            {"employee_id": str(people["Off"]), "work_date": str(db.today), "reason": "Swap"}
        ),
        db.manager,
    )
    sheet = {row["employee_id"]: row for row in overview(db, db.manager)["today_sheet"]}
    started = datetime.now(zone(db)) >= datetime.combine(db.today, time(6, 30), tzinfo=zone(db))
    assert {name: sheet[str(people[name])]["state"] for name in names} == {
        "In": "IN",
        "Late": "LATE",
        "Sick": "LEAVE",
        "Off": "DAY_OFF",
        "Waiting": "NOT_IN" if started else "LATER",
    }
    assert sheet[str(people["Late"])]["late_minutes"] == 30
    assert sheet[str(people["Waiting"])]["starts_at"] == "06:30"

    # Yesterday's check-in with no check-out is a line for whoever fixes the sheet.
    yesterday = db.today - timedelta(days=1)
    do(
        db,
        ENTRY,
        db.property_id,
        json.dumps(
            {
                "employee_id": str(people["Waiting"]),
                "work_date": str(yesterday),
                "status": "WORKED",
                "check_in": "06:30",
                "reason": "Test",
            }
        ),
        db.manager,
    )
    line = needs(overview(db, db.manager), "NO_CHECK_OUT")
    assert [item["count"] for item in line] == [1]
    assert line[0]["first"] == {
        "day": str(yesterday),
        "name_en": "Today Waiting",
        "name_km": "ថ្ងៃនេះ Waiting",
    }
    assert needs(overview(db, db.accountant), "NO_CHECK_OUT") == []

    # A phone scan that needs a check is a line too.
    place = run(db.owner_url, "SELECT id FROM app.attendance_places ORDER BY code LIMIT 1")
    with psycopg.connect(db.owner_url) as connection:
        connection.execute(
            "INSERT INTO app.attendance_scans (employee_id, work_date, direction, method, "
            "place_id, scanned_at, distance_m, needs_check, telegram_user_id, created_by) "
            "VALUES (%s, %s, 'IN', 'PHONE', %s, %s, 900, true, 5550202, %s)",
            (
                people["In"],
                yesterday,
                place,
                datetime.combine(yesterday, time(6, 25), tzinfo=zone(db)),
                db.owner,
            ),
        )
    line = needs(overview(db, db.manager), "SCAN_CHECK")
    assert [item["count"] for item in line] == [1]
    assert line[0]["first"]["name_en"] == "Today In"


def test_needs_you_asks_to_make_the_payroll_of_the_month_that_ended(
    hr_database: HrDatabase,
) -> None:
    """DL-362 (owner test 05/12/2026): from the first day of the next month, whoever makes
    payrolls is asked to make the month that just ended, with its pay day, until it is made."""
    db = hr_database
    # Started 60 days ago, so this person worked in the month that just ended.
    add_employee(db, name_en="Sample Payroll", name_km="គំរូ ប្រាក់ខែ")
    first_day = db.today.replace(day=1)
    month = (first_day - timedelta(days=1)).replace(day=1)
    pay_date = first_day - timedelta(days=1) + timedelta(days=5)  # the PAY_DAY rule, day 5
    for actor in (db.owner, db.accountant):
        assert needs(overview(db, actor), "PAYROLL_MAKE") == [
            {
                "kind": "PAYROLL_MAKE",
                "count": 1,
                "salary_month": str(month),
                "pay_date": str(pay_date),
            }
        ]
    # The Manager does not make payrolls.
    assert needs(overview(db, db.manager), "PAYROLL_MAKE") == []


def test_needs_you_goes_to_whoever_takes_the_next_step(hr_database: HrDatabase) -> None:
    db = hr_database
    # New staff from Telegram: Owner and Manager.
    do(db, STAFF_REQUEST, db.property_id, 5550101, "Sample", "012345678", db.bot)
    for actor in (db.owner, db.manager):
        line = needs(overview(db, actor), "STAFF_REQUEST")
        assert [item["count"] for item in line] == [1]
        assert line[0]["given_name"] == "Sample"
    assert needs(overview(db, db.accountant), "STAFF_REQUEST") == []

    # A salary loan: the Owner approves it, then the Accountant pays it out.
    person = add_employee(
        db,
        name_en="Sample Loan",
        name_km="គំរូ កម្ចី",
        pay={"monthly_salary_usd_cents": 20000, "payment_method": "CASH_USD"},
    )
    loan = do(
        db,
        ADD_LOAN,
        db.property_id,
        json.dumps(
            {
                "employee_id": str(person),
                "amount_usd_cents": 8000,
                "payout_method": "CASH_USD",
                "reason": "Family need",
            }
        ),
        db.accountant,
    )
    owner = needs(overview(db, db.owner), "LOAN_APPROVE")
    assert [(item["count"], item["amount_usd_cents"]) for item in owner] == [(1, 8000)]
    assert owner[0]["people"] == [
        {"name_en": "Sample Loan", "name_km": "គំរូ កម្ចី", "amount_usd_cents": 8000}
    ]
    assert needs(overview(db, db.accountant), "LOAN_APPROVE") == []
    assert needs(overview(db, db.manager), "LOAN_APPROVE") == []
    with psycopg.connect(db.runtime_url) as connection:
        connection.execute(
            DECIDE, (db.property_id, loan, json.dumps({"decision": "APPROVED"}), db.owner)
        )
    assert needs(overview(db, db.owner), "LOAN_APPROVE") == []
    assert [item["count"] for item in needs(overview(db, db.accountant), "LOAN_PAY_OUT")] == [1]
    assert needs(overview(db, db.manager), "LOAN_PAY_OUT") == []

    # Overtime: the Manager and the Owner approve it.
    worker = add_employee(db, name_en="Sample Night", name_km="គំរូ យប់")
    ahead = db.today + timedelta(days=2)
    do(
        db,
        ASK_OT,
        db.property_id,
        json.dumps(
            {
                "employee_id": str(worker),
                "work_date": str(ahead),
                "starts_at": "18:00",
                "ends_at": "21:00",
                "reason": "Big check-out day",
            }
        ),
        db.manager,
    )
    line = needs(overview(db, db.manager), "OVERTIME")
    assert [item["count"] for item in line] == [1]
    assert line[0]["first"]["name_en"] == "Sample Night"
    assert line[0]["first"]["work_date"] == str(ahead)
    assert needs(overview(db, db.accountant), "OVERTIME") == []

    # A payroll moves from the Accountant (send) to the Owner (approve).
    month = (db.today.replace(day=1) - timedelta(days=1)).replace(day=1)
    payroll = do(db, MAKE, db.property_id, month, db.accountant)
    # DL-362: once it is made, nobody is asked to make it.
    assert needs(overview(db, db.accountant), "PAYROLL_MAKE") == []
    sent = needs(overview(db, db.accountant), "PAYROLL")
    assert [(item["run_id"], item["step"]) for item in sent] == [(str(payroll), "SEND")]
    assert needs(overview(db, db.manager), "PAYROLL") == []
    with psycopg.connect(db.runtime_url) as connection:
        connection.execute(PAYROLL_STEP, (db.property_id, payroll, "SEND", "{}", db.accountant))
    assert needs(overview(db, db.accountant), "PAYROLL") == []
    waiting = needs(overview(db, db.owner), "PAYROLL")
    assert [(item["step"], item["state"]) for item in waiting] == [("APPROVE", "SENT_FOR_APPROVAL")]
    assert waiting[0]["salary_month"] == str(month)
    # The Pay card shows the payroll of the month the next pay day pays.
    pay = overview(db, db.accountant)["pay"]
    if pay["salary_month"] == str(month):
        assert pay["payroll"]["run_id"] == str(payroll)
        assert pay["payroll"]["state"] == "SENT_FOR_APPROVAL"
    assert pay["open_loans"] == 0


def test_absent_today_counts_a_started_shift_with_no_clock_in(hr_database: HrDatabase) -> None:
    """DL-388 answer b, at a fixed time one minute before the morning shift (06:30) and at it."""
    db = hr_database
    shifts = {"Afternoon": "AFTERNOON"}
    names = ("Waiting", "Afternoon", "Marked", "In", "Late", "Sick", "Off")
    people = {
        name: add_employee(
            db,
            name_en=f"Absent {name}",
            name_km=f"អវត្តមាន {name}",
            shift_code=shifts.get(name, "MORNING"),
        )
        for name in names
    }
    entries: dict[str, dict[str, str]] = {
        "Marked": {"status": "ABSENT"},
        "In": {"status": "WORKED", "check_in": "06:30", "check_out": "15:30"},
        "Late": {"status": "WORKED", "check_in": "07:00", "check_out": "15:30"},
        "Sick": {"status": "LEAVE_SICK"},
    }
    for name, entry in entries.items():
        body = {"employee_id": str(people[name]), "work_date": str(db.today), "reason": "Test"}
        do(db, ENTRY, db.property_id, json.dumps(body | entry), db.manager)
    day_off = {"employee_id": str(people["Off"]), "work_date": str(db.today), "reason": "Swap"}
    do(db, PLAN, db.property_id, json.dumps(day_off), db.manager)

    def standing(name: str, clock: time) -> tuple[str, bool]:
        now = datetime.combine(db.today, clock, tzinfo=zone(db))
        found = run(
            db.owner_url,
            "SELECT app.hr_day_standing(app.hr_day_json(%s, %s, %s), %s, %s)",
            people[name],
            db.today,
            now,
            db.today,
            now,
        )
        return found["state"], found["absent"]

    same = {
        "Afternoon": ("LATER", False),
        "Marked": ("ABSENT", True),
        "In": ("IN", False),
        "Late": ("LATE", False),
        "Sick": ("LEAVE", False),
        "Off": ("DAY_OFF", False),
    }
    before = {name: standing(name, time(6, 29)) for name in names}
    assert before == {"Waiting": ("LATER", False)} | same
    started = {name: standing(name, time(6, 30)) for name in names}
    assert started == {"Waiting": ("NOT_IN", True)} | same

    # No planned shift and no clock-in: not counted, whatever the time.
    rule = "SELECT app.hr_day_standing(%s::jsonb, %s, %s)"
    nobody_planned = json.dumps({"status": None, "day_off": None, "shift_code": None})
    late_evening = datetime.combine(db.today, time(23, 59), tzinfo=zone(db))
    assert run(db.owner_url, rule, nobody_planned, db.today, late_evening) == {
        "state": "LATER",
        "absent": False,
    }
    # The rule is a helper of the two reads: the app's own login may not call it.
    refused(db.runtime_url, "42501", rule, nobody_planned, db.today, late_evening)


def test_the_overview_and_the_daily_sheet_send_one_absent_number(
    hr_database: HrDatabase, clerk: uuid.UUID
) -> None:
    """DL-388 answer b: one number, worked out once; both reads are asked at the same moment."""
    db = hr_database
    marked = add_employee(db, name_en="Sample Marked", name_km="គំរូ អវត្តមាន")
    entry = {
        "employee_id": str(marked),
        "work_date": str(db.today),
        "status": "ABSENT",
        "reason": "Did not come",
    }
    do(db, ENTRY, db.property_id, json.dumps(entry), db.manager)
    both = do(
        db,
        "SELECT jsonb_build_object('sheet', app.hr_attendance_day(%s, %s, %s), "
        "'overview', app.hr_overview(%s, %s))",
        db.property_id,
        db.today,
        db.manager,
        db.property_id,
        db.manager,
    )
    sheet, found = both["sheet"], both["overview"]

    def standings(lines: list[dict[str, Any]]) -> dict[str, tuple[str, bool]]:
        return {line["employee_id"]: (line["state"], line["absent"]) for line in lines}

    on_sheet = standings(sheet["people"])
    assert on_sheet == standings(found["today_sheet"])
    assert on_sheet[str(marked)] == ("ABSENT", True)
    absent = [state for state, counted in on_sheet.values() if counted]
    assert set(absent) <= {"NOT_IN", "ABSENT"}
    assert sheet["absent_today"] == found["absent_today"] == len(absent) >= 1

    # Only today has the number, and only for people who may see attendance.
    yesterday = do(
        db,
        "SELECT app.hr_attendance_day(%s, %s, %s)",
        db.property_id,
        db.today - timedelta(days=1),
        db.manager,
    )
    assert "absent_today" in yesterday and yesterday["absent_today"] is None
    assert "absent_today" not in overview(db, clerk)

    # The daily sheet still sends the break times of the shifts (migration 304).
    times = ("starts_at", "break_starts_at", "break_ends_at", "ends_at")
    shifts = {shift["code"]: tuple(shift[key] for key in times) for shift in sheet["shifts"]}
    assert shifts["OFFICE"] == ("07:00", "11:00", "13:00", "17:00")
    assert shifts["MORNING"][1:3] == (None, None)
