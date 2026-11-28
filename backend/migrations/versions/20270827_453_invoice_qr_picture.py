# ruff: noqa: E501
"""DL-270 (owner 23 Nov 2026): the business's own ABA QR code on every Invoice.

The owner chose the general ABA QR code (no end date) over the QR that ABA PayWay makes for each
Invoice (DL-180), and asked to upload it in Settings as a JPG, PNG or PDF; the uploaded QR is used
for all Invoices (the app's printed Invoice and the PDF the Tenant bot sends).

1. ``app.invoice_qr_pictures`` (append-only): each upload or removal in Settings. The app turns
   every upload (JPG, PNG or the first page of a PDF) into one PNG picture before it is saved; a
   row without a picture is a removal. The newest row is the QR in use.
2. ``app.save_invoice_qr_picture(property, actor, id, picture, source type, authorization)``:
   the Settings upload (a picture) or removal (no picture), with ``settings.manage`` and an
   audit event. A removal when no QR is saved changes nothing.
3. ``app.invoice_qr_picture_details(property)``: when and by whom the QR in use was uploaded
   (NULL when none is saved).
4. ``app.invoice_qr_picture(property)``: the PNG of the QR in use (NULL when none is saved).

Technical shape by Claude under the owner's 2026-10-23 22:30 rule. Additive, forward-only.
"""

from collections.abc import Sequence

from alembic import op

revision: str = "20270827_453"
down_revision: str | None = "20270826_452"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

APP_FUNCTIONS = (
    "app.save_invoice_qr_picture(uuid,uuid,uuid,bytea,text,text)",
    "app.invoice_qr_picture_details(uuid)",
    "app.invoice_qr_picture(uuid)",
)

SQL = r"""
CREATE TABLE app.invoice_qr_pictures (
    id uuid PRIMARY KEY,
    property_id uuid NOT NULL REFERENCES app.properties(id) ON DELETE RESTRICT,
    picture bytea CHECK (
        octet_length(picture) BETWEEN 100 AND 3000000
        AND substring(picture FROM 1 FOR 8) = '\x89504e470d0a1a0a'::bytea),
    source_type text CHECK (source_type IN ('image/jpeg', 'image/png', 'application/pdf')),
    saved_by uuid NOT NULL,
    saved_at timestamptz NOT NULL DEFAULT statement_timestamp() CHECK (isfinite(saved_at)),
    CONSTRAINT invoice_qr_picture_shape CHECK ((picture IS NULL) = (source_type IS NULL))
);
CREATE INDEX invoice_qr_pictures_newest ON app.invoice_qr_pictures (property_id, saved_at DESC, id);
COMMENT ON TABLE app.invoice_qr_pictures IS
    'DL-270: the business''s own ABA QR code printed on every Invoice; each upload (PNG) or removal (no picture) in Settings; append-only, the newest row is in use';

CREATE FUNCTION app.reject_invoice_qr_picture_change() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
    RAISE EXCEPTION 'Invoice QR pictures are append-only' USING ERRCODE = '55000';
END $$;
CREATE TRIGGER invoice_qr_pictures_append_only BEFORE UPDATE OR DELETE ON app.invoice_qr_pictures
    FOR EACH ROW EXECUTE FUNCTION app.reject_invoice_qr_picture_change();
CREATE TRIGGER invoice_qr_pictures_reject_truncate BEFORE TRUNCATE ON app.invoice_qr_pictures
    FOR EACH STATEMENT EXECUTE FUNCTION app.reject_invoice_qr_picture_change();
REVOKE ALL ON FUNCTION app.reject_invoice_qr_picture_change() FROM PUBLIC;
REVOKE ALL ON TABLE app.invoice_qr_pictures FROM PUBLIC, prm_runtime, prm_bootstrap;

CREATE FUNCTION app.invoice_qr_picture_details(p_property_id uuid)
RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
    SELECT CASE WHEN newest.picture IS NULL THEN NULL ELSE jsonb_build_object(
        'id', newest.id,
        'source_type', newest.source_type,
        'bytes', octet_length(newest.picture),
        'saved_at', newest.saved_at,
        'saved_by_name', (SELECT account.display_name FROM app.user_accounts AS account
                          WHERE account.actor_id = newest.saved_by)) END
    FROM (SELECT saved.* FROM app.invoice_qr_pictures AS saved
          WHERE saved.property_id = p_property_id
          ORDER BY saved.saved_at DESC, saved.id DESC LIMIT 1) AS newest
$$;
COMMENT ON FUNCTION app.invoice_qr_picture_details(uuid) IS
    'DL-270: when and by whom the Invoice QR in use was uploaded (NULL when none is saved)';

CREATE FUNCTION app.invoice_qr_picture(p_property_id uuid)
RETURNS bytea
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
    SELECT newest.picture
    FROM (SELECT saved.picture FROM app.invoice_qr_pictures AS saved
          WHERE saved.property_id = p_property_id
          ORDER BY saved.saved_at DESC, saved.id DESC LIMIT 1) AS newest
$$;
COMMENT ON FUNCTION app.invoice_qr_picture(uuid) IS
    'DL-270: the PNG of the Invoice QR in use (NULL when none is saved)';

CREATE FUNCTION app.save_invoice_qr_picture(
    p_property_id uuid, p_actor_id uuid, p_id uuid, p_picture bytea, p_source_type text,
    p_authorization_reference text)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
    v_timezone text;
    v_before jsonb;
    v_after jsonb;
BEGIN
    v_timezone := app.require_settings_actor(p_property_id, p_actor_id, p_authorization_reference);
    IF p_id IS NULL OR (p_picture IS NULL) <> (p_source_type IS NULL) THEN
        RAISE EXCEPTION 'Invoice QR picture input is invalid' USING ERRCODE = '22023';
    END IF;
    PERFORM pg_advisory_xact_lock(hashtextextended('invoice-qr:' || p_property_id::text, 453));
    v_before := app.invoice_qr_picture_details(p_property_id);
    IF p_picture IS NULL AND v_before IS NULL THEN
        RETURN NULL;  -- nothing to remove
    END IF;
    BEGIN
        INSERT INTO app.invoice_qr_pictures (id, property_id, picture, source_type, saved_by)
        VALUES (p_id, p_property_id, p_picture, p_source_type, p_actor_id);
    EXCEPTION WHEN check_violation THEN
        RAISE EXCEPTION 'Invoice QR picture is invalid' USING ERRCODE = '22023';
    END;
    v_after := app.invoice_qr_picture_details(p_property_id);
    PERFORM app.audit_service_setting(p_property_id, p_actor_id, v_timezone,
        CASE WHEN p_picture IS NULL THEN 'invoice_qr.removed' ELSE 'invoice_qr.uploaded' END,
        'invoice_qr_picture', p_id,
        CASE WHEN p_picture IS NULL THEN 'Invoice QR code removed in Settings'
             ELSE 'Invoice QR code uploaded in Settings' END,
        v_before - 'saved_by_name', v_after - 'saved_by_name');
    RETURN v_after;
END $$;
COMMENT ON FUNCTION app.save_invoice_qr_picture(uuid, uuid, uuid, bytea, text, text) IS
    'DL-270: Settings upload (a PNG) or removal (no picture) of the Invoice QR code';
"""


def upgrade() -> None:
    op.execute(SQL)
    for signature in APP_FUNCTIONS:
        op.execute(f"REVOKE ALL ON FUNCTION {signature} FROM PUBLIC")
        op.execute(f"GRANT EXECUTE ON FUNCTION {signature} TO prm_runtime")


def downgrade() -> None:
    raise RuntimeError("Invoice QR picture migration 20270827_453 is forward-only")
