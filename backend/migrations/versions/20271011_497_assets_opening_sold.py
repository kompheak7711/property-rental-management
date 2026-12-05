# ruff: noqa: E501
"""DL-375 and DL-376 (owner 4 Dec 2026, finance review fix 6): old assets and assets sold.

DL-375: equipment and buildings bought before the ledger starts go into the Opening balances as
an Assets list, one row per item, so each one is in the Fixed asset register and keeps its
depreciation.

1. ``app.gl_opening_assets``: the Assets list of a draft opening (item, account 1500 to 1530,
   Unit, cost, day bought, years, depreciation before the start). Replaced whole while the
   opening is a draft, like the typed lines; never changed.
2. ``app.gl_set_opening_assets``: the Owner (``ledger.opening_balances``) types the list. Land
   (1500) has no years and no depreciation. An item whose years are used up must have lost all
   its value.
3. ``app.gl_opening_preview``: the list adds worked-out lines: each asset account with the cost
   of its items, and 1590 with the depreciation before the start.
4. ``app.gl_post_opening_balances``: each item becomes a Fixed asset (``opening_asset_id``) and
   its own lines (the asset account with its cost, 1590 with its depreciation before), so the
   register and account 1590 stay equal. The value left is spread over the months left, from the
   start day. Typed lines on 1500 to 1590 are refused while the list has items.
5. ``app.gl_change_asset_life``: an item from the opening balances counts its months from the
   start day, not from the day it was bought.

DL-376: "Sold or thrown away" (Owner only, ``ledger.fixed_assets``).

6. Account 4120 "Gain or loss on assets sold" (income) in the chart template and every chart
   already started. 4110 is taken by Parking (DL-256).
7. ``app.gl_asset_disposals`` (append-only): the day, the money received and where, the reason,
   the gain or loss and the entry.
8. ``app.gl_dispose_asset``: depreciation runs to the end of the month before the sale (posted
   with the sale if it is not yet); the item leaves the books (1590 and the cost out, the money
   received in, the difference to 4120) and is DISPOSED. Refused when depreciation is already
   posted for the sale month or later.
9. ``app.gl_asset_values``: an item sold or thrown away has no value left.

Additive: the downgrade (only when no opening asset or disposal exists) puts the older functions
back and drops the new ones, the tables and the column. Account 4120 stays: accounts are never
deleted.
"""

import re
from collections.abc import Sequence

from alembic import op
from sqlalchemy import text

revision: str = "20271011_497"
down_revision: str | None = "20271006_493"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

PREVIEW = "app.gl_opening_preview(uuid)"
POST = "app.gl_post_opening_balances(uuid,uuid,uuid)"
LIFE = "app.gl_change_asset_life(uuid,uuid,smallint,text,uuid)"
VALUES = "app.gl_asset_values(uuid)"
SET_ASSETS = "app.gl_set_opening_assets(uuid,uuid,jsonb,uuid)"
DISPOSE = "app.gl_dispose_asset(uuid,uuid,date,bigint,text,text,uuid)"
ASSET_CODES = "('1500', '1510', '1520', '1530', '1590')"

PREVIEW_CHANGES = (
    (
        """    FROM controls WHERE controls.natural <> 0
    ORDER BY 1""",
        """    FROM controls WHERE controls.natural <> 0
    UNION ALL
    -- DL-375: the Assets list, each asset account with the cost of its items.
    SELECT account.code, sum(asset.cost_cents)::bigint, 0::bigint, true
    FROM opening
    JOIN app.gl_opening_assets AS asset ON asset.opening_balance_id = opening.id
    JOIN app.gl_accounts AS account ON account.id = asset.account_id
    GROUP BY account.code
    UNION ALL
    SELECT '1590', 0::bigint, sum(asset.depreciation_before_cents)::bigint, true
    FROM opening
    JOIN app.gl_opening_assets AS asset ON asset.opening_balance_id = opening.id
    HAVING sum(asset.depreciation_before_cents) > 0
    ORDER BY 1""",
    ),
)

POST_CHANGES = (
    (
        """    v_entry uuid;
BEGIN""",
        """    v_entry uuid;
    v_item record;
    v_asset uuid;
    v_number text;
    v_items jsonb := '[]'::jsonb;
BEGIN""",
    ),
    (
        """    SELECT jsonb_agg(jsonb_strip_nulls(jsonb_build_object('account', preview.code,""",
        f"""    -- DL-375: each item of the Assets list becomes a Fixed asset with its own lines.
    IF EXISTS (SELECT 1 FROM app.gl_opening_assets AS asset
               WHERE asset.opening_balance_id = v_opening.id)
        AND EXISTS (SELECT 1 FROM app.gl_opening_balance_lines AS line
                    JOIN app.gl_accounts AS account ON account.id = line.account_id
                    WHERE line.opening_balance_id = v_opening.id
                      AND account.code IN {ASSET_CODES}) THEN
        RAISE EXCEPTION 'Equipment and buildings are in the Assets list: take 1500 to 1590 off the typed lines'
            USING ERRCODE = '22023';
    END IF;
    FOR v_item IN
        SELECT asset.*, account.code
        FROM app.gl_opening_assets AS asset
        JOIN app.gl_accounts AS account ON account.id = asset.account_id
        WHERE asset.opening_balance_id = v_opening.id
        ORDER BY asset.line_no
    LOOP
        v_asset := gen_random_uuid();
        INSERT INTO app.gl_fixed_assets (id, property_id, asset_number, item, account_id, unit_id,
            cost_cents, bought_on, useful_life_years, depreciation_starts_on, purchase_entry_id,
            status, opening_asset_id, created_by)
        VALUES (v_asset, p_property, app.gl_next_number(p_property, 'FA', v_opening.start_date),
            v_item.item, v_item.account_id, v_item.unit_id, v_item.cost_cents, v_item.bought_on,
            v_item.useful_life_years,
            (date_trunc('month', v_item.bought_on) + interval '1 month')::date, NULL, 'IN_USE',
            v_item.id, p_actor)
        RETURNING asset_number INTO v_number;
        v_items := v_items || jsonb_build_array(jsonb_strip_nulls(jsonb_build_object(
            'account', v_item.code, 'debit_cents', v_item.cost_cents,
            'unit_id', v_item.unit_id, 'fixed_asset_id', v_asset,
            'memo', left(v_number || ' ' || v_item.item, 500))));
        IF v_item.depreciation_before_cents > 0 THEN
            v_items := v_items || jsonb_build_array(jsonb_build_object(
                'account', '1590', 'credit_cents', v_item.depreciation_before_cents,
                'fixed_asset_id', v_asset, 'memo', left(v_number || ' ' || v_item.item, 500)));
        END IF;
        -- The value left is spread over the months left, from the ledger's first day.
        IF v_item.useful_life_years IS NOT NULL
            AND v_item.cost_cents > v_item.depreciation_before_cents THEN
            INSERT INTO app.gl_fixed_asset_life_changes (id, fixed_asset_id, useful_life_years,
                starts_on, value_cents, months_left, reason, created_by)
            VALUES (gen_random_uuid(), v_asset, v_item.useful_life_years, v_opening.start_date,
                v_item.cost_cents - v_item.depreciation_before_cents,
                v_item.useful_life_years * 12 - app.gl_months_between(
                    (date_trunc('month', v_item.bought_on) + interval '1 month')::date,
                    v_opening.start_date),
                'Opening balance: depreciation before the ledger started', p_actor);
        END IF;
    END LOOP;
    SELECT jsonb_agg(jsonb_strip_nulls(jsonb_build_object('account', preview.code,""",
    ),
    (
        """    FROM app.gl_opening_preview(p_property) AS preview;
    IF v_debit <> v_credit""",
        f"""    FROM app.gl_opening_preview(p_property) AS preview
    WHERE NOT (preview.worked_out AND preview.code IN {ASSET_CODES});
    v_lines := coalesce(v_lines, '[]'::jsonb) || v_items;
    SELECT v_debit + coalesce(sum((item ->> 'debit_cents')::bigint), 0),
        v_credit + coalesce(sum((item ->> 'credit_cents')::bigint), 0)
    INTO v_debit, v_credit
    FROM jsonb_array_elements(v_items) AS item;
    IF v_debit <> v_credit""",
    ),
)

LIFE_CHANGES = (
    (
        """    v_value := v_asset.cost_cents - app.gl_asset_accumulated(p_asset, 'infinity'::date);""",
        """    -- DL-375: an item from the opening balances counts from the ledger's first day.
    v_starts := greatest(v_starts, coalesce((SELECT max(change.starts_on)
        FROM app.gl_fixed_asset_life_changes AS change WHERE change.fixed_asset_id = p_asset),
        v_starts));
    v_value := v_asset.cost_cents - app.gl_asset_accumulated(p_asset, 'infinity'::date);""",
    ),
)

VALUES_CHANGES = (
    (
        """        asset.cost_cents - app.gl_asset_accumulated(asset.id, 'infinity'::date)
    FROM app.gl_fixed_assets AS asset""",
        """        CASE WHEN asset.status = 'DISPOSED' THEN 0
            ELSE asset.cost_cents - app.gl_asset_accumulated(asset.id, 'infinity'::date) END
    FROM app.gl_fixed_assets AS asset""",
    ),
)

TABLES = r"""
CREATE TABLE app.gl_opening_assets (
    id uuid PRIMARY KEY CHECK (id <> '00000000-0000-0000-0000-000000000000'::uuid),
    opening_balance_id uuid NOT NULL REFERENCES app.gl_opening_balances(id) ON DELETE RESTRICT,
    property_id uuid NOT NULL REFERENCES app.properties(id) ON DELETE RESTRICT,
    line_no integer NOT NULL CHECK (line_no BETWEEN 1 AND 500),
    item text NOT NULL CHECK (char_length(btrim(item)) BETWEEN 1 AND 200),
    account_id uuid NOT NULL,
    unit_id uuid REFERENCES app.units(id) ON DELETE RESTRICT,
    cost_cents bigint NOT NULL CHECK (cost_cents BETWEEN 1 AND 9000000000000000),
    bought_on date NOT NULL,
    useful_life_years smallint CHECK (useful_life_years BETWEEN 1 AND 100),
    depreciation_before_cents bigint NOT NULL DEFAULT 0
        CHECK (depreciation_before_cents >= 0 AND depreciation_before_cents <= cost_cents),
    created_at timestamptz NOT NULL DEFAULT statement_timestamp(),
    created_by uuid NOT NULL REFERENCES app.actor_identities(actor_id) ON DELETE RESTRICT,
    CONSTRAINT gl_oa_account_fkey FOREIGN KEY (account_id, property_id)
        REFERENCES app.gl_accounts(id, property_id) ON DELETE RESTRICT,
    CONSTRAINT gl_oa_line UNIQUE (opening_balance_id, line_no),
    CONSTRAINT gl_oa_land CHECK (useful_life_years IS NOT NULL OR depreciation_before_cents = 0)
);
CREATE INDEX gl_oa_account_idx ON app.gl_opening_assets(account_id);
COMMENT ON TABLE app.gl_opening_assets IS
    'DL-375: the Assets list of a draft opening (equipment and buildings bought before the ledger starts); replaced whole while a draft, never changed';
CREATE TRIGGER gl_opening_assets_reject_update BEFORE UPDATE ON app.gl_opening_assets
    FOR EACH ROW EXECUTE FUNCTION app.gl_reject_mutation();
CREATE TRIGGER gl_opening_assets_reject_truncate BEFORE TRUNCATE ON app.gl_opening_assets
    FOR EACH STATEMENT EXECUTE FUNCTION app.gl_reject_mutation();
REVOKE ALL ON TABLE app.gl_opening_assets FROM PUBLIC;
GRANT SELECT ON TABLE app.gl_opening_assets TO prm_runtime, prm_financial;

ALTER TABLE app.gl_fixed_assets
    ADD COLUMN opening_asset_id uuid UNIQUE REFERENCES app.gl_opening_assets(id) ON DELETE RESTRICT;
COMMENT ON COLUMN app.gl_fixed_assets.opening_asset_id IS
    'DL-375: the Assets list row of the opening balances this item came from';

CREATE TABLE app.gl_asset_disposals (
    fixed_asset_id uuid PRIMARY KEY REFERENCES app.gl_fixed_assets(id) ON DELETE RESTRICT,
    property_id uuid NOT NULL REFERENCES app.properties(id) ON DELETE RESTRICT,
    disposed_on date NOT NULL,
    received_cents bigint NOT NULL CHECK (received_cents BETWEEN 0 AND 9000000000000000),
    received_account_id uuid,
    depreciation_cents bigint NOT NULL CHECK (depreciation_cents >= 0),
    gain_cents bigint NOT NULL,
    reason text NOT NULL CHECK (char_length(btrim(reason)) BETWEEN 1 AND 500),
    entry_id uuid NOT NULL UNIQUE REFERENCES app.gl_journal_entries(id) ON DELETE RESTRICT,
    created_at timestamptz NOT NULL DEFAULT statement_timestamp(),
    created_by uuid NOT NULL REFERENCES app.actor_identities(actor_id) ON DELETE RESTRICT,
    CONSTRAINT gl_ad_account_fkey FOREIGN KEY (received_account_id, property_id)
        REFERENCES app.gl_accounts(id, property_id) ON DELETE RESTRICT,
    CONSTRAINT gl_ad_received CHECK ((received_cents > 0) = (received_account_id IS NOT NULL))
);
COMMENT ON TABLE app.gl_asset_disposals IS
    'DL-376: an item sold or thrown away (day, money received and where, depreciation to the month before, gain or loss, entry); never changed';
CREATE TRIGGER gl_asset_disposals_reject_update_or_delete BEFORE UPDATE OR DELETE
    ON app.gl_asset_disposals FOR EACH ROW EXECUTE FUNCTION app.gl_reject_mutation();
CREATE TRIGGER gl_asset_disposals_reject_truncate BEFORE TRUNCATE ON app.gl_asset_disposals
    FOR EACH STATEMENT EXECUTE FUNCTION app.gl_reject_mutation();
REVOKE ALL ON TABLE app.gl_asset_disposals FROM PUBLIC;
GRANT SELECT ON TABLE app.gl_asset_disposals TO prm_runtime, prm_financial;

-- 4110 is Parking (DL-256), so the gain or loss of an item sold is 4120.
INSERT INTO app.gl_chart_template (code, name_en, name_km, account_type, is_contra,
    control_source, is_tax_locked, is_retained_earnings, allows_unit, bs_section, cash_kind,
    cash_flow_group)
SELECT '4120', 'Gain or loss on assets sold', 'ចំណេញ ឬខាតពីការលក់ទ្រព្យសកម្ម',
    template.account_type, template.is_contra, template.control_source, template.is_tax_locked,
    template.is_retained_earnings, template.allows_unit, template.bs_section, template.cash_kind,
    template.cash_flow_group
FROM app.gl_chart_template AS template WHERE template.code = '4100'
ON CONFLICT (code) DO NOTHING;

INSERT INTO app.gl_accounts (id, property_id, code, name_en, name_km, account_type, is_contra,
    control_source, is_tax_locked, is_retained_earnings, allows_unit, bs_section, cash_kind,
    cash_flow_group, created_by)
SELECT gen_random_uuid(), gain.property_id, template.code, template.name_en, template.name_km,
    template.account_type, template.is_contra, template.control_source, template.is_tax_locked,
    template.is_retained_earnings, template.allows_unit, template.bs_section, template.cash_kind,
    template.cash_flow_group, gain.created_by
FROM app.gl_accounts AS gain
JOIN app.gl_chart_template AS template ON template.code = '4120'
WHERE gain.code = '4100'
  AND NOT EXISTS (SELECT 1 FROM app.gl_accounts AS taken
                  WHERE taken.property_id = gain.property_id AND taken.code = '4120');
"""

FUNCTIONS = r"""
CREATE FUNCTION app.gl_set_opening_assets(p_property uuid, p_actor uuid, p_assets jsonb,
    p_correlation uuid)
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
    v_opening app.gl_opening_balances%ROWTYPE;
    v_item jsonb;
    v_account app.gl_accounts%ROWTYPE;
    v_no integer := 0;
    v_name text;
    v_cost bigint;
    v_bought date;
    v_years smallint;
    v_before bigint;
    v_unit uuid;
BEGIN
    PERFORM app.gl_require(p_actor, p_property, 'ledger.opening_balances');
    SELECT opening.* INTO v_opening FROM app.gl_opening_balances AS opening
    WHERE opening.property_id = p_property FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Start the ledger first' USING ERRCODE = '55000';
    END IF;
    IF v_opening.status <> 'DRAFT' THEN
        RAISE EXCEPTION 'Opening balances are fixed once posted; later fixes are adjusting entries'
            USING ERRCODE = '55000';
    END IF;
    IF jsonb_typeof(p_assets) IS DISTINCT FROM 'array' OR jsonb_array_length(p_assets) > 500 THEN
        RAISE EXCEPTION 'The Assets list has up to 500 items' USING ERRCODE = '22023';
    END IF;
    DELETE FROM app.gl_opening_assets WHERE opening_balance_id = v_opening.id;
    FOR v_item IN SELECT value FROM jsonb_array_elements(p_assets) LOOP
        v_no := v_no + 1;
        v_name := btrim(coalesce(v_item ->> 'item', ''));
        IF char_length(v_name) NOT BETWEEN 1 AND 200 THEN
            RAISE EXCEPTION 'Item %: name the item (up to 200 letters)', v_no USING ERRCODE = '22023';
        END IF;
        SELECT account.* INTO v_account FROM app.gl_accounts AS account
        WHERE account.property_id = p_property AND account.code = v_item ->> 'account'
          AND account.code IN ('1500', '1510', '1520', '1530');
        IF NOT FOUND THEN
            RAISE EXCEPTION 'Item %: the account is 1500, 1510, 1520 or 1530', v_no
                USING ERRCODE = '22023';
        END IF;
        v_cost := (v_item ->> 'cost_cents')::bigint;
        v_bought := (v_item ->> 'bought_on')::date;
        v_years := (v_item ->> 'useful_life_years')::smallint;
        v_before := coalesce((v_item ->> 'depreciation_before_cents')::bigint, 0);
        v_unit := (v_item ->> 'unit_id')::uuid;
        IF v_cost IS NULL OR v_cost < 1 THEN
            RAISE EXCEPTION 'Item %: the cost is more than zero', v_no USING ERRCODE = '22023';
        END IF;
        IF v_bought IS NULL OR v_bought >= v_opening.start_date THEN
            RAISE EXCEPTION 'Item %: it was bought before %', v_no,
                to_char(v_opening.start_date, 'DD/MM/YYYY') USING ERRCODE = '22023';
        END IF;
        IF v_account.code = '1500' THEN
            IF v_years IS NOT NULL OR v_before <> 0 THEN
                RAISE EXCEPTION 'Item %: land has no years and no depreciation', v_no
                    USING ERRCODE = '22023';
            END IF;
        ELSIF v_years IS NULL OR v_years NOT BETWEEN 1 AND 100 THEN
            RAISE EXCEPTION 'Item %: years are 1 to 100', v_no USING ERRCODE = '22023';
        END IF;
        IF v_before < 0 OR v_before > v_cost THEN
            RAISE EXCEPTION 'Item %: depreciation before is 0 up to the cost', v_no
                USING ERRCODE = '22023';
        END IF;
        IF v_years IS NOT NULL AND v_before < v_cost
            AND v_years * 12 - app.gl_months_between(
                (date_trunc('month', v_bought) + interval '1 month')::date,
                v_opening.start_date) < 1 THEN
            RAISE EXCEPTION 'Item %: its years are used up, so depreciation before is the whole cost',
                v_no USING ERRCODE = '22023';
        END IF;
        IF v_unit IS NOT NULL THEN
            IF NOT v_account.allows_unit THEN
                RAISE EXCEPTION 'Item %: only 1520 items are in a Unit', v_no
                    USING ERRCODE = '22023';
            END IF;
            IF NOT EXISTS (SELECT 1 FROM app.units AS unit
                           WHERE unit.id = v_unit AND unit.property_id = p_property) THEN
                RAISE EXCEPTION 'Item %: no such Unit', v_no USING ERRCODE = '22023';
            END IF;
        END IF;
        INSERT INTO app.gl_opening_assets (id, opening_balance_id, property_id, line_no, item,
            account_id, unit_id, cost_cents, bought_on, useful_life_years,
            depreciation_before_cents, created_by)
        VALUES (gen_random_uuid(), v_opening.id, p_property, v_no, v_name, v_account.id, v_unit,
            v_cost, v_bought, v_years, v_before, p_actor);
    END LOOP;
    PERFORM app.gl_audit(p_property, p_actor, 'ledger.opening_assets.changed',
        'gl_opening_balance', v_opening.id, 'Assets list typed', p_correlation,
        jsonb_build_object('items', v_no));
    RETURN v_no;
END $$;
COMMENT ON FUNCTION app.gl_set_opening_assets(uuid, uuid, jsonb, uuid) IS
    'DL-375: the Owner types the Assets list of a draft opening (replaces the list)';

CREATE FUNCTION app.gl_dispose_asset(p_asset uuid, p_actor uuid, p_disposed_on date,
    p_received_cents bigint, p_received_into text, p_reason text, p_correlation uuid)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
    v_asset app.gl_fixed_assets%ROWTYPE;
    v_code text;
    v_reason text := btrim(coalesce(p_reason, ''));
    v_received bigint := coalesce(p_received_cents, 0);
    v_into app.gl_accounts%ROWTYPE;
    v_month_end date;
    v_catch bigint := 0;
    v_total bigint;
    v_gain bigint;
    v_memo text;
    v_lines jsonb := '[]'::jsonb;
    v_entry uuid;
BEGIN
    SELECT asset.* INTO v_asset FROM app.gl_fixed_assets AS asset WHERE asset.id = p_asset
    FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'No fixed asset' USING ERRCODE = '22023';
    END IF;
    PERFORM app.gl_require(p_actor, v_asset.property_id, 'ledger.fixed_assets');
    IF v_asset.status <> 'IN_USE' THEN
        RAISE EXCEPTION 'Only an item in use can be sold or thrown away' USING ERRCODE = '55000';
    END IF;
    IF char_length(v_reason) NOT BETWEEN 1 AND 500 THEN
        RAISE EXCEPTION 'Say why the item is sold or thrown away (up to 500 letters)'
            USING ERRCODE = '22023';
    END IF;
    IF p_disposed_on IS NULL OR p_disposed_on < v_asset.bought_on
        OR p_disposed_on > app.gl_today(v_asset.property_id) THEN
        RAISE EXCEPTION 'The day is between the day bought and today' USING ERRCODE = '22023';
    END IF;
    IF v_received < 0 THEN
        RAISE EXCEPTION 'Money received is 0 or more' USING ERRCODE = '22023';
    END IF;
    IF v_received > 0 THEN
        SELECT account.* INTO v_into FROM app.gl_accounts AS account
        WHERE account.property_id = v_asset.property_id AND account.code = p_received_into
          AND account.cash_kind IN ('CASH_USD', 'BANK', 'PETTY') AND account.is_active;
        IF NOT FOUND THEN
            RAISE EXCEPTION 'Choose the dollar cash or bank account the money went into'
                USING ERRCODE = '22023';
        END IF;
    END IF;
    -- Depreciation stops at the end of the month before the sale (owner, 4 Dec 2026).
    v_month_end := (date_trunc('month', p_disposed_on) - interval '1 day')::date;
    IF EXISTS (SELECT 1 FROM app.gl_journal_lines AS line
               JOIN app.gl_journal_entries AS entry ON entry.id = line.entry_id
               WHERE line.fixed_asset_id = p_asset AND entry.entry_kind = 'DEPRECIATION'
                 AND entry.entry_date > v_month_end) THEN
        RAISE EXCEPTION 'Depreciation for % is already posted for this item: choose a later day',
            to_char(p_disposed_on, 'MM/YYYY') USING ERRCODE = '55000';
    END IF;
    IF v_month_end >= v_asset.depreciation_starts_on THEN
        v_catch := app.gl_depreciation_due(p_asset, v_month_end);
    END IF;
    v_total := app.gl_asset_accumulated(p_asset, 'infinity'::date) + v_catch;
    v_gain := v_received - (v_asset.cost_cents - v_total);
    SELECT account.code INTO STRICT v_code FROM app.gl_accounts AS account
    WHERE account.id = v_asset.account_id;
    v_memo := left(v_asset.asset_number || ' ' || v_asset.item, 500);
    IF v_catch > 0 THEN
        v_lines := v_lines || jsonb_build_array(
            jsonb_build_object('account', '6140', 'debit_cents', v_catch,
                'fixed_asset_id', p_asset, 'memo', v_memo),
            jsonb_build_object('account', '1590', 'credit_cents', v_catch,
                'fixed_asset_id', p_asset, 'memo', v_memo));
    END IF;
    IF v_total > 0 THEN
        v_lines := v_lines || jsonb_build_array(jsonb_build_object('account', '1590',
            'debit_cents', v_total, 'fixed_asset_id', p_asset, 'memo', v_memo));
    END IF;
    IF v_received > 0 THEN
        v_lines := v_lines || jsonb_build_array(jsonb_build_object('account', v_into.code,
            'debit_cents', v_received, 'memo', v_memo));
    END IF;
    v_lines := v_lines || jsonb_build_array(jsonb_strip_nulls(jsonb_build_object(
        'account', v_code, 'credit_cents', v_asset.cost_cents, 'unit_id', v_asset.unit_id,
        'fixed_asset_id', p_asset, 'memo', v_memo)));
    IF v_gain > 0 THEN
        v_lines := v_lines || jsonb_build_array(jsonb_build_object('account', '4120',
            'credit_cents', v_gain, 'fixed_asset_id', p_asset, 'memo', v_memo));
    ELSIF v_gain < 0 THEN
        v_lines := v_lines || jsonb_build_array(jsonb_build_object('account', '4120',
            'debit_cents', -v_gain, 'fixed_asset_id', p_asset, 'memo', v_memo));
    END IF;
    v_entry := app.gl_post_entry(v_asset.property_id, p_disposed_on, 'AUTO',
        CASE WHEN v_received > 0 THEN 'Sold: ' ELSE 'Thrown away: ' END || v_memo,
        'GL_FIXED_ASSET', p_asset, 'asset_disposal:' || p_asset, v_reason, p_actor, NULL,
        p_correlation, v_lines);
    UPDATE app.gl_fixed_assets SET status = 'DISPOSED', disposed_on = p_disposed_on,
        disposal_entry_id = v_entry
    WHERE id = p_asset;
    INSERT INTO app.gl_asset_disposals (fixed_asset_id, property_id, disposed_on, received_cents,
        received_account_id, depreciation_cents, gain_cents, reason, entry_id, created_by)
    VALUES (p_asset, v_asset.property_id, p_disposed_on, v_received,
        CASE WHEN v_received > 0 THEN v_into.id END, v_catch, v_gain, v_reason, v_entry, p_actor);
    PERFORM app.gl_audit(v_asset.property_id, p_actor, 'ledger.fixed_asset.disposed',
        'gl_fixed_asset', p_asset, v_reason, p_correlation,
        jsonb_build_object('disposed_on', p_disposed_on, 'received_cents', v_received,
            'depreciation_cents', v_catch, 'gain_cents', v_gain));
    RETURN v_entry;
END $$;
COMMENT ON FUNCTION app.gl_dispose_asset(uuid, uuid, date, bigint, text, text, uuid) IS
    'DL-376: the Owner marks an item sold or thrown away; depreciation to the end of the month before, the gain or loss to 4120';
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


def _changed(signature: str, changes: tuple[tuple[str, str], ...], *, back: bool = False) -> str:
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


def upgrade() -> None:
    _run(TABLES)
    _run(FUNCTIONS)
    _run(_changed(PREVIEW, PREVIEW_CHANGES))
    _run(_changed(POST, POST_CHANGES))
    _run(_changed(LIFE, LIFE_CHANGES))
    _run(_changed(VALUES, VALUES_CHANGES))
    for signature in (SET_ASSETS, DISPOSE):
        _run(f"REVOKE ALL ON FUNCTION {signature} FROM PUBLIC")
        _run(f"GRANT EXECUTE ON FUNCTION {signature} TO prm_runtime")


def downgrade() -> None:
    _run(
        """
        DO $$
        BEGIN
            IF EXISTS (SELECT 1 FROM app.gl_opening_assets)
                OR EXISTS (SELECT 1 FROM app.gl_asset_disposals) THEN
                RAISE EXCEPTION 'Opening assets or assets sold exist; it cannot be rolled back'
                    USING ERRCODE = '55000';
            END IF;
        END $$;
        """
    )
    # Account 4120 stays: accounts are never deleted.
    _run(_changed(VALUES, VALUES_CHANGES, back=True))
    _run(_changed(LIFE, LIFE_CHANGES, back=True))
    _run(_changed(POST, POST_CHANGES, back=True))
    _run(_changed(PREVIEW, PREVIEW_CHANGES, back=True))
    _run(f"DROP FUNCTION {DISPOSE}")
    _run(f"DROP FUNCTION {SET_ASSETS}")
    _run("ALTER TABLE app.gl_fixed_assets DROP COLUMN opening_asset_id")
    _run("DROP TABLE app.gl_asset_disposals, app.gl_opening_assets")
