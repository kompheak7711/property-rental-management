"""For Staff, strong rights work only with the sign-in code set up (DL-447; task T145).

Until now ``app.actor_capability_grants`` gave a Staff account every right of its roles, with or
without two-step sign-in. Only "Change business rules" asked for it (DL-081). From this migration:

1. A right in CAPABILITIES (it approves or moves money, shows or changes salaries, or changes
   rates, prices or Property details) works for a Staff account only while its sign-in code is
   set up. Its other rights work as before. Owner and Manager accounts always need the code: no
   change.
2. An active Staff account that holds such a right and need not use the code is asked for it: its
   sessions end and it sets the code up at its next sign-in. Both histories record it, under the
   Owner's name. A database without an Owner account asks nobody; there the rights only sleep.

The downgrade puts the old text back; an account that was asked for the code keeps it.
"""

import re
from collections.abc import Sequence

from alembic import op
from sqlalchemy import text

revision: str = "20271018_504"
down_revision: str | Sequence[str] | None = "20271017_503"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

READER = "app.actor_capability_grants(uuid)"

# SIGN_IN_CODE_CAPABILITIES of `access_control.py` without `settings.manage`: the reader has an
# older rule of its own for that one (DL-081).
CAPABILITIES = """
    credits.applications.reverse credits.apply credits.recognize credits.reverse
    deposits.correct deposits.dispose deposits.manage deposits.refund.qualify
    exchange_rates.manage expenses.approve expenses.approve_over_limit expenses.record
    financial.approve hr.loans.approve hr.loans.prepare hr.payroll.approve hr.payroll.pay
    hr.payroll.prepare hr.salaries.manage hr.salaries.read invoices.adjust invoices.void
    late_payment.charge_correction late_payment.final_decision late_payment.review
    ledger.accounts.manage ledger.adjustments.approve ledger.adjustments.prepare
    ledger.budgets.approve ledger.budgets.prepare ledger.cash_count ledger.close
    ledger.fixed_assets ledger.money_move ledger.opening_balances ledger.owner_money
    ledger.petty_cash ledger.reconcile ledger.write_off
    payments.allocations.reverse payments.reverse products.prices property.manage
    quotations.lower_price refunds.correct refunds.corrections.reverse rent.below_default
    reservation_deposits.correct reservation_deposits.dispose reservation_deposits.override
    reservation_deposits.refund service_rates.manage short_stays.approve short_stays.credit
    supplier_bills.manage supplier_bills.pay utility_meters.manage utility_rates.manage
""".split()
NAMES = ", ".join(f"'{name}'" for name in CAPABILITIES)

OLD = """             AND catalog.grant_path = 'bundle'
            UNION
"""
NEW = f"""             AND catalog.grant_path = 'bundle'
            CROSS JOIN account
            -- DL-447: for a Staff account these rights work only while its code is set up.
            WHERE bundle_capability.capability_id NOT IN ({NAMES})
               OR account.account_class IN ('owner', 'manager')
               OR (
                   account.account_class = 'staff'
                   AND app.staff_sign_in_code_is_set_up(p_actor_id)
               )
            UNION
"""

ASK = f"""DO $$
DECLARE
    v_owner uuid;
    v_zone text;
    v_property uuid;
    v_account record;
    v_version integer;
    v_before jsonb;
    v_after jsonb;
    v_ended integer;
    v_at timestamptz := statement_timestamp();
BEGIN
    SELECT classification.actor_id INTO v_owner FROM app.user_account_classes AS classification
    WHERE classification.account_class = 'owner';
    IF v_owner IS NULL THEN
        RETURN;
    END IF;
    SELECT property.id, property.timezone_name INTO v_property, v_zone
    FROM app.properties AS property;
    FOR v_account IN
        SELECT account.actor_id, account.display_name, account.audit_name
        FROM app.user_accounts AS account
        JOIN app.user_account_classes AS classification
          ON classification.actor_id = account.actor_id
         AND classification.account_class = 'staff'
        WHERE account.lifecycle_state = 'active'
          AND account.mfa_policy_class = 'optional'
          AND EXISTS (
              SELECT 1 FROM app.actor_capability_grants(account.actor_id) AS held
              WHERE held.capability_id IN ({NAMES}))
        ORDER BY account.actor_id
        FOR UPDATE OF account
    LOOP
        v_version := app.user_account_version(v_account.actor_id);
        v_before := jsonb_build_object('display_name', v_account.display_name,
            'audit_name', v_account.audit_name, 'lifecycle_state', 'active',
            'mfa_policy_class', 'optional', 'version', v_version);
        v_after := v_before || jsonb_build_object(
            'mfa_policy_class', 'required', 'version', v_version + 1);
        UPDATE app.user_accounts SET mfa_policy_class = 'required'
        WHERE actor_id = v_account.actor_id;
        v_ended := app.revoke_live_sessions(v_account.actor_id, v_owner,
            'material_privilege_reduction', 'access-admin-mfa-required');
        INSERT INTO app.user_account_changes (actor_id, version, changed_by_actor_id,
            previous_state, resulting_state, provenance)
        VALUES (v_account.actor_id, v_version + 1, v_owner, v_before, v_after,
            'sign-in-code-follows-rights');
        INSERT INTO app.audit_events (id, occurred_at, business_date, actor_id, action,
            entity_type, entity_id, reason, authorization_reference, property_id,
            previous_state, resulting_state, correlation_id, source, outcome)
        VALUES (gen_random_uuid(), v_at, timezone(v_zone, v_at)::date, v_owner,
            'identity.account.updated', 'user_account', v_account.actor_id,
            'Two-step sign-in follows the rights: the account holds a right that needs it',
            'identity.manage_access', v_property, v_before,
            v_after || jsonb_build_object('sessions_revoked', v_ended),
            gen_random_uuid(), 'ADMINISTRATIVE', 'SUCCEEDED');
    END LOOP;
END $$
"""


def _literal_colons(sql: str) -> str:
    """Keep a ``:word`` in the function text from reading as a SQLAlchemy bind parameter."""
    return re.sub(r"(?<![:\w\\]):(?=\w)", r"\\:", sql)


def _patch(old: str, new: str) -> None:
    definition = str(
        op.get_bind()
        .execute(
            text("SELECT pg_catalog.pg_get_functiondef(CAST(:signature AS regprocedure))"),
            {"signature": READER},
        )
        .scalar_one()
    )
    if definition.count(old) != 1:
        raise RuntimeError(f"{READER} changed: expected {old!r} once")
    # CREATE OR REPLACE keeps the function identity, owner, settings and privileges.
    op.execute(_literal_colons(definition.replace(old, new)))


def upgrade() -> None:
    # First the accounts: the old reader still says who holds such a right.
    op.execute(ASK)
    _patch(OLD, NEW)


def downgrade() -> None:
    _patch(NEW, OLD)
