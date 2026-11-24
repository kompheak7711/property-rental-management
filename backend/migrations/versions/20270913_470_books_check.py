# ruff: noqa: E501
"""Accountant AI step 4: the Books check (DL-282).

Owner (Accountant AI thread, phases 1 to 5 agreed 24 Nov 2026): Office > Ledger > Books check
lists what waits in the books, in 3 groups: "Fix before month close", "Please check" and "For
your information". Each line says what, why, the amount, how old, and opens the page that fixes
it. A person may mark a "Please check" or "For your information" line "Checked, it is fine" with
a note: the line goes for that record only and the note is kept for good. The checks are app
rules (database reads, no AI); they run live each time the page opens, and once a night from
02:00 for the 07:30 morning report ("Books check: N things to fix"). When the Accountant AI is on
and under its limit, the night run also asks the AI to write the reason of each unusual amount
in plain words; the app finds the unusual amounts itself (Business rules EXPENSE_UNUSUAL_PCT and
EXPENSE_UNUSUAL_MIN), so a line never depends on the AI.

The checks (`app.accountant_ai_books_lines(property)`, internal):
- Fix before month close: the records the automatic posting kept in Needs check at its last pass;
  each red month-close check of the oldest month that has ended and is still open.
- Please check: a bill not back after an advance (more than the Expense report days); a supplier
  bill due within 3 days or late; an expense of the last 31 days more than the unusual percent of
  the usual and at least the unusual amount more (the usual is the average of the same
  supplier's expenses in the 6 months before, at least 2; else the same account's, at least 2).
- For your information: an expense account more than the Budget warning over this month's
  approved budget; the Invoices unpaid 61 days or more (Units and Invoice numbers only, never a
  tenant's name).

1. `app.accountant_ai_books_runs`: one night run a day (counts, the lines found, what the AI was
   asked and its cost); kept 12 months. `app.accountant_ai_books_reasons`: the AI's reason of an
   unusual line. `app.accountant_ai_books_checked`: the "Checked, it is fine" notes, append-only,
   kept for good.
2. For the page (`accountant_ai.books_check`): `app.gl_books_check_lines(property, actor)` and
   `app.gl_books_check_mark(property, actor, line, note, request)` (audited
   `accountant_ai.books_check.checked`; a "Fix before month close" line cannot be marked).
3. For the office job (`telegram.operate`): `app.accountant_ai_start_books_run(property, actor,
   at)` (once a day from 02:00 Cambodia time; NULL before 02:00 or when today's run is made) and
   `app.accountant_ai_finish_books_run(...)`; `app.purge_accountant_ai_books_runs(property, at)`.
4. For the morning report: `app.accountant_ai_books_count(property, day)`.
5. `app.accountant_ai_month_cost` adds the night runs' cost.

Technical shape by Claude under the owner's 2026-10-23 22:30 rule. No money record changes.
Additive, forward-only.
"""

from collections.abc import Sequence

from alembic import op

revision: str = "20270913_470"
down_revision: str | None = "20270912_469"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

APP_FUNCTIONS = (
    "app.gl_books_check_lines(uuid,uuid)",
    "app.gl_books_check_mark(uuid,uuid,text,text,uuid)",
    "app.accountant_ai_start_books_run(uuid,uuid,timestamp with time zone)",
    "app.accountant_ai_finish_books_run(uuid,uuid,uuid,text,text,jsonb,integer,integer,bigint,text)",
    "app.purge_accountant_ai_books_runs(uuid,timestamp with time zone)",
    "app.accountant_ai_books_count(uuid,date)",
)

SQL = r"""
CREATE TABLE app.accountant_ai_books_runs (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    property_id uuid NOT NULL REFERENCES app.properties(id) ON DELETE RESTRICT,
    run_on date NOT NULL,
    started_at timestamptz NOT NULL DEFAULT statement_timestamp() CHECK (isfinite(started_at)),
    finished_at timestamptz CHECK (finished_at IS NULL OR isfinite(finished_at)),
    status text NOT NULL CHECK (status IN ('ASKING', 'DONE', 'NO_AI', 'FAILED')),
    why text CHECK (why IS NULL OR why IN ('NOTHING_NEW', 'OFF', 'LIMIT', 'NO_KEY', 'API_ERROR',
        'REFUSED', 'NO_ANSWER', 'TOO_OLD')),
    fix_count integer NOT NULL CHECK (fix_count >= 0),
    check_count integer NOT NULL CHECK (check_count >= 0),
    info_count integer NOT NULL CHECK (info_count >= 0),
    lines jsonb NOT NULL CHECK (jsonb_typeof(lines) = 'array'),
    asked_keys text[] NOT NULL DEFAULT '{}'::text[] CHECK (cardinality(asked_keys) <= 20),
    reasons integer NOT NULL DEFAULT 0 CHECK (reasons >= 0),
    input_tokens integer NOT NULL DEFAULT 0 CHECK (input_tokens >= 0),
    output_tokens integer NOT NULL DEFAULT 0 CHECK (output_tokens >= 0),
    cost_micro_usd bigint NOT NULL DEFAULT 0 CHECK (cost_micro_usd >= 0),
    model text CHECK (model IS NULL OR length(model) BETWEEN 1 AND 100),
    CONSTRAINT accountant_ai_books_runs_one_a_day UNIQUE (property_id, run_on),
    CONSTRAINT accountant_ai_books_runs_finished
        CHECK ((status = 'ASKING') = (finished_at IS NULL))
);
CREATE INDEX accountant_ai_books_runs_month_idx ON app.accountant_ai_books_runs (property_id, started_at);
COMMENT ON TABLE app.accountant_ai_books_runs IS
    'Accountant AI (DL-282): the Books check night run (from 02:00), its counts for the morning report and the AI cost; kept 12 months';
REVOKE ALL ON TABLE app.accountant_ai_books_runs FROM PUBLIC, prm_runtime, prm_bootstrap;

CREATE TABLE app.accountant_ai_books_reasons (
    property_id uuid NOT NULL REFERENCES app.properties(id) ON DELETE RESTRICT,
    line_key text NOT NULL CHECK (char_length(line_key) BETWEEN 1 AND 200),
    run_id uuid NOT NULL REFERENCES app.accountant_ai_books_runs(id) ON DELETE CASCADE,
    reason text NOT NULL CHECK (char_length(btrim(reason)) BETWEEN 1 AND 400),
    created_at timestamptz NOT NULL DEFAULT statement_timestamp() CHECK (isfinite(created_at)),
    PRIMARY KEY (property_id, line_key)
);
CREATE INDEX accountant_ai_books_reasons_run_idx ON app.accountant_ai_books_reasons (run_id);
COMMENT ON TABLE app.accountant_ai_books_reasons IS
    'Accountant AI (DL-282): the reason the AI wrote in plain words for an unusual amount the app found';
REVOKE ALL ON TABLE app.accountant_ai_books_reasons FROM PUBLIC, prm_runtime, prm_bootstrap;

CREATE TABLE app.accountant_ai_books_checked (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    property_id uuid NOT NULL REFERENCES app.properties(id) ON DELETE RESTRICT,
    line_key text NOT NULL CHECK (char_length(line_key) BETWEEN 1 AND 200),
    kind text NOT NULL CHECK (char_length(kind) BETWEEN 1 AND 40),
    ref text CHECK (ref IS NULL OR char_length(ref) BETWEEN 1 AND 120),
    amount_cents bigint,
    note text NOT NULL CHECK (char_length(btrim(note)) BETWEEN 1 AND 500),
    checked_by uuid NOT NULL REFERENCES app.actor_identities(actor_id) ON DELETE RESTRICT,
    checked_at timestamptz NOT NULL DEFAULT statement_timestamp() CHECK (isfinite(checked_at)),
    request_id uuid NOT NULL UNIQUE,
    CONSTRAINT accountant_ai_books_checked_once UNIQUE (property_id, line_key)
);
CREATE INDEX accountant_ai_books_checked_at_idx ON app.accountant_ai_books_checked (property_id, checked_at);
CREATE TRIGGER accountant_ai_books_checked_append_only BEFORE UPDATE OR DELETE
    ON app.accountant_ai_books_checked FOR EACH ROW EXECUTE FUNCTION app.gl_reject_mutation();
CREATE TRIGGER accountant_ai_books_checked_no_truncate BEFORE TRUNCATE
    ON app.accountant_ai_books_checked FOR EACH STATEMENT EXECUTE FUNCTION app.gl_reject_mutation();
COMMENT ON TABLE app.accountant_ai_books_checked IS
    'Accountant AI (DL-282): "Checked, it is fine" notes on Books check lines; append-only, kept for good';
REVOKE ALL ON TABLE app.accountant_ai_books_checked FROM PUBLIC, prm_runtime, prm_bootstrap;

-- "Fix before month close" lines (no AI; internal). They cannot be marked checked: they go
-- when the record or the month is fixed.
CREATE FUNCTION app.accountant_ai_books_fix_lines(p_property uuid)
RETURNS TABLE (line_key text, line_group text, kind text, ref text, amount_cents bigint,
    since date, details jsonb)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
    v_zone text;
    v_today date;
    v_period app.gl_periods%ROWTYPE;
BEGIN
    SELECT property.timezone_name INTO v_zone FROM app.properties AS property
    WHERE property.id = p_property;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Property was not found' USING ERRCODE = 'P0002';
    END IF;
    v_today := timezone(v_zone, statement_timestamp())::date;

    -- Money records waiting in Needs check, as the automatic posting kept them at its last pass
    -- (the billing worker tries them again on every pass; a posted one leaves the list).
    RETURN QUERY
    SELECT 'NEEDS_CHECK'::text, 'FIX'::text, 'NEEDS_CHECK'::text, NULL::text, NULL::bigint,
        timezone(v_zone, min(kept.first_seen_at))::date,
        jsonb_build_object('count', count(*))
    FROM app.gl_posting_problems AS kept
    WHERE kept.property_id = p_property
      AND NOT EXISTS (SELECT 1 FROM app.gl_journal_entries AS entry
                      WHERE entry.posting_key = kept.posting_key)
    HAVING count(*) > 0;

    -- The red close checks of the oldest month that has ended and is still open (months close
    -- in order).
    SELECT period.* INTO v_period FROM app.gl_periods AS period
    WHERE period.property_id = p_property AND period.period_no <= 12
      AND period.status = 'OPEN' AND period.ends_on < v_today
    ORDER BY period.starts_on LIMIT 1;
    IF FOUND THEN
        RETURN QUERY
        SELECT 'CLOSE:' || checks.check_code || ':' || v_period.starts_on::text, 'FIX'::text,
            'CLOSE_CHECK'::text, checks.check_code, NULL::bigint, v_period.ends_on,
            jsonb_build_object('month', v_period.starts_on, 'open_items', checks.open_items)
        FROM app.gl_month_close_checks(v_period.id) AS checks
        WHERE NOT checks.ok;
    END IF;
END $$;
REVOKE ALL ON FUNCTION app.accountant_ai_books_fix_lines(uuid) FROM PUBLIC;

-- "Please check" and "For your information" lines (no AI; internal): a person may mark these
-- "Checked, it is fine". They show Unit and Invoice numbers, never a tenant's name.
CREATE FUNCTION app.accountant_ai_books_note_lines(p_property uuid)
RETURNS TABLE (line_key text, line_group text, kind text, ref text, amount_cents bigint,
    since date, details jsonb)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
    v_zone text;
    v_today date;
    v_report_days integer;
    v_unusual_pct bigint;
    v_unusual_min bigint;
    v_budget_pct bigint;
    v_budget_min bigint;
    v_year app.gl_fiscal_years%ROWTYPE;
    v_month date;
    v_month_no integer;
BEGIN
    SELECT property.timezone_name INTO v_zone FROM app.properties AS property
    WHERE property.id = p_property;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Property was not found' USING ERRCODE = 'P0002';
    END IF;
    v_today := timezone(v_zone, statement_timestamp())::date;

    -- Please check: a bill not brought back after an advance within the Expense report days.
    v_report_days := coalesce(app.business_rule_value('EXP_REPORT_DAYS', v_today), 3)::integer;
    RETURN QUERY
    SELECT 'LATE_ADVANCE:' || request.id::text, 'CHECK'::text, 'LATE_ADVANCE'::text,
        request.request_number, request.amount_cents, advance.entry_date,
        jsonb_build_object('request_id', request.id, 'description', request.description,
            'given_to', requester.display_name, 'days', v_today - advance.entry_date,
            'rule_days', v_report_days)
    FROM app.gl_expense_requests AS request
    JOIN app.gl_journal_entries AS advance ON advance.id = request.paid_out_entry_id
    LEFT JOIN app.user_accounts AS requester ON requester.actor_id = request.requested_by
    WHERE request.property_id = p_property AND request.status = 'PAID_OUT'
      AND advance.entry_date + v_report_days < v_today;

    -- Please check: a supplier bill due within 3 days, or late (a new line, so a bill checked
    -- while it was only due comes back once it is late).
    RETURN QUERY
    SELECT CASE WHEN bill.due_date < v_today THEN 'BILL_LATE:' ELSE 'BILL_DUE:' END || bill.id::text,
        'CHECK'::text,
        CASE WHEN bill.due_date < v_today THEN 'BILL_LATE' ELSE 'BILL_DUE' END,
        bill.bill_number, left_to_pay.cents, bill.due_date,
        jsonb_build_object('supplier', supplier.name, 'reference', bill.supplier_reference,
            'due_date', bill.due_date, 'days', abs(bill.due_date - v_today))
    FROM app.gl_supplier_bills AS bill
    LEFT JOIN app.gl_suppliers AS supplier ON supplier.id = bill.supplier_id
    CROSS JOIN LATERAL (
        SELECT (bill.amount_cents - coalesce(sum(payment.amount_cents), 0))::bigint AS cents
        FROM app.gl_bill_payments AS payment
        WHERE payment.supplier_bill_id = bill.id
          AND NOT EXISTS (SELECT 1 FROM app.gl_bill_payment_reversals AS reversal
                          WHERE reversal.bill_payment_id = payment.id)
    ) AS left_to_pay
    WHERE bill.property_id = p_property AND bill.status = 'OPEN'
      AND bill.due_date <= v_today + 3 AND left_to_pay.cents > 0;

    -- Please check: an unusual amount (Business rules EXPENSE_UNUSUAL_PCT, in hundredths of a
    -- percent, and EXPENSE_UNUSUAL_MIN, in cents). The usual is the average of the same
    -- supplier's posted expenses in the 6 months before (at least 2), else the account's.
    v_unusual_pct := coalesce(app.gl_rule_on('EXPENSE_UNUSUAL_PCT', v_today), 20000);
    v_unusual_min := coalesce(app.gl_rule_on('EXPENSE_UNUSUAL_MIN', v_today), 2000);
    RETURN QUERY
    WITH recent AS (
        SELECT expense.id, expense.expense_number, expense.expense_date, expense.amount_cents,
            expense.supplier_id, expense.account_id, account.code, account.name_en,
            account.name_km, supplier.name AS supplier_name
        FROM app.gl_expenses AS expense
        JOIN app.gl_accounts AS account ON account.id = expense.account_id
        LEFT JOIN app.gl_suppliers AS supplier ON supplier.id = expense.supplier_id
        WHERE expense.property_id = p_property AND expense.status = 'POSTED'
          AND account.account_type IN ('EXPENSE', 'COST_OF_SALES')
          AND expense.expense_date > v_today - 31 AND expense.expense_date <= v_today
    ), compared AS (
        SELECT recent.*,
            CASE WHEN by_supplier.n >= 2 THEN 'SUPPLIER' WHEN by_account.n >= 2 THEN 'ACCOUNT' END
                AS basis,
            CASE WHEN by_supplier.n >= 2 THEN by_supplier.usual WHEN by_account.n >= 2
                THEN by_account.usual END AS usual
        FROM recent
        CROSS JOIN LATERAL (
            SELECT count(*) AS n, round(avg(earlier.amount_cents))::bigint AS usual
            FROM app.gl_expenses AS earlier
            WHERE recent.supplier_id IS NOT NULL AND earlier.property_id = p_property
              AND earlier.status = 'POSTED' AND earlier.supplier_id = recent.supplier_id
              AND earlier.expense_date >= (recent.expense_date - interval '6 months')::date
              AND earlier.expense_date < recent.expense_date
        ) AS by_supplier
        CROSS JOIN LATERAL (
            SELECT count(*) AS n, round(avg(earlier.amount_cents))::bigint AS usual
            FROM app.gl_expenses AS earlier
            WHERE earlier.property_id = p_property AND earlier.status = 'POSTED'
              AND earlier.account_id = recent.account_id
              AND earlier.expense_date >= (recent.expense_date - interval '6 months')::date
              AND earlier.expense_date < recent.expense_date
        ) AS by_account
    )
    SELECT 'UNUSUAL:' || compared.id::text, 'CHECK'::text, 'UNUSUAL'::text,
        compared.expense_number, compared.amount_cents, compared.expense_date,
        jsonb_build_object('expense_id', compared.id, 'account_code', compared.code,
            'account_name', compared.name_en, 'account_name_km', compared.name_km,
            'supplier', compared.supplier_name, 'usual_cents', compared.usual,
            'basis', compared.basis, 'months', 6,
            'times_hundredths', round(compared.amount_cents * 100.0 / compared.usual)::bigint)
    FROM compared
    WHERE compared.usual > 0
      AND compared.amount_cents::numeric * 10000 > v_unusual_pct::numeric * compared.usual
      AND compared.amount_cents - compared.usual >= v_unusual_min;

    -- For your information: an expense account more than the Budget warning over this month's
    -- approved budget (the same rule as the Budget vs actual report).
    SELECT year.* INTO v_year FROM app.gl_fiscal_years AS year
    WHERE year.property_id = p_property AND v_today BETWEEN year.starts_on AND year.ends_on;
    IF FOUND THEN
        v_month := date_trunc('month', v_today)::date;
        v_month_no := (extract(year FROM v_month)::integer - extract(year FROM v_year.starts_on)::integer) * 12
            + extract(month FROM v_month)::integer - extract(month FROM v_year.starts_on)::integer + 1;
        v_budget_pct := coalesce(app.gl_rule_on('BUDGET_PCT', v_today), 1000);
        v_budget_min := coalesce(app.gl_rule_on('BUDGET_MIN', v_today), 5000);
        RETURN QUERY
        WITH budget AS (
            SELECT line.account_id, sum(line.amount_cents)::bigint AS cents
            FROM app.gl_budget_lines AS line
            WHERE line.budget_id = (
                SELECT chosen.id FROM app.gl_budgets AS chosen
                WHERE chosen.fiscal_year_id = v_year.id AND chosen.status = 'APPROVED'
                ORDER BY chosen.version DESC LIMIT 1)
              AND line.month_no = v_month_no
            GROUP BY line.account_id
        ), actual AS (
            SELECT budget.account_id, budget.cents AS budget_cents,
                coalesce(sum(app.gl_natural(account.normal_side, line.debit_cents,
                    line.credit_cents)), 0)::bigint AS actual_cents
            FROM budget
            JOIN app.gl_accounts AS account ON account.id = budget.account_id
            LEFT JOIN app.gl_journal_lines AS line ON line.account_id = budget.account_id
                AND EXISTS (SELECT 1 FROM app.gl_journal_entries AS entry
                            WHERE entry.id = line.entry_id
                              AND entry.entry_date BETWEEN v_month AND v_today)
            WHERE account.account_type IN ('EXPENSE', 'COST_OF_SALES')
            GROUP BY budget.account_id, budget.cents
        )
        SELECT 'BUDGET:' || account.code || ':' || v_month::text, 'INFO'::text,
            'BUDGET_OVER'::text, account.code, actual.actual_cents, v_month,
            jsonb_build_object('account_name', account.name_en, 'account_name_km', account.name_km,
                'budget_cents', actual.budget_cents, 'month', v_month)
        FROM actual
        JOIN app.gl_accounts AS account ON account.id = actual.account_id
        WHERE actual.actual_cents > actual.budget_cents
          AND actual.actual_cents - actual.budget_cents > v_budget_min
          AND (actual.actual_cents - actual.budget_cents)::numeric * 10000
              > v_budget_pct::numeric * actual.budget_cents;
    END IF;

    -- For your information: the Invoices unpaid 61 days or more, as one line (Units and
    -- Invoice numbers only). Checking it hides this set; a new old Invoice brings it back.
    RETURN QUERY
    WITH old AS (
        SELECT invoice.id, invoice.invoice_number, invoice.due_date, unit.unit_number,
            sum(source.balance_usd_cents) AS cents
        FROM app.customer_ledger_balance_sources AS source
        JOIN app.invoices AS invoice ON invoice.id = source.invoice_id
        LEFT JOIN app.leases AS lease ON lease.id = invoice.lease_id
        LEFT JOIN app.units AS unit ON unit.id = lease.unit_id
        WHERE source.property_id = p_property AND source.balance_kind = 'INVOICE'
          AND source.balance_usd_cents > 0 AND invoice.due_date <= v_today - 61
        GROUP BY invoice.id, invoice.invoice_number, invoice.due_date, unit.unit_number
    )
    SELECT 'OLD_INVOICES:' || md5(string_agg(old.id::text, ',' ORDER BY old.id)), 'INFO'::text,
        'OLD_INVOICES'::text, NULL::text, round(sum(old.cents))::bigint, min(old.due_date),
        jsonb_build_object('count', count(*),
            'invoices', jsonb_agg(old.invoice_number ORDER BY old.due_date, old.invoice_number),
            'units', coalesce(jsonb_agg(DISTINCT old.unit_number)
                FILTER (WHERE old.unit_number IS NOT NULL), '[]'::jsonb),
            'oldest_days', v_today - min(old.due_date))
    FROM old
    HAVING count(*) > 0;
END $$;
REVOKE ALL ON FUNCTION app.accountant_ai_books_note_lines(uuid) FROM PUBLIC;

-- Every Books check line the app finds today, with no AI. Internal: the page and the night run
-- read it.
CREATE FUNCTION app.accountant_ai_books_lines(p_property uuid)
RETURNS TABLE (line_key text, line_group text, kind text, ref text, amount_cents bigint,
    since date, details jsonb)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
    SELECT * FROM app.accountant_ai_books_fix_lines(p_property)
    UNION ALL
    SELECT * FROM app.accountant_ai_books_note_lines(p_property)
$$;
REVOKE ALL ON FUNCTION app.accountant_ai_books_lines(uuid) FROM PUBLIC;
COMMENT ON FUNCTION app.accountant_ai_books_lines(uuid) IS
    'Accountant AI (DL-282): the Books check lines the app finds today, with no AI; internal';

-- The lines a person sees: a "Please check" or "For your information" line marked checked is
-- left out; an unusual amount gets the AI's reason when the night run wrote one.
CREATE FUNCTION app.accountant_ai_books_visible(p_property uuid)
RETURNS TABLE (line_key text, line_group text, kind text, ref text, amount_cents bigint,
    since date, details jsonb, ai_reason text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
    SELECT line.line_key, line.line_group, line.kind, line.ref, line.amount_cents, line.since,
        line.details, reason.reason
    FROM app.accountant_ai_books_lines(p_property) AS line
    LEFT JOIN app.accountant_ai_books_reasons AS reason
        ON reason.property_id = p_property AND reason.line_key = line.line_key
    WHERE line.line_group = 'FIX'
       OR NOT EXISTS (SELECT 1 FROM app.accountant_ai_books_checked AS checked
                      WHERE checked.property_id = p_property AND checked.line_key = line.line_key)
$$;
REVOKE ALL ON FUNCTION app.accountant_ai_books_visible(uuid) FROM PUBLIC;

CREATE FUNCTION app.gl_books_check_lines(p_property uuid, p_actor uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
    v_result jsonb;
BEGIN
    PERFORM app.gl_require(p_actor, p_property, 'accountant_ai.books_check');
    SELECT jsonb_build_object(
        'today', app.gl_today(p_property),
        'last_run', (
            SELECT jsonb_build_object('run_on', run.run_on, 'started_at', run.started_at,
                'finished_at', run.finished_at, 'status', run.status, 'why', run.why)
            FROM app.accountant_ai_books_runs AS run WHERE run.property_id = p_property
            ORDER BY run.run_on DESC LIMIT 1),
        'lines', coalesce((
            SELECT jsonb_agg(jsonb_build_object('key', line.line_key, 'group', line.line_group,
                    'kind', line.kind, 'ref', line.ref, 'amount_cents', line.amount_cents,
                    'since', line.since, 'details', line.details, 'ai_reason', line.ai_reason)
                ORDER BY CASE line.line_group WHEN 'FIX' THEN 1 WHEN 'CHECK' THEN 2 ELSE 3 END,
                    line.since, line.line_key)
            FROM app.accountant_ai_books_visible(p_property) AS line), '[]'::jsonb),
        'checked', coalesce((
            SELECT jsonb_agg(jsonb_build_object('key', recent.line_key, 'kind', recent.kind,
                    'ref', recent.ref, 'amount_cents', recent.amount_cents, 'note', recent.note,
                    'by_name', recent.by_name, 'at', recent.checked_at)
                ORDER BY recent.checked_at DESC)
            FROM (SELECT checked.*, person.display_name AS by_name
                  FROM app.accountant_ai_books_checked AS checked
                  LEFT JOIN app.user_accounts AS person ON person.actor_id = checked.checked_by
                  WHERE checked.property_id = p_property
                  ORDER BY checked.checked_at DESC LIMIT 20) AS recent), '[]'::jsonb))
    INTO v_result;
    RETURN v_result;
END $$;
COMMENT ON FUNCTION app.gl_books_check_lines(uuid, uuid) IS
    'Accountant AI (DL-282): the Books check page: the lines in 3 groups, the last night run and the latest checked notes';

CREATE FUNCTION app.gl_books_check_mark(p_property uuid, p_actor uuid, p_line_key text,
    p_note text, p_request uuid)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
    v_note text := btrim(coalesce(p_note, ''));
    v_zone text;
    v_line record;
    v_kept app.accountant_ai_books_checked%ROWTYPE;
BEGIN
    IF p_property IS NULL OR p_line_key IS NULL OR p_request IS NULL THEN
        RAISE EXCEPTION 'Name the line and the request' USING ERRCODE = '22023';
    END IF;
    PERFORM app.gl_require(p_actor, p_property, 'accountant_ai.books_check');
    IF char_length(v_note) NOT BETWEEN 1 AND 500 THEN
        RAISE EXCEPTION 'Write a short note, so others know why it is fine'
            USING ERRCODE = '22023', HINT = 'NOTE_NEEDED';
    END IF;
    SELECT checked.* INTO v_kept FROM app.accountant_ai_books_checked AS checked
    WHERE checked.request_id = p_request;
    IF FOUND THEN
        IF v_kept.property_id <> p_property OR v_kept.line_key <> p_line_key
            OR v_kept.checked_by <> p_actor THEN
            RAISE EXCEPTION 'This request was used for another line' USING ERRCODE = '22023';
        END IF;
        RETURN jsonb_build_object('id', v_kept.id, 'key', v_kept.line_key, 'at', v_kept.checked_at);
    END IF;
    IF p_line_key = 'NEEDS_CHECK' OR p_line_key LIKE 'CLOSE:%' THEN
        RAISE EXCEPTION 'A line to fix before month close cannot be marked as checked'
            USING ERRCODE = '22023', HINT = 'FIX_FIRST';
    END IF;
    SELECT line.* INTO v_line FROM app.accountant_ai_books_note_lines(p_property) AS line
    WHERE line.line_key = p_line_key;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'This line is not on the Books check now'
            USING ERRCODE = '22023', HINT = 'LINE_GONE';
    END IF;
    IF EXISTS (SELECT 1 FROM app.accountant_ai_books_checked AS checked
               WHERE checked.property_id = p_property AND checked.line_key = p_line_key) THEN
        RAISE EXCEPTION 'This line is checked already' USING ERRCODE = '23505',
            HINT = 'ALREADY_CHECKED';
    END IF;
    INSERT INTO app.accountant_ai_books_checked (property_id, line_key, kind, ref, amount_cents,
        note, checked_by, request_id)
    VALUES (p_property, p_line_key, v_line.kind, v_line.ref, v_line.amount_cents, v_note,
        p_actor, p_request)
    RETURNING * INTO v_kept;
    SELECT property.timezone_name INTO STRICT v_zone FROM app.properties AS property
    WHERE property.id = p_property;
    INSERT INTO app.audit_events(id, occurred_at, business_date, actor_id, action, entity_type,
        entity_id, reason, authorization_reference, property_id, previous_state, resulting_state,
        correlation_id, source, outcome, authorization_evidence)
    VALUES (gen_random_uuid(), statement_timestamp(),
        timezone(v_zone, statement_timestamp())::date, p_actor,
        'accountant_ai.books_check.checked', 'accountant_ai_books_checked', v_kept.id, v_note,
        'accountant_ai.books_check', p_property, NULL,
        jsonb_build_object('line_key', v_kept.line_key, 'kind', v_kept.kind, 'ref', v_kept.ref,
            'amount_cents', v_kept.amount_cents),
        p_request, 'API', 'SUCCEEDED',
        jsonb_build_object('capability', 'accountant_ai.books_check'));
    RETURN jsonb_build_object('id', v_kept.id, 'key', v_kept.line_key, 'at', v_kept.checked_at);
END $$;
COMMENT ON FUNCTION app.gl_books_check_mark(uuid, uuid, text, text, uuid) IS
    'Accountant AI (DL-282): "Checked, it is fine" with a note on a Please check or For your information line; kept for good; audited';

-- The night run, from 02:00 Cambodia time, once a day: the counts for the morning report, and
-- the unusual amounts the AI should write a reason for (at most 20, none written yet).
CREATE FUNCTION app.accountant_ai_start_books_run(p_property uuid, p_actor uuid, p_at timestamptz)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
    v_at timestamptz := coalesce(p_at, statement_timestamp());
    v_zone text;
    v_local timestamp;
    v_run app.accountant_ai_books_runs%ROWTYPE;
    v_found jsonb;
    v_lines jsonb;
    v_ask jsonb;
    v_keys text[];
    v_status text;
    v_why text;
BEGIN
    IF p_property IS NULL OR NOT isfinite(v_at) THEN
        RAISE EXCEPTION 'Name the Property and the time' USING ERRCODE = '22023';
    END IF;
    PERFORM app.require_telegram_right(p_actor, 'telegram.operate', p_property);
    SELECT property.timezone_name INTO v_zone FROM app.properties AS property
    WHERE property.id = p_property;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Property was not found' USING ERRCODE = 'P0002';
    END IF;
    -- A run that waited for the AI over 15 minutes ends without reasons.
    UPDATE app.accountant_ai_books_runs AS run
    SET status = 'FAILED', why = 'TOO_OLD', finished_at = v_at
    WHERE run.property_id = p_property AND run.status = 'ASKING'
      AND run.started_at < v_at - interval '15 minutes';
    v_local := timezone(v_zone, v_at);
    IF v_local::time < time '02:00' THEN
        RETURN NULL;
    END IF;
    IF EXISTS (SELECT 1 FROM app.accountant_ai_books_runs AS run
               WHERE run.property_id = p_property AND run.run_on = v_local::date) THEN
        RETURN NULL;
    END IF;
    SELECT coalesce(jsonb_agg(to_jsonb(line) ORDER BY line.line_group, line.since, line.line_key),
            '[]'::jsonb)
    INTO v_found FROM app.accountant_ai_books_visible(p_property) AS line;
    SELECT coalesce(jsonb_agg(jsonb_build_object('key', item ->> 'line_key',
            'group', item ->> 'line_group', 'kind', item ->> 'kind', 'ref', item ->> 'ref',
            'amount_cents', (item ->> 'amount_cents')::bigint) ORDER BY place), '[]'::jsonb)
    INTO v_lines FROM jsonb_array_elements(v_found) WITH ORDINALITY AS found(item, place);
    SELECT coalesce(jsonb_agg(jsonb_build_object('key', chosen.item ->> 'line_key',
            'ref', chosen.item ->> 'ref', 'expense_date', chosen.item ->> 'since',
            'amount_cents', (chosen.item ->> 'amount_cents')::bigint,
            'account', chosen.item -> 'details' ->> 'account_name',
            'supplier', chosen.item -> 'details' ->> 'supplier',
            'usual_cents', (chosen.item -> 'details' ->> 'usual_cents')::bigint,
            'compared_with', chosen.item -> 'details' ->> 'basis', 'months', 6)
            ORDER BY chosen.item ->> 'since', chosen.item ->> 'line_key'), '[]'::jsonb),
        coalesce(array_agg(chosen.item ->> 'line_key'
            ORDER BY chosen.item ->> 'since', chosen.item ->> 'line_key'), '{}'::text[])
    INTO v_ask, v_keys
    FROM (SELECT found.item FROM jsonb_array_elements(v_found) AS found(item)
          WHERE found.item ->> 'kind' = 'UNUSUAL' AND found.item ->> 'ai_reason' IS NULL
          ORDER BY found.item ->> 'since', found.item ->> 'line_key' LIMIT 20) AS chosen;
    IF cardinality(v_keys) = 0 THEN
        v_status := 'DONE'; v_why := 'NOTHING_NEW';
    ELSIF NOT coalesce((app.accountant_ai_settings(p_property) ->> 'enabled')::boolean, false) THEN
        v_status := 'NO_AI'; v_why := 'OFF';
    ELSIF app.accountant_ai_limit_used(p_property) THEN
        v_status := 'NO_AI'; v_why := 'LIMIT';
    ELSE
        v_status := 'ASKING';
    END IF;
    INSERT INTO app.accountant_ai_books_runs AS run (property_id, run_on, started_at, finished_at,
        status, why, fix_count, check_count, info_count, lines, asked_keys)
    VALUES (p_property, v_local::date, v_at,
        CASE WHEN v_status = 'ASKING' THEN NULL ELSE v_at END, v_status, v_why,
        (SELECT count(*) FROM jsonb_array_elements(v_lines) AS item WHERE item ->> 'group' = 'FIX'),
        (SELECT count(*) FROM jsonb_array_elements(v_lines) AS item WHERE item ->> 'group' = 'CHECK'),
        (SELECT count(*) FROM jsonb_array_elements(v_lines) AS item WHERE item ->> 'group' = 'INFO'),
        v_lines, CASE WHEN v_status = 'ASKING' THEN v_keys ELSE '{}'::text[] END)
    ON CONFLICT (property_id, run_on) DO NOTHING
    RETURNING * INTO v_run;
    IF v_run.id IS NULL THEN
        RETURN NULL;
    END IF;
    RETURN jsonb_build_object('id', v_run.id, 'run_on', v_run.run_on, 'status', v_run.status,
        'why', v_run.why, 'fix', v_run.fix_count, 'check', v_run.check_count,
        'info', v_run.info_count,
        'ask', CASE WHEN v_run.status = 'ASKING' THEN v_ask ELSE '[]'::jsonb END);
END $$;
COMMENT ON FUNCTION app.accountant_ai_start_books_run(uuid, uuid, timestamp with time zone) IS
    'Accountant AI (DL-282): the office job starts the Books check night run once a day from 02:00; NULL before 02:00 or when today''s is made';

CREATE FUNCTION app.accountant_ai_finish_books_run(p_property uuid, p_actor uuid, p_run uuid,
    p_status text, p_why text, p_reasons jsonb, p_input_tokens integer, p_output_tokens integer,
    p_cost bigint, p_model text)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
    v_run app.accountant_ai_books_runs%ROWTYPE;
    v_item jsonb;
    v_key text;
    v_reason text;
    v_written integer := 0;
BEGIN
    IF p_property IS NULL OR p_run IS NULL OR p_status IS NULL
        OR p_status NOT IN ('DONE', 'FAILED')
        OR (p_status = 'FAILED') <> (p_why IS NOT NULL)
        OR (p_why IS NOT NULL AND p_why NOT IN ('NO_KEY', 'API_ERROR', 'REFUSED', 'NO_ANSWER'))
        OR coalesce(p_input_tokens, 0) < 0 OR coalesce(p_output_tokens, 0) < 0
        OR coalesce(p_cost, 0) < 0
        OR (p_reasons IS NOT NULL AND jsonb_typeof(p_reasons) <> 'array')
    THEN
        RAISE EXCEPTION 'The night run answer is invalid' USING ERRCODE = '22023';
    END IF;
    PERFORM app.require_telegram_right(p_actor, 'telegram.operate', p_property);
    SELECT run.* INTO v_run FROM app.accountant_ai_books_runs AS run
    WHERE run.id = p_run AND run.property_id = p_property FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Night run was not found' USING ERRCODE = 'P0002';
    END IF;
    IF v_run.status <> 'ASKING' THEN
        RAISE EXCEPTION 'This night run is finished already' USING ERRCODE = '55000';
    END IF;
    IF p_status = 'DONE' THEN
        FOR v_item IN SELECT item FROM jsonb_array_elements(coalesce(p_reasons, '[]'::jsonb)) AS item
        LOOP
            v_key := v_item ->> 'key';
            v_reason := btrim(regexp_replace(coalesce(v_item ->> 'reason', ''), '\s+', ' ', 'g'));
            -- Only the lines the AI was asked about, and a reason of plain length.
            CONTINUE WHEN v_key IS NULL OR NOT (v_key = ANY (v_run.asked_keys))
                OR char_length(v_reason) NOT BETWEEN 1 AND 400;
            INSERT INTO app.accountant_ai_books_reasons (property_id, line_key, run_id, reason)
            VALUES (p_property, v_key, v_run.id, v_reason)
            ON CONFLICT (property_id, line_key) DO NOTHING;
            IF FOUND THEN v_written := v_written + 1; END IF;
        END LOOP;
    END IF;
    UPDATE app.accountant_ai_books_runs AS run
    SET status = p_status, why = p_why, finished_at = statement_timestamp(),
        reasons = v_written, input_tokens = coalesce(p_input_tokens, 0),
        output_tokens = coalesce(p_output_tokens, 0), cost_micro_usd = coalesce(p_cost, 0),
        model = nullif(btrim(coalesce(p_model, '')), '')
    WHERE run.id = v_run.id
    RETURNING * INTO v_run;
    RETURN jsonb_build_object('id', v_run.id, 'status', v_run.status, 'reasons', v_run.reasons);
END $$;
COMMENT ON FUNCTION app.accountant_ai_finish_books_run(uuid, uuid, uuid, text, text, jsonb, integer, integer, bigint, text) IS
    'Accountant AI (DL-282): the office job saves the AI''s reasons for the unusual amounts it was asked about, and the cost';

CREATE FUNCTION app.purge_accountant_ai_books_runs(p_property uuid, p_at timestamptz)
RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
    v_removed integer;
BEGIN
    IF p_property IS NULL OR p_at IS NULL OR NOT isfinite(p_at) THEN
        RAISE EXCEPTION 'Name the Property and the time' USING ERRCODE = '22023';
    END IF;
    DELETE FROM app.accountant_ai_books_runs AS run
    WHERE run.property_id = p_property AND run.started_at < p_at - interval '12 months'
      AND run.status <> 'ASKING';
    GET DIAGNOSTICS v_removed = ROW_COUNT;
    RETURN v_removed;
END $$;
COMMENT ON FUNCTION app.purge_accountant_ai_books_runs(uuid, timestamp with time zone) IS
    'Accountant AI (DL-282): night runs are kept 12 months; the checked notes are kept for good';

-- The morning report line: the counts of the day's night run, or NULL when it has not run.
CREATE FUNCTION app.accountant_ai_books_count(p_property uuid, p_day date) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
    SELECT jsonb_build_object('fix', run.fix_count, 'check', run.check_count,
        'info', run.info_count, 'run_on', run.run_on)
    FROM app.accountant_ai_books_runs AS run
    WHERE run.property_id = p_property AND run.run_on = p_day
$$;
COMMENT ON FUNCTION app.accountant_ai_books_count(uuid, date) IS
    'Accountant AI (DL-282): the counts of the day''s Books check night run, for the 07:30 morning report';

-- The month's cost now counts the night runs too (the month note adds its own in step 5).
CREATE OR REPLACE FUNCTION app.accountant_ai_month_cost(p_property_id uuid, p_at timestamptz) RETURNS bigint
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
    WITH month AS (
        SELECT timezone(property.timezone_name,
                date_trunc('month', timezone(property.timezone_name,
                    coalesce(p_at, statement_timestamp())))) AS starts,
            timezone(property.timezone_name,
                date_trunc('month', timezone(property.timezone_name,
                    coalesce(p_at, statement_timestamp()))) + interval '1 month') AS ends
        FROM app.properties AS property WHERE property.id = p_property_id
    )
    SELECT coalesce((
        SELECT coalesce((SELECT sum(reading.cost_micro_usd) FROM app.accountant_ai_readings AS reading
                         WHERE reading.property_id = p_property_id
                           AND reading.requested_at >= month.starts
                           AND reading.requested_at < month.ends), 0)
             + coalesce((SELECT sum(run.cost_micro_usd) FROM app.accountant_ai_books_runs AS run
                         WHERE run.property_id = p_property_id
                           AND run.started_at >= month.starts AND run.started_at < month.ends), 0)
        FROM month), 0)::bigint
$$;
"""


def upgrade() -> None:
    op.execute(SQL)
    for signature in APP_FUNCTIONS:
        op.execute(f"REVOKE ALL ON FUNCTION {signature} FROM PUBLIC")
        op.execute(f"GRANT EXECUTE ON FUNCTION {signature} TO prm_runtime")


def downgrade() -> None:
    raise RuntimeError("Accountant AI migration 20270913_470 is forward-only")
