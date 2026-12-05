"""HR design fix (DL-362, owner test 05/12/2026): Needs you asks to make the month's payroll.

The owner tested the HR overview on pay day (05/12/2026). The Pay card said the November
payroll was not made yet, but Needs you did not ask anyone to make it. A payroll is made after
its month ends (``app.hr_make_payroll``), and the Payroll page offers to make the month that
just ended. So from the first day of the next month, ``app.hr_overview`` now adds one Needs
you line, kind ``PAYROLL_MAKE``, for the month that just ended when:

- the person may make payrolls (``hr.payroll.prepare``);
- that month has no regular payroll yet; and
- someone worked in that month (hired on or before its last day, not left before its first).

The line carries the month and its pay day (the month's last day plus the PAY_DAY rule, as
``app.hr_make_payroll`` sets it). It comes before the other payroll lines. Read only: no
table, right or money rule changes. Technical choices by Claude under the owner's 2026-10-23
22:30 rule. Additive, forward-only.
"""

from collections.abc import Sequence

from alembic import op
from sqlalchemy import text

revision: str = "20271012_494"
down_revision: str | Sequence[str] | None = "20271011_498"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

OVERVIEW = "app.hr_overview(uuid,uuid)"
BEFORE = "            -- Each payroll whose next step is this person's: send, approve or pay.\n"
AFTER = (
    "            -- DL-362: the month that just ended has no payroll yet and someone worked in\n"
    "            -- it; whoever makes payrolls is asked to make it, as the Payroll page offers.\n"
    "            IF app.hr_can(p_actor, p_property, 'hr.payroll.prepare') THEN\n"
    "                v_month := (date_trunc('month', v_today) - interval '1 month')::date;\n"
    "                IF NOT EXISTS (SELECT 1 FROM app.payroll_runs AS run\n"
    "                        WHERE run.property_id = p_property AND run.salary_month = v_month\n"
    "                          AND run.run_kind = 'REGULAR')\n"
    "                    AND EXISTS (SELECT 1 FROM app.employees AS employee\n"
    "                        WHERE employee.property_id = p_property\n"
    "                          AND app.hr_hired_on(employee.id)\n"
    "                              <= (v_month + interval '1 month' - interval '1 day')::date\n"
    "                          AND coalesce(app.hr_left_on(employee.id), v_month) >= v_month)\n"
    "                THEN\n"
    "                    v_needs := v_needs || jsonb_build_array(jsonb_build_object(\n"
    "                        'kind', 'PAYROLL_MAKE', 'count', 1, 'salary_month', v_month,\n"
    "                        'pay_date', (v_month + interval '1 month' - interval '1 day')::date\n"
    "                            + coalesce(app.business_rule_value('PAY_DAY', v_today),\n"
    "                                5)::integer));\n"
    "                END IF;\n"
    "            END IF;\n" + BEFORE
)


def upgrade() -> None:
    definition = str(
        op.get_bind()
        .execute(
            text("SELECT pg_catalog.pg_get_functiondef(CAST(:signature AS regprocedure))"),
            {"signature": OVERVIEW},
        )
        .scalar_one()
    )
    if definition.count(BEFORE) != 1:
        raise RuntimeError(f"HR overview contract changed: {OVERVIEW}")
    # CREATE OR REPLACE keeps the function identity, owner, settings and privileges.
    op.execute(definition.replace(BEFORE, AFTER))


def downgrade() -> None:
    raise RuntimeError("HR overview make-payroll migration is forward-only")
