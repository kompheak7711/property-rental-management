# ruff: noqa: E501
"""Accountant AI step 2: Read the bill (DL-281).

Owner (Accountant AI thread, phases 1 to 5 agreed 24 Nov 2026): on the Expense report, Bring the
bill, Record expense and supplier bill forms the person takes a photo and taps Read the bill. The
office job (the only part of the app that talks to Claude) reads the photo and fills supplier,
bill date, bill number, total, currency, a few items, a suggested account with its reason and the
Unit when the bill names one. The app checks what the AI read: whole cents, no minus amount, no
future date, a supplier, account and Unit that exist. A field that fails stays empty. The AI never
fills why the money was spent, how it was paid, which account paid it, or an approval. When the
Accountant AI is off or the month's limit is used, the reading is not made ("AI limit reached,
please type it").

1. `app.accountant_ai_readings`: one row per Read the bill tap: the photo, the form, the person,
   the state (WAITING, READING, DONE, UNREADABLE, LIMIT, OFF, FAILED), what the AI read after the
   checks, the tokens and the cost in micro-dollars. Kept 12 months, then deleted by
   `app.purge_accountant_ai_readings`. A photo removed after 30 days unsent leaves its reading
   (the photo link becomes empty) so the cost stays counted.
2. For the forms (the sender: `expenses.request` or `expenses.record`):
   `app.gl_bill_reading_state(property, actor)` (on, and the limit used),
   `app.gl_request_bill_reading(property, actor, photo, form)` (the same photo again gives the
   same reading, never a second cost) and `app.gl_bill_reading(property, actor, reading)` (the
   form asks every 2 seconds until it is finished).
3. For the office job (`telegram.operate`, like the other AI staff):
   `app.accountant_ai_claim_readings(property, actor, at, how many)`,
   `app.accountant_ai_reading_photo(property, actor, reading)`,
   `app.accountant_ai_bill_lists(property, actor)` (supplier names, spend accounts, Unit numbers:
   never a tenant's name, phone or ID) and
   `app.accountant_ai_finish_reading(property, actor, reading, state, why, read, tokens, cost,
   model)`, which checks every field.
4. `app.accountant_ai_month_cost(property, at)`: the Accountant AI's cost this month (Cambodia
   time); the Books check and the month note add theirs in steps 4 and 5.
5. `app.gl_bill_ai_read(property, actor, request, expense)`: what the AI read from the record's
   bill photo (the latest finished reading), for the approver's view ("AI said ... changed it");
   the same people see it as see the bill (`app.gl_bill_of`).

Technical shape by Claude under the owner's 2026-10-23 22:30 rule. No money record changes.
Additive, forward-only.
"""

from collections.abc import Sequence

from alembic import op

revision: str = "20270912_469"
down_revision: str | None = "20270911_468"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

APP_FUNCTIONS = (
    "app.accountant_ai_month_cost(uuid,timestamp with time zone)",
    "app.gl_bill_reading_state(uuid,uuid)",
    "app.gl_request_bill_reading(uuid,uuid,uuid,text)",
    "app.gl_bill_reading(uuid,uuid,uuid)",
    "app.accountant_ai_claim_readings(uuid,uuid,timestamp with time zone,integer)",
    "app.accountant_ai_reading_photo(uuid,uuid,uuid)",
    "app.accountant_ai_bill_lists(uuid,uuid)",
    "app.accountant_ai_finish_reading(uuid,uuid,uuid,text,text,jsonb,integer,integer,bigint,text)",
    "app.purge_accountant_ai_readings(uuid,timestamp with time zone)",
    "app.gl_bill_ai_read(uuid,uuid,uuid,uuid)",
)

SQL = r"""
CREATE TABLE app.accountant_ai_readings (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    property_id uuid NOT NULL REFERENCES app.properties(id) ON DELETE RESTRICT,
    photo_id uuid REFERENCES app.gl_bill_photos(id) ON DELETE SET NULL,
    form text NOT NULL CHECK (form IN ('URGENT_REPORT', 'BRING_BILL', 'RECORD_EXPENSE',
        'SUPPLIER_BILL')),
    status text NOT NULL CHECK (status IN ('WAITING', 'READING', 'DONE', 'UNREADABLE', 'LIMIT',
        'OFF', 'FAILED')),
    requested_by uuid NOT NULL REFERENCES app.actor_identities(actor_id) ON DELETE RESTRICT,
    requested_at timestamptz NOT NULL DEFAULT statement_timestamp() CHECK (isfinite(requested_at)),
    claimed_at timestamptz CHECK (claimed_at IS NULL OR isfinite(claimed_at)),
    attempts smallint NOT NULL DEFAULT 0 CHECK (attempts BETWEEN 0 AND 5),
    finished_at timestamptz CHECK (finished_at IS NULL OR isfinite(finished_at)),
    result jsonb CHECK (result IS NULL OR jsonb_typeof(result) = 'object'),
    why text CHECK (why IS NULL OR why IN ('BLURRED', 'NOT_A_BILL', 'TWO_TOTALS', 'OTHER',
        'REFUSED', 'NO_ANSWER', 'NO_KEY', 'API_ERROR', 'NO_PHOTO', 'TOO_OLD')),
    input_tokens integer NOT NULL DEFAULT 0 CHECK (input_tokens >= 0),
    output_tokens integer NOT NULL DEFAULT 0 CHECK (output_tokens >= 0),
    cost_micro_usd bigint NOT NULL DEFAULT 0 CHECK (cost_micro_usd >= 0),
    model text CHECK (model IS NULL OR length(model) BETWEEN 1 AND 100),
    CONSTRAINT accountant_ai_readings_finished
        CHECK ((status IN ('WAITING', 'READING')) = (finished_at IS NULL)),
    CONSTRAINT accountant_ai_readings_result CHECK ((status = 'DONE') = (result IS NOT NULL)),
    CONSTRAINT accountant_ai_readings_why
        CHECK (why IS NULL OR status IN ('UNREADABLE', 'FAILED'))
);
CREATE INDEX accountant_ai_readings_open_idx ON app.accountant_ai_readings (property_id, requested_at)
    WHERE status IN ('WAITING', 'READING');
CREATE INDEX accountant_ai_readings_month_idx ON app.accountant_ai_readings (property_id, requested_at);
CREATE INDEX accountant_ai_readings_photo_idx ON app.accountant_ai_readings (photo_id)
    WHERE photo_id IS NOT NULL;
COMMENT ON TABLE app.accountant_ai_readings IS
    'Accountant AI (DL-281): each Read the bill tap, what the AI read after the app''s checks, and its cost; kept 12 months';
REVOKE ALL ON TABLE app.accountant_ai_readings FROM PUBLIC, prm_runtime, prm_bootstrap;

-- The Accountant AI's cost in a month (Cambodia time), in micro-dollars.
CREATE FUNCTION app.accountant_ai_month_cost(p_property_id uuid, p_at timestamptz) RETURNS bigint
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
    SELECT coalesce(sum(reading.cost_micro_usd), 0)::bigint
    FROM app.properties AS property
    JOIN app.accountant_ai_readings AS reading ON reading.property_id = property.id
    WHERE property.id = p_property_id
      AND reading.requested_at >= timezone(property.timezone_name,
          date_trunc('month', timezone(property.timezone_name, coalesce(p_at, statement_timestamp()))))
      AND reading.requested_at < timezone(property.timezone_name,
          date_trunc('month', timezone(property.timezone_name, coalesce(p_at, statement_timestamp())))
          + interval '1 month')
$$;
COMMENT ON FUNCTION app.accountant_ai_month_cost(uuid, timestamp with time zone) IS
    'Accountant AI (DL-281): the cost of the month (Cambodia time) in micro-dollars';

-- On, and whether the month's limit is used: the form shows Read the bill only when on.
CREATE FUNCTION app.accountant_ai_limit_used(p_property uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
    SELECT app.accountant_ai_month_cost(p_property, NULL)
        >= (app.accountant_ai_settings(p_property) ->> 'monthly_limit_usd_cents')::bigint * 10000
$$;
REVOKE ALL ON FUNCTION app.accountant_ai_limit_used(uuid) FROM PUBLIC;

CREATE FUNCTION app.gl_bill_reading_state(p_property uuid, p_actor uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
    v_settings jsonb;
BEGIN
    IF p_property IS NULL THEN
        RAISE EXCEPTION 'Name the Property' USING ERRCODE = '22023';
    END IF;
    PERFORM app.gl_require_bill_sender(p_actor, p_property);
    v_settings := app.accountant_ai_settings(p_property);
    IF v_settings IS NULL THEN
        RAISE EXCEPTION 'The Property was not found' USING ERRCODE = 'P0002';
    END IF;
    RETURN jsonb_build_object('enabled', (v_settings ->> 'enabled')::boolean,
        'limit_used', app.accountant_ai_limit_used(p_property));
END $$;
COMMENT ON FUNCTION app.gl_bill_reading_state(uuid, uuid) IS
    'Accountant AI (DL-281): whether Read the bill is on and the month''s limit is used, for the Expense forms';

-- A reading as the form sees it.
CREATE FUNCTION app.accountant_ai_reading_json(p_reading uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
    SELECT jsonb_build_object('id', reading.id, 'photo_id', reading.photo_id,
        'form', reading.form, 'status', reading.status, 'why', reading.why,
        'result', reading.result, 'requested_at', reading.requested_at,
        'finished_at', reading.finished_at)
    FROM app.accountant_ai_readings AS reading WHERE reading.id = p_reading
$$;
REVOKE ALL ON FUNCTION app.accountant_ai_reading_json(uuid) FROM PUBLIC;

CREATE FUNCTION app.gl_request_bill_reading(p_property uuid, p_actor uuid, p_photo uuid, p_form text)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
    v_found uuid;
    v_waiting integer;
    v_status text := 'WAITING';
BEGIN
    IF p_property IS NULL OR p_photo IS NULL
       OR p_form IS NULL OR p_form NOT IN ('URGENT_REPORT', 'BRING_BILL', 'RECORD_EXPENSE', 'SUPPLIER_BILL') THEN
        RAISE EXCEPTION 'Name the photo and the form' USING ERRCODE = '22023';
    END IF;
    PERFORM app.gl_require_bill_sender(p_actor, p_property);
    IF p_form IN ('RECORD_EXPENSE', 'SUPPLIER_BILL') AND NOT app.gl_can(p_actor, p_property, 'expenses.record') THEN
        RAISE EXCEPTION 'This needs the right expenses.record' USING ERRCODE = '42501';
    END IF;
    -- Two taps at once give one reading.
    PERFORM pg_advisory_xact_lock(hashtextextended('accountant-ai-reading:' || p_photo::text, 0));
    PERFORM 1 FROM app.gl_bill_photos AS photo
    WHERE photo.id = p_photo AND photo.property_id = p_property AND photo.created_by = p_actor
      AND photo.linked_at IS NULL;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'The photo was not found, or it is already with a record'
            USING ERRCODE = '22023', HINT = 'PHOTO_NOT_FOUND';
    END IF;
    -- The same photo again gives the same reading (no second cost); a reading that was not made
    -- (off, limit) or failed may be asked again.
    SELECT reading.id INTO v_found FROM app.accountant_ai_readings AS reading
    WHERE reading.property_id = p_property AND reading.photo_id = p_photo
      AND reading.requested_by = p_actor
      AND reading.status IN ('WAITING', 'READING', 'DONE', 'UNREADABLE')
    ORDER BY reading.requested_at DESC LIMIT 1;
    IF v_found IS NOT NULL THEN
        RETURN app.accountant_ai_reading_json(v_found);
    END IF;
    SELECT count(*) INTO v_waiting FROM app.accountant_ai_readings AS reading
    WHERE reading.property_id = p_property AND reading.requested_by = p_actor
      AND reading.status IN ('WAITING', 'READING');
    IF v_waiting >= 5 THEN
        RAISE EXCEPTION 'Five bills are being read already; wait a moment'
            USING ERRCODE = '22023', HINT = 'TOO_MANY';
    END IF;
    IF NOT coalesce((app.accountant_ai_settings(p_property) ->> 'enabled')::boolean, false) THEN
        v_status := 'OFF';
    ELSIF app.accountant_ai_limit_used(p_property) THEN
        v_status := 'LIMIT';
    END IF;
    INSERT INTO app.accountant_ai_readings (property_id, photo_id, form, status, requested_by,
        finished_at)
    VALUES (p_property, p_photo, p_form, v_status, p_actor,
        CASE WHEN v_status = 'WAITING' THEN NULL ELSE statement_timestamp() END)
    RETURNING id INTO v_found;
    RETURN app.accountant_ai_reading_json(v_found);
END $$;
COMMENT ON FUNCTION app.gl_request_bill_reading(uuid, uuid, uuid, text) IS
    'Accountant AI (DL-281): Read the bill on a form: the office job reads the photo; off or at the limit, nothing is read';

CREATE FUNCTION app.gl_bill_reading(p_property uuid, p_actor uuid, p_reading uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
BEGIN
    IF p_property IS NULL OR p_reading IS NULL THEN
        RAISE EXCEPTION 'Name the reading' USING ERRCODE = '22023';
    END IF;
    PERFORM app.gl_require_bill_sender(p_actor, p_property);
    -- Only the person who asked sees the reading (it fills their form).
    PERFORM 1 FROM app.accountant_ai_readings AS reading
    WHERE reading.id = p_reading AND reading.property_id = p_property
      AND reading.requested_by = p_actor;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'The reading was not found' USING ERRCODE = 'P0002';
    END IF;
    RETURN app.accountant_ai_reading_json(p_reading);
END $$;
COMMENT ON FUNCTION app.gl_bill_reading(uuid, uuid, uuid) IS
    'Accountant AI (DL-281): a reading for the person who asked; the form asks until it is finished';

-- The office job takes the waiting readings. A reading waiting over 5 minutes (the office job was
-- not running) or taken twice without an answer is failed: the person types the bill.
CREATE FUNCTION app.accountant_ai_claim_readings(p_property uuid, p_actor uuid, p_at timestamptz,
    p_limit integer)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
    v_at timestamptz := coalesce(p_at, statement_timestamp());
    v_claimed jsonb;
BEGIN
    IF p_property IS NULL OR p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 10 OR NOT isfinite(v_at) THEN
        RAISE EXCEPTION 'Name the Property, the time and how many (1 to 10)' USING ERRCODE = '22023';
    END IF;
    PERFORM app.require_telegram_right(p_actor, 'telegram.operate', p_property);
    UPDATE app.accountant_ai_readings AS reading
    SET status = 'FAILED', why = CASE WHEN reading.status = 'WAITING' THEN 'TOO_OLD' ELSE 'NO_ANSWER' END,
        finished_at = v_at
    WHERE reading.property_id = p_property
      AND ((reading.status = 'WAITING' AND reading.requested_at < v_at - interval '5 minutes')
           OR (reading.status = 'READING' AND reading.claimed_at < v_at - interval '10 minutes'
               AND reading.attempts >= 2));
    IF NOT coalesce((app.accountant_ai_settings(p_property) ->> 'enabled')::boolean, false) THEN
        UPDATE app.accountant_ai_readings AS reading SET status = 'OFF', finished_at = v_at
        WHERE reading.property_id = p_property AND reading.status = 'WAITING';
        RETURN '[]'::jsonb;
    END IF;
    IF app.accountant_ai_limit_used(p_property) THEN
        UPDATE app.accountant_ai_readings AS reading SET status = 'LIMIT', finished_at = v_at
        WHERE reading.property_id = p_property AND reading.status = 'WAITING';
        RETURN '[]'::jsonb;
    END IF;
    WITH taken AS (
        SELECT reading.id FROM app.accountant_ai_readings AS reading
        WHERE reading.property_id = p_property
          AND (reading.status = 'WAITING'
               OR (reading.status = 'READING' AND reading.claimed_at < v_at - interval '10 minutes'))
        ORDER BY reading.requested_at, reading.id
        LIMIT p_limit
        FOR UPDATE SKIP LOCKED
    ), claimed AS (
        UPDATE app.accountant_ai_readings AS reading
        SET status = 'READING', claimed_at = v_at, attempts = reading.attempts + 1
        FROM taken WHERE reading.id = taken.id
        RETURNING reading.id, reading.form, reading.requested_at
    )
    SELECT coalesce(jsonb_agg(jsonb_build_object('id', claimed.id, 'form', claimed.form,
            'requested_at', claimed.requested_at) ORDER BY claimed.requested_at, claimed.id), '[]'::jsonb)
    INTO v_claimed FROM claimed;
    RETURN v_claimed;
END $$;
COMMENT ON FUNCTION app.accountant_ai_claim_readings(uuid, uuid, timestamp with time zone, integer) IS
    'Accountant AI (DL-281): the office job takes the waiting readings; off or at the limit, they finish unread';

CREATE FUNCTION app.accountant_ai_reading_photo(p_property uuid, p_actor uuid, p_reading uuid)
RETURNS bytea
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
    v_picture bytea;
BEGIN
    PERFORM app.require_telegram_right(p_actor, 'telegram.operate', p_property);
    SELECT photo.picture INTO v_picture
    FROM app.accountant_ai_readings AS reading
    JOIN app.gl_bill_photos AS photo ON photo.id = reading.photo_id
    WHERE reading.id = p_reading AND reading.property_id = p_property
      AND reading.status = 'READING';
    RETURN v_picture;
END $$;
COMMENT ON FUNCTION app.accountant_ai_reading_photo(uuid, uuid, uuid) IS
    'Accountant AI (DL-281): the bill photo of a reading the office job took';

-- What the AI may choose from: supplier names, the accounts an expense may go to, Unit numbers.
-- Never a tenant's name, phone or ID.
CREATE FUNCTION app.accountant_ai_bill_lists(p_property uuid, p_actor uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
BEGIN
    PERFORM app.require_telegram_right(p_actor, 'telegram.operate', p_property);
    RETURN (
        SELECT jsonb_build_object(
            'today', timezone(property.timezone_name, statement_timestamp())::date,
            'suppliers', (SELECT coalesce(jsonb_agg(listed.name ORDER BY listed.name), '[]'::jsonb)
                FROM (SELECT supplier.name FROM app.gl_suppliers AS supplier
                      WHERE supplier.property_id = property.id AND supplier.is_active
                      ORDER BY supplier.name LIMIT 300) AS listed),
            'accounts', (SELECT coalesce(jsonb_agg(jsonb_build_object('code', account.code,
                    'name', account.name_en, 'type', account.account_type)
                    ORDER BY account.code), '[]'::jsonb)
                FROM app.gl_accounts AS account
                WHERE account.property_id = property.id AND account.is_active
                  AND account.is_postable AND account.control_source IS NULL
                  AND NOT account.is_tax_locked AND account.cash_kind IS NULL
                  AND NOT account.is_contra
                  AND account.account_type IN ('EXPENSE', 'COST_OF_SALES', 'ASSET')),
            'units', (SELECT coalesce(jsonb_agg(unit.unit_number ORDER BY unit.unit_number), '[]'::jsonb)
                FROM app.units AS unit WHERE unit.property_id = property.id))
        FROM app.properties AS property WHERE property.id = p_property);
END $$;
COMMENT ON FUNCTION app.accountant_ai_bill_lists(uuid, uuid) IS
    'Accountant AI (DL-281): supplier names, spend accounts and Unit numbers the AI may choose from';

-- The office job saves what the AI read. Each field is checked; a field that fails stays empty
-- and is named in "dropped".
CREATE FUNCTION app.accountant_ai_finish_reading(p_property uuid, p_actor uuid, p_reading uuid,
    p_status text, p_why text, p_read jsonb, p_input_tokens integer, p_output_tokens integer,
    p_cost_micro_usd bigint, p_model text)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
    v_reading app.accountant_ai_readings%ROWTYPE;
    v_today date;
    v_dropped text[] := ARRAY[]::text[];
    v_text text;
    v_date date;
    v_currency text;
    v_total bigint;
    v_supplier app.gl_suppliers%ROWTYPE;
    v_account app.gl_accounts%ROWTYPE;
    v_unit_id uuid;
    v_unit_number text;
    v_items jsonb := '[]'::jsonb;
    v_item jsonb;
    v_result jsonb;
BEGIN
    IF p_property IS NULL OR p_reading IS NULL
       OR p_status IS NULL OR p_status NOT IN ('DONE', 'UNREADABLE', 'FAILED')
       OR (p_status = 'DONE') <> (p_read IS NOT NULL AND jsonb_typeof(p_read) = 'object')
       OR (p_status = 'DONE' AND p_why IS NOT NULL) OR (p_status <> 'DONE' AND p_why IS NULL)
       OR coalesce(p_input_tokens, -1) < 0 OR coalesce(p_output_tokens, -1) < 0
       OR coalesce(p_cost_micro_usd, -1) < 0 THEN
        RAISE EXCEPTION 'The reading''s answer is not complete' USING ERRCODE = '22023';
    END IF;
    PERFORM app.require_telegram_right(p_actor, 'telegram.operate', p_property);
    SELECT * INTO v_reading FROM app.accountant_ai_readings AS reading
    WHERE reading.id = p_reading AND reading.property_id = p_property FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'The reading was not found' USING ERRCODE = 'P0002';
    END IF;
    IF v_reading.status <> 'READING' THEN
        -- A late answer (the reading was failed meanwhile): only its cost is kept.
        UPDATE app.accountant_ai_readings AS reading
        SET input_tokens = reading.input_tokens + p_input_tokens,
            output_tokens = reading.output_tokens + p_output_tokens,
            cost_micro_usd = reading.cost_micro_usd + p_cost_micro_usd,
            model = coalesce(reading.model, nullif(btrim(left(p_model, 100)), ''))
        WHERE reading.id = p_reading;
        RETURN app.accountant_ai_reading_json(p_reading);
    END IF;
    IF p_status = 'DONE' THEN
        SELECT timezone(property.timezone_name, statement_timestamp())::date INTO v_today
        FROM app.properties AS property WHERE property.id = p_property;
        v_dropped := ARRAY(SELECT DISTINCT dropped.name FROM jsonb_array_elements_text(
            CASE WHEN jsonb_typeof(p_read -> 'dropped') = 'array' THEN p_read -> 'dropped'
                 ELSE '[]'::jsonb END) AS dropped(name)
            WHERE dropped.name IN ('supplier', 'bill_date', 'bill_number', 'total', 'items',
                'account', 'unit'));
        -- Supplier: one active supplier with exactly that name; the name as read stays for
        -- "New supplier".
        v_text := btrim(coalesce(p_read ->> 'supplier_match', ''));
        IF v_text <> '' THEN
            SELECT supplier.* INTO v_supplier FROM app.gl_suppliers AS supplier
            WHERE supplier.property_id = p_property AND supplier.is_active
              AND lower(supplier.name) = lower(v_text);
            IF NOT FOUND OR (SELECT count(*) FROM app.gl_suppliers AS supplier
                             WHERE supplier.property_id = p_property AND supplier.is_active
                               AND lower(supplier.name) = lower(v_text)) <> 1 THEN
                v_supplier := NULL;
                v_dropped := array_append(v_dropped, 'supplier');
            END IF;
        END IF;
        -- Bill date: a real date, not in the future, at most about a year ago.
        v_text := btrim(coalesce(p_read ->> 'bill_date', ''));
        IF v_text <> '' THEN
            BEGIN
                v_date := CASE WHEN v_text ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' THEN v_text::date END;
            EXCEPTION WHEN OTHERS THEN
                v_date := NULL;
            END;
            IF v_date IS NULL OR v_date > v_today OR v_date < v_today - 400 THEN
                v_date := NULL;
                v_dropped := array_append(v_dropped, 'bill_date');
            END IF;
        END IF;
        -- Total: a whole number of cents (USD) or riel (KHR), more than 0.
        v_currency := p_read ->> 'currency';
        IF jsonb_typeof(p_read -> 'total_minor') = 'number' THEN
            BEGIN
                v_total := (p_read ->> 'total_minor')::bigint;
            EXCEPTION WHEN OTHERS THEN
                v_total := NULL;
            END;
            IF v_currency IS NULL OR v_currency NOT IN ('USD', 'KHR') OR v_total IS NULL
               OR v_total < 1 OR (p_read ->> 'total_minor') !~ '^[0-9]+$'
               OR v_total > (CASE WHEN v_currency = 'KHR' THEN 1000000000000000 ELSE 10000000000000 END) THEN
                v_total := NULL;
                v_dropped := array_append(v_dropped, 'total');
            END IF;
        END IF;
        IF v_total IS NULL THEN
            v_currency := CASE WHEN v_currency IN ('USD', 'KHR') THEN v_currency END;
        END IF;
        v_text := btrim(coalesce(p_read ->> 'bill_number', ''));
        IF length(v_text) > 80 THEN
            v_text := '';
            v_dropped := array_append(v_dropped, 'bill_number');
        END IF;
        IF jsonb_typeof(p_read -> 'items') = 'array' THEN
            FOR v_item IN SELECT value FROM jsonb_array_elements(p_read -> 'items') LIMIT 10 LOOP
                IF jsonb_typeof(v_item) = 'string' AND btrim(v_item #>> '{}') <> '' THEN
                    v_items := v_items || to_jsonb(left(btrim(v_item #>> '{}'), 120));
                END IF;
            END LOOP;
        END IF;
        -- Account: one the forms accept for an expense.
        IF btrim(coalesce(p_read ->> 'account_code', '')) <> '' THEN
            SELECT account.* INTO v_account FROM app.gl_accounts AS account
            WHERE account.property_id = p_property AND account.code = btrim(p_read ->> 'account_code')
              AND account.is_active AND account.is_postable AND account.control_source IS NULL
              AND NOT account.is_tax_locked AND account.cash_kind IS NULL AND NOT account.is_contra
              AND account.account_type IN ('EXPENSE', 'COST_OF_SALES', 'ASSET');
            IF NOT FOUND THEN
                v_account := NULL;
                v_dropped := array_append(v_dropped, 'account');
            END IF;
        END IF;
        IF btrim(coalesce(p_read ->> 'unit_number', '')) <> '' THEN
            SELECT unit.id, unit.unit_number INTO v_unit_id, v_unit_number FROM app.units AS unit
            WHERE unit.property_id = p_property
              AND lower(btrim(unit.unit_number)) = lower(btrim(p_read ->> 'unit_number'))
            ORDER BY unit.unit_number LIMIT 1;
            IF v_unit_id IS NULL THEN
                v_dropped := array_append(v_dropped, 'unit');
            END IF;
        END IF;
        v_result := jsonb_build_object(
            'supplier_id', v_supplier.id,
            'supplier_name', v_supplier.name,
            'supplier_read', nullif(left(btrim(coalesce(p_read ->> 'supplier_name', '')), 200), ''),
            'bill_date', v_date,
            'bill_number', nullif(v_text, ''),
            'currency', v_currency,
            'total_minor', v_total,
            'items', v_items,
            'account_code', v_account.code,
            'account_name', v_account.name_en,
            'account_name_km', v_account.name_km,
            'account_reason', CASE WHEN v_account.id IS NOT NULL THEN
                nullif(left(btrim(coalesce(p_read ->> 'account_reason', '')), 300), '') END,
            'unit_id', v_unit_id,
            'unit_number', v_unit_number,
            'dropped', to_jsonb(ARRAY(SELECT DISTINCT unnest(v_dropped) ORDER BY 1)));
    END IF;
    UPDATE app.accountant_ai_readings AS reading
    SET status = p_status, why = p_why, result = v_result, finished_at = statement_timestamp(),
        input_tokens = reading.input_tokens + p_input_tokens,
        output_tokens = reading.output_tokens + p_output_tokens,
        cost_micro_usd = reading.cost_micro_usd + p_cost_micro_usd,
        model = coalesce(nullif(btrim(left(p_model, 100)), ''), reading.model)
    WHERE reading.id = p_reading;
    RETURN app.accountant_ai_reading_json(p_reading);
END $$;
COMMENT ON FUNCTION app.accountant_ai_finish_reading(uuid, uuid, uuid, text, text, jsonb, integer, integer, bigint, text) IS
    'Accountant AI (DL-281): the office job saves what the AI read; every field is checked and a field that fails stays empty';

CREATE FUNCTION app.purge_accountant_ai_readings(p_property uuid, p_at timestamptz)
RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
    v_removed integer;
BEGIN
    IF p_property IS NULL OR p_at IS NULL OR NOT isfinite(p_at) THEN
        RAISE EXCEPTION 'The clean-up needs the Property and the time' USING ERRCODE = '22023';
    END IF;
    DELETE FROM app.accountant_ai_readings AS reading
    WHERE reading.property_id = p_property AND reading.finished_at IS NOT NULL
      AND reading.requested_at < p_at - interval '12 months';
    GET DIAGNOSTICS v_removed = ROW_COUNT;
    RETURN v_removed;
END $$;
COMMENT ON FUNCTION app.purge_accountant_ai_readings(uuid, timestamp with time zone) IS
    'Accountant AI (DL-281): readings are kept 12 months, then deleted';

-- The approver's view: what the AI read from the record's bill, next to what was sent.
-- `app.gl_bill_of` checks who may see the bill and names its photos.
CREATE FUNCTION app.gl_bill_ai_read(p_property uuid, p_actor uuid, p_request uuid, p_expense uuid)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
    v_bill jsonb := app.gl_bill_of(p_property, p_actor, p_request, p_expense);
    v_reading app.accountant_ai_readings%ROWTYPE;
BEGIN
    SELECT reading.* INTO v_reading FROM app.accountant_ai_readings AS reading
    WHERE reading.property_id = p_property AND reading.status = 'DONE'
      AND reading.photo_id IN (SELECT (photo ->> 'id')::uuid
                               FROM jsonb_array_elements(v_bill -> 'photos') AS photo)
    ORDER BY reading.finished_at DESC, reading.id DESC
    LIMIT 1;
    IF NOT FOUND THEN
        RETURN NULL;
    END IF;
    RETURN jsonb_build_object('reading_id', v_reading.id, 'photo_id', v_reading.photo_id,
        'form', v_reading.form, 'read_at', v_reading.finished_at, 'result', v_reading.result);
END $$;
COMMENT ON FUNCTION app.gl_bill_ai_read(uuid, uuid, uuid, uuid) IS
    'Accountant AI (DL-281): what the AI read from a record''s bill photo, for those who see the bill';
"""


def upgrade() -> None:
    op.execute(SQL)
    for signature in APP_FUNCTIONS:
        op.execute(f"REVOKE ALL ON FUNCTION {signature} FROM PUBLIC")
        op.execute(f"GRANT EXECUTE ON FUNCTION {signature} TO prm_runtime")


def downgrade() -> None:
    raise RuntimeError("Accountant AI migration 20270912_469 is forward-only")
