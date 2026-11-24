# ruff: noqa: E501
"""Accountant AI step 1: bill photos, "No bill" and the repeated bill check (DL-281).

Owner (Accountant AI thread, 24 Nov 2026, "all recommended"):
- A photo of the bill is kept with the record and never deleted. A form that holds a bill (an
  Expense report, a bill brought back, an expense recorded straight, so also a supplier bill)
  needs a photo, or "No bill" with a reason. The rule starts for new forms; no old record needs a
  photo.
- A repeated bill (the same supplier and amount within `EXPENSE_REPEAT_DAYS` days, or the same
  bill number) gives a warning; to send it anyway the sender gives a reason. The app finds the
  repeats itself; the AI only writes words later.

1. `app.gl_bill_photos`: each photo (a JPEG the app makes from the upload, at most 1600 pixels a
   side, without the camera's details), uploaded first and then joined to its record once. A
   photo with a record is never changed or deleted. A photo never joined to a record (a form not
   sent) is removed after 30 days by `app.gl_purge_unlinked_bill_photos`.
2. `app.gl_bill_checks`: one row per record with a bill, written when the form is sent: the
   number of photos or the "No bill" reason, the bill number of an Expense report, the repeats
   found and the reason to send it anyway. Never changed.
3. `app.gl_add_bill_photo(property, actor, picture, width, height)`: the sender's upload (right
   `expenses.request` or `expenses.record`); the same picture again gives the same photo.
4. `app.gl_repeated_bills(property, actor, supplier, currency, amount, riel amount, spent on,
   bill number, skip request, skip expense)`: the records the bill repeats, for the form's
   warning.
5. `app.gl_attach_bill(property, actor, request, expense, photos, no-bill reason, bill number,
   repeat reason, correlation)`: joins the photos (or the "No bill" reason) to the Expense report
   or expense made in the SAME transaction by the same person; refuses a repeated bill without a
   reason (HINT `REPEATED_BILL`, DETAIL the repeats as JSON); audited `ledger.bill.added`.
6. `app.gl_bill_photo(property, actor, photo)`: the JPEG, for its sender and for those who see
   the ledger or approve, record or check expenses. `app.gl_bill_of(property, actor, request,
   expense)`: a record's photos, "No bill" reason and repeats (an expense from a request also
   shows the request's photos).

Technical shape by Claude under the owner's 2026-10-23 22:30 rule. No money record changes.
Additive, forward-only.
"""

from collections.abc import Sequence

from alembic import op

revision: str = "20270911_468"
down_revision: str | None = "20270910_467"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

APP_FUNCTIONS = (
    "app.gl_add_bill_photo(uuid,uuid,bytea,integer,integer)",
    "app.gl_repeated_bills(uuid,uuid,uuid,text,bigint,bigint,date,text,uuid,uuid)",
    "app.gl_attach_bill(uuid,uuid,uuid,uuid,uuid[],text,text,text,uuid)",
    "app.gl_bill_photo(uuid,uuid,uuid)",
    "app.gl_bill_of(uuid,uuid,uuid,uuid)",
    "app.gl_purge_unlinked_bill_photos(uuid,timestamp with time zone)",
)

SQL = r"""
CREATE TABLE app.gl_bill_photos (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    property_id uuid NOT NULL REFERENCES app.properties(id) ON DELETE RESTRICT,
    picture bytea NOT NULL CHECK (octet_length(picture) BETWEEN 100 AND 3145728),
    sha256 text NOT NULL CHECK (sha256 ~ '^[0-9a-f]{64}$'),
    width integer NOT NULL CHECK (width BETWEEN 100 AND 1600),
    height integer NOT NULL CHECK (height BETWEEN 100 AND 1600),
    created_at timestamptz NOT NULL DEFAULT statement_timestamp() CHECK (isfinite(created_at)),
    created_by uuid NOT NULL REFERENCES app.actor_identities(actor_id) ON DELETE RESTRICT,
    expense_request_id uuid REFERENCES app.gl_expense_requests(id) ON DELETE RESTRICT,
    expense_id uuid REFERENCES app.gl_expenses(id) ON DELETE RESTRICT,
    linked_at timestamptz CHECK (linked_at IS NULL OR isfinite(linked_at)),
    CONSTRAINT gl_bill_photos_one_record CHECK (num_nonnulls(expense_request_id, expense_id) <= 1),
    CONSTRAINT gl_bill_photos_linked
        CHECK ((linked_at IS NULL) = (expense_request_id IS NULL AND expense_id IS NULL)),
    CONSTRAINT gl_bill_photos_jpeg CHECK (substring(picture FROM 1 FOR 3) = '\xffd8ff'::bytea)
);
CREATE INDEX gl_bill_photos_request_idx ON app.gl_bill_photos (expense_request_id)
    WHERE expense_request_id IS NOT NULL;
CREATE INDEX gl_bill_photos_expense_idx ON app.gl_bill_photos (expense_id)
    WHERE expense_id IS NOT NULL;
CREATE INDEX gl_bill_photos_waiting_idx ON app.gl_bill_photos (property_id, created_by, created_at)
    WHERE linked_at IS NULL;
COMMENT ON TABLE app.gl_bill_photos IS
    'Accountant AI (DL-281): bill photos, joined once to an Expense report or an expense and then never changed or deleted';

-- A photo is joined to its record once; after that it is never changed. Only the purge of
-- photos never joined to a record may delete.
CREATE FUNCTION app.reject_gl_bill_photo_change() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
    IF TG_OP = 'DELETE' AND OLD.linked_at IS NULL
        AND current_setting('app.gl_bill_photo_purge', true) = 'on' THEN
        RETURN OLD;
    END IF;
    IF TG_OP = 'UPDATE' AND OLD.linked_at IS NULL AND NEW.linked_at IS NOT NULL
        AND (NEW.id, NEW.property_id, NEW.picture, NEW.sha256, NEW.width, NEW.height,
             NEW.created_at, NEW.created_by)
            IS NOT DISTINCT FROM
            (OLD.id, OLD.property_id, OLD.picture, OLD.sha256, OLD.width, OLD.height,
             OLD.created_at, OLD.created_by) THEN
        RETURN NEW;
    END IF;
    RAISE EXCEPTION 'A bill photo is never changed' USING ERRCODE = '55000';
END $$;
REVOKE ALL ON FUNCTION app.reject_gl_bill_photo_change() FROM PUBLIC;
CREATE TRIGGER gl_bill_photos_keep BEFORE UPDATE OR DELETE ON app.gl_bill_photos
    FOR EACH ROW EXECUTE FUNCTION app.reject_gl_bill_photo_change();
CREATE TRIGGER gl_bill_photos_reject_truncate BEFORE TRUNCATE ON app.gl_bill_photos
    FOR EACH STATEMENT EXECUTE FUNCTION app.reject_gl_bill_photo_change();
REVOKE ALL ON TABLE app.gl_bill_photos FROM PUBLIC, prm_runtime, prm_bootstrap;

CREATE TABLE app.gl_bill_checks (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    property_id uuid NOT NULL REFERENCES app.properties(id) ON DELETE RESTRICT,
    expense_request_id uuid UNIQUE REFERENCES app.gl_expense_requests(id) ON DELETE RESTRICT,
    expense_id uuid UNIQUE REFERENCES app.gl_expenses(id) ON DELETE RESTRICT,
    photo_count integer NOT NULL CHECK (photo_count BETWEEN 0 AND 5),
    no_bill_reason text
        CHECK (no_bill_reason IS NULL OR char_length(btrim(no_bill_reason)) BETWEEN 1 AND 500),
    bill_number text
        CHECK (bill_number IS NULL OR char_length(btrim(bill_number)) BETWEEN 1 AND 80),
    repeat_of jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(repeat_of) = 'array'),
    repeat_reason text
        CHECK (repeat_reason IS NULL OR char_length(btrim(repeat_reason)) BETWEEN 1 AND 500),
    created_at timestamptz NOT NULL DEFAULT statement_timestamp() CHECK (isfinite(created_at)),
    created_by uuid NOT NULL REFERENCES app.actor_identities(actor_id) ON DELETE RESTRICT,
    CONSTRAINT gl_bill_checks_one_record CHECK (num_nonnulls(expense_request_id, expense_id) = 1),
    CONSTRAINT gl_bill_checks_photo_or_reason CHECK ((photo_count = 0) = (no_bill_reason IS NOT NULL)),
    CONSTRAINT gl_bill_checks_repeat_reason
        CHECK ((jsonb_array_length(repeat_of) = 0) = (repeat_reason IS NULL))
);
COMMENT ON TABLE app.gl_bill_checks IS
    'Accountant AI (DL-281): the bill of a record when its form was sent (photos or the No bill reason, the repeats and the reason to send anyway); never changed';

CREATE FUNCTION app.reject_gl_bill_check_change() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
    RAISE EXCEPTION 'A bill check is never changed' USING ERRCODE = '55000';
END $$;
REVOKE ALL ON FUNCTION app.reject_gl_bill_check_change() FROM PUBLIC;
CREATE TRIGGER gl_bill_checks_keep BEFORE UPDATE OR DELETE ON app.gl_bill_checks
    FOR EACH ROW EXECUTE FUNCTION app.reject_gl_bill_check_change();
CREATE TRIGGER gl_bill_checks_reject_truncate BEFORE TRUNCATE ON app.gl_bill_checks
    FOR EACH STATEMENT EXECUTE FUNCTION app.reject_gl_bill_check_change();
REVOKE ALL ON TABLE app.gl_bill_checks FROM PUBLIC, prm_runtime, prm_bootstrap;
GRANT SELECT ON TABLE app.gl_bill_checks TO prm_runtime;

-- Who sees bills: those who see the ledger or approve, record or check expenses.
CREATE FUNCTION app.gl_sees_bills(p_actor uuid, p_property uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
    SELECT EXISTS (SELECT 1 FROM app.actor_capability_grants(p_actor) AS grant_row
                   WHERE grant_row.property_id = p_property
                     AND grant_row.capability_id IN ('ledger.read', 'expenses.approve',
                         'expenses.record', 'accountant_ai.books_check'))
$$;
REVOKE ALL ON FUNCTION app.gl_sees_bills(uuid, uuid) FROM PUBLIC;

-- Who sends a bill: those who send Expense reports or record expenses.
CREATE FUNCTION app.gl_require_bill_sender(p_actor uuid, p_property uuid) RETURNS void
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
BEGIN
    IF p_actor IS NULL OR NOT (app.gl_can(p_actor, p_property, 'expenses.request')
                               OR app.gl_can(p_actor, p_property, 'expenses.record')) THEN
        RAISE EXCEPTION 'This needs the right expenses.request' USING ERRCODE = '42501';
    END IF;
END $$;
REVOKE ALL ON FUNCTION app.gl_require_bill_sender(uuid, uuid) FROM PUBLIC;

CREATE FUNCTION app.gl_add_bill_photo(p_property uuid, p_actor uuid, p_picture bytea,
    p_width integer, p_height integer)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
    v_sha text;
    v_id uuid;
    v_waiting integer;
BEGIN
    IF p_property IS NULL OR p_picture IS NULL OR p_width IS NULL OR p_height IS NULL THEN
        RAISE EXCEPTION 'The photo is not complete' USING ERRCODE = '22023';
    END IF;
    PERFORM app.gl_require_bill_sender(p_actor, p_property);
    v_sha := encode(sha256(p_picture), 'hex');
    -- The same picture again (a second tap) gives the same photo.
    SELECT photo.id INTO v_id FROM app.gl_bill_photos AS photo
    WHERE photo.property_id = p_property AND photo.created_by = p_actor
      AND photo.linked_at IS NULL AND photo.sha256 = v_sha
    ORDER BY photo.created_at LIMIT 1;
    IF v_id IS NULL THEN
        SELECT count(*) INTO v_waiting FROM app.gl_bill_photos AS photo
        WHERE photo.property_id = p_property AND photo.created_by = p_actor
          AND photo.linked_at IS NULL;
        IF v_waiting >= 30 THEN
            RAISE EXCEPTION 'Too many photos wait for a form; send or close a form first'
                USING ERRCODE = '22023', HINT = 'TOO_MANY';
        END IF;
        BEGIN
            INSERT INTO app.gl_bill_photos (property_id, picture, sha256, width, height, created_by)
            VALUES (p_property, p_picture, v_sha, p_width, p_height, p_actor)
            RETURNING id INTO v_id;
        EXCEPTION WHEN check_violation THEN
            RAISE EXCEPTION 'The photo is not a JPEG of the right size' USING ERRCODE = '22023',
                HINT = 'OUT_OF_RANGE';
        END;
    END IF;
    RETURN (SELECT jsonb_build_object('id', photo.id, 'width', photo.width, 'height', photo.height,
            'size_bytes', octet_length(photo.picture), 'added_at', photo.created_at)
        FROM app.gl_bill_photos AS photo WHERE photo.id = v_id);
END $$;
COMMENT ON FUNCTION app.gl_add_bill_photo(uuid, uuid, bytea, integer, integer) IS
    'Accountant AI (DL-281): the sender uploads a bill photo (a JPEG); joined to the record when the form is sent';

-- The records a bill repeats: the same supplier and amount (in the bill''s own currency) within
-- the repeat days, or the same bill number (when a supplier is on both, the same supplier).
-- Expenses that are not void, and Expense reports not refused, void or posted yet.
CREATE FUNCTION app.gl_find_repeated_bills(p_property uuid, p_supplier uuid, p_currency text,
    p_amount_cents bigint, p_original_minor bigint, p_spent_on date, p_bill_number text,
    p_skip_request uuid, p_skip_expense uuid)
RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
    WITH wanted AS (
        SELECT coalesce(p_currency, 'USD') AS currency,
            CASE WHEN coalesce(p_currency, 'USD') = 'KHR' THEN p_original_minor
                 ELSE p_amount_cents END AS amount,
            lower(nullif(btrim(coalesce(p_bill_number, '')), '')) AS bill,
            coalesce(app.business_rule_value('EXPENSE_REPEAT_DAYS',
                coalesce(p_spent_on, app.gl_today(p_property))), 3)::integer AS days
    ), found AS (
        SELECT 'EXPENSE'::text AS kind, expense.id, expense.expense_number AS number,
            expense.expense_date AS spent_on, expense.amount_cents, expense.original_currency,
            expense.original_amount_minor, expense.supplier_id,
            CASE WHEN wanted.bill IS NOT NULL AND lower(btrim(expense.bill_number)) = wanted.bill
                THEN 'SAME_BILL_NUMBER' ELSE 'SAME_SUPPLIER_AMOUNT' END AS why
        FROM app.gl_expenses AS expense CROSS JOIN wanted
        WHERE expense.property_id = p_property AND expense.status <> 'VOID'
          AND expense.id IS DISTINCT FROM p_skip_expense
          AND (p_skip_request IS NULL OR expense.expense_request_id IS DISTINCT FROM p_skip_request)
          AND ((p_supplier IS NOT NULL AND p_spent_on IS NOT NULL
                AND expense.supplier_id = p_supplier
                AND expense.original_currency = wanted.currency
                AND CASE WHEN expense.original_currency = 'KHR' THEN expense.original_amount_minor
                         ELSE expense.amount_cents END = wanted.amount
                AND abs(expense.expense_date - p_spent_on) <= wanted.days)
            OR (wanted.bill IS NOT NULL AND lower(btrim(expense.bill_number)) = wanted.bill
                AND (p_supplier IS NULL OR expense.supplier_id IS NULL
                     OR expense.supplier_id = p_supplier)))
        UNION ALL
        SELECT 'EXPENSE_REQUEST'::text, request.id, request.request_number, request.spent_on,
            request.amount_cents, request.original_currency, request.original_amount_minor,
            request.supplier_id,
            CASE WHEN wanted.bill IS NOT NULL AND lower(btrim(bill_check.bill_number)) = wanted.bill
                THEN 'SAME_BILL_NUMBER' ELSE 'SAME_SUPPLIER_AMOUNT' END
        FROM app.gl_expense_requests AS request
        CROSS JOIN wanted
        LEFT JOIN app.gl_bill_checks AS bill_check ON bill_check.expense_request_id = request.id
        WHERE request.property_id = p_property AND request.request_kind = 'URGENT_REPORT'
          AND request.status NOT IN ('VOID', 'REFUSED')
          AND request.id IS DISTINCT FROM p_skip_request
          AND NOT EXISTS (SELECT 1 FROM app.gl_expenses AS posted
                          WHERE posted.expense_request_id = request.id)
          AND ((p_supplier IS NOT NULL AND p_spent_on IS NOT NULL
                AND request.supplier_id = p_supplier
                AND request.original_currency = wanted.currency
                AND CASE WHEN request.original_currency = 'KHR' THEN request.original_amount_minor
                         ELSE request.amount_cents END = wanted.amount
                AND abs(request.spent_on - p_spent_on) <= wanted.days)
            OR (wanted.bill IS NOT NULL AND lower(btrim(bill_check.bill_number)) = wanted.bill
                AND (p_supplier IS NULL OR request.supplier_id IS NULL
                     OR request.supplier_id = p_supplier)))
    ), chosen AS (
        SELECT * FROM found ORDER BY spent_on DESC, number DESC LIMIT 10
    )
    SELECT coalesce(jsonb_agg(jsonb_build_object('kind', chosen.kind, 'id', chosen.id,
            'number', chosen.number, 'spent_on', chosen.spent_on,
            'amount_cents', chosen.amount_cents, 'currency', chosen.original_currency,
            'original_amount_minor', chosen.original_amount_minor,
            'supplier_name', supplier.name, 'why', chosen.why)
        ORDER BY chosen.spent_on DESC, chosen.number DESC), '[]'::jsonb)
    FROM chosen LEFT JOIN app.gl_suppliers AS supplier ON supplier.id = chosen.supplier_id
$$;
REVOKE ALL ON FUNCTION app.gl_find_repeated_bills(uuid, uuid, text, bigint, bigint, date, text, uuid, uuid) FROM PUBLIC;

CREATE FUNCTION app.gl_repeated_bills(p_property uuid, p_actor uuid, p_supplier uuid,
    p_currency text, p_amount_cents bigint, p_original_minor bigint, p_spent_on date,
    p_bill_number text, p_skip_request uuid, p_skip_expense uuid)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
BEGIN
    PERFORM app.gl_require_bill_sender(p_actor, p_property);
    IF coalesce(p_currency, 'USD') NOT IN ('USD', 'KHR') THEN
        RAISE EXCEPTION 'The currency is USD or KHR' USING ERRCODE = '22023';
    END IF;
    RETURN app.gl_find_repeated_bills(p_property, p_supplier, p_currency, p_amount_cents,
        p_original_minor, p_spent_on, p_bill_number, p_skip_request, p_skip_expense);
END $$;
COMMENT ON FUNCTION app.gl_repeated_bills(uuid, uuid, uuid, text, bigint, bigint, date, text, uuid, uuid) IS
    'Accountant AI (DL-281): the records a bill repeats (same supplier and amount within the repeat days, or the same bill number), for the form''s warning';

CREATE FUNCTION app.gl_attach_bill(p_property uuid, p_actor uuid, p_request uuid,
    p_expense uuid, p_photos uuid[], p_no_bill_reason text, p_bill_number text,
    p_repeat_reason text, p_correlation uuid)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
    v_photos uuid[] := coalesce(p_photos, '{}'::uuid[]);
    v_no_bill text := nullif(btrim(coalesce(p_no_bill_reason, '')), '');
    v_bill text := nullif(btrim(coalesce(p_bill_number, '')), '');
    v_repeat_reason text := nullif(btrim(coalesce(p_repeat_reason, '')), '');
    v_request app.gl_expense_requests%ROWTYPE;
    v_expense app.gl_expenses%ROWTYPE;
    v_supplier uuid;
    v_currency text;
    v_amount bigint;
    v_minor bigint;
    v_spent date;
    v_skip_request uuid;
    v_found integer;
    v_matches jsonb;
    v_result jsonb;
BEGIN
    IF p_property IS NULL OR p_actor IS NULL OR num_nonnulls(p_request, p_expense) <> 1 THEN
        RAISE EXCEPTION 'The bill goes with one Expense report or one expense'
            USING ERRCODE = '22023';
    END IF;
    IF cardinality(v_photos) > 5 OR array_position(v_photos, NULL) IS NOT NULL
        OR (SELECT count(DISTINCT photo) FROM unnest(v_photos) AS photo) <> cardinality(v_photos)
    THEN
        RAISE EXCEPTION 'A bill has at most 5 different photos' USING ERRCODE = '22023';
    END IF;
    IF (cardinality(v_photos) = 0) = (v_no_bill IS NULL) THEN
        RAISE EXCEPTION 'Add a photo of the bill, or choose No bill and give the reason'
            USING ERRCODE = '22023', HINT = 'BILL_NEEDED';
    END IF;
    IF char_length(coalesce(v_no_bill, '')) > 500 OR char_length(coalesce(v_bill, '')) > 80
        OR char_length(coalesce(v_repeat_reason, '')) > 500 THEN
        RAISE EXCEPTION 'The reason or the bill number is too long' USING ERRCODE = '22023';
    END IF;
    IF p_request IS NOT NULL THEN
        SELECT * INTO v_request FROM app.gl_expense_requests AS request
        WHERE request.id = p_request AND request.property_id = p_property FOR UPDATE;
        IF NOT FOUND THEN
            RAISE EXCEPTION 'The Expense report was not found' USING ERRCODE = 'P0002';
        END IF;
        IF v_request.created_by <> p_actor OR v_request.created_at < transaction_timestamp() THEN
            RAISE EXCEPTION 'The bill goes with the form when it is sent' USING ERRCODE = '55000';
        END IF;
        IF v_request.request_kind <> 'URGENT_REPORT' THEN
            RAISE EXCEPTION 'A request before spending has no bill yet; the bill comes when it is brought back'
                USING ERRCODE = '22023';
        END IF;
        v_supplier := v_request.supplier_id;
        v_currency := v_request.original_currency;
        v_amount := v_request.amount_cents;
        v_minor := v_request.original_amount_minor;
        v_spent := v_request.spent_on;
        v_skip_request := v_request.id;
    ELSE
        SELECT * INTO v_expense FROM app.gl_expenses AS expense
        WHERE expense.id = p_expense AND expense.property_id = p_property FOR UPDATE;
        IF NOT FOUND THEN
            RAISE EXCEPTION 'The expense was not found' USING ERRCODE = 'P0002';
        END IF;
        IF v_expense.created_by <> p_actor OR v_expense.created_at < transaction_timestamp() THEN
            RAISE EXCEPTION 'The bill goes with the form when it is sent' USING ERRCODE = '55000';
        END IF;
        IF v_bill IS NOT NULL AND v_bill IS DISTINCT FROM v_expense.bill_number THEN
            RAISE EXCEPTION 'The bill number is the one on the expense' USING ERRCODE = '22023';
        END IF;
        v_bill := v_expense.bill_number;
        v_supplier := v_expense.supplier_id;
        v_currency := v_expense.original_currency;
        v_amount := v_expense.amount_cents;
        v_minor := v_expense.original_amount_minor;
        v_spent := v_expense.expense_date;
        v_skip_request := v_expense.expense_request_id;
    END IF;
    IF EXISTS (SELECT 1 FROM app.gl_bill_checks AS bill_check
               WHERE bill_check.expense_request_id = p_request
                  OR bill_check.expense_id = p_expense) THEN
        RAISE EXCEPTION 'The bill of this record was already added' USING ERRCODE = '55000';
    END IF;
    -- The photos: the sender's own uploads of this Property, not with a record yet.
    PERFORM 1 FROM app.gl_bill_photos AS photo WHERE photo.id = ANY (v_photos) FOR UPDATE;
    SELECT count(*) INTO v_found FROM app.gl_bill_photos AS photo
    WHERE photo.id = ANY (v_photos) AND photo.property_id = p_property
      AND photo.created_by = p_actor AND photo.linked_at IS NULL;
    IF v_found <> cardinality(v_photos) THEN
        RAISE EXCEPTION 'A photo was not found, or it is already with another record'
            USING ERRCODE = '22023', HINT = 'PHOTO_NOT_FOUND';
    END IF;
    v_matches := app.gl_find_repeated_bills(p_property, v_supplier, v_currency, v_amount,
        v_minor, v_spent, v_bill, v_skip_request, p_expense);
    IF jsonb_array_length(v_matches) > 0 AND v_repeat_reason IS NULL THEN
        RAISE EXCEPTION 'This bill looks like one already recorded; give a reason to send it'
            USING ERRCODE = '22023', HINT = 'REPEATED_BILL', DETAIL = v_matches::text;
    END IF;
    IF jsonb_array_length(v_matches) = 0 THEN
        v_repeat_reason := NULL;
    END IF;
    INSERT INTO app.gl_bill_checks (property_id, expense_request_id, expense_id, photo_count,
        no_bill_reason, bill_number, repeat_of, repeat_reason, created_by)
    VALUES (p_property, p_request, p_expense, cardinality(v_photos), v_no_bill,
        CASE WHEN p_request IS NOT NULL THEN v_bill END, v_matches, v_repeat_reason, p_actor);
    UPDATE app.gl_bill_photos SET expense_request_id = p_request, expense_id = p_expense,
        linked_at = statement_timestamp()
    WHERE id = ANY (v_photos);
    v_result := jsonb_build_object('photo_ids', to_jsonb(v_photos),
        'no_bill_reason', v_no_bill, 'repeat_of', v_matches, 'repeat_reason', v_repeat_reason);
    PERFORM app.gl_audit(p_property, p_actor, 'ledger.bill.added',
        CASE WHEN p_request IS NOT NULL THEN 'gl_expense_request' ELSE 'gl_expense' END,
        coalesce(p_request, p_expense),
        coalesce(v_no_bill, CASE WHEN v_repeat_reason IS NOT NULL THEN v_repeat_reason END,
            'Bill photo added'),
        p_correlation, v_result);
    RETURN v_result;
END $$;
COMMENT ON FUNCTION app.gl_attach_bill(uuid, uuid, uuid, uuid, uuid[], text, text, text, uuid) IS
    'Accountant AI (DL-281): joins the bill photos, or the No bill reason, to the Expense report or expense sent in the same transaction; a repeated bill needs a reason; audited';

CREATE FUNCTION app.gl_bill_photo(p_property uuid, p_actor uuid, p_photo uuid) RETURNS bytea
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
    v_photo app.gl_bill_photos%ROWTYPE;
BEGIN
    SELECT * INTO v_photo FROM app.gl_bill_photos AS photo
    WHERE photo.id = p_photo AND photo.property_id = p_property;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'The photo was not found' USING ERRCODE = 'P0002';
    END IF;
    IF p_actor IS NULL OR (v_photo.created_by <> p_actor
                           AND NOT app.gl_sees_bills(p_actor, p_property)) THEN
        RAISE EXCEPTION 'This needs the right ledger.read' USING ERRCODE = '42501';
    END IF;
    RETURN v_photo.picture;
END $$;
COMMENT ON FUNCTION app.gl_bill_photo(uuid, uuid, uuid) IS
    'Accountant AI (DL-281): the JPEG of a bill photo, for its sender and those who see the ledger or approve, record or check expenses';

CREATE FUNCTION app.gl_bill_of(p_property uuid, p_actor uuid, p_request uuid, p_expense uuid)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
    v_request uuid := p_request;
    v_owner uuid;
    v_check app.gl_bill_checks%ROWTYPE;
    v_request_check app.gl_bill_checks%ROWTYPE;
BEGIN
    IF num_nonnulls(p_request, p_expense) <> 1 THEN
        RAISE EXCEPTION 'Name one Expense request or one expense' USING ERRCODE = '22023';
    END IF;
    IF p_request IS NOT NULL THEN
        SELECT request.requested_by INTO v_owner FROM app.gl_expense_requests AS request
        WHERE request.id = p_request AND request.property_id = p_property;
    ELSE
        SELECT expense.expense_request_id, expense.created_by INTO v_request, v_owner
        FROM app.gl_expenses AS expense
        WHERE expense.id = p_expense AND expense.property_id = p_property;
    END IF;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'The record was not found' USING ERRCODE = 'P0002';
    END IF;
    IF p_actor IS NULL OR (v_owner IS DISTINCT FROM p_actor
                           AND NOT app.gl_sees_bills(p_actor, p_property)) THEN
        RAISE EXCEPTION 'This needs the right ledger.read' USING ERRCODE = '42501';
    END IF;
    SELECT * INTO v_check FROM app.gl_bill_checks AS bill_check
    WHERE (p_request IS NOT NULL AND bill_check.expense_request_id = p_request)
       OR (p_expense IS NOT NULL AND bill_check.expense_id = p_expense);
    IF p_expense IS NOT NULL AND v_request IS NOT NULL THEN
        SELECT * INTO v_request_check FROM app.gl_bill_checks AS bill_check
        WHERE bill_check.expense_request_id = v_request;
    END IF;
    RETURN jsonb_build_object(
        'photos', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', photo.id,
                'width', photo.width, 'height', photo.height,
                'size_bytes', octet_length(photo.picture), 'added_at', photo.created_at,
                'added_by', photo.created_by, 'from_request', photo.expense_request_id IS NOT NULL
                    AND p_expense IS NOT NULL)
                ORDER BY photo.linked_at, photo.created_at, photo.id), '[]'::jsonb)
            FROM app.gl_bill_photos AS photo
            WHERE (p_request IS NOT NULL AND photo.expense_request_id = p_request)
               OR (p_expense IS NOT NULL AND (photo.expense_id = p_expense
                   OR (v_request IS NOT NULL AND photo.expense_request_id = v_request)))),
        'checked', v_check.id IS NOT NULL,
        'no_bill_reason', coalesce(v_check.no_bill_reason, v_request_check.no_bill_reason),
        'bill_number', v_check.bill_number,
        'repeat_of', coalesce(v_check.repeat_of, '[]'::jsonb),
        'repeat_reason', v_check.repeat_reason,
        'sent_at', v_check.created_at);
END $$;
COMMENT ON FUNCTION app.gl_bill_of(uuid, uuid, uuid, uuid) IS
    'Accountant AI (DL-281): the photos, No bill reason and repeats of an Expense request or expense (an expense from a request also shows the request''s photos)';

CREATE FUNCTION app.gl_purge_unlinked_bill_photos(p_property uuid, p_at timestamptz)
RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
    v_removed integer;
BEGIN
    IF p_property IS NULL OR p_at IS NULL OR NOT isfinite(p_at) THEN
        RAISE EXCEPTION 'The clean-up needs the Property and the time' USING ERRCODE = '22023';
    END IF;
    PERFORM set_config('app.gl_bill_photo_purge', 'on', true);
    DELETE FROM app.gl_bill_photos AS photo
    WHERE photo.property_id = p_property AND photo.linked_at IS NULL
      AND photo.created_at < p_at - interval '30 days';
    GET DIAGNOSTICS v_removed = ROW_COUNT;
    PERFORM set_config('app.gl_bill_photo_purge', 'off', true);
    RETURN v_removed;
END $$;
COMMENT ON FUNCTION app.gl_purge_unlinked_bill_photos(uuid, timestamp with time zone) IS
    'Accountant AI (DL-281): removes photos never joined to a record (a form not sent) after 30 days; photos with a record are never deleted';
"""


def upgrade() -> None:
    op.execute(SQL)
    for signature in APP_FUNCTIONS:
        op.execute(f"REVOKE ALL ON FUNCTION {signature} FROM PUBLIC")
        op.execute(f"GRANT EXECUTE ON FUNCTION {signature} TO prm_runtime")


def downgrade() -> None:
    raise RuntimeError("Accountant AI migration 20270911_468 is forward-only")
