"""DL-377 (money controls, Overview to-do): how many money drafts wait to be confirmed.

The Ledger Overview's To-do card lists what waits for a decision (DL-372 to DL-374): big expenses
and cash counts waiting for the Owner, and money drafts (refunds, deposit decisions, payment
moves, final settlements and the others of DL-372) not yet confirmed or refused. The runtime
login may read the hold tables but not ``app.financial_drafts``, so the count comes from one
read-only function with no names or amounts in it.

Additive: the downgrade drops the function.
"""

from collections.abc import Sequence

from alembic import op

revision: str = "20271011_498"
down_revision: str | None = "20271011_497"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

SIGNATURE = "app.gl_drafts_to_confirm(uuid)"


def upgrade() -> None:
    op.execute(
        """
        CREATE FUNCTION app.gl_drafts_to_confirm(p_property uuid)
        RETURNS bigint LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
            SELECT count(*)
            FROM app.financial_drafts AS draft
            WHERE draft.property_id = p_property
              AND NOT EXISTS (SELECT 1 FROM app.financial_draft_decisions AS decision
                              WHERE decision.draft_id = draft.id)
        $$;
        COMMENT ON FUNCTION app.gl_drafts_to_confirm(uuid) IS
            'DL-377: how many money drafts of a Property wait to be confirmed or refused';
        """
    )
    op.execute(f"REVOKE ALL ON FUNCTION {SIGNATURE} FROM PUBLIC")
    op.execute(f"GRANT EXECUTE ON FUNCTION {SIGNATURE} TO prm_runtime")


def downgrade() -> None:
    op.execute(f"DROP FUNCTION {SIGNATURE}")
