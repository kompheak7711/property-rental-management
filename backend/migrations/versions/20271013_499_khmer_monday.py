"""Monday in Khmer is "ចន្ទ" (DL-386, owner 06/12/2026).

The owner wrote that Monday in Khmer is "ចន្ទ", not "ច័ន្ទ". Two database functions hold the
old spelling: ``app.visit_day_words`` (the day of a viewing in the Customer bot, migration 288)
and ``app.telegram_faq_starter`` (the starter FAQ answer on office hours, migration 336). Each
is replaced with the same body and the new spelling. FAQ answers already loaded are the
property's own words and stay as they are (staff change them on the Telegram FAQ page). No
table, right or money rule changes. Additive, forward-only.
"""

from collections.abc import Sequence

from alembic import op
from sqlalchemy import text

revision: str = "20271013_499"
down_revision: str | Sequence[str] | None = "20271012_494"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

OLD: str = "ច័ន្ទ"
NEW: str = "ចន្ទ"
FUNCTIONS: tuple[str, ...] = (
    "app.visit_day_words(timestamptz,text,text)",
    "app.telegram_faq_starter()",
)


def upgrade() -> None:
    for signature in FUNCTIONS:
        definition = str(
            op.get_bind()
            .execute(
                text("SELECT pg_catalog.pg_get_functiondef(CAST(:signature AS regprocedure))"),
                {"signature": signature},
            )
            .scalar_one()
        )
        if OLD not in definition:
            raise RuntimeError(f"Khmer Monday contract changed: {signature}")
        # CREATE OR REPLACE keeps the function identity, owner, settings and privileges.
        op.execute(definition.replace(OLD, NEW))


def downgrade() -> None:
    raise RuntimeError("Khmer Monday migration is forward-only")
