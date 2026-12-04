# ruff: noqa: E501
"""DL-299 (owner 29 Nov 2026, plan item F1, step 2): the Tenant bot sends its own QR.

When a tenant taps "Pay with ABA QR", the Tenant bot sends the QR saved for it in Settings
(DL-298); with none, the Invoice QR picture, as before; with neither, "Please pay at the office".

1. ``app.tenant_helper_pay`` (migration 20270831_458) is the same, except its ``qr`` answer is
   true when either QR is saved (it read only the Invoice QR).
2. ``app.tenant_bot_pay_qr_picture(property)``: the picture the bot sends, the Tenant bot's QR
   else the Invoice QR, or NULL. Run by the app's send job only.

No table or data changes. Forward-only.
"""

from collections.abc import Sequence

from alembic import op

revision: str = "20271003_483"
down_revision: str | None = "20271002_482"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

APP_FUNCTIONS = ("app.tenant_bot_pay_qr_picture(uuid)",)

SQL = r"""
CREATE OR REPLACE FUNCTION app.tenant_helper_pay(
    p_property uuid, p_actor uuid, p_user bigint, p_number text)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
    v_link app.tenant_telegram_links%ROWTYPE;
    v_invoice app.invoices%ROWTYPE;
    v_owed bigint;
BEGIN
    PERFORM app.require_telegram_right(p_actor, 'telegram.operate', p_property);
    v_link := app.tenant_active_link(p_property, p_user);
    IF v_link.id IS NULL THEN
        RETURN jsonb_build_object('result', 'NOT_LINKED');
    END IF;
    SELECT * INTO v_invoice FROM app.tenant_helper_link_invoices(p_property, v_link) AS invoice
    WHERE invoice.invoice_number = btrim(p_number) AND invoice.status IN ('UNPAID', 'PARTIALLY_PAID');
    v_owed := CASE WHEN v_invoice.id IS NULL THEN 0
        ELSE app.tenant_helper_invoice_owed(v_invoice.id) END;
    IF v_owed <= 0 THEN
        RETURN jsonb_build_object('result', 'NOT_OWED', 'invoice', btrim(p_number));
    END IF;
    RETURN jsonb_build_object('result', 'OK', 'invoice', v_invoice.invoice_number,
        'owed_usd_cents', v_owed,
        'qr', app.tenant_bot_qr_picture_details(p_property) IS NOT NULL
              OR app.invoice_qr_picture_details(p_property) IS NOT NULL);
END $$;
COMMENT ON FUNCTION app.tenant_helper_pay(uuid, uuid, bigint, text) IS
    'Tenant helper (DL-272, DL-299): Pay with ABA QR for one of the person''s unpaid Invoices: the amount, and whether a QR is saved for the Tenant bot or for Invoices';

CREATE FUNCTION app.tenant_bot_pay_qr_picture(p_property_id uuid)
RETURNS bytea
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
    SELECT COALESCE(app.tenant_bot_qr_picture(p_property_id), app.invoice_qr_picture(p_property_id));
$$;
COMMENT ON FUNCTION app.tenant_bot_pay_qr_picture(uuid) IS
    'DL-299: the picture the Tenant bot''s Pay with ABA QR sends: the Tenant bot''s own QR, else the Invoice QR, else NULL';
"""


def upgrade() -> None:
    op.execute(SQL)
    for signature in APP_FUNCTIONS:
        op.execute(f"REVOKE ALL ON FUNCTION {signature} FROM PUBLIC")
        op.execute(f"GRANT EXECUTE ON FUNCTION {signature} TO prm_runtime")


def downgrade() -> None:
    raise RuntimeError("Tenant bot pay QR migration 20271003_483 is forward-only")
