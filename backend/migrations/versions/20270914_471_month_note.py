# ruff: noqa: E501
"""Accountant AI step 5: the Month note (DL-283).

Owner (Accountant AI thread, phases 1 to 5 agreed 24 Nov 2026): when a month is closed, the AI
writes a short note of at most 200 words in plain English: profit against last month and the
budget, the biggest cost changes, cash and bank at month end, money customers owe, and 1 to 3
things to watch. The app works out every number; the AI only writes the words. The app finds
every number in the words and checks it against the numbers it gave: one wrong number, and the
note is stopped (not shown). A shown note is on that month's Financial statements (Profit and
loss) and goes to the Owner in the AI Manager bot. When the note is stopped or could not be
written, the Owner may tap "Write again". Off or at the month's limit, no note is written.

1. `app.accountant_ai_month_notes`: each try of a month's note: the numbers the app gave
   (`facts`), the words, how many numbers were checked, the number that did not match, the AI
   tokens and cost. A finished try cannot change or go; notes are kept for good (12 a year).
2. `app.accountant_ai_month_facts(period)` (internal): the numbers of a closed month from the
   books, the same reads the Financial statements use: Income, costs and profit of the month and
   the month before; the approved budget of the month; the 3 biggest cost changes; each cash and
   bank account at month end; Customer debt at month end; the Invoices unpaid 61 days or more on
   the day the note is written (Units and Invoice numbers are not given, only the count); the
   expense accounts over their budget by more than the Budget warning. No tenant names.
3. For the page (`accountant_ai.books_check`): `app.gl_month_note(property, actor, month)`; for
   the Owner (`accountant_ai.manage`): `app.gl_month_note_again(property, actor, month,
   request)` (audited `accountant_ai.month_note.again`).
4. For the office job (`telegram.operate`): `app.accountant_ai_start_month_note(property, actor,
   at)` (a try waiting after "Write again", else a month closed in the last 7 days with no note
   yet; NULL when nothing waits) and `app.accountant_ai_finish_month_note(...)`.
5. For the AI Manager bot: `app.accountant_ai_month_notes_to_send(property, at)` (the notes shown
   in the last 7 days; the AI Manager history keeps each one once).
6. `app.accountant_ai_month_cost` adds the month notes' cost.

Technical shape by Claude under the owner's 2026-10-23 22:30 rule. No money record changes.
Additive, forward-only.
"""

from collections.abc import Sequence

from alembic import op

revision: str = "20270914_471"
down_revision: str | None = "20270913_470"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

APP_FUNCTIONS = (
    "app.gl_month_note(uuid,uuid,date)",
    "app.gl_month_note_again(uuid,uuid,date,uuid)",
    "app.accountant_ai_start_month_note(uuid,uuid,timestamp with time zone)",
    "app.accountant_ai_finish_month_note(uuid,uuid,uuid,text,text,text,integer,text,integer,integer,bigint,text)",
    "app.accountant_ai_month_notes_to_send(uuid,timestamp with time zone)",
)

SQL = r"""
CREATE TABLE app.accountant_ai_month_notes (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    property_id uuid NOT NULL REFERENCES app.properties(id) ON DELETE RESTRICT,
    period_id uuid NOT NULL,
    month date NOT NULL CHECK (extract(day FROM month) = 1),
    try_no smallint NOT NULL CHECK (try_no BETWEEN 1 AND 10),
    asked_by uuid REFERENCES app.actor_identities(actor_id) ON DELETE RESTRICT,
    request_id uuid UNIQUE,
    asked_at timestamptz NOT NULL DEFAULT statement_timestamp() CHECK (isfinite(asked_at)),
    started_at timestamptz CHECK (started_at IS NULL OR isfinite(started_at)),
    finished_at timestamptz CHECK (finished_at IS NULL OR isfinite(finished_at)),
    status text NOT NULL CHECK (status IN ('WAITING', 'ASKING', 'SHOWN', 'STOPPED', 'NO_AI', 'FAILED')),
    why text CHECK (why IS NULL OR why IN ('OFF', 'LIMIT', 'NO_KEY', 'API_ERROR', 'REFUSED',
        'NO_ANSWER', 'TOO_OLD', 'NUMBER', 'TOO_LONG')),
    facts jsonb CHECK (facts IS NULL OR jsonb_typeof(facts) = 'object'),
    words text CHECK (words IS NULL OR char_length(btrim(words)) BETWEEN 1 AND 4000),
    numbers_checked integer CHECK (numbers_checked IS NULL OR numbers_checked >= 0),
    wrong_number text CHECK (wrong_number IS NULL OR char_length(wrong_number) BETWEEN 1 AND 40),
    input_tokens integer NOT NULL DEFAULT 0 CHECK (input_tokens >= 0),
    output_tokens integer NOT NULL DEFAULT 0 CHECK (output_tokens >= 0),
    cost_micro_usd bigint NOT NULL DEFAULT 0 CHECK (cost_micro_usd >= 0),
    model text CHECK (model IS NULL OR length(model) BETWEEN 1 AND 100),
    CONSTRAINT accountant_ai_month_notes_period_fkey FOREIGN KEY (period_id, property_id)
        REFERENCES app.gl_periods(id, property_id) ON DELETE RESTRICT,
    CONSTRAINT accountant_ai_month_notes_try UNIQUE (period_id, try_no),
    CONSTRAINT accountant_ai_month_notes_asker CHECK ((asked_by IS NULL) = (request_id IS NULL)),
    CONSTRAINT accountant_ai_month_notes_finished
        CHECK ((status IN ('WAITING', 'ASKING')) = (finished_at IS NULL)),
    CONSTRAINT accountant_ai_month_notes_started CHECK ((status = 'WAITING') = (started_at IS NULL)),
    CONSTRAINT accountant_ai_month_notes_why
        CHECK ((why IS NULL) = (status IN ('WAITING', 'ASKING', 'SHOWN'))),
    CONSTRAINT accountant_ai_month_notes_shown CHECK (status <> 'SHOWN'
        OR (words IS NOT NULL AND numbers_checked IS NOT NULL AND facts IS NOT NULL)),
    CONSTRAINT accountant_ai_month_notes_stopped CHECK ((status = 'STOPPED')
        = (why IS NOT NULL AND why IN ('NUMBER', 'TOO_LONG'))),
    CONSTRAINT accountant_ai_month_notes_wrong CHECK (wrong_number IS NULL OR why = 'NUMBER')
);
CREATE UNIQUE INDEX accountant_ai_month_notes_one_open ON app.accountant_ai_month_notes (period_id)
    WHERE status IN ('WAITING', 'ASKING');
CREATE UNIQUE INDEX accountant_ai_month_notes_one_shown ON app.accountant_ai_month_notes (period_id)
    WHERE status = 'SHOWN';
CREATE INDEX accountant_ai_month_notes_asked_idx ON app.accountant_ai_month_notes (property_id, asked_at);
COMMENT ON TABLE app.accountant_ai_month_notes IS
    'Accountant AI (DL-283): each try of a closed month''s note: the numbers the app gave, the AI''s words, the number check and the cost; a finished try is kept for good';
REVOKE ALL ON TABLE app.accountant_ai_month_notes FROM PUBLIC, prm_runtime, prm_bootstrap;

-- A try waits, then asks the AI, then ends once; after that it never changes or goes.
CREATE FUNCTION app.accountant_ai_month_note_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
    IF TG_OP = 'DELETE' OR TG_OP = 'TRUNCATE' THEN
        RAISE EXCEPTION 'A month note is kept for good' USING ERRCODE = '55000';
    END IF;
    IF OLD.status NOT IN ('WAITING', 'ASKING') THEN
        RAISE EXCEPTION 'This month note is finished and cannot change' USING ERRCODE = '55000';
    END IF;
    IF NEW.id <> OLD.id OR NEW.property_id <> OLD.property_id OR NEW.period_id <> OLD.period_id
        OR NEW.month <> OLD.month OR NEW.try_no <> OLD.try_no
        OR NEW.asked_by IS DISTINCT FROM OLD.asked_by
        OR NEW.request_id IS DISTINCT FROM OLD.request_id OR NEW.asked_at <> OLD.asked_at THEN
        RAISE EXCEPTION 'Who asked for a month note and when cannot change' USING ERRCODE = '55000';
    END IF;
    RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION app.accountant_ai_month_note_guard() FROM PUBLIC;
CREATE TRIGGER accountant_ai_month_notes_guard BEFORE UPDATE OR DELETE
    ON app.accountant_ai_month_notes FOR EACH ROW EXECUTE FUNCTION app.accountant_ai_month_note_guard();
CREATE TRIGGER accountant_ai_month_notes_no_truncate BEFORE TRUNCATE
    ON app.accountant_ai_month_notes FOR EACH STATEMENT EXECUTE FUNCTION app.accountant_ai_month_note_guard();

-- The numbers of a month, from the books, in whole cents (internal). The office job gives the AI
-- only these, and checks every number of the note against them.
CREATE FUNCTION app.accountant_ai_month_facts(p_period uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
    v_period app.gl_periods%ROWTYPE;
    v_zone text;
    v_today date;
    v_first date;
    v_last date;
    v_before_first date;
    v_before_last date;
    v_year app.gl_fiscal_years%ROWTYPE;
    v_budget uuid;
    v_month_no integer;
    v_budget_pct bigint;
    v_budget_min bigint;
    v_result jsonb;
BEGIN
    SELECT period.* INTO v_period FROM app.gl_periods AS period WHERE period.id = p_period;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Month was not found' USING ERRCODE = 'P0002';
    END IF;
    SELECT property.timezone_name INTO STRICT v_zone FROM app.properties AS property
    WHERE property.id = v_period.property_id;
    v_today := timezone(v_zone, statement_timestamp())::date;
    v_first := v_period.starts_on;
    v_last := v_period.ends_on;
    v_before_first := (v_first - interval '1 month')::date;
    v_before_last := v_first - 1;

    SELECT year.* INTO v_year FROM app.gl_fiscal_years AS year
    WHERE year.id = v_period.fiscal_year_id;
    SELECT chosen.id INTO v_budget FROM app.gl_budgets AS chosen
    WHERE chosen.fiscal_year_id = v_period.fiscal_year_id AND chosen.status = 'APPROVED'
    ORDER BY chosen.version DESC LIMIT 1;
    v_month_no := (extract(year FROM v_first)::integer - extract(year FROM v_year.starts_on)::integer) * 12
        + extract(month FROM v_first)::integer - extract(month FROM v_year.starts_on)::integer + 1;
    v_budget_pct := coalesce(app.gl_rule_on('BUDGET_PCT', v_last), 1000);
    v_budget_min := coalesce(app.gl_rule_on('BUDGET_MIN', v_last), 5000);

    WITH this AS (
        SELECT pl.section, pl.account_id, pl.amount_cents
        FROM app.gl_profit_and_loss(v_period.property_id, v_first, v_last) AS pl
    ), before AS (
        SELECT pl.section, pl.account_id, pl.amount_cents
        FROM app.gl_profit_and_loss(v_period.property_id, v_before_first, v_before_last) AS pl
    ), changes AS (
        SELECT account.name_en AS account, coalesce(now_cost.amount_cents, 0) AS cents,
            coalesce(then_cost.amount_cents, 0) AS last_cents,
            coalesce(now_cost.amount_cents, 0) - coalesce(then_cost.amount_cents, 0) AS change_cents
        FROM (SELECT * FROM this WHERE this.section <> 'INCOME') AS now_cost
        FULL JOIN (SELECT * FROM before WHERE before.section <> 'INCOME') AS then_cost
            ON then_cost.account_id = now_cost.account_id
        JOIN app.gl_accounts AS account
            ON account.id = coalesce(now_cost.account_id, then_cost.account_id)
    ), budget AS (
        SELECT account.account_type, line.account_id, sum(line.amount_cents)::bigint AS cents
        FROM app.gl_budget_lines AS line
        JOIN app.gl_accounts AS account ON account.id = line.account_id
        WHERE line.budget_id = v_budget AND line.month_no = v_month_no
          AND account.account_type IN ('INCOME', 'COST_OF_SALES', 'EXPENSE')
        GROUP BY account.account_type, line.account_id
    ), over AS (
        SELECT account.name_en AS account, budget.cents AS budget_cents,
            coalesce(this.amount_cents, 0) AS cents,
            coalesce(this.amount_cents, 0) - budget.cents AS over_cents
        FROM budget
        JOIN app.gl_accounts AS account ON account.id = budget.account_id
        LEFT JOIN this ON this.account_id = budget.account_id
        WHERE budget.account_type <> 'INCOME'
          AND coalesce(this.amount_cents, 0) - budget.cents > v_budget_min
          AND (coalesce(this.amount_cents, 0) - budget.cents)::numeric * 10000
              > v_budget_pct::numeric * budget.cents
    ), balances AS (
        SELECT account.name_en, account.code, account.cash_kind, account.control_source,
            balance.balance_cents
        FROM app.gl_account_balances(v_period.property_id, v_last) AS balance
        JOIN app.gl_accounts AS account ON account.id = balance.account_id
        WHERE account.cash_kind IS NOT NULL
           OR account.control_source IN ('INVOICES', 'LATE_CHARGES')
    ), old AS (
        SELECT source.invoice_id, sum(source.balance_usd_cents) AS cents
        FROM app.customer_ledger_balance_sources AS source
        JOIN app.invoices AS invoice ON invoice.id = source.invoice_id
        WHERE source.property_id = v_period.property_id AND source.balance_kind = 'INVOICE'
          AND source.balance_usd_cents > 0 AND invoice.due_date <= v_today - 61
        GROUP BY source.invoice_id
    )
    SELECT jsonb_build_object(
        'month', v_first,
        'last_month', v_before_first,
        'month_end', v_last,
        'written_on', v_today,
        'income_cents', coalesce((SELECT sum(this.amount_cents) FROM this WHERE this.section = 'INCOME'), 0)::bigint,
        'costs_cents', coalesce((SELECT sum(this.amount_cents) FROM this WHERE this.section <> 'INCOME'), 0)::bigint,
        'last_income_cents', coalesce((SELECT sum(before.amount_cents) FROM before WHERE before.section = 'INCOME'), 0)::bigint,
        'last_costs_cents', coalesce((SELECT sum(before.amount_cents) FROM before WHERE before.section <> 'INCOME'), 0)::bigint,
        'biggest_income', (
            SELECT jsonb_build_object('account', account.name_en, 'cents', this.amount_cents)
            FROM this JOIN app.gl_accounts AS account ON account.id = this.account_id
            WHERE this.section = 'INCOME' AND this.amount_cents > 0
            ORDER BY this.amount_cents DESC, account.code LIMIT 1),
        'budget', (
            SELECT jsonb_build_object(
                'income_cents', coalesce(sum(budget.cents) FILTER (WHERE budget.account_type = 'INCOME'), 0)::bigint,
                'costs_cents', coalesce(sum(budget.cents) FILTER (WHERE budget.account_type <> 'INCOME'), 0)::bigint)
            FROM budget HAVING count(*) > 0),
        'cost_changes', coalesce((
            SELECT jsonb_agg(to_jsonb(top) ORDER BY abs(top.change_cents) DESC, top.account)
            FROM (SELECT changes.* FROM changes WHERE changes.change_cents <> 0
                  ORDER BY abs(changes.change_cents) DESC, changes.account LIMIT 3) AS top), '[]'::jsonb),
        'money_accounts', coalesce((
            SELECT jsonb_agg(jsonb_build_object('account', balances.name_en, 'cents', balances.balance_cents)
                ORDER BY balances.code)
            FROM balances WHERE balances.cash_kind IS NOT NULL AND balances.balance_cents <> 0), '[]'::jsonb),
        'customers_owe_cents', coalesce((SELECT sum(balances.balance_cents) FROM balances
            WHERE balances.control_source IN ('INVOICES', 'LATE_CHARGES')), 0)::bigint,
        'old_invoices', jsonb_build_object('count', (SELECT count(*) FROM old),
            'cents', coalesce((SELECT round(sum(old.cents)) FROM old), 0)::bigint),
        'over_budget', coalesce((
            SELECT jsonb_agg(to_jsonb(top) ORDER BY top.over_cents DESC, top.account)
            FROM (SELECT over.* FROM over ORDER BY over.over_cents DESC, over.account LIMIT 3) AS top),
            '[]'::jsonb))
    INTO v_result;
    RETURN v_result;
END $$;
REVOKE ALL ON FUNCTION app.accountant_ai_month_facts(uuid) FROM PUBLIC;
COMMENT ON FUNCTION app.accountant_ai_month_facts(uuid) IS
    'Accountant AI (DL-283): the numbers of a month from the books, in whole cents, the only numbers the AI may write in the month note';

-- The month note of a month for the Financial statements page: the newest try.
CREATE FUNCTION app.gl_month_note(p_property uuid, p_actor uuid, p_month date) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
    v_period app.gl_periods%ROWTYPE;
    v_note app.accountant_ai_month_notes%ROWTYPE;
    v_settings jsonb;
BEGIN
    IF p_property IS NULL OR p_month IS NULL THEN
        RAISE EXCEPTION 'Name the Property and the month' USING ERRCODE = '22023';
    END IF;
    PERFORM app.gl_require(p_actor, p_property, 'accountant_ai.books_check');
    v_settings := app.accountant_ai_settings(p_property);
    SELECT period.* INTO v_period FROM app.gl_periods AS period
    WHERE period.property_id = p_property AND period.period_no <= 12
      AND period.starts_on = date_trunc('month', p_month)::date;
    IF FOUND THEN
        SELECT note.* INTO v_note FROM app.accountant_ai_month_notes AS note
        WHERE note.period_id = v_period.id ORDER BY note.try_no DESC LIMIT 1;
    END IF;
    RETURN jsonb_build_object(
        'month', date_trunc('month', p_month)::date,
        'closed', coalesce(v_period.status = 'CLOSED', false),
        'closed_at', v_period.closed_at,
        'enabled', coalesce((v_settings ->> 'enabled')::boolean, false),
        'limit_used', app.accountant_ai_limit_used(p_property),
        'note', CASE WHEN v_note.id IS NULL THEN NULL ELSE jsonb_build_object(
            'id', v_note.id, 'try_no', v_note.try_no, 'status', v_note.status, 'why', v_note.why,
            -- The words show only when every number matched.
            'words', CASE WHEN v_note.status = 'SHOWN' THEN v_note.words END,
            'numbers_checked', v_note.numbers_checked,
            'wrong_number', v_note.wrong_number,
            'asked_at', v_note.asked_at, 'finished_at', v_note.finished_at,
            'asked_by_name', (SELECT person.display_name FROM app.user_accounts AS person
                              WHERE person.actor_id = v_note.asked_by),
            'cost_micro_usd', v_note.cost_micro_usd) END);
END $$;
COMMENT ON FUNCTION app.gl_month_note(uuid, uuid, date) IS
    'Accountant AI (DL-283): the month note of a month for the Financial statements page; the words only when every number matched';

-- "Write again" (the Owner): a new try for a closed month with no note shown.
CREATE FUNCTION app.gl_month_note_again(p_property uuid, p_actor uuid, p_month date, p_request uuid)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
    v_period app.gl_periods%ROWTYPE;
    v_note app.accountant_ai_month_notes%ROWTYPE;
    v_zone text;
    v_tries integer;
BEGIN
    IF p_property IS NULL OR p_month IS NULL OR p_request IS NULL THEN
        RAISE EXCEPTION 'Name the month and the request' USING ERRCODE = '22023';
    END IF;
    PERFORM app.gl_require(p_actor, p_property, 'accountant_ai.manage');
    SELECT note.* INTO v_note FROM app.accountant_ai_month_notes AS note
    WHERE note.request_id = p_request;
    IF FOUND THEN
        IF v_note.property_id <> p_property OR v_note.month <> date_trunc('month', p_month)::date
            OR v_note.asked_by <> p_actor THEN
            RAISE EXCEPTION 'This request was used for another month' USING ERRCODE = '22023';
        END IF;
        RETURN jsonb_build_object('id', v_note.id, 'try_no', v_note.try_no, 'status', v_note.status);
    END IF;
    SELECT period.* INTO v_period FROM app.gl_periods AS period
    WHERE period.property_id = p_property AND period.period_no <= 12
      AND period.starts_on = date_trunc('month', p_month)::date
    FOR UPDATE;
    IF NOT FOUND OR v_period.status <> 'CLOSED' THEN
        RAISE EXCEPTION 'A month note is written after the month is closed'
            USING ERRCODE = '22023', HINT = 'NOT_CLOSED';
    END IF;
    IF NOT coalesce((app.accountant_ai_settings(p_property) ->> 'enabled')::boolean, false) THEN
        RAISE EXCEPTION 'The Accountant AI is off. Turn it on in Settings first'
            USING ERRCODE = '22023', HINT = 'AI_OFF';
    END IF;
    IF app.accountant_ai_limit_used(p_property) THEN
        RAISE EXCEPTION 'This month''s AI limit is reached' USING ERRCODE = '22023', HINT = 'LIMIT';
    END IF;
    SELECT note.* INTO v_note FROM app.accountant_ai_month_notes AS note
    WHERE note.period_id = v_period.id AND note.status IN ('WAITING', 'ASKING', 'SHOWN')
    ORDER BY note.try_no DESC LIMIT 1;
    IF FOUND THEN
        IF v_note.status = 'SHOWN' THEN
            RAISE EXCEPTION 'This month''s note is shown already' USING ERRCODE = '22023',
                HINT = 'NOTE_SHOWN';
        END IF;
        RAISE EXCEPTION 'The AI is writing this month''s note now' USING ERRCODE = '22023',
            HINT = 'WRITING';
    END IF;
    SELECT count(*) INTO v_tries FROM app.accountant_ai_month_notes AS note
    WHERE note.period_id = v_period.id;
    IF v_tries >= 10 THEN
        RAISE EXCEPTION 'This month''s note was tried 10 times. Please read the reports instead'
            USING ERRCODE = '22023', HINT = 'TOO_MANY';
    END IF;
    INSERT INTO app.accountant_ai_month_notes (property_id, period_id, month, try_no, asked_by,
        request_id, status)
    VALUES (p_property, v_period.id, v_period.starts_on, v_tries + 1, p_actor, p_request, 'WAITING')
    RETURNING * INTO v_note;
    SELECT property.timezone_name INTO STRICT v_zone FROM app.properties AS property
    WHERE property.id = p_property;
    INSERT INTO app.audit_events(id, occurred_at, business_date, actor_id, action, entity_type,
        entity_id, reason, authorization_reference, property_id, previous_state, resulting_state,
        correlation_id, source, outcome, authorization_evidence)
    VALUES (gen_random_uuid(), statement_timestamp(),
        timezone(v_zone, statement_timestamp())::date, p_actor,
        'accountant_ai.month_note.again', 'accountant_ai_month_notes', v_note.id,
        'Write the month note again', 'accountant_ai.manage', p_property, NULL,
        jsonb_build_object('month', v_note.month, 'try_no', v_note.try_no),
        p_request, 'API', 'SUCCEEDED', jsonb_build_object('capability', 'accountant_ai.manage'));
    RETURN jsonb_build_object('id', v_note.id, 'try_no', v_note.try_no, 'status', v_note.status);
END $$;
COMMENT ON FUNCTION app.gl_month_note_again(uuid, uuid, date, uuid) IS
    'Accountant AI (DL-283): the Owner asks for a closed month''s note again (none shown, none being written, at most 10 tries); audited';

-- The office job, every run: a try waiting after "Write again", else a month closed in the last
-- 7 days with no note yet. Off or at the limit, the try ends without the AI.
CREATE FUNCTION app.accountant_ai_start_month_note(p_property uuid, p_actor uuid, p_at timestamptz)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
    v_at timestamptz := coalesce(p_at, statement_timestamp());
    v_note app.accountant_ai_month_notes%ROWTYPE;
    v_period uuid;
BEGIN
    IF p_property IS NULL OR NOT isfinite(v_at) THEN
        RAISE EXCEPTION 'Name the Property and the time' USING ERRCODE = '22023';
    END IF;
    PERFORM app.require_telegram_right(p_actor, 'telegram.operate', p_property);
    IF NOT EXISTS (SELECT 1 FROM app.properties AS property WHERE property.id = p_property) THEN
        RAISE EXCEPTION 'Property was not found' USING ERRCODE = 'P0002';
    END IF;
    -- A try that waited for the AI over 15 minutes ends without a note.
    UPDATE app.accountant_ai_month_notes AS note
    SET status = 'FAILED', why = 'TOO_OLD', finished_at = v_at
    WHERE note.property_id = p_property AND note.status = 'ASKING'
      AND note.started_at < v_at - interval '15 minutes';
    SELECT note.* INTO v_note FROM app.accountant_ai_month_notes AS note
    WHERE note.property_id = p_property AND note.status = 'WAITING'
    ORDER BY note.asked_at, note.id LIMIT 1
    FOR UPDATE SKIP LOCKED;
    IF NOT FOUND THEN
        SELECT period.id INTO v_period FROM app.gl_periods AS period
        WHERE period.property_id = p_property AND period.period_no <= 12
          AND period.status = 'CLOSED' AND period.closed_at >= v_at - interval '7 days'
          AND period.closed_at <= v_at
          AND NOT EXISTS (SELECT 1 FROM app.accountant_ai_month_notes AS note
                          WHERE note.period_id = period.id)
        ORDER BY period.starts_on LIMIT 1;
        IF v_period IS NULL THEN
            RETURN NULL;
        END IF;
        INSERT INTO app.accountant_ai_month_notes (property_id, period_id, month, try_no, asked_at,
            status)
        SELECT p_property, period.id, period.starts_on, 1, v_at, 'WAITING'
        FROM app.gl_periods AS period WHERE period.id = v_period
        ON CONFLICT DO NOTHING
        RETURNING * INTO v_note;
        IF v_note.id IS NULL THEN
            RETURN NULL;
        END IF;
    END IF;
    IF NOT coalesce((app.accountant_ai_settings(p_property) ->> 'enabled')::boolean, false) THEN
        UPDATE app.accountant_ai_month_notes AS note
        SET status = 'NO_AI', why = 'OFF', started_at = v_at, finished_at = v_at
        WHERE note.id = v_note.id RETURNING * INTO v_note;
    ELSIF app.accountant_ai_limit_used(p_property) THEN
        UPDATE app.accountant_ai_month_notes AS note
        SET status = 'NO_AI', why = 'LIMIT', started_at = v_at, finished_at = v_at
        WHERE note.id = v_note.id RETURNING * INTO v_note;
    ELSE
        UPDATE app.accountant_ai_month_notes AS note
        SET status = 'ASKING', started_at = v_at,
            facts = app.accountant_ai_month_facts(note.period_id)
        WHERE note.id = v_note.id RETURNING * INTO v_note;
    END IF;
    RETURN jsonb_build_object('id', v_note.id, 'month', v_note.month, 'try_no', v_note.try_no,
        'status', v_note.status, 'why', v_note.why,
        'facts', CASE WHEN v_note.status = 'ASKING' THEN v_note.facts END);
END $$;
COMMENT ON FUNCTION app.accountant_ai_start_month_note(uuid, uuid, timestamp with time zone) IS
    'Accountant AI (DL-283): the office job starts the next month note (after Write again, or a month closed in the last 7 days); NULL when nothing waits';

CREATE FUNCTION app.accountant_ai_finish_month_note(p_property uuid, p_actor uuid, p_note uuid,
    p_status text, p_why text, p_words text, p_numbers_checked integer, p_wrong_number text,
    p_input_tokens integer, p_output_tokens integer, p_cost bigint, p_model text)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
    v_note app.accountant_ai_month_notes%ROWTYPE;
    v_words text := nullif(btrim(coalesce(p_words, '')), '');
BEGIN
    IF p_property IS NULL OR p_note IS NULL OR p_status IS NULL
        OR p_status NOT IN ('SHOWN', 'STOPPED', 'FAILED')
        OR (p_status = 'SHOWN') <> (p_why IS NULL)
        OR (p_status = 'STOPPED' AND p_why NOT IN ('NUMBER', 'TOO_LONG'))
        OR (p_status = 'FAILED' AND p_why NOT IN ('NO_KEY', 'API_ERROR', 'REFUSED', 'NO_ANSWER'))
        OR (p_status IN ('SHOWN', 'STOPPED') AND (v_words IS NULL OR p_numbers_checked IS NULL))
        OR (p_wrong_number IS NOT NULL AND p_why IS DISTINCT FROM 'NUMBER')
        OR coalesce(p_numbers_checked, 0) < 0
        OR coalesce(p_input_tokens, 0) < 0 OR coalesce(p_output_tokens, 0) < 0
        OR coalesce(p_cost, 0) < 0
    THEN
        RAISE EXCEPTION 'The month note answer is invalid' USING ERRCODE = '22023';
    END IF;
    PERFORM app.require_telegram_right(p_actor, 'telegram.operate', p_property);
    SELECT note.* INTO v_note FROM app.accountant_ai_month_notes AS note
    WHERE note.id = p_note AND note.property_id = p_property FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Month note was not found' USING ERRCODE = 'P0002';
    END IF;
    IF v_note.status <> 'ASKING' THEN
        RAISE EXCEPTION 'This month note is finished already' USING ERRCODE = '55000';
    END IF;
    UPDATE app.accountant_ai_month_notes AS note
    SET status = p_status, why = p_why, finished_at = statement_timestamp(),
        words = CASE WHEN p_status = 'FAILED' THEN NULL ELSE v_words END,
        numbers_checked = CASE WHEN p_status = 'FAILED' THEN NULL ELSE p_numbers_checked END,
        wrong_number = left(nullif(btrim(coalesce(p_wrong_number, '')), ''), 40),
        input_tokens = coalesce(p_input_tokens, 0), output_tokens = coalesce(p_output_tokens, 0),
        cost_micro_usd = coalesce(p_cost, 0), model = nullif(btrim(coalesce(p_model, '')), '')
    WHERE note.id = v_note.id
    RETURNING * INTO v_note;
    RETURN jsonb_build_object('id', v_note.id, 'status', v_note.status, 'why', v_note.why);
END $$;
COMMENT ON FUNCTION app.accountant_ai_finish_month_note(uuid, uuid, uuid, text, text, text, integer, text, integer, integer, bigint, text) IS
    'Accountant AI (DL-283): the office job saves the month note (shown, or stopped by the number check) or why it failed, and the cost';

-- The notes shown in the last 7 days, for the AI Manager bot (its history keeps each one once).
CREATE FUNCTION app.accountant_ai_month_notes_to_send(p_property uuid, p_at timestamptz) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
    SELECT coalesce(jsonb_agg(jsonb_build_object('id', note.id, 'month', note.month,
            'words', note.words, 'numbers_checked', note.numbers_checked,
            'finished_at', note.finished_at)
        ORDER BY note.finished_at, note.id), '[]'::jsonb)
    FROM app.accountant_ai_month_notes AS note
    WHERE note.property_id = p_property AND note.status = 'SHOWN'
      AND note.finished_at >= coalesce(p_at, statement_timestamp()) - interval '7 days'
$$;
COMMENT ON FUNCTION app.accountant_ai_month_notes_to_send(uuid, timestamp with time zone) IS
    'Accountant AI (DL-283): the month notes shown in the last 7 days, for the Owner in the AI Manager bot';

-- The month's cost now counts the month notes too.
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
             + coalesce((SELECT sum(note.cost_micro_usd) FROM app.accountant_ai_month_notes AS note
                         WHERE note.property_id = p_property_id
                           AND note.started_at >= month.starts AND note.started_at < month.ends), 0)
        FROM month), 0)::bigint
$$;
"""


def upgrade() -> None:
    op.execute(SQL)
    for signature in APP_FUNCTIONS:
        op.execute(f"REVOKE ALL ON FUNCTION {signature} FROM PUBLIC")
        op.execute(f"GRANT EXECUTE ON FUNCTION {signature} TO prm_runtime")


def downgrade() -> None:
    raise RuntimeError("Accountant AI migration 20270914_471 is forward-only")
