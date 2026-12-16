"""A key against a repeated Ledger save (DL-397, owner 16/12/2026; task T22b, part 1).

The same save sent twice (a lost answer, a network that sends it again) counts once:

1. ``app.gl_save_keys``: one append-only row for each save that came with a key (Property, person,
   key), with the command, a SHA-256 of the whole input, and the answer: the HTTP status, the id
   and "waiting". It holds no amount and no name. The app's login cannot read or write it.
2. ``app.gl_find_save_key``: takes the lock of the key, held until the save commits or is rolled
   back, and gives the first answer, or NULL when the key is new. Another input under the same key
   is refused (P5305). The wait of at most 3 seconds is a setting of this function only, so the
   time limits of the save itself stay as they are.
3. ``app.gl_keep_save_key``: keeps the key and the answer, in the transaction of the save. A save
   that is refused is rolled back, so it keeps no key.

Additive: no existing table, function, right or record changes. The downgrade drops the table and
the two functions, also when keys exist (owner, 16/12/2026). Only the keys are lost.
"""

from collections.abc import Sequence

from alembic import op

revision: str = "20271015_501"
down_revision: str | Sequence[str] | None = "20271014_500"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

FIND = "app.gl_find_save_key(uuid, uuid, uuid, text)"
KEEP = "app.gl_keep_save_key(uuid, uuid, uuid, text, text, integer, uuid, boolean)"

TABLE = """
CREATE TABLE app.gl_save_keys (
    property_id uuid NOT NULL REFERENCES app.properties(id) ON DELETE RESTRICT,
    actor_id uuid NOT NULL REFERENCES app.actor_identities(actor_id) ON DELETE RESTRICT,
    save_key uuid NOT NULL CHECK (save_key <> '00000000-0000-0000-0000-000000000000'::uuid),
    command text NOT NULL CHECK (command ~ '^[a-z_]{1,40}$'),
    request_digest text NOT NULL CHECK (request_digest ~ '^[0-9a-f]{64}$'),
    answer_status smallint NOT NULL CHECK (answer_status IN (200, 201)),
    record_id uuid NOT NULL,
    waiting boolean,
    saved_at timestamptz NOT NULL DEFAULT statement_timestamp() CHECK (isfinite(saved_at)),
    PRIMARY KEY (property_id, actor_id, save_key)
);
COMMENT ON TABLE app.gl_save_keys IS
    'DL-397: one Ledger save that came with a key, and its answer, so a repeat counts once';
CREATE TRIGGER gl_save_keys_reject_update_or_delete BEFORE UPDATE OR DELETE ON app.gl_save_keys
    FOR EACH ROW EXECUTE FUNCTION app.gl_reject_mutation();
CREATE TRIGGER gl_save_keys_reject_truncate BEFORE TRUNCATE ON app.gl_save_keys
    FOR EACH STATEMENT EXECUTE FUNCTION app.gl_reject_mutation();
REVOKE ALL ON TABLE app.gl_save_keys FROM PUBLIC, prm_runtime, prm_financial, prm_bootstrap;
"""

FUNCTIONS = """
CREATE FUNCTION app.gl_find_save_key(p_property uuid, p_actor uuid, p_key uuid, p_digest text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog SET lock_timeout = '3s' AS $$
DECLARE
    v_kept app.gl_save_keys%ROWTYPE;
BEGIN
    IF p_key IS NULL OR p_key = '00000000-0000-0000-0000-000000000000'::uuid THEN
        RAISE EXCEPTION 'The key of this save is not valid' USING ERRCODE = '22023';
    END IF;
    PERFORM pg_advisory_xact_lock(hashtextextended(
        'gl-save-key/' || p_property::text || '/' || p_actor::text || '/' || p_key::text, 0));
    SELECT kept.* INTO v_kept FROM app.gl_save_keys AS kept
    WHERE kept.property_id = p_property AND kept.actor_id = p_actor AND kept.save_key = p_key;
    IF NOT FOUND THEN
        RETURN NULL;
    END IF;
    IF v_kept.request_digest IS DISTINCT FROM p_digest THEN
        RAISE EXCEPTION 'The key was used for another save' USING ERRCODE = 'P5305';
    END IF;
    RETURN jsonb_build_object('status', v_kept.answer_status, 'id', v_kept.record_id,
        'waiting', v_kept.waiting);
END $$;

CREATE FUNCTION app.gl_keep_save_key(p_property uuid, p_actor uuid, p_key uuid, p_command text,
    p_digest text, p_status integer, p_record uuid, p_waiting boolean)
RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog AS $$
    INSERT INTO app.gl_save_keys (property_id, actor_id, save_key, command, request_digest,
        answer_status, record_id, waiting)
    VALUES (p_property, p_actor, p_key, p_command, p_digest, p_status, p_record, p_waiting)
$$;
"""


def upgrade() -> None:
    op.execute(TABLE)
    op.execute(FUNCTIONS)
    for function in (FIND, KEEP):
        op.execute(f"REVOKE ALL ON FUNCTION {function} FROM PUBLIC")
        op.execute(f"GRANT EXECUTE ON FUNCTION {function} TO prm_runtime")


def downgrade() -> None:
    op.execute(f"DROP FUNCTION {FIND}")
    op.execute(f"DROP FUNCTION {KEEP}")
    op.execute("DROP TABLE app.gl_save_keys")
