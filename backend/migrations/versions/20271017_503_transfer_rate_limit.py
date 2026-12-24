"""A Fund transfer with riel stays near the riel rate of its day (DL-411; task T68).

Until now ``app.gl_move_money`` took any dollars for any riel, so a wrong rate in the browser posted
up to 1,000 times too many dollars and put the difference on 4100. From this migration it checks:

1. The rate of the day: the newest record on or before the day of the transfer, in the Property's
   time zone, as the month-end valuation takes it. A record outside 3,000 to 6,000 riel (DL-409) is
   skipped. With none up to that day, the first one after it. With none at all the transfer is
   refused.
2. The dollars received are at most 5% (and 1 cent for rounding) away from the riel at that rate,
   and so are the dollars paid when they come from a dollar account. The dollars that leave a riel
   account are its book cost, so they are not compared. Refused with the hint
   ``TRANSFER_RATE_FAR``. The check has whole numbers only: no division and no rounding.
3. A difference between the dollars paid and received needs its riel amount.

Only the text of the function changes: the owner, the rights and every saved record stay. The
downgrade puts the old text back and loses no data.
"""

import re
from collections.abc import Sequence

from alembic import op
from sqlalchemy import text

revision: str = "20271017_503"
down_revision: str | Sequence[str] | None = "20271016_502"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

MOVE_MONEY = (
    "app.gl_move_money(uuid, uuid, date, text, text, bigint, bigint, bigint, uuid, text, uuid)"
)

VARIABLES = """    v_entry uuid;
BEGIN
"""
NEW_VARIABLES = """    v_entry uuid;
    v_day_end timestamptz;
    v_khr numeric;
BEGIN
"""

DAY_CHECK = """    PERFORM app.gl_check_record_day(p_property, p_moved_on);
"""
RATE_CHECK = """    -- DL-411: the dollars stay near the riel, at the riel rate of the day of the transfer.
    IF p_riel_minor IS NULL AND v_received <> p_amount_cents THEN
        RAISE EXCEPTION 'An exchange difference needs its riel amount, with the rate'
            USING ERRCODE = '22023';
    END IF;
    IF p_riel_minor IS NOT NULL THEN
        SELECT (p_moved_on + 1)::timestamp AT TIME ZONE property.timezone_name
        INTO STRICT v_day_end
        FROM app.properties AS property WHERE property.id = p_property;
        SELECT rate.system_rate_khr_per_usd INTO v_khr FROM app.exchange_rate_records AS rate
        WHERE rate.applicable_at < v_day_end
          AND rate.system_rate_khr_per_usd BETWEEN 3000 AND 6000
        ORDER BY rate.applicable_at DESC, rate.id DESC LIMIT 1;
        IF NOT FOUND THEN
            SELECT rate.system_rate_khr_per_usd INTO v_khr FROM app.exchange_rate_records AS rate
            WHERE rate.applicable_at >= v_day_end
              AND rate.system_rate_khr_per_usd BETWEEN 3000 AND 6000
            ORDER BY rate.applicable_at, rate.id LIMIT 1;
        END IF;
        IF v_khr IS NULL THEN
            RAISE EXCEPTION 'There is no saved riel rate from 3,000 to 6,000 riel for $1'
                USING ERRCODE = '22023';
        END IF;
        -- 5% of the riel, and 1 cent for rounding. Numeric, so no amount is too large to check.
        -- Dollars that leave a riel account are its book cost, not dollars at the rate.
        IF abs(v_received::numeric * v_khr - p_riel_minor::numeric * 100) * 100
                > 500 * p_riel_minor::numeric + 100 * v_khr
            OR (v_from.cash_kind NOT IN ('CASH_KHR', 'BANK_KHR')
                AND abs(p_amount_cents::numeric * v_khr - p_riel_minor::numeric * 100) * 100
                    > 500 * p_riel_minor::numeric + 100 * v_khr) THEN
            RAISE EXCEPTION
                'The dollars are more than 5%% away from the riel rate of %, % riel for $1',
                to_char(p_moved_on, 'DD/MM/YYYY'), to_char(v_khr, 'FM9,999')
                USING ERRCODE = '22023', HINT = 'TRANSFER_RATE_FAR';
        END IF;
    END IF;
"""

# (old text, new text); each old text is in the function once.
CHANGES = ((VARIABLES, NEW_VARIABLES), (DAY_CHECK, DAY_CHECK + RATE_CHECK))


def _literal_colons(sql: str) -> str:
    """Keep ``'money_move:'`` text from reading as a SQLAlchemy bind parameter."""
    return re.sub(r"(?<![:\w\\]):(?=\w)", r"\\:", sql)


def _patch(changes: Sequence[tuple[str, str]]) -> None:
    definition = str(
        op.get_bind()
        .execute(
            text("SELECT pg_catalog.pg_get_functiondef(CAST(:signature AS regprocedure))"),
            {"signature": MOVE_MONEY},
        )
        .scalar_one()
    )
    for old, new in changes:
        if definition.count(old) != 1:
            raise RuntimeError(f"{MOVE_MONEY} changed: expected {old!r} once")
        definition = definition.replace(old, new)
    # CREATE OR REPLACE keeps the function identity, owner, settings and privileges.
    op.execute(_literal_colons(definition))


def upgrade() -> None:
    _patch(CHANGES)


def downgrade() -> None:
    _patch([(new, old) for old, new in CHANGES])
