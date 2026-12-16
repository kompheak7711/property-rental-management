"""One "Absent today", worked out once on the server (DL-388 answer b, owner 08/12/2026).

A person is absent today when they are planned to work today, their planned shift has already
started, they have no clock-in, and they are not on leave and not on a day off. A person marked
ABSENT by hand counts. A person with no planned shift is not counted.

``app.hr_day_standing`` holds that rule, with the state rules that were inside
``app.hr_overview`` (migration 493), unchanged: IN, LATE, NOT_IN, LATER, LEAVE, ABSENT or
DAY_OFF. Both reads use it:

- ``app.hr_attendance_day`` adds ``state`` and ``absent`` to each person, and ``absent_today``:
  the number on the sheet of today, null on the sheet of another day.
- ``app.hr_overview`` takes ``state`` and ``absent`` of each person from it, and adds
  ``absent_today`` beside ``today_sheet``.

The two reads are changed as they are in the database now, so the later changes to them stay
(the break times of migration 304, the make-the-payroll line of migration 494). Read only: no
table, record, right or money rule changes. Additive, forward-only.
"""

from collections.abc import Sequence

from alembic import op
from sqlalchemy import text

revision: str = "20271014_500"
down_revision: str | Sequence[str] | None = "20271013_499"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

STANDING = """
    -- Where a person stands on a day, from their line of the daily sheet (app.hr_day_json).
    CREATE FUNCTION app.hr_day_standing(p_line jsonb, p_day date, p_now timestamptz)
    RETURNS jsonb LANGUAGE sql STABLE SET search_path = pg_catalog AS $$
        SELECT jsonb_build_object('state', standing.state,
            'absent', standing.state IN ('NOT_IN', 'ABSENT'))
        FROM (SELECT CASE
                WHEN p_line ->> 'status' = 'DAY_OFF' OR (p_line ->> 'status' IS NULL
                    AND coalesce((p_line ->> 'day_off')::boolean, false))
                    THEN 'DAY_OFF'
                WHEN p_line ->> 'status' LIKE 'LEAVE%' THEN 'LEAVE'
                WHEN p_line ->> 'status' = 'ABSENT' THEN 'ABSENT'
                WHEN p_line ->> 'status' = 'WORKED'
                    AND p_line ->> 'late_minutes' IS NOT NULL THEN 'LATE'
                WHEN p_line ->> 'status' = 'WORKED' THEN 'IN'
                WHEN times.starts_at <= p_now THEN 'NOT_IN'
                ELSE 'LATER' END AS state
            FROM (SELECT 1) AS one
            LEFT JOIN LATERAL app.hr_shift_times(p_line ->> 'shift_code', p_day) AS times
                ON true) AS standing
    $$;
    REVOKE ALL ON FUNCTION app.hr_day_standing(jsonb, date, timestamptz) FROM PUBLIC;
"""

DAY = "app.hr_attendance_day(uuid,date,uuid)"
DAY_PATCHES = (
    (
        """        v_day date := coalesce(p_day, v_today);
    BEGIN
""",
        """        v_day date := coalesce(p_day, v_today);
        v_people jsonb;
    BEGIN
        -- DL-388: each person's line, with where they stand and whether they are absent.
        SELECT coalesce(jsonb_agg(person || app.hr_day_standing(person, v_day,
                statement_timestamp()) ORDER BY employee.employee_code), '[]'::jsonb)
        INTO v_people
        FROM app.employees AS employee
        CROSS JOIN LATERAL app.hr_day_json(employee.id, v_day, statement_timestamp()) AS person
        WHERE employee.property_id = p_property AND app.hr_works_on(employee.id, v_day);
""",
    ),
    (
        """            'people', coalesce((SELECT jsonb_agg(app.hr_day_json(employee.id, v_day,
                    statement_timestamp()) ORDER BY employee.employee_code)
                FROM app.employees AS employee
                WHERE employee.property_id = p_property AND app.hr_works_on(employee.id, v_day)),
                '[]'::jsonb));
""",
        """            'people', v_people,
            'absent_today', CASE WHEN v_day = v_today THEN (SELECT count(*)
                FROM jsonb_array_elements(v_people) AS line (value)
                WHERE (line.value ->> 'absent')::boolean) END);
""",
    ),
)

OVERVIEW = "app.hr_overview(uuid,uuid)"
OVERVIEW_PATCHES = (
    (
        """                            'late_minutes', (person ->> 'late_minutes')::integer,
                            'state', CASE
                                WHEN person ->> 'status' = 'DAY_OFF' OR (person ->> 'status' IS NULL
                                    AND coalesce((person ->> 'day_off')::boolean, false))
                                    THEN 'DAY_OFF'
                                WHEN person ->> 'status' LIKE 'LEAVE%' THEN 'LEAVE'
                                WHEN person ->> 'status' = 'ABSENT' THEN 'ABSENT'
                                WHEN person ->> 'status' = 'WORKED'
                                    AND person ->> 'late_minutes' IS NOT NULL THEN 'LATE'
                                WHEN person ->> 'status' = 'WORKED' THEN 'IN'
                                WHEN times.starts_at <= v_now THEN 'NOT_IN'
                                ELSE 'LATER' END)
""",
        """                            'late_minutes', (person ->> 'late_minutes')::integer)
                            || app.hr_day_standing(person, v_today, v_now)
""",
    ),
    (
        """LEFT JOIN app.work_shifts AS shift ON shift.code = person ->> 'shift_code'
                    LEFT JOIN LATERAL app.hr_shift_times(person ->> 'shift_code', v_today) AS times
                        ON true));
""",
        """LEFT JOIN app.work_shifts AS shift ON shift.code = person ->> 'shift_code'));
                -- DL-388: the same number as on the daily sheet of Attendance.
                v_answer := v_answer || jsonb_build_object('absent_today', (SELECT count(*)
                    FROM jsonb_array_elements(v_answer -> 'today_sheet') AS line (value)
                    WHERE (line.value ->> 'absent')::boolean));
""",
    ),
)


def _patch(signature: str, replacements: tuple[tuple[str, str], ...]) -> None:
    definition = str(
        op.get_bind()
        .execute(
            text("SELECT pg_catalog.pg_get_functiondef(CAST(:signature AS regprocedure))"),
            {"signature": signature},
        )
        .scalar_one()
    )
    for before, after in replacements:
        if definition.count(before) != 1:
            raise RuntimeError(f"Absent today contract changed: {signature}")
        definition = definition.replace(before, after)
    # CREATE OR REPLACE keeps the function identity, owner, settings and privileges.
    op.execute(definition)


def upgrade() -> None:
    op.execute(STANDING)
    _patch(DAY, DAY_PATCHES)
    _patch(OVERVIEW, OVERVIEW_PATCHES)


def downgrade() -> None:
    raise RuntimeError("Absent today migration is forward-only")
