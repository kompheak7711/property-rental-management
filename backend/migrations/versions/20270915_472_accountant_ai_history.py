# ruff: noqa: E501
"""Accountant AI step 6: the Accountant AI history page (DL-281).

Owner (Accountant AI thread, phases 1 to 5 agreed 24 Nov 2026, mock-up phase 4
"Administration · Accountant AI history"): every bill reading, night check and month note,
newest first, with who asked, what the AI did, the result and the cost. Owner only, read only,
kept 12 months. A filter by job.

1. `app.accountant_ai_history(property, job, limit, before)`: one page of the last 12 months,
   newest first. `job` is `READ_BILL`, `BOOKS_CHECK`, `MONTH_NOTE` or NULL for all. Each item
   gives `id`, `job`, `occurred_at`, `who_name` (NULL when the app started it), `status`, `why`,
   `cost_micro_usd` and `details` for the job:
   - Read the bill: the form, the supplier read, the currency and total (minor units), how many
     fields were filled, and the Expense request or expense number once the bill is on a record.
   - Books check: the day, the fix, check and information counts, how many amounts were asked
     about and how many reasons were kept.
   - Month note: the month, the try, the numbers checked, the number that did not match and how
     many words a shown note has. The words themselves stay on the Financial statements.
   No tenant names: the readings, night checks and notes hold none.

The right `accountant_ai.manage` is checked by the app, like the settings and the other AI staff
history pages. Technical shape by Claude under the owner's 2026-10-23 22:30 rule. No money
record changes. Additive, forward-only.
"""

from collections.abc import Sequence

from alembic import op

revision: str = "20270915_472"
down_revision: str | None = "20270914_471"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

APP_FUNCTIONS = ("app.accountant_ai_history(uuid,text,integer,timestamp with time zone)",)

SQL = r"""
CREATE FUNCTION app.accountant_ai_history(
    p_property_id uuid, p_job text, p_limit integer, p_before timestamptz)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
    v_since timestamptz := statement_timestamp() - interval '12 months';
    v_limit integer := least(greatest(coalesce(p_limit, 50), 1), 200);
BEGIN
    IF p_property_id IS NULL OR (p_job IS NOT NULL
        AND p_job NOT IN ('READ_BILL', 'BOOKS_CHECK', 'MONTH_NOTE'))
    THEN
        RAISE EXCEPTION 'Name the Property and a job' USING ERRCODE = '22023', HINT = 'BAD_JOB';
    END IF;
    PERFORM 1 FROM app.properties AS property WHERE property.id = p_property_id;
    IF NOT FOUND THEN RAISE EXCEPTION 'Property was not found' USING ERRCODE = 'P0002'; END IF;
    RETURN (
        SELECT coalesce(jsonb_agg(jsonb_build_object(
                'id', page.id, 'job', page.job, 'occurred_at', page.occurred_at,
                'who_name', page.who_name, 'status', page.status, 'why', page.why,
                'cost_micro_usd', page.cost_micro_usd, 'details', page.details)
            ORDER BY page.occurred_at DESC, page.id DESC), '[]'::jsonb)
        FROM (
            SELECT found.* FROM (
                SELECT reading.id, 'READ_BILL'::text AS job, reading.requested_at AS occurred_at,
                    person.display_name AS who_name, reading.status, reading.why,
                    reading.cost_micro_usd,
                    jsonb_build_object(
                        'form', reading.form,
                        'supplier', coalesce(reading.result ->> 'supplier_name',
                            reading.result ->> 'supplier_read'),
                        'currency', reading.result ->> 'currency',
                        'total_minor', (reading.result ->> 'total_minor')::bigint,
                        'fields', CASE WHEN reading.result IS NULL THEN 0 ELSE
                            num_nonnulls(coalesce(reading.result ->> 'supplier_name',
                                    reading.result ->> 'supplier_read'),
                                reading.result ->> 'bill_date', reading.result ->> 'bill_number',
                                reading.result ->> 'total_minor',
                                nullif(nullif(reading.result -> 'items', 'null'::jsonb), '[]'::jsonb),
                                reading.result ->> 'account_code', reading.result ->> 'unit_number')
                            END,
                        'record_number', coalesce(request.request_number, expense.expense_number))
                        AS details
                FROM app.accountant_ai_readings AS reading
                LEFT JOIN app.user_accounts AS person ON person.actor_id = reading.requested_by
                LEFT JOIN app.gl_bill_photos AS photo ON photo.id = reading.photo_id
                LEFT JOIN app.gl_expense_requests AS request ON request.id = photo.expense_request_id
                LEFT JOIN app.gl_expenses AS expense ON expense.id = photo.expense_id
                WHERE reading.property_id = p_property_id AND reading.requested_at >= v_since
                  AND (p_job IS NULL OR p_job = 'READ_BILL')
                UNION ALL
                SELECT run.id, 'BOOKS_CHECK', run.started_at, NULL, run.status, run.why,
                    run.cost_micro_usd,
                    jsonb_build_object('run_on', run.run_on, 'fix', run.fix_count,
                        'check', run.check_count, 'info', run.info_count,
                        'asked', cardinality(run.asked_keys), 'reasons', run.reasons)
                FROM app.accountant_ai_books_runs AS run
                WHERE run.property_id = p_property_id AND run.started_at >= v_since
                  AND (p_job IS NULL OR p_job = 'BOOKS_CHECK')
                UNION ALL
                SELECT note.id, 'MONTH_NOTE', note.asked_at, person.display_name, note.status,
                    note.why, note.cost_micro_usd,
                    jsonb_build_object('month', note.month, 'try_no', note.try_no,
                        'numbers_checked', note.numbers_checked,
                        'wrong_number', note.wrong_number,
                        'words', CASE WHEN note.status = 'SHOWN' THEN
                            cardinality(regexp_split_to_array(btrim(note.words), '\s+')) END)
                FROM app.accountant_ai_month_notes AS note
                LEFT JOIN app.user_accounts AS person ON person.actor_id = note.asked_by
                WHERE note.property_id = p_property_id AND note.asked_at >= v_since
                  AND (p_job IS NULL OR p_job = 'MONTH_NOTE')
            ) AS found
            WHERE p_before IS NULL OR found.occurred_at < p_before
            ORDER BY found.occurred_at DESC, found.id DESC
            LIMIT v_limit
        ) AS page);
END $$;
COMMENT ON FUNCTION app.accountant_ai_history(uuid, text, integer, timestamptz) IS
    'Accountant AI (DL-281 step 6): the history page of the last 12 months, newest first: bill readings, night checks and month notes with who, the result and the cost';
"""


def upgrade() -> None:
    op.execute(SQL)
    for signature in APP_FUNCTIONS:
        op.execute(f"REVOKE ALL ON FUNCTION {signature} FROM PUBLIC")
        op.execute(f"GRANT EXECUTE ON FUNCTION {signature} TO prm_runtime")


def downgrade() -> None:
    raise RuntimeError("Accountant AI migration 20270915_472 is forward-only")
