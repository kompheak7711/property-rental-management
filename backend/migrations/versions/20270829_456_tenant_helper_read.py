# ruff: noqa: E501
"""Tenant helper step 2: the read-only questions about one tenant (DL-272).

Owner (AI staff thread, phases 1 to 5 agreed 24 Nov 2026): the Tenant helper answers a linked
tenant only about that tenant: what they owe and their Customer Credit, the Invoices and Receipts
already sent to them, their Lease or short stay, and their parking. (Their problem reports and the
FAQ are read with the Tenant bot's existing functions.) It never shows another tenant, ID cards,
phone numbers, bank accounts, staff notes or the tenant's own name.

Each function takes the Property, the person's Telegram account and the app account the bot jobs
run as (it must hold `telegram.operate`), finds the person's live link itself
(`app.tenant_active_link`), and reads only that link's Lease, short stay and Customer. The AI
never passes a link, a Customer or a Lease: the app passes the person who wrote. Money is in
integer USD cents; the app turns it into "$1,234.50" text.

1. `app.tenant_helper_person(property, user, actor)`: LINKED (with the kind, the Unit, the
   language, today and the time now), ENDED (the newest link's stay is over: the AI is off and
   everything goes to the office) or NOT_LINKED.
2. `app.tenant_helper_owed(property, user, actor)`: the issued Invoices not fully paid, with the
   amount still owed, the Due Date and the days late; and the Customer Credit left.
3. `app.tenant_helper_documents(property, user, actor)`: the newest 12 Invoices and 12 Receipts
   sent to this person on Telegram.
4. `app.tenant_helper_stay(property, user, actor)`: the Lease (number, dates, monthly Rent,
   Deposit held) or the short stay (number, check-in and check-out, nights).
5. `app.tenant_helper_parking(property, user, actor)`: the person's signed parking agreements,
   with the monthly fee and what is still owed on each.

Technical shape by Claude under the owner's 2026-10-23 22:30 rule. Additive, forward-only.
"""

from collections.abc import Sequence

from alembic import op

revision: str = "20270829_456"
down_revision: str | None = "20270828_455"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

APP_FUNCTIONS = (
    "app.tenant_helper_person(uuid,bigint,uuid)",
    "app.tenant_helper_owed(uuid,bigint,uuid)",
    "app.tenant_helper_documents(uuid,bigint,uuid)",
    "app.tenant_helper_stay(uuid,bigint,uuid)",
    "app.tenant_helper_parking(uuid,bigint,uuid)",
)

SQL = r"""
-- What is still owed on one issued Invoice, in cents (never below zero).
CREATE FUNCTION app.tenant_helper_invoice_owed(p_invoice uuid) RETURNS bigint
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
    SELECT GREATEST(COALESCE(sum(app.invoice_line_outstanding(line.id)), 0), 0)::bigint
    FROM app.invoice_lines AS line WHERE line.invoice_id = p_invoice
$$;
REVOKE ALL ON FUNCTION app.tenant_helper_invoice_owed(uuid) FROM PUBLIC;

-- The Invoices of one link: its Lease's, its Customer's, and its short stay's.
CREATE FUNCTION app.tenant_helper_link_invoices(p_property uuid, p_link app.tenant_telegram_links)
RETURNS SETOF app.invoices
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
    SELECT invoice.*
    FROM app.invoices AS invoice
    WHERE invoice.status IN ('UNPAID', 'PARTIALLY_PAID', 'PAID')
      AND app.invoice_property_id(invoice.id) = p_property
      AND (invoice.lease_id = p_link.lease_id
           OR invoice.customer_id = p_link.customer_id
           OR invoice.id = (SELECT booking.invoice_id FROM app.short_stay_bookings AS booking
                            WHERE booking.id = p_link.booking_id))
$$;
REVOKE ALL ON FUNCTION app.tenant_helper_link_invoices(uuid, app.tenant_telegram_links) FROM PUBLIC;

CREATE FUNCTION app.tenant_helper_person(p_property uuid, p_user bigint, p_actor uuid)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
    v_link app.tenant_telegram_links%ROWTYPE;
    v_timezone text;
    v_language text;
    v_unit text;
BEGIN
    PERFORM app.require_telegram_right(p_actor, 'telegram.operate', p_property);
    SELECT property.timezone_name INTO v_timezone FROM app.properties AS property
    WHERE property.id = p_property;
    SELECT choice.language INTO v_language FROM app.telegram_language_choices AS choice
    WHERE choice.bot_code = 'TENANT' AND choice.telegram_user_id = p_user
    ORDER BY choice.chosen_at DESC LIMIT 1;
    v_link := app.tenant_active_link(p_property, p_user);
    IF v_link.id IS NULL THEN
        -- The newest link that was not removed or replaced: its stay is over.
        SELECT link.* INTO v_link FROM app.tenant_telegram_links AS link
        WHERE link.property_id = p_property AND link.telegram_user_id = p_user
          AND NOT EXISTS (SELECT 1 FROM app.tenant_telegram_link_endings AS ending
                          WHERE ending.link_id = link.id AND ending.reason <> 'LEASE_ENDED')
        ORDER BY link.linked_at DESC LIMIT 1;
        IF v_link.id IS NULL THEN
            RETURN jsonb_build_object('result', 'NOT_LINKED');
        END IF;
        RETURN jsonb_build_object('result', 'ENDED', 'link_id', v_link.id,
            'language', COALESCE(v_language, 'km'));
    END IF;
    SELECT unit.unit_number INTO v_unit FROM app.units AS unit WHERE unit.id = v_link.unit_id;
    RETURN jsonb_build_object(
        'result', 'LINKED',
        'link_id', v_link.id,
        'kind', CASE WHEN v_link.booking_id IS NOT NULL THEN 'SHORT_STAY' ELSE 'LEASE' END,
        'unit', v_unit,
        'language', COALESCE(v_language, 'km'),
        'today', app.gl_today(p_property),
        'weekday', to_char(timezone(v_timezone, statement_timestamp()), 'FMDay'),
        'time', to_char(timezone(v_timezone, statement_timestamp()), 'HH24:MI'));
END $$;
COMMENT ON FUNCTION app.tenant_helper_person(uuid, bigint, uuid) IS
    'Tenant helper (DL-272): who wrote: LINKED (kind, Unit, language, today, time now), ENDED or NOT_LINKED';

CREATE FUNCTION app.tenant_helper_owed(p_property uuid, p_user bigint, p_actor uuid)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
    v_link app.tenant_telegram_links%ROWTYPE;
    v_day date;
    v_invoices jsonb;
    v_credit bigint;
BEGIN
    PERFORM app.require_telegram_right(p_actor, 'telegram.operate', p_property);
    v_link := app.tenant_active_link(p_property, p_user);
    IF v_link.id IS NULL THEN
        RETURN jsonb_build_object('result', 'NOT_LINKED');
    END IF;
    v_day := app.gl_today(p_property);
    SELECT COALESCE(jsonb_agg(jsonb_build_object(
            'invoice', owed.invoice_number, 'category', owed.primary_category,
            'period_start', owed.billing_period_start, 'period_end', owed.billing_period_end,
            'due_date', owed.due_date, 'total_usd_cents', owed.total,
            'owed_usd_cents', owed.owed, 'days_late', GREATEST(v_day - owed.due_date, 0))
            ORDER BY owed.due_date, owed.invoice_number), '[]'::jsonb)
    INTO v_invoices
    FROM (
        SELECT invoice.invoice_number, invoice.primary_category, invoice.billing_period_start,
            invoice.billing_period_end, invoice.due_date,
            (SELECT COALESCE(sum(app.invoice_adjusted_line_obligation(line.id)), 0)
             FROM app.invoice_lines AS line WHERE line.invoice_id = invoice.id)::bigint AS total,
            app.tenant_helper_invoice_owed(invoice.id) AS owed
        FROM app.tenant_helper_link_invoices(p_property, v_link) AS invoice
        WHERE invoice.status IN ('UNPAID', 'PARTIALLY_PAID')
    ) AS owed
    WHERE owed.owed > 0;
    SELECT COALESCE(sum(app.credit_available_value(credit.id)), 0)::bigint INTO v_credit
    FROM app.customer_credits AS credit
    JOIN app.payments AS payment ON payment.id = credit.source_payment_id
    WHERE credit.customer_id = v_link.customer_id AND payment.property_id = p_property;
    RETURN jsonb_build_object(
        'result', 'OK',
        'invoices', v_invoices,
        'total_owed_usd_cents', (SELECT COALESCE(sum((item ->> 'owed_usd_cents')::bigint), 0)
                                 FROM jsonb_array_elements(v_invoices) AS item),
        'credit_usd_cents', GREATEST(v_credit, 0));
END $$;
COMMENT ON FUNCTION app.tenant_helper_owed(uuid, bigint, uuid) IS
    'Tenant helper (DL-272): the person''s issued Invoices not fully paid and Customer Credit left, in cents';

CREATE FUNCTION app.tenant_helper_documents(p_property uuid, p_user bigint, p_actor uuid)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
    v_link app.tenant_telegram_links%ROWTYPE;
    v_timezone text;
BEGIN
    PERFORM app.require_telegram_right(p_actor, 'telegram.operate', p_property);
    v_link := app.tenant_active_link(p_property, p_user);
    IF v_link.id IS NULL THEN
        RETURN jsonb_build_object('result', 'NOT_LINKED');
    END IF;
    SELECT property.timezone_name INTO v_timezone FROM app.properties AS property
    WHERE property.id = p_property;
    RETURN jsonb_build_object(
        'result', 'OK',
        'invoices', (SELECT COALESCE(jsonb_agg(jsonb_build_object(
                'invoice', sent.invoice_number, 'category', sent.primary_category,
                'period_start', sent.billing_period_start, 'period_end', sent.billing_period_end,
                'due_date', sent.due_date, 'sent_on', sent.sent_on)
                ORDER BY sent.created_at DESC), '[]'::jsonb)
            FROM (
                SELECT invoice.invoice_number, invoice.primary_category,
                    invoice.billing_period_start, invoice.billing_period_end, invoice.due_date,
                    notice.created_at, timezone(v_timezone, notice.created_at)::date AS sent_on
                FROM app.telegram_invoice_notices AS notice
                JOIN app.invoices AS invoice ON invoice.id = notice.invoice_id
                WHERE notice.property_id = p_property AND notice.telegram_user_id = p_user
                  AND notice.kind = 'ISSUED' AND invoice.status <> 'VOID'
                ORDER BY notice.created_at DESC LIMIT 12
            ) AS sent),
        'receipts', (SELECT COALESCE(jsonb_agg(jsonb_build_object(
                'receipt', sent.receipt_number, 'amount_usd_cents', sent.amount,
                'paid_on', sent.payment_date, 'sent_on', sent.sent_on)
                ORDER BY sent.created_at DESC), '[]'::jsonb)
            FROM (
                SELECT receipt.receipt_number, payment.usd_accounting_value_cents AS amount,
                    payment.payment_date, notice.created_at,
                    timezone(v_timezone, notice.created_at)::date AS sent_on
                FROM app.telegram_receipt_notices AS notice
                JOIN app.receipts AS receipt ON receipt.id = notice.receipt_id
                JOIN app.payments AS payment ON payment.id = receipt.payment_id
                WHERE notice.property_id = p_property AND notice.telegram_user_id = p_user
                ORDER BY notice.created_at DESC LIMIT 12
            ) AS sent));
END $$;
COMMENT ON FUNCTION app.tenant_helper_documents(uuid, bigint, uuid) IS
    'Tenant helper (DL-272): the newest Invoices and Receipts already sent to the person on Telegram';

CREATE FUNCTION app.tenant_helper_stay(p_property uuid, p_user bigint, p_actor uuid)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
    v_link app.tenant_telegram_links%ROWTYPE;
    v_result jsonb;
BEGIN
    PERFORM app.require_telegram_right(p_actor, 'telegram.operate', p_property);
    v_link := app.tenant_active_link(p_property, p_user);
    IF v_link.id IS NULL THEN
        RETURN jsonb_build_object('result', 'NOT_LINKED');
    END IF;
    IF v_link.booking_id IS NOT NULL THEN
        SELECT jsonb_build_object('result', 'OK', 'kind', 'SHORT_STAY',
            'booking', booking.booking_number, 'unit', unit.unit_number,
            'status', booking.status, 'check_in_on', booking.check_in_on,
            'check_out_on', booking.check_out_on, 'nights', booking.nights,
            'total_usd_cents', booking.total_usd_cents)
        INTO v_result
        FROM app.short_stay_bookings AS booking
        JOIN app.units AS unit ON unit.id = booking.unit_id
        WHERE booking.id = v_link.booking_id;
        RETURN v_result;
    END IF;
    SELECT jsonb_build_object('result', 'OK', 'kind', 'LEASE',
        'lease', number.lease_number, 'unit', unit.unit_number, 'status', lease.status,
        'start_date', lease.start_date, 'end_date', lease.end_date,
        'month_to_month', lease.month_to_month,
        'monthly_rent_usd_cents', lease.monthly_rent_usd_cents,
        'deposit_held_usd_cents', (SELECT COALESCE(sum(app.deposit_held_value_at(deposit.id,
                statement_timestamp())), 0)::bigint
            FROM app.deposits AS deposit WHERE deposit.lease_id = lease.id))
    INTO v_result
    FROM app.leases AS lease
    JOIN app.units AS unit ON unit.id = lease.unit_id
    LEFT JOIN app.lease_numbers AS number ON number.lease_id = lease.id
    WHERE lease.id = v_link.lease_id;
    RETURN v_result;
END $$;
COMMENT ON FUNCTION app.tenant_helper_stay(uuid, bigint, uuid) IS
    'Tenant helper (DL-272): the person''s Lease (dates, Rent, Deposit held) or short stay';

CREATE FUNCTION app.tenant_helper_parking(p_property uuid, p_user bigint, p_actor uuid)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
    v_link app.tenant_telegram_links%ROWTYPE;
BEGIN
    PERFORM app.require_telegram_right(p_actor, 'telegram.operate', p_property);
    v_link := app.tenant_active_link(p_property, p_user);
    IF v_link.id IS NULL THEN
        RETURN jsonb_build_object('result', 'NOT_LINKED');
    END IF;
    RETURN jsonb_build_object('result', 'OK', 'parking', (
        SELECT COALESCE(jsonb_agg(jsonb_build_object(
                'space', unit.unit_number, 'start_date', lease.start_date,
                'end_date', lease.end_date,
                'monthly_fee_usd_cents', lease.monthly_rent_usd_cents,
                'owed_usd_cents', (SELECT COALESCE(sum(app.tenant_helper_invoice_owed(invoice.id)), 0)::bigint
                    FROM app.invoices AS invoice
                    WHERE invoice.lease_id = lease.id
                      AND invoice.status IN ('UNPAID', 'PARTIALLY_PAID')))
                ORDER BY unit.unit_number), '[]'::jsonb)
        FROM app.leases AS lease
        JOIN app.units AS unit ON unit.id = lease.unit_id
        WHERE unit.property_id = p_property AND unit.unit_kind = 'PARKING'
          AND lease.primary_tenant_id = v_link.customer_id AND lease.status = 'SIGNED'
          AND lease.end_date >= app.gl_today(p_property)));
END $$;
COMMENT ON FUNCTION app.tenant_helper_parking(uuid, bigint, uuid) IS
    'Tenant helper (DL-272): the person''s signed parking agreements, monthly fee and what is still owed';
"""


def upgrade() -> None:
    op.execute(SQL)
    for signature in APP_FUNCTIONS:
        op.execute(f"REVOKE ALL ON FUNCTION {signature} FROM PUBLIC")
        op.execute(f"GRANT EXECUTE ON FUNCTION {signature} TO prm_runtime")


def downgrade() -> None:
    raise RuntimeError("Tenant helper migration 20270829_456 is forward-only")
