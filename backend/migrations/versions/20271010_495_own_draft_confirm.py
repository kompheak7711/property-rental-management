# ruff: noqa: E501
"""DL-372 (owner 4 Dec 2026, finance review fix 2): nobody confirms a money draft they prepared.

1. ``app.financial_draft_own_notes``: append-only, one row when the Owner writes the note that
   lets them confirm a draft they prepared themselves.
2. ``app.note_own_financial_draft(property, actor, draft, note)``: only the Owner account, only
   on a waiting draft the Owner prepared; the same note again answers the same row.
3. ``app.confirm_financial_draft_record`` (every draft kind confirms through it: Refund, Deposit
   use or keep, Payment move, Returned Payment, Final Settlement, Settlement correction and
   Invoice adjustment reversal) refuses the person who prepared the draft, unless that person
   wrote an Owner's note first; the note is kept as the decision's reason. The check covers every
   account with an account class, which is every account that can sign in (``session_actor``
   resolves no unclassified account). Older test fixtures use unclassified people and keep
   their one-person flow.
4. ``app.gl_write_off`` (Owner only, ``ledger.write_off``) prepares and confirms its Settlement
   correction draft in one step. Its reason is now also kept as the Owner's note on that draft,
   so the one-step write-off still works under point 3.

Additive, forward-only: the downgrade takes the note out of the write-off, puts back the confirm
function of migration 77 and drops the new function and table.
"""

from collections.abc import Sequence

from alembic import op
from sqlalchemy import text

revision: str = "20271010_495"
down_revision: str | None = "20271010_490"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

NOTE_FUNCTION = "app.note_own_financial_draft(uuid,uuid,uuid,text)"
WRITE_OFF_SIGNATURE = "app.gl_write_off(uuid,uuid,uuid,jsonb,text,uuid)"
WRITE_OFF_NOTE = (
    "INSERT INTO app.financial_draft_own_notes(draft_id, noted_by, note)\n"
    "        VALUES (v_draft, p_actor, btrim(p_reason));\n"
    "        "
)
WRITE_OFF_CONFIRMS = (
    "PERFORM app.confirm_settlement_late_charge_reduction(",
    "PERFORM app.confirm_settlement_charge_reduction(",
)


def _patch_write_off(*, add: bool) -> None:
    """Put the Owner's note into the one-step write-off, or take it out again."""
    definition = str(
        op.get_bind()
        .execute(
            text("SELECT pg_catalog.pg_get_functiondef(CAST(:signature AS regprocedure))"),
            {"signature": WRITE_OFF_SIGNATURE},
        )
        .scalar_one()
    )
    for confirm in WRITE_OFF_CONFIRMS:
        before, after = (confirm, WRITE_OFF_NOTE + confirm)
        if not add:
            before, after = after, before
        if definition.count(before) != 1:
            raise RuntimeError("The write-off function is not the one this migration expects")
        definition = definition.replace(before, after)
    # CREATE OR REPLACE keeps the function's owner, settings and privileges.
    op.get_bind().exec_driver_sql(definition)


CONFIRM_NEW = r"""
CREATE OR REPLACE FUNCTION app.confirm_financial_draft_record(
    p_property_id uuid, p_actor_id uuid, p_draft_id uuid, p_kind text, p_result jsonb,
    p_authorization_reference text
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE v_draft app.financial_drafts%ROWTYPE; v_note text;
BEGIN
    PERFORM app.require_invoice_command_actor(p_property_id, p_actor_id);
    IF p_authorization_reference IS DISTINCT FROM 'financial.approve' THEN
        RAISE EXCEPTION 'Only financial.approve may confirm a draft' USING ERRCODE = '42501';
    END IF;
    v_draft := app.lock_pending_financial_draft(p_property_id, p_draft_id);
    IF p_kind IS NULL OR v_draft.kind <> p_kind THEN
        RAISE EXCEPTION 'Financial draft kind does not match the confirm command'
            USING ERRCODE = '22023';
    END IF;
    -- DL-372: the preparer never confirms their own draft; the Owner may, with a note. Every
    -- person who can sign in has an account class (an account without one cannot sign in or
    -- act), so the check holds for every real person.
    IF v_draft.prepared_by = p_actor_id AND EXISTS (
        SELECT 1 FROM app.user_account_classes AS class WHERE class.actor_id = p_actor_id)
    THEN
        SELECT own.note INTO v_note FROM app.financial_draft_own_notes AS own
        WHERE own.draft_id = v_draft.id AND own.noted_by = p_actor_id;
        IF v_note IS NULL THEN
            RAISE EXCEPTION 'The person who prepared this draft cannot confirm it'
                USING ERRCODE = '42501';
        END IF;
    END IF;
    INSERT INTO app.financial_draft_decisions(
        draft_id, decision, reason, decided_at, decided_by, authorization_reference, result
    ) VALUES (
        v_draft.id, 'CONFIRMED', v_note, clock_timestamp(), p_actor_id, 'financial.approve',
        p_result
    );
    RETURN app.financial_draft_json(v_draft);
END $$;
"""

CONFIRM_OLD = r"""
CREATE OR REPLACE FUNCTION app.confirm_financial_draft_record(
    p_property_id uuid, p_actor_id uuid, p_draft_id uuid, p_kind text, p_result jsonb,
    p_authorization_reference text
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE v_draft app.financial_drafts%ROWTYPE;
BEGIN
    PERFORM app.require_invoice_command_actor(p_property_id, p_actor_id);
    IF p_authorization_reference IS DISTINCT FROM 'financial.approve' THEN
        RAISE EXCEPTION 'Only financial.approve may confirm a draft' USING ERRCODE = '42501';
    END IF;
    v_draft := app.lock_pending_financial_draft(p_property_id, p_draft_id);
    IF p_kind IS NULL OR v_draft.kind <> p_kind THEN
        RAISE EXCEPTION 'Financial draft kind does not match the confirm command'
            USING ERRCODE = '22023';
    END IF;
    INSERT INTO app.financial_draft_decisions(
        draft_id, decision, reason, decided_at, decided_by, authorization_reference, result
    ) VALUES (
        v_draft.id, 'CONFIRMED', NULL, clock_timestamp(), p_actor_id, 'financial.approve',
        p_result
    );
    RETURN app.financial_draft_json(v_draft);
END $$;
"""

SCHEMA = r"""
CREATE TABLE app.financial_draft_own_notes (
    draft_id uuid PRIMARY KEY REFERENCES app.financial_drafts(id) ON DELETE RESTRICT,
    noted_by uuid NOT NULL REFERENCES app.user_accounts(actor_id) ON DELETE RESTRICT,
    note text NOT NULL CHECK (note = btrim(note) AND length(note) BETWEEN 1 AND 500),
    noted_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
COMMENT ON TABLE app.financial_draft_own_notes IS
    'DL-372: the Owner''s note on a money draft the Owner prepared, written before confirming it.';
CREATE TRIGGER financial_draft_own_notes_immutable BEFORE UPDATE OR DELETE
    ON app.financial_draft_own_notes FOR EACH ROW
    EXECUTE FUNCTION app.reject_financial_draft_mutation();
CREATE TRIGGER financial_draft_own_notes_no_truncate BEFORE TRUNCATE
    ON app.financial_draft_own_notes FOR EACH STATEMENT
    EXECUTE FUNCTION app.reject_financial_draft_mutation();
REVOKE ALL ON TABLE app.financial_draft_own_notes FROM PUBLIC, prm_runtime, prm_financial,
    prm_bootstrap;

CREATE FUNCTION app.note_own_financial_draft(
    p_property_id uuid, p_actor_id uuid, p_draft_id uuid, p_note text
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE v_draft app.financial_drafts%ROWTYPE; v_existing app.financial_draft_own_notes%ROWTYPE;
BEGIN
    PERFORM app.require_invoice_command_actor(p_property_id, p_actor_id);
    IF p_note IS NULL OR p_note <> btrim(p_note) OR length(p_note) NOT BETWEEN 1 AND 500 THEN
        RAISE EXCEPTION 'The note is invalid' USING ERRCODE = '22023';
    END IF;
    v_draft := app.lock_pending_financial_draft(p_property_id, p_draft_id);
    IF v_draft.prepared_by <> p_actor_id OR NOT EXISTS (
        SELECT 1 FROM app.user_account_classes AS class
        WHERE class.actor_id = p_actor_id AND class.account_class = 'owner')
    THEN
        RAISE EXCEPTION 'Only the Owner notes a draft the Owner prepared' USING ERRCODE = '42501';
    END IF;
    SELECT * INTO v_existing FROM app.financial_draft_own_notes WHERE draft_id = v_draft.id;
    IF FOUND THEN
        IF v_existing.note <> p_note THEN
            RAISE EXCEPTION 'This draft already has another note' USING ERRCODE = '23505';
        END IF;
    ELSE
        INSERT INTO app.financial_draft_own_notes(draft_id, noted_by, note)
        VALUES (v_draft.id, p_actor_id, p_note);
    END IF;
    RETURN app.financial_draft_json(v_draft);
END $$;
"""


def upgrade() -> None:
    op.execute(SCHEMA)
    op.execute(CONFIRM_NEW)
    op.execute(f"REVOKE ALL ON FUNCTION {NOTE_FUNCTION} FROM PUBLIC, prm_runtime, prm_bootstrap")
    op.execute(f"GRANT EXECUTE ON FUNCTION {NOTE_FUNCTION} TO prm_financial")
    _patch_write_off(add=True)


def downgrade() -> None:
    _patch_write_off(add=False)
    op.execute(CONFIRM_OLD)
    op.execute(f"DROP FUNCTION {NOTE_FUNCTION}")
    op.execute("DROP TABLE app.financial_draft_own_notes")
