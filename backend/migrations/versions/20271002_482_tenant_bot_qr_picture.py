# ruff: noqa: E501
"""DL-298 (owner 29 Nov 2026, plan item F1): a second QR picture, for the Tenant bot.

Settings gets two QR uploads: the Invoice QR (DL-270, printed on every Invoice and its PDF) and
the QR the Tenant bot's "Pay with ABA QR" sends whole. Both are kept in the same append-only
table, ``app.invoice_qr_pictures``, apart:

1. A new column ``purpose``: ``invoice`` or ``tenant_bot``. Every row saved before this migration
   is an Invoice QR (the default), so the Invoice QR in use does not change and no data is
   copied.
2. ``app.invoice_qr_picture_details`` and ``app.invoice_qr_picture`` read only ``invoice`` rows,
   so a Tenant bot upload never replaces the Invoice QR. Their names, inputs and answers stay
   the same; ``app.save_invoice_qr_picture`` is unchanged (its rows take the default).
3. ``app.tenant_bot_qr_picture_details(property)``, ``app.tenant_bot_qr_picture(property)`` and
   ``app.save_tenant_bot_qr_picture(property, actor, id, picture, source type, authorization)``:
   the same as the Invoice QR functions for ``tenant_bot`` rows, with ``settings.manage``, their
   own lock and the audit events ``tenant_bot_qr.uploaded`` and ``tenant_bot_qr.removed``.

What the bot sends is not changed here (the next PR). Additive, forward-only.
"""

from collections.abc import Sequence

from alembic import op

revision: str = "20271002_482"
down_revision: str | None = "20271001_481"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

APP_FUNCTIONS = (
    "app.save_tenant_bot_qr_picture(uuid,uuid,uuid,bytea,text,text)",
    "app.tenant_bot_qr_picture_details(uuid)",
    "app.tenant_bot_qr_picture(uuid)",
)

SQL = r"""
ALTER TABLE app.invoice_qr_pictures
    ADD COLUMN purpose text NOT NULL DEFAULT 'invoice'
    CONSTRAINT invoice_qr_picture_purpose CHECK (purpose IN ('invoice', 'tenant_bot'));
CREATE INDEX invoice_qr_pictures_newest_by_purpose
    ON app.invoice_qr_pictures (property_id, purpose, saved_at DESC, id);
COMMENT ON TABLE app.invoice_qr_pictures IS
    'DL-270, DL-298: the business''s own ABA QR codes, for Invoices (purpose invoice) and for the Tenant bot''s Pay with ABA QR (purpose tenant_bot); each upload (PNG) or removal (no picture) in Settings; append-only, the newest row of each purpose is in use';
COMMENT ON COLUMN app.invoice_qr_pictures.purpose IS
    'DL-298: invoice (printed on every Invoice and its PDF) or tenant_bot (sent whole by the Tenant bot); rows saved before DL-298 are invoice';

CREATE OR REPLACE FUNCTION app.invoice_qr_picture_details(p_property_id uuid)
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
          WHERE saved.property_id = p_property_id AND saved.purpose = 'invoice'
          ORDER BY saved.saved_at DESC, saved.id DESC LIMIT 1) AS newest
$$;

CREATE OR REPLACE FUNCTION app.invoice_qr_picture(p_property_id uuid)
RETURNS bytea
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
    SELECT newest.picture
    FROM (SELECT saved.picture FROM app.invoice_qr_pictures AS saved
          WHERE saved.property_id = p_property_id AND saved.purpose = 'invoice'
          ORDER BY saved.saved_at DESC, saved.id DESC LIMIT 1) AS newest
$$;

CREATE FUNCTION app.tenant_bot_qr_picture_details(p_property_id uuid)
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
          WHERE saved.property_id = p_property_id AND saved.purpose = 'tenant_bot'
          ORDER BY saved.saved_at DESC, saved.id DESC LIMIT 1) AS newest
$$;
COMMENT ON FUNCTION app.tenant_bot_qr_picture_details(uuid) IS
    'DL-298: when and by whom the Tenant bot''s own QR in use was uploaded (NULL when none is saved)';

CREATE FUNCTION app.tenant_bot_qr_picture(p_property_id uuid)
RETURNS bytea
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
    SELECT newest.picture
    FROM (SELECT saved.picture FROM app.invoice_qr_pictures AS saved
          WHERE saved.property_id = p_property_id AND saved.purpose = 'tenant_bot'
          ORDER BY saved.saved_at DESC, saved.id DESC LIMIT 1) AS newest
$$;
COMMENT ON FUNCTION app.tenant_bot_qr_picture(uuid) IS
    'DL-298: the PNG of the Tenant bot''s own QR in use (NULL when none is saved)';

CREATE FUNCTION app.save_tenant_bot_qr_picture(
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
        RAISE EXCEPTION 'Tenant bot QR picture input is invalid' USING ERRCODE = '22023';
    END IF;
    PERFORM pg_advisory_xact_lock(hashtextextended('tenant-bot-qr:' || p_property_id::text, 482));
    v_before := app.tenant_bot_qr_picture_details(p_property_id);
    IF p_picture IS NULL AND v_before IS NULL THEN
        RETURN NULL;  -- nothing to remove
    END IF;
    BEGIN
        INSERT INTO app.invoice_qr_pictures (id, property_id, picture, source_type, saved_by, purpose)
        VALUES (p_id, p_property_id, p_picture, p_source_type, p_actor_id, 'tenant_bot');
    EXCEPTION WHEN check_violation THEN
        RAISE EXCEPTION 'Tenant bot QR picture is invalid' USING ERRCODE = '22023';
    END;
    v_after := app.tenant_bot_qr_picture_details(p_property_id);
    PERFORM app.audit_service_setting(p_property_id, p_actor_id, v_timezone,
        CASE WHEN p_picture IS NULL THEN 'tenant_bot_qr.removed' ELSE 'tenant_bot_qr.uploaded' END,
        'invoice_qr_picture', p_id,
        CASE WHEN p_picture IS NULL THEN 'Tenant bot QR code removed in Settings'
             ELSE 'Tenant bot QR code uploaded in Settings' END,
        v_before - 'saved_by_name', v_after - 'saved_by_name');
    RETURN v_after;
END $$;
COMMENT ON FUNCTION app.save_tenant_bot_qr_picture(uuid, uuid, uuid, bytea, text, text) IS
    'DL-298: Settings upload (a PNG) or removal (no picture) of the Tenant bot''s own QR code';
"""


def upgrade() -> None:
    op.execute(SQL)
    for signature in APP_FUNCTIONS:
        op.execute(f"REVOKE ALL ON FUNCTION {signature} FROM PUBLIC")
        op.execute(f"GRANT EXECUTE ON FUNCTION {signature} TO prm_runtime")


def downgrade() -> None:
    raise RuntimeError("Tenant bot QR picture migration 20271002_482 is forward-only")
