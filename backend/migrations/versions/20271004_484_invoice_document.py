# ruff: noqa: E501
"""U9 (DL-302, owner 29 Nov and 2 Dec 2026): one Invoice page for the Invoices screen and the Tenant bot.

1. ``app.invoice_document_source(invoice)``: what the page shows besides the Invoice itself, the
   same for the screen and the Tenant bot's PDF: the Customer's name and phone, the Unit and,
   with two or more buildings, the Unit's building. The Unit is the Invoice's Lease's; an
   Invoice with no Lease takes the Unit of the Customer's newest Lease that is not Drafted or
   Cancelled (the app's printed Invoice did this, the Tenant bot's PDF showed no Unit).
2. ``app.invoice_pdf_qrs``: append-only, one row each time the Tenant bot's send job makes an
   Invoice PDF: the message and the Invoice QR upload it printed, or none (owner, 29 Nov 2026:
   "record which QR went on each sent PDF").
3. ``app.invoice_qr_for_pdf(property, outbox)``: the Invoice QR picture in use (or NULL), with
   its row in ``app.invoice_pdf_qrs``, in one step, so the row names the picture printed.

Run by the app's own role only. Additive, forward-only.
"""

from collections.abc import Sequence

from alembic import op

revision: str = "20271004_484"
down_revision: str | None = "20271003_483"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

APP_FUNCTIONS = (
    "app.invoice_document_source(uuid)",
    "app.invoice_qr_for_pdf(uuid,uuid)",
)

SQL = r"""
CREATE FUNCTION app.invoice_document_source(p_invoice uuid)
RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
    SELECT jsonb_build_object(
        'invoice_id', invoice.id,
        'property_id', app.invoice_property_id(invoice.id),
        'invoice', app.invoice_resource_snapshot(invoice.id),
        'customer_name', customer.legal_name,
        'customer_phone', customer.phone_number,
        'unit', unit.unit_number,
        'building', CASE WHEN unit.id IS NULL THEN NULL ELSE app.unit_building_heading(unit.id) END)
    FROM app.invoices AS invoice
    JOIN app.customers AS customer ON customer.id = invoice.customer_id
    LEFT JOIN app.units AS unit ON unit.id = COALESCE(
        (SELECT lease.unit_id FROM app.leases AS lease WHERE lease.id = invoice.lease_id),
        (SELECT lease.unit_id FROM app.leases AS lease
         WHERE invoice.lease_id IS NULL
           AND lease.primary_tenant_id = invoice.customer_id
           AND lease.status NOT IN ('DRAFTED', 'CANCELLED')
         ORDER BY lease.start_date DESC NULLS LAST, lease.id DESC
         LIMIT 1))
    WHERE invoice.id = p_invoice
$$;
COMMENT ON FUNCTION app.invoice_document_source(uuid) IS
    'U9 (DL-302): the Invoice page''s Invoice, Customer name and phone, Unit and building, the same for the Invoices screen and the Tenant bot''s PDF; NULL for an unknown Invoice';

CREATE TABLE app.invoice_pdf_qrs (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    property_id uuid NOT NULL REFERENCES app.properties(id) ON DELETE RESTRICT,
    outbox_id uuid NOT NULL REFERENCES app.telegram_outbox(id) ON DELETE RESTRICT,
    invoice_qr_picture_id uuid REFERENCES app.invoice_qr_pictures(id) ON DELETE RESTRICT,
    made_at timestamptz NOT NULL DEFAULT statement_timestamp() CHECK (isfinite(made_at))
);
CREATE INDEX invoice_pdf_qrs_by_message ON app.invoice_pdf_qrs (outbox_id, made_at);
COMMENT ON TABLE app.invoice_pdf_qrs IS
    'U9 (DL-302): each Invoice PDF the Tenant bot''s send job made, with the Invoice QR upload it printed (NULL: none was saved, so it asked to pay at the office); append-only';

CREATE FUNCTION app.reject_invoice_pdf_qr_change() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
    RAISE EXCEPTION 'Invoice PDF QR records are append-only' USING ERRCODE = '55000';
END $$;
CREATE TRIGGER invoice_pdf_qrs_append_only BEFORE UPDATE OR DELETE ON app.invoice_pdf_qrs
    FOR EACH ROW EXECUTE FUNCTION app.reject_invoice_pdf_qr_change();
CREATE TRIGGER invoice_pdf_qrs_reject_truncate BEFORE TRUNCATE ON app.invoice_pdf_qrs
    FOR EACH STATEMENT EXECUTE FUNCTION app.reject_invoice_pdf_qr_change();

CREATE FUNCTION app.invoice_qr_for_pdf(p_property uuid, p_outbox uuid)
RETURNS bytea
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
    v_id uuid;
    v_picture bytea;
BEGIN
    SELECT saved.id, saved.picture INTO v_id, v_picture
    FROM app.invoice_qr_pictures AS saved
    WHERE saved.property_id = p_property AND saved.purpose = 'invoice'
    ORDER BY saved.saved_at DESC, saved.id DESC
    LIMIT 1;
    INSERT INTO app.invoice_pdf_qrs (property_id, outbox_id, invoice_qr_picture_id)
    VALUES (p_property, p_outbox, CASE WHEN v_picture IS NULL THEN NULL ELSE v_id END);
    RETURN v_picture;
END $$;
COMMENT ON FUNCTION app.invoice_qr_for_pdf(uuid, uuid) IS
    'U9 (DL-302): the Invoice QR picture for one Invoice PDF of the Tenant bot (NULL when none is saved), recorded in app.invoice_pdf_qrs in the same step';
"""


def upgrade() -> None:
    op.execute(SQL)
    for signature in APP_FUNCTIONS:
        op.execute(f"REVOKE ALL ON FUNCTION {signature} FROM PUBLIC")
        op.execute(f"GRANT EXECUTE ON FUNCTION {signature} TO prm_runtime")


def downgrade() -> None:
    raise RuntimeError("Invoice document migration 20271004_484 is forward-only")
