# ruff: noqa: E501
"""DL-373 and DL-374 (owner 4 Dec 2026, finance review fixes 1 and 3): big money waits for the Owner.

Fix 1, DL-373: an expense typed straight in (so also a Supplier bill to pay later) above the
Expense limit (Business rule ``EXPENSE_LIMIT``, $100.00) waits for the Owner. The limit holds the
Manager and a hired Accountant too. The Owner (the right ``expenses.approve_over_limit``, as for
the Owner's own Expense request, D4) posts their own at once, with a note.

1. ``app.gl_expense_holds``: an expense that waits, with every field of the form. Nothing is in
   the books while it waits. ``app.gl_expense_hold_bills``: its bill (photo ids or "No bill" and
   the reasons), checked when it is sent and joined to the expense when it is approved.
   ``app.gl_expense_hold_decisions``: Approve (with the expense it made) or Refuse (with the
   reason). ``app.gl_expense_owner_notes``: the Owner's note on their own big expense.
   All four are append-only.
2. ``app.gl_post_expense_now``: the posting of migration 266 (riel 320), made from the live
   function, with the person who approved it in the journal entry. Not for the app.
3. ``app.gl_record_expense(..., p_note, p_correlation)``: up to the limit it posts as before;
   above it the Owner posts with a note; anyone else saves a hold, after a trial post that is
   rolled back, so a hold always holds a form that can post. The older 15-value function now
   sends a NULL note to it.
4. ``app.gl_hold_expense_bill``: the bill of a hold sent in the same transaction, checked the same
   way as ``app.gl_attach_bill`` (a trial that is rolled back).
5. ``app.gl_decide_expense_hold``: the Owner approves (it posts on the expense's own date, with the
   bill, as the person who typed it, approved by the Owner) or refuses with a reason (nothing
   posts). Never twice; nobody decides their own.

Fix 3, DL-374: a cash count difference above ``CASH_COUNT_LIMIT`` (new Business rule, $5.00 from
01/01/2026) waits for the Owner (the right ``ledger.close``, Owner only).

6. ``app.gl_cash_count_holds`` and ``app.gl_cash_count_hold_decisions`` (append-only): the count,
   the book amount and the difference at the time of the count.
7. ``app.gl_count_cash``: above the limit it saves a hold (the Owner's own count posts as before);
   while a count waits, that cash is not counted again for that month.
8. ``app.gl_decide_cash_count_hold``: Approve posts the difference to 6180 and keeps the count,
   on the count's own date; Refuse closes the hold and the cash can be counted again.

Both: the month-end check "Nothing waiting" (``app.gl_month_close_checks``) also counts waiting
holds of that month, and a bill photo of a hold is never removed by the 30-day clean-up.

Additive: the downgrade (only when no hold exists) puts back the older functions and drops the
new ones and the tables. The Business rule stays, because Business rule values are append-only.
"""

import re
from collections.abc import Sequence

from alembic import op
from sqlalchemy import text

revision: str = "20271011_496"
down_revision: str | None = "20271005_492"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

OLD_RECORD = "app.gl_record_expense(uuid,uuid,date,text,text,bigint,text,bigint,uuid,text,uuid,text,date,uuid,uuid)"
POST_NOW = "app.gl_post_expense_now(uuid,uuid,date,text,text,bigint,text,bigint,uuid,text,uuid,text,date,uuid,uuid,uuid)"
NEW_RECORD = "app.gl_record_expense(uuid,uuid,date,text,text,bigint,text,bigint,uuid,text,uuid,text,date,uuid,text,uuid)"
HOLD_BILL = "app.gl_hold_expense_bill(uuid,uuid,uuid,uuid[],text,text,uuid)"
DECIDE_EXPENSE = "app.gl_decide_expense_hold(uuid,uuid,boolean,text,uuid)"
HOLD_CASH = "app.gl_hold_cash_count(uuid,uuid,uuid,uuid,date,bigint,bigint,bigint,bigint,uuid,text,bigint,uuid)"
DECIDE_CASH = "app.gl_decide_cash_count_hold(uuid,uuid,boolean,text,uuid)"
COUNT_CASH = "app.gl_count_cash(uuid,uuid,text,date,bigint,bigint,uuid,text,uuid)"
CLOSE_CHECKS = "app.gl_month_close_checks(uuid)"
PURGE = "app.gl_purge_unlinked_bill_photos(uuid,timestamp with time zone)"
RANGE = "app.business_rules_program_range()"
RUNTIME = (NEW_RECORD, HOLD_BILL, DECIDE_EXPENSE, DECIDE_CASH)
INTERNAL = (POST_NOW, HOLD_CASH)

# The live gl_record_expense becomes gl_post_expense_now, with the approver in its entry.
POST_NOW_CHANGES = (
    ("FUNCTION app.gl_record_expense(", "FUNCTION app.gl_post_expense_now("),
    ("p_unit uuid, p_correlation uuid)", "p_unit uuid, p_correlation uuid, p_approved_by uuid)"),
    (
        "NULL, p_actor, NULL, p_correlation, jsonb_build_array(",
        "NULL, p_actor, p_approved_by, p_correlation, jsonb_build_array(",
    ),
)

COUNT_DECLARE = ("    v_entry uuid;\nBEGIN", "    v_entry uuid;\n    v_limit bigint;\nBEGIN")
COUNT_REASON = "RAISE EXCEPTION 'A cash count difference needs a reason' USING ERRCODE = '22023';\n        END IF;\n"
COUNT_HOLD = """        -- DL-374: above the Cash count limit the difference waits for the Owner.
        v_limit := app.business_rule_value('CASH_COUNT_LIMIT', p_counted_on);
        IF abs(v_difference) > coalesce(v_limit, 0)
            AND NOT app.gl_can(p_actor, p_property, 'ledger.close') THEN
            RETURN app.gl_hold_cash_count(p_property, p_actor, v_cash.id, v_period, p_counted_on,
                v_counted, v_book, v_difference, p_counted_riel, p_rate_record, p_reason, v_limit,
                p_correlation);
        END IF;
"""
COUNT_BOOK = "    v_book :=app.gl_account_balance(v_cash.id, p_counted_on);\n"
COUNT_WAITING = """    IF EXISTS (SELECT 1 FROM app.gl_cash_count_holds AS hold
               WHERE hold.account_id = v_cash.id AND hold.period_id = v_period
                 AND NOT EXISTS (SELECT 1 FROM app.gl_cash_count_hold_decisions AS decision
                                 WHERE decision.hold_id = hold.id)) THEN
        RAISE EXCEPTION 'A count of account % waits for the Owner', v_cash.code
            USING ERRCODE = '55000';
    END IF;
"""
COUNT_CHANGES = (
    COUNT_DECLARE,
    (COUNT_REASON, COUNT_REASON + COUNT_HOLD),
    (COUNT_BOOK, COUNT_WAITING + COUNT_BOOK),
)

CLOSE_BEFORE = """        WHERE adjustment.property_id = v_period.property_id AND adjustment.status = 'WAITING'
          AND adjustment.entry_date <= v_period.ends_on) AS waiting;"""
CLOSE_AFTER = """        WHERE adjustment.property_id = v_period.property_id AND adjustment.status = 'WAITING'
          AND adjustment.entry_date <= v_period.ends_on
        UNION ALL
        SELECT hold.id FROM app.gl_expense_holds AS hold
        WHERE hold.property_id = v_period.property_id AND hold.expense_date <= v_period.ends_on
          AND NOT EXISTS (SELECT 1 FROM app.gl_expense_hold_decisions AS decision
                          WHERE decision.hold_id = hold.id)
        UNION ALL
        SELECT hold.id FROM app.gl_cash_count_holds AS hold
        WHERE hold.property_id = v_period.property_id AND hold.counted_on <= v_period.ends_on
          AND NOT EXISTS (SELECT 1 FROM app.gl_cash_count_hold_decisions AS decision
                          WHERE decision.hold_id = hold.id)) AS waiting;"""

PURGE_BEFORE = "      AND photo.created_at < p_at - interval '30 days';"
PURGE_AFTER = """      AND photo.created_at < p_at - interval '30 days'
      AND NOT EXISTS (SELECT 1 FROM app.gl_expense_hold_bills AS hold_bill
                      WHERE photo.id = ANY (hold_bill.photo_ids));"""

RANGE_BEFORE = "OR (v_code = 'EXPENSE_UNUSUAL_MIN' AND NEW.value NOT BETWEEN 0 AND 100000000)"
RANGE_AFTER = (
    RANGE_BEFORE
    + "\n                OR (v_code = 'CASH_COUNT_LIMIT' AND NEW.value NOT BETWEEN 0 AND 100000)"
)

RULE_REASON = "Owner 2026-12-04 (finance review fix 3, DL-374): a bigger cash count difference waits for the Owner"

TABLES = r"""
CREATE TABLE app.gl_expense_holds (
    id uuid PRIMARY KEY CHECK (id <> '00000000-0000-0000-0000-000000000000'::uuid),
    property_id uuid NOT NULL REFERENCES app.properties(id) ON DELETE RESTRICT,
    expense_date date NOT NULL,
    account_id uuid NOT NULL,
    description text NOT NULL CHECK (char_length(btrim(description)) BETWEEN 1 AND 500),
    amount_cents bigint NOT NULL CHECK (amount_cents BETWEEN 1 AND 9000000000000000),
    original_currency text NOT NULL DEFAULT 'USD' CHECK (original_currency IN ('USD', 'KHR')),
    original_amount_minor bigint CHECK (original_amount_minor BETWEEN 1 AND 9000000000000000),
    exchange_rate_record_id uuid REFERENCES app.exchange_rate_records(id) ON DELETE RESTRICT,
    paid_from_account_id uuid,
    supplier_id uuid REFERENCES app.gl_suppliers(id) ON DELETE RESTRICT,
    bill_number text CHECK (bill_number IS NULL OR char_length(btrim(bill_number)) BETWEEN 1 AND 100),
    due_date date,
    unit_id uuid REFERENCES app.units(id) ON DELETE RESTRICT,
    note text CHECK (note IS NULL OR char_length(btrim(note)) BETWEEN 1 AND 500),
    expense_limit_cents bigint,
    created_at timestamptz NOT NULL DEFAULT statement_timestamp() CHECK (isfinite(created_at)),
    created_by uuid NOT NULL REFERENCES app.actor_identities(actor_id) ON DELETE RESTRICT,
    CONSTRAINT gl_eh_account_id_fkey FOREIGN KEY (account_id, property_id)
        REFERENCES app.gl_accounts(id, property_id) ON DELETE RESTRICT,
    CONSTRAINT gl_eh_paid_from_account_id_fkey FOREIGN KEY (paid_from_account_id, property_id)
        REFERENCES app.gl_accounts(id, property_id) ON DELETE RESTRICT,
    CONSTRAINT gl_eh_riel CHECK ((original_currency = 'USD' AND original_amount_minor IS NULL
        AND exchange_rate_record_id IS NULL) OR (original_currency = 'KHR'
        AND original_amount_minor IS NOT NULL AND exchange_rate_record_id IS NOT NULL))
);
CREATE INDEX gl_eh_property_idx ON app.gl_expense_holds (property_id, expense_date);
COMMENT ON TABLE app.gl_expense_holds IS
    'DL-373: an expense typed straight in above the Expense limit, waiting for the Owner; not in the books until approved; never changed';

CREATE TABLE app.gl_expense_hold_bills (
    hold_id uuid PRIMARY KEY REFERENCES app.gl_expense_holds(id) ON DELETE RESTRICT,
    photo_ids uuid[] NOT NULL DEFAULT '{}'::uuid[] CHECK (cardinality(photo_ids) <= 5),
    no_bill_reason text
        CHECK (no_bill_reason IS NULL OR char_length(btrim(no_bill_reason)) BETWEEN 1 AND 500),
    repeat_reason text
        CHECK (repeat_reason IS NULL OR char_length(btrim(repeat_reason)) BETWEEN 1 AND 500),
    created_at timestamptz NOT NULL DEFAULT statement_timestamp() CHECK (isfinite(created_at)),
    created_by uuid NOT NULL REFERENCES app.actor_identities(actor_id) ON DELETE RESTRICT,
    CONSTRAINT gl_ehb_photo_or_reason CHECK ((cardinality(photo_ids) = 0) = (no_bill_reason IS NOT NULL))
);
COMMENT ON TABLE app.gl_expense_hold_bills IS
    'DL-373 with DL-281: the bill sent with a waiting expense, joined to the expense when the Owner approves it; never changed';

CREATE TABLE app.gl_expense_hold_decisions (
    hold_id uuid PRIMARY KEY REFERENCES app.gl_expense_holds(id) ON DELETE RESTRICT,
    approved boolean NOT NULL,
    reason text CHECK (reason IS NULL OR char_length(btrim(reason)) BETWEEN 1 AND 500),
    expense_id uuid UNIQUE REFERENCES app.gl_expenses(id) ON DELETE RESTRICT,
    decided_at timestamptz NOT NULL DEFAULT statement_timestamp() CHECK (isfinite(decided_at)),
    decided_by uuid NOT NULL REFERENCES app.actor_identities(actor_id) ON DELETE RESTRICT,
    CONSTRAINT gl_ehd_approved_expense CHECK (approved = (expense_id IS NOT NULL)),
    CONSTRAINT gl_ehd_refused_reason CHECK (approved OR reason IS NOT NULL)
);
COMMENT ON TABLE app.gl_expense_hold_decisions IS
    'DL-373: the Owner''s Approve (with the expense it posted) or Refuse (with the reason) of a waiting expense; never changed';

CREATE TABLE app.gl_expense_owner_notes (
    expense_id uuid PRIMARY KEY REFERENCES app.gl_expenses(id) ON DELETE RESTRICT,
    note text NOT NULL CHECK (char_length(btrim(note)) BETWEEN 1 AND 500),
    noted_at timestamptz NOT NULL DEFAULT statement_timestamp() CHECK (isfinite(noted_at)),
    noted_by uuid NOT NULL REFERENCES app.actor_identities(actor_id) ON DELETE RESTRICT
);
COMMENT ON TABLE app.gl_expense_owner_notes IS
    'DL-373: the Owner''s note on their own expense above the Expense limit, posted at once; never changed';

CREATE TABLE app.gl_cash_count_holds (
    id uuid PRIMARY KEY CHECK (id <> '00000000-0000-0000-0000-000000000000'::uuid),
    property_id uuid NOT NULL REFERENCES app.properties(id) ON DELETE RESTRICT,
    account_id uuid NOT NULL,
    period_id uuid NOT NULL REFERENCES app.gl_periods(id) ON DELETE RESTRICT,
    counted_on date NOT NULL,
    counted_minor bigint NOT NULL CHECK (counted_minor >= 0),
    book_minor bigint NOT NULL,
    difference_cents bigint NOT NULL CHECK (difference_cents <> 0),
    counted_riel bigint CHECK (counted_riel BETWEEN 0 AND 9000000000000000),
    exchange_rate_record_id uuid REFERENCES app.exchange_rate_records(id) ON DELETE RESTRICT,
    reason text NOT NULL CHECK (char_length(btrim(reason)) BETWEEN 1 AND 1000),
    limit_cents bigint,
    created_at timestamptz NOT NULL DEFAULT statement_timestamp() CHECK (isfinite(created_at)),
    created_by uuid NOT NULL REFERENCES app.actor_identities(actor_id) ON DELETE RESTRICT,
    CONSTRAINT gl_cch_account_id_fkey FOREIGN KEY (account_id, property_id)
        REFERENCES app.gl_accounts(id, property_id) ON DELETE RESTRICT,
    CONSTRAINT gl_cch_difference CHECK (difference_cents = counted_minor - book_minor),
    CONSTRAINT gl_cch_riel CHECK ((counted_riel IS NULL) = (exchange_rate_record_id IS NULL))
);
CREATE INDEX gl_cch_account_idx ON app.gl_cash_count_holds (account_id, period_id);
COMMENT ON TABLE app.gl_cash_count_holds IS
    'DL-374: a cash count whose difference is above the Cash count limit, waiting for the Owner; never changed';

CREATE TABLE app.gl_cash_count_hold_decisions (
    hold_id uuid PRIMARY KEY REFERENCES app.gl_cash_count_holds(id) ON DELETE RESTRICT,
    approved boolean NOT NULL,
    reason text CHECK (reason IS NULL OR char_length(btrim(reason)) BETWEEN 1 AND 500),
    cash_count_id uuid UNIQUE REFERENCES app.gl_cash_counts(id) ON DELETE RESTRICT,
    decided_at timestamptz NOT NULL DEFAULT statement_timestamp() CHECK (isfinite(decided_at)),
    decided_by uuid NOT NULL REFERENCES app.actor_identities(actor_id) ON DELETE RESTRICT,
    CONSTRAINT gl_cchd_approved_count CHECK (approved = (cash_count_id IS NOT NULL)),
    CONSTRAINT gl_cchd_refused_reason CHECK (approved OR reason IS NOT NULL)
);
COMMENT ON TABLE app.gl_cash_count_hold_decisions IS
    'DL-374: the Owner''s Approve (with the count it kept) or Refuse (with the reason) of a waiting cash count; never changed';

DO $$
DECLARE
    v_table text;
BEGIN
    FOREACH v_table IN ARRAY ARRAY['gl_expense_holds', 'gl_expense_hold_bills',
        'gl_expense_hold_decisions', 'gl_expense_owner_notes', 'gl_cash_count_holds',
        'gl_cash_count_hold_decisions']
    LOOP
        EXECUTE format('CREATE TRIGGER %I BEFORE UPDATE OR DELETE ON app.%I '
            'FOR EACH ROW EXECUTE FUNCTION app.gl_reject_mutation()',
            v_table || '_reject_update_or_delete', v_table);
        EXECUTE format('CREATE TRIGGER %I BEFORE TRUNCATE ON app.%I '
            'FOR EACH STATEMENT EXECUTE FUNCTION app.gl_reject_mutation()',
            v_table || '_reject_truncate', v_table);
        EXECUTE format('REVOKE ALL ON TABLE app.%I FROM PUBLIC', v_table);
        EXECUTE format('GRANT SELECT ON TABLE app.%I TO prm_runtime, prm_financial', v_table);
    END LOOP;
END $$;
"""

FUNCTIONS = r"""
CREATE FUNCTION app.gl_record_expense(p_property uuid, p_actor uuid, p_expense_date date,
    p_account_code text, p_description text, p_amount_cents bigint, p_currency text,
    p_original_minor bigint, p_rate_record uuid, p_paid_from_code text, p_supplier uuid,
    p_bill_number text, p_due_date date, p_unit uuid, p_note text, p_correlation uuid)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
    v_note text := nullif(btrim(coalesce(p_note, '')), '');
    v_limit bigint;
    v_id uuid;
    v_account app.gl_accounts%ROWTYPE;
    v_from uuid;
BEGIN
    PERFORM app.gl_require(p_actor, p_property, 'expenses.record');
    IF char_length(coalesce(v_note, '')) > 500 THEN
        RAISE EXCEPTION 'The note is at most 500 letters' USING ERRCODE = '22023';
    END IF;
    v_limit := app.business_rule_value('EXPENSE_LIMIT', app.gl_today(p_property));
    IF p_amount_cents IS NOT NULL AND v_limit IS NOT NULL AND p_amount_cents <= v_limit THEN
        RETURN app.gl_post_expense_now(p_property, p_actor, p_expense_date, p_account_code,
            p_description, p_amount_cents, p_currency, p_original_minor, p_rate_record,
            p_paid_from_code, p_supplier, p_bill_number, p_due_date, p_unit, p_correlation, NULL);
    END IF;
    -- D4 and DL-373: the Owner's own big expense posts at once, kept with the Owner's note.
    IF app.gl_can(p_actor, p_property, 'expenses.approve_over_limit') THEN
        IF v_note IS NULL THEN
            -- A form that cannot post says why first (a trial post, rolled back).
            BEGIN
                PERFORM app.gl_post_expense_now(p_property, p_actor, p_expense_date,
                    p_account_code, p_description, p_amount_cents, p_currency,
                    p_original_minor, p_rate_record, p_paid_from_code, p_supplier,
                    p_bill_number, p_due_date, p_unit, p_correlation, NULL);
                RAISE EXCEPTION 'trial post' USING ERRCODE = 'PRMH1';
            EXCEPTION WHEN SQLSTATE 'PRMH1' THEN
                NULL;
            END;
            RAISE EXCEPTION 'Above the Expense limit, write a note on your own expense'
                USING ERRCODE = '22023', HINT = 'OWNER_NOTE_NEEDED';
        END IF;
        v_id := app.gl_post_expense_now(p_property, p_actor, p_expense_date, p_account_code,
            p_description, p_amount_cents, p_currency, p_original_minor, p_rate_record,
            p_paid_from_code, p_supplier, p_bill_number, p_due_date, p_unit, p_correlation,
            p_actor);
        INSERT INTO app.gl_expense_owner_notes (expense_id, note, noted_by)
        VALUES (v_id, v_note, p_actor);
        RETURN v_id;
    END IF;
    -- Anyone else: the expense waits. A trial post (rolled back) checks the whole form first.
    BEGIN
        PERFORM app.gl_post_expense_now(p_property, p_actor, p_expense_date, p_account_code,
            p_description, p_amount_cents, p_currency, p_original_minor, p_rate_record,
            p_paid_from_code, p_supplier, p_bill_number, p_due_date, p_unit, p_correlation, NULL);
        RAISE EXCEPTION 'trial post' USING ERRCODE = 'PRMH1';
    EXCEPTION WHEN SQLSTATE 'PRMH1' THEN
        NULL;
    END;
    v_account := app.gl_spend_account(p_property, p_account_code);
    IF p_paid_from_code IS NOT NULL THEN
        v_from := (app.gl_money_account(p_property, p_paid_from_code)).id;
    END IF;
    v_id := gen_random_uuid();
    INSERT INTO app.gl_expense_holds (id, property_id, expense_date, account_id, description,
        amount_cents, original_currency, original_amount_minor, exchange_rate_record_id,
        paid_from_account_id, supplier_id, bill_number, due_date, unit_id, note,
        expense_limit_cents, created_by)
    VALUES (v_id, p_property, p_expense_date, v_account.id, btrim(p_description), p_amount_cents,
        coalesce(p_currency, 'USD'), p_original_minor, p_rate_record, v_from, p_supplier,
        nullif(btrim(p_bill_number), ''), p_due_date, p_unit, v_note, v_limit, p_actor);
    PERFORM app.gl_audit(p_property, p_actor, 'ledger.expense.held', 'gl_expense_hold', v_id,
        left(btrim(p_description), 500), p_correlation, jsonb_build_object('account',
            p_account_code, 'amount_cents', p_amount_cents, 'paid_from', p_paid_from_code,
            'expense_limit_cents', v_limit));
    RETURN v_id;
END $$;
COMMENT ON FUNCTION app.gl_record_expense(uuid, uuid, date, text, text, bigint, text, bigint, uuid, text, uuid, text, date, uuid, text, uuid) IS
    'DL-373: an expense typed straight in; above the Expense limit the Owner posts with a note and anyone else''s waits for the Owner (returns the hold id)';

CREATE OR REPLACE FUNCTION app.gl_record_expense(p_property uuid, p_actor uuid,
    p_expense_date date, p_account_code text, p_description text, p_amount_cents bigint,
    p_currency text, p_original_minor bigint, p_rate_record uuid, p_paid_from_code text,
    p_supplier uuid, p_bill_number text, p_due_date date, p_unit uuid, p_correlation uuid)
RETURNS uuid LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog AS $$
    SELECT app.gl_record_expense(p_property, p_actor, p_expense_date, p_account_code,
        p_description, p_amount_cents, p_currency, p_original_minor, p_rate_record,
        p_paid_from_code, p_supplier, p_bill_number, p_due_date, p_unit, NULL::text,
        p_correlation)
$$;

CREATE FUNCTION app.gl_hold_expense_bill(p_property uuid, p_actor uuid, p_hold uuid,
    p_photos uuid[], p_no_bill_reason text, p_repeat_reason text, p_correlation uuid)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
    v_hold app.gl_expense_holds%ROWTYPE;
    v_account text;
    v_from text;
    v_expense uuid;
BEGIN
    SELECT hold.* INTO v_hold FROM app.gl_expense_holds AS hold
    WHERE hold.id = p_hold AND hold.property_id = p_property FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'The waiting expense was not found' USING ERRCODE = 'P0002';
    END IF;
    IF v_hold.created_by <> p_actor OR v_hold.created_at < transaction_timestamp() THEN
        RAISE EXCEPTION 'The bill goes with the form when it is sent' USING ERRCODE = '55000';
    END IF;
    IF EXISTS (SELECT 1 FROM app.gl_expense_hold_bills AS bill WHERE bill.hold_id = p_hold) THEN
        RAISE EXCEPTION 'The bill of this record was already added' USING ERRCODE = '55000';
    END IF;
    SELECT account.code INTO v_account FROM app.gl_accounts AS account
    WHERE account.id = v_hold.account_id;
    SELECT account.code INTO v_from FROM app.gl_accounts AS account
    WHERE account.id = v_hold.paid_from_account_id;
    -- The same checks as the bill of an expense posted at once: a trial, rolled back.
    BEGIN
        v_expense := app.gl_post_expense_now(p_property, p_actor, v_hold.expense_date, v_account,
            v_hold.description, v_hold.amount_cents, v_hold.original_currency,
            v_hold.original_amount_minor, v_hold.exchange_rate_record_id, v_from,
            v_hold.supplier_id, v_hold.bill_number, v_hold.due_date, v_hold.unit_id,
            p_correlation, NULL);
        PERFORM app.gl_attach_bill(p_property, p_actor, NULL, v_expense, p_photos,
            p_no_bill_reason, NULL, p_repeat_reason, p_correlation);
        RAISE EXCEPTION 'trial bill' USING ERRCODE = 'PRMH1';
    EXCEPTION WHEN SQLSTATE 'PRMH1' THEN
        NULL;
    END;
    INSERT INTO app.gl_expense_hold_bills (hold_id, photo_ids, no_bill_reason, repeat_reason,
        created_by)
    VALUES (p_hold, coalesce(p_photos, '{}'::uuid[]), nullif(btrim(coalesce(p_no_bill_reason, '')), ''),
        nullif(btrim(coalesce(p_repeat_reason, '')), ''), p_actor);
    RETURN p_hold;
END $$;
COMMENT ON FUNCTION app.gl_hold_expense_bill(uuid, uuid, uuid, uuid[], text, text, uuid) IS
    'DL-373 with DL-281: keeps the bill of a waiting expense sent in the same transaction, checked like the bill of a posted expense';

CREATE FUNCTION app.gl_decide_expense_hold(p_hold uuid, p_actor uuid, p_approve boolean,
    p_note text, p_correlation uuid)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
    v_hold app.gl_expense_holds%ROWTYPE;
    v_bill app.gl_expense_hold_bills%ROWTYPE;
    v_note text := nullif(btrim(coalesce(p_note, '')), '');
    v_account text;
    v_from text;
    v_expense uuid;
BEGIN
    SELECT hold.* INTO v_hold FROM app.gl_expense_holds AS hold WHERE hold.id = p_hold FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'No expense waits with this id' USING ERRCODE = '22023';
    END IF;
    PERFORM app.gl_require(p_actor, v_hold.property_id, 'expenses.approve_over_limit');
    IF EXISTS (SELECT 1 FROM app.gl_expense_hold_decisions AS decision
               WHERE decision.hold_id = p_hold) THEN
        RAISE EXCEPTION 'This expense was already approved or refused' USING ERRCODE = '55000';
    END IF;
    IF p_actor = v_hold.created_by THEN
        RAISE EXCEPTION 'Nobody approves their own expense' USING ERRCODE = '42501';
    END IF;
    IF p_approve IS NULL OR char_length(coalesce(v_note, '')) > 500 THEN
        RAISE EXCEPTION 'Approve or refuse, with a note of at most 500 letters'
            USING ERRCODE = '22023';
    END IF;
    IF NOT p_approve AND v_note IS NULL THEN
        RAISE EXCEPTION 'Say why the expense is refused' USING ERRCODE = '22023';
    END IF;
    IF p_approve THEN
        SELECT account.code INTO v_account FROM app.gl_accounts AS account
        WHERE account.id = v_hold.account_id;
        SELECT account.code INTO v_from FROM app.gl_accounts AS account
        WHERE account.id = v_hold.paid_from_account_id;
        -- It posts on its own date, as the person who typed it, approved by the Owner.
        v_expense := app.gl_post_expense_now(v_hold.property_id, v_hold.created_by,
            v_hold.expense_date, v_account, v_hold.description, v_hold.amount_cents,
            v_hold.original_currency, v_hold.original_amount_minor,
            v_hold.exchange_rate_record_id, v_from, v_hold.supplier_id, v_hold.bill_number,
            v_hold.due_date, v_hold.unit_id, p_correlation, p_actor);
        SELECT bill.* INTO v_bill FROM app.gl_expense_hold_bills AS bill
        WHERE bill.hold_id = p_hold;
        IF FOUND THEN
            -- A bill that repeats one recorded while it waited is still the Owner's to approve.
            PERFORM app.gl_attach_bill(v_hold.property_id, v_hold.created_by, NULL, v_expense,
                v_bill.photo_ids, v_bill.no_bill_reason, NULL,
                coalesce(v_bill.repeat_reason, 'Approved by the Owner after it waited'),
                p_correlation);
        END IF;
    END IF;
    INSERT INTO app.gl_expense_hold_decisions (hold_id, approved, reason, expense_id, decided_by)
    VALUES (p_hold, p_approve, v_note, v_expense, p_actor);
    PERFORM app.gl_audit(v_hold.property_id, p_actor,
        CASE WHEN p_approve THEN 'ledger.expense_hold.approved'
            ELSE 'ledger.expense_hold.refused' END,
        'gl_expense_hold', p_hold, coalesce(v_note, 'Approved'), p_correlation,
        jsonb_build_object('amount_cents', v_hold.amount_cents, 'expense_id', v_expense));
    RETURN coalesce(v_expense, p_hold);
END $$;
COMMENT ON FUNCTION app.gl_decide_expense_hold(uuid, uuid, boolean, text, uuid) IS
    'DL-373: the Owner approves a waiting expense (it posts on its own date with its bill) or refuses it with a reason (nothing posts)';

CREATE FUNCTION app.gl_hold_cash_count(p_property uuid, p_actor uuid, p_account uuid,
    p_period uuid, p_counted_on date, p_counted bigint, p_book bigint, p_difference bigint,
    p_counted_riel bigint, p_rate_record uuid, p_reason text, p_limit bigint, p_correlation uuid)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
    v_id uuid := gen_random_uuid();
BEGIN
    INSERT INTO app.gl_cash_count_holds (id, property_id, account_id, period_id, counted_on,
        counted_minor, book_minor, difference_cents, counted_riel, exchange_rate_record_id,
        reason, limit_cents, created_by)
    VALUES (v_id, p_property, p_account, p_period, p_counted_on, p_counted, p_book, p_difference,
        p_counted_riel, p_rate_record, btrim(p_reason), p_limit, p_actor);
    PERFORM app.gl_audit(p_property, p_actor, 'ledger.cash_count.held', 'gl_cash_count_hold',
        v_id, btrim(p_reason), p_correlation, jsonb_build_object('counted_cents', p_counted,
            'book_cents', p_book, 'difference_cents', p_difference, 'limit_cents', p_limit));
    RETURN v_id;
END $$;

CREATE FUNCTION app.gl_decide_cash_count_hold(p_hold uuid, p_actor uuid, p_approve boolean,
    p_note text, p_correlation uuid)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
    v_hold app.gl_cash_count_holds%ROWTYPE;
    v_cash app.gl_accounts%ROWTYPE;
    v_note text := nullif(btrim(coalesce(p_note, '')), '');
    v_count uuid;
    v_entry uuid;
    v_difference bigint;
BEGIN
    SELECT hold.* INTO v_hold FROM app.gl_cash_count_holds AS hold
    WHERE hold.id = p_hold FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'No cash count waits with this id' USING ERRCODE = '22023';
    END IF;
    PERFORM app.gl_require(p_actor, v_hold.property_id, 'ledger.close');
    IF EXISTS (SELECT 1 FROM app.gl_cash_count_hold_decisions AS decision
               WHERE decision.hold_id = p_hold) THEN
        RAISE EXCEPTION 'This cash count was already approved or refused' USING ERRCODE = '55000';
    END IF;
    IF p_actor = v_hold.created_by THEN
        RAISE EXCEPTION 'Nobody approves their own cash count' USING ERRCODE = '42501';
    END IF;
    IF p_approve IS NULL OR char_length(coalesce(v_note, '')) > 500 THEN
        RAISE EXCEPTION 'Approve or refuse, with a note of at most 500 letters'
            USING ERRCODE = '22023';
    END IF;
    IF NOT p_approve AND v_note IS NULL THEN
        RAISE EXCEPTION 'Say why the cash count is refused' USING ERRCODE = '22023';
    END IF;
    IF p_approve THEN
        SELECT account.* INTO STRICT v_cash FROM app.gl_accounts AS account
        WHERE account.id = v_hold.account_id;
        PERFORM app.gl_check_record_day(v_hold.property_id, v_hold.counted_on);
        IF EXISTS (SELECT 1 FROM app.gl_cash_counts AS count_row
                   WHERE count_row.account_id = v_hold.account_id
                     AND count_row.period_id = v_hold.period_id) THEN
            RAISE EXCEPTION 'Account % is already counted for this month', v_cash.code
                USING ERRCODE = '55000';
        END IF;
        v_count := gen_random_uuid();
        v_difference := v_hold.difference_cents;
        v_entry := app.gl_post_entry(v_hold.property_id, v_hold.counted_on, 'AUTO',
            left('Cash count difference on ' || v_cash.code || ': ' || v_hold.reason, 500),
            'CASH_COUNT', v_count, 'cash_count:' || v_count, NULL, v_hold.created_by, p_actor,
            p_correlation,
            CASE WHEN v_difference > 0 THEN jsonb_build_array(
                    jsonb_build_object('account', v_cash.code, 'debit_cents', v_difference),
                    jsonb_build_object('account', '6180', 'credit_cents', v_difference))
                ELSE jsonb_build_array(
                    jsonb_build_object('account', '6180', 'debit_cents', -v_difference),
                    jsonb_build_object('account', v_cash.code, 'credit_cents', -v_difference)) END);
        INSERT INTO app.gl_cash_counts (id, property_id, account_id, period_id, counted_on,
            counted_minor, book_minor, difference_entry_id, note, counted_riel,
            exchange_rate_record_id, created_by)
        VALUES (v_count, v_hold.property_id, v_hold.account_id, v_hold.period_id,
            v_hold.counted_on, v_hold.counted_minor, v_hold.book_minor, v_entry, v_hold.reason,
            v_hold.counted_riel, v_hold.exchange_rate_record_id, v_hold.created_by);
    END IF;
    INSERT INTO app.gl_cash_count_hold_decisions (hold_id, approved, reason, cash_count_id,
        decided_by)
    VALUES (p_hold, p_approve, v_note, v_count, p_actor);
    PERFORM app.gl_audit(v_hold.property_id, p_actor,
        CASE WHEN p_approve THEN 'ledger.cash_count_hold.approved'
            ELSE 'ledger.cash_count_hold.refused' END,
        'gl_cash_count_hold', p_hold, coalesce(v_note, 'Approved'), p_correlation,
        jsonb_build_object('difference_cents', v_hold.difference_cents, 'cash_count_id', v_count));
    RETURN coalesce(v_count, p_hold);
END $$;
COMMENT ON FUNCTION app.gl_decide_cash_count_hold(uuid, uuid, boolean, text, uuid) IS
    'DL-374: the Owner approves a waiting cash count (the difference goes to 6180 on the count''s date) or refuses it with a reason (the cash is counted again)';
"""


def _definition(signature: str) -> str:
    return str(
        op.get_bind()
        .execute(
            text("SELECT pg_catalog.pg_get_functiondef(CAST(:signature AS regprocedure))"),
            {"signature": signature},
        )
        .scalar_one()
    )


def _changed(signature: str, changes: Sequence[tuple[str, str]], *, back: bool = False) -> str:
    definition = _definition(signature)
    for before, after in changes:
        if back:
            before, after = after, before
        if definition.count(before) != 1:
            raise RuntimeError(f"{signature} does not have the expected text: {before[:60]!r}")
        definition = definition.replace(before, after)
    return definition


def _run(sql: str) -> None:
    """Run SQL whose function bodies hold colons that are not bind parameters."""
    op.execute(text(re.sub(r"(?<![:\w\\]):(?=\w)", r"\\:", sql)))


def _text(value: str) -> str:
    return "'" + value.replace("'", "''") + "'"


def upgrade() -> None:
    _run(_changed(OLD_RECORD, POST_NOW_CHANGES))
    _run(TABLES)
    _run(FUNCTIONS)
    _run(_changed(COUNT_CASH, COUNT_CHANGES))
    _run(_changed(CLOSE_CHECKS, ((CLOSE_BEFORE, CLOSE_AFTER),)))
    _run(_changed(PURGE, ((PURGE_BEFORE, PURGE_AFTER),)))
    if "'CASH_COUNT_LIMIT'" not in _definition(RANGE):
        _run(_changed(RANGE, ((RANGE_BEFORE, RANGE_AFTER),)))
    _run(
        f"""
        WITH named AS (
            INSERT INTO app.business_rule_names (code, name_en, name_kh, value_unit, area,
                used_by_app)
            VALUES ('CASH_COUNT_LIMIT',
                'Cash count limit: a bigger difference waits for the Owner',
                'កម្រិតរាប់សាច់ប្រាក់៖ ភាពខុសគ្នាធំជាងនេះរង់ចាំម្ចាស់',
                'USD_CENTS', 'LEDGER', true)
            ON CONFLICT (code) DO NOTHING
            RETURNING id
        )
        INSERT INTO app.business_rules (rule_name_id, value, effective_from, reason, created_by)
        SELECT named.id, 500, DATE '2026-01-01', {_text(RULE_REASON)},
            (SELECT classification.actor_id FROM app.user_account_classes AS classification
             WHERE classification.account_class = 'owner')
        FROM named
        """
    )
    for signature in (*RUNTIME, *INTERNAL):
        _run(f"REVOKE ALL ON FUNCTION {signature} FROM PUBLIC")
    for signature in RUNTIME:
        _run(f"GRANT EXECUTE ON FUNCTION {signature} TO prm_runtime")


def downgrade() -> None:
    _run(
        """
        DO $$
        BEGIN
            IF EXISTS (SELECT 1 FROM app.gl_expense_holds)
                OR EXISTS (SELECT 1 FROM app.gl_expense_owner_notes)
                OR EXISTS (SELECT 1 FROM app.gl_cash_count_holds) THEN
                RAISE EXCEPTION 'Waiting money records exist; it cannot be rolled back'
                    USING ERRCODE = '55000';
            END IF;
        END $$;
        """
    )
    # Business rule values are append-only: CASH_COUNT_LIMIT and its range stay.
    _run(_changed(PURGE, ((PURGE_BEFORE, PURGE_AFTER),), back=True))
    _run(_changed(CLOSE_CHECKS, ((CLOSE_BEFORE, CLOSE_AFTER),), back=True))
    _run(_changed(COUNT_CASH, COUNT_CHANGES, back=True))
    # The 15-value gl_record_expense posts at once again, as in migration 266 (riel 320).
    _run(_changed(POST_NOW, POST_NOW_CHANGES, back=True))
    for signature in (DECIDE_CASH, HOLD_CASH, DECIDE_EXPENSE, HOLD_BILL, NEW_RECORD, POST_NOW):
        _run(f"DROP FUNCTION {signature}")
    _run(
        "DROP TABLE app.gl_cash_count_hold_decisions, app.gl_cash_count_holds, "
        "app.gl_expense_owner_notes, app.gl_expense_hold_decisions, app.gl_expense_hold_bills, "
        "app.gl_expense_holds"
    )
