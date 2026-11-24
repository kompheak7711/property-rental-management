# ruff: noqa: E501
"""Front desk AI step 5: photos of each Unit type (DL-278).

Owner (Front desk AI thread, phases 1 to 5 agreed 24 Nov 2026): the Owner adds photos of each
Unit type in Settings; the Front desk AI may send them to a new customer who asks to see a type.
Photos show a TYPE, never a Unit number. The 12-month clean-up of saved chats runs from the pull
job with `app.purge_front_desk_ai_messages` (migration 20270905_461); no table change is needed.

1. `app.front_desk_ai_photos`: each photo (a JPEG the app makes from the upload, at most 1600
   pixels a side) of one Unit type of the Property. A photo is never changed; Remove hides it
   (who and when are kept). At most 5 shown photos per type.
2. `app.add_front_desk_ai_photo(property, actor, unit type code, picture, width, height,
   reason)`: adds a photo to a Unit type of the Property; audited `front_desk_ai.photo.added`.
3. `app.remove_front_desk_ai_photo(property, actor, photo, reason)`: hides one photo; audited
   `front_desk_ai.photo.removed`.
4. `app.front_desk_ai_photo_list(property)`: each Unit type with its shown photos (no picture
   bytes), for Settings.
5. `app.front_desk_ai_photo(property, photo)`: the JPEG of a shown photo (NULL when removed), for
   Settings and for the send job.
6. `app.front_desk_ai_type_photos(property, actor, unit type code)`: the shown photos of a type,
   for the AI's "send_photos" (needs `telegram.operate`).

The rights are checked by the app (`front_desk_ai.manage`, step 6), like the settings. Technical
shape by Claude under the owner's 2026-10-23 22:30 rule. Additive, forward-only.
"""

from collections.abc import Sequence

from alembic import op

revision: str = "20270908_464"
down_revision: str | None = "20270907_463"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

APP_FUNCTIONS = (
    "app.add_front_desk_ai_photo(uuid,uuid,text,bytea,integer,integer,text)",
    "app.remove_front_desk_ai_photo(uuid,uuid,uuid,text)",
    "app.front_desk_ai_photo_list(uuid)",
    "app.front_desk_ai_photo(uuid,uuid)",
    "app.front_desk_ai_type_photos(uuid,uuid,text)",
)

SQL = r"""
CREATE TABLE app.front_desk_ai_photos (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    property_id uuid NOT NULL REFERENCES app.properties(id) ON DELETE RESTRICT,
    unit_type_item_id uuid NOT NULL REFERENCES app.unit_setup_items(id) ON DELETE RESTRICT,
    picture bytea NOT NULL CHECK (octet_length(picture) BETWEEN 100 AND 3145728),
    sha256 text NOT NULL CHECK (sha256 ~ '^[0-9a-f]{64}$'),
    width integer NOT NULL CHECK (width BETWEEN 100 AND 1600),
    height integer NOT NULL CHECK (height BETWEEN 100 AND 1600),
    created_at timestamptz NOT NULL DEFAULT statement_timestamp() CHECK (isfinite(created_at)),
    created_by uuid NOT NULL REFERENCES app.actor_identities(actor_id) ON DELETE RESTRICT,
    removed_at timestamptz CHECK (removed_at IS NULL OR isfinite(removed_at)),
    removed_by uuid REFERENCES app.actor_identities(actor_id) ON DELETE RESTRICT,
    CONSTRAINT front_desk_ai_photos_removed CHECK ((removed_at IS NULL) = (removed_by IS NULL)),
    CONSTRAINT front_desk_ai_photos_jpeg CHECK (substring(picture FROM 1 FOR 3) = '\xffd8ff'::bytea)
);
CREATE INDEX front_desk_ai_photos_type_idx ON app.front_desk_ai_photos (unit_type_item_id, created_at)
    WHERE removed_at IS NULL;
CREATE UNIQUE INDEX front_desk_ai_photos_once ON app.front_desk_ai_photos (unit_type_item_id, sha256)
    WHERE removed_at IS NULL;
COMMENT ON TABLE app.front_desk_ai_photos IS
    'Front desk AI (DL-278): photos of each Unit type the AI may send to a new customer; never changed except Remove (who and when kept)';

-- A photo is never changed or deleted; only Remove sets who and when, once.
CREATE FUNCTION app.reject_front_desk_ai_photo_change() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
    IF TG_OP = 'UPDATE' AND OLD.removed_at IS NULL AND NEW.removed_at IS NOT NULL
        AND (NEW.id, NEW.property_id, NEW.unit_type_item_id, NEW.picture, NEW.sha256, NEW.width,
             NEW.height, NEW.created_at, NEW.created_by)
            IS NOT DISTINCT FROM
            (OLD.id, OLD.property_id, OLD.unit_type_item_id, OLD.picture, OLD.sha256, OLD.width,
             OLD.height, OLD.created_at, OLD.created_by) THEN
        RETURN NEW;
    END IF;
    RAISE EXCEPTION 'A Front desk AI photo is never changed' USING ERRCODE = '55000';
END $$;
REVOKE ALL ON FUNCTION app.reject_front_desk_ai_photo_change() FROM PUBLIC;
CREATE TRIGGER front_desk_ai_photos_keep BEFORE UPDATE OR DELETE ON app.front_desk_ai_photos
    FOR EACH ROW EXECUTE FUNCTION app.reject_front_desk_ai_photo_change();
CREATE TRIGGER front_desk_ai_photos_reject_truncate BEFORE TRUNCATE ON app.front_desk_ai_photos
    FOR EACH STATEMENT EXECUTE FUNCTION app.reject_front_desk_ai_photo_change();
REVOKE ALL ON TABLE app.front_desk_ai_photos FROM PUBLIC, prm_runtime, prm_bootstrap;

-- One photo's audit line (no picture bytes in the history).
CREATE FUNCTION app.front_desk_ai_photo_audit(p_property uuid, p_actor uuid, p_action text,
    p_photo uuid, p_reason text, p_before jsonb, p_after jsonb) RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog AS $$
    INSERT INTO app.audit_events(id, occurred_at, business_date, actor_id, action, entity_type,
        entity_id, reason, authorization_reference, property_id, previous_state, resulting_state,
        correlation_id, source, outcome, authorization_evidence)
    SELECT gen_random_uuid(), statement_timestamp(),
        timezone(property.timezone_name, statement_timestamp())::date, p_actor, p_action,
        'front_desk_ai_photo', p_photo, p_reason, 'front_desk_ai.manage', p_property, p_before,
        p_after, gen_random_uuid(), 'API', 'SUCCEEDED',
        jsonb_build_object('capability', 'front_desk_ai.manage')
    FROM app.properties AS property WHERE property.id = p_property
$$;
REVOKE ALL ON FUNCTION app.front_desk_ai_photo_audit(uuid, uuid, text, uuid, text, jsonb, jsonb) FROM PUBLIC;

CREATE FUNCTION app.add_front_desk_ai_photo(p_property uuid, p_actor uuid, p_unit_type text,
    p_picture bytea, p_width integer, p_height integer, p_reason text)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
    v_item app.unit_setup_items%ROWTYPE;
    v_id uuid;
    v_shown integer;
    v_reason text := btrim(coalesce(p_reason, ''));
    v_after jsonb;
BEGIN
    IF p_property IS NULL OR p_actor IS NULL OR p_picture IS NULL OR p_width IS NULL
        OR p_height IS NULL OR char_length(v_reason) NOT BETWEEN 1 AND 500 THEN
        RAISE EXCEPTION 'The photo is not complete' USING ERRCODE = '22023';
    END IF;
    SELECT * INTO v_item FROM app.unit_setup_items AS item
    WHERE item.property_id = p_property AND item.list_kind = 'UNIT_TYPE'
      AND item.code = p_unit_type AND item.removed_at IS NULL
    FOR SHARE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'The Unit type was not found' USING ERRCODE = 'P0002';
    END IF;
    -- One add at a time per type, so the count of 5 holds.
    PERFORM 1 FROM app.properties WHERE id = p_property FOR UPDATE;
    SELECT count(*) INTO v_shown FROM app.front_desk_ai_photos AS photo
    WHERE photo.unit_type_item_id = v_item.id AND photo.removed_at IS NULL;
    IF v_shown >= 5 THEN
        RAISE EXCEPTION 'A Unit type has at most 5 photos' USING ERRCODE = '22023', HINT = 'TOO_MANY';
    END IF;
    BEGIN
        INSERT INTO app.front_desk_ai_photos (property_id, unit_type_item_id, picture, sha256,
            width, height, created_by)
        VALUES (p_property, v_item.id, p_picture, encode(sha256(p_picture), 'hex'), p_width,
            p_height, p_actor)
        RETURNING id INTO v_id;
    EXCEPTION
        WHEN unique_violation THEN
            RAISE EXCEPTION 'This photo is already shown for the type' USING ERRCODE = '22023',
                HINT = 'SAME_PHOTO';
        WHEN check_violation THEN
            RAISE EXCEPTION 'The photo is not a JPEG of the right size' USING ERRCODE = '22023',
                HINT = 'OUT_OF_RANGE';
    END;
    v_after := jsonb_build_object('id', v_id, 'unit_type', v_item.code, 'width', p_width,
        'height', p_height, 'size_bytes', octet_length(p_picture));
    PERFORM app.front_desk_ai_photo_audit(p_property, p_actor, 'front_desk_ai.photo.added', v_id,
        v_reason, NULL, v_after);
    RETURN v_after;
END $$;
COMMENT ON FUNCTION app.add_front_desk_ai_photo(uuid, uuid, text, bytea, integer, integer, text) IS
    'Front desk AI (DL-278): adds a JPEG photo to a Unit type (at most 5 shown); audited';

CREATE FUNCTION app.remove_front_desk_ai_photo(p_property uuid, p_actor uuid, p_photo uuid,
    p_reason text)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
    v_reason text := btrim(coalesce(p_reason, ''));
    v_before jsonb;
BEGIN
    IF p_property IS NULL OR p_actor IS NULL OR p_photo IS NULL
        OR char_length(v_reason) NOT BETWEEN 1 AND 500 THEN
        RAISE EXCEPTION 'The removal is not complete' USING ERRCODE = '22023';
    END IF;
    SELECT jsonb_build_object('id', photo.id, 'unit_type', item.code, 'width', photo.width,
            'height', photo.height, 'size_bytes', octet_length(photo.picture))
        INTO v_before
    FROM app.front_desk_ai_photos AS photo
    JOIN app.unit_setup_items AS item ON item.id = photo.unit_type_item_id
    WHERE photo.id = p_photo AND photo.property_id = p_property AND photo.removed_at IS NULL
    FOR UPDATE OF photo;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'The photo was not found' USING ERRCODE = 'P0002';
    END IF;
    UPDATE app.front_desk_ai_photos SET removed_at = statement_timestamp(), removed_by = p_actor
    WHERE id = p_photo;
    PERFORM app.front_desk_ai_photo_audit(p_property, p_actor, 'front_desk_ai.photo.removed',
        p_photo, v_reason, v_before, NULL);
    RETURN jsonb_build_object('result', 'REMOVED', 'id', p_photo);
END $$;
COMMENT ON FUNCTION app.remove_front_desk_ai_photo(uuid, uuid, uuid, text) IS
    'Front desk AI (DL-278): hides one Unit type photo (who and when kept); audited';

CREATE FUNCTION app.front_desk_ai_photo_list(p_property uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
    SELECT COALESCE(jsonb_agg(jsonb_build_object('code', item.code, 'name_en', item.name_en,
            'name_km', item.name_km,
            'photos', (SELECT COALESCE(jsonb_agg(jsonb_build_object('id', photo.id,
                    'width', photo.width, 'height', photo.height,
                    'size_bytes', octet_length(photo.picture), 'added_at', photo.created_at,
                    'added_by', photo.created_by) ORDER BY photo.created_at, photo.id), '[]'::jsonb)
                FROM app.front_desk_ai_photos AS photo
                WHERE photo.unit_type_item_id = item.id AND photo.removed_at IS NULL))
        ORDER BY item.sort_order, item.code), '[]'::jsonb)
    FROM app.unit_setup_items AS item
    WHERE item.property_id = p_property AND item.list_kind = 'UNIT_TYPE' AND item.removed_at IS NULL
$$;
COMMENT ON FUNCTION app.front_desk_ai_photo_list(uuid) IS
    'Front desk AI (DL-278): each Unit type with its shown photos (no picture bytes), for Settings';

CREATE FUNCTION app.front_desk_ai_photo(p_property uuid, p_photo uuid) RETURNS bytea
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
    SELECT photo.picture FROM app.front_desk_ai_photos AS photo
    WHERE photo.id = p_photo AND photo.property_id = p_property AND photo.removed_at IS NULL
$$;
COMMENT ON FUNCTION app.front_desk_ai_photo(uuid, uuid) IS
    'Front desk AI (DL-278): the JPEG of a shown Unit type photo, or NULL when it was removed';

CREATE FUNCTION app.front_desk_ai_type_photos(p_property uuid, p_actor uuid, p_unit_type text)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
BEGIN
    PERFORM app.require_telegram_right(p_actor, 'telegram.operate', p_property);
    RETURN app.front_desk_ai_type(p_property, p_unit_type) || jsonb_build_object('photo_ids',
        (SELECT COALESCE(jsonb_agg(photo.id ORDER BY photo.created_at, photo.id), '[]'::jsonb)
         FROM app.front_desk_ai_photos AS photo
         JOIN app.unit_setup_items AS item ON item.id = photo.unit_type_item_id
         WHERE item.property_id = p_property AND item.list_kind = 'UNIT_TYPE'
           AND item.code = p_unit_type AND item.removed_at IS NULL AND photo.removed_at IS NULL));
END $$;
COMMENT ON FUNCTION app.front_desk_ai_type_photos(uuid, uuid, text) IS
    'Front desk AI (DL-278): the names and shown photo ids of a Unit type, for the AI to send';
"""


def upgrade() -> None:
    op.execute(SQL)
    for signature in APP_FUNCTIONS:
        op.execute(f"REVOKE ALL ON FUNCTION {signature} FROM PUBLIC")
        op.execute(f"GRANT EXECUTE ON FUNCTION {signature} TO prm_runtime")


def downgrade() -> None:
    raise RuntimeError("Front desk AI migration 20270908_464 is forward-only")
