"""The capability catalog names every capability the application checks (login sub-slice L1b-1).

SEC-001 to SEC-003, SEC-021, API-080, DL-074, DL-081: a capability string that the code checks but
the catalog does not name would be a capability no bundle could ever give (or a typo that denies
for ever), so every dotted string constant in `backend/src` is either a catalog capability or one of
the request-digest, audit-action, log-event and function labels listed here.
"""

import ast
import re
import uuid
from pathlib import Path
from runpy import run_path

import pytest

from property_rental import access_control
from property_rental.access_control import (
    BUNDLE_CAPABILITIES,
    CAPABILITY_CATALOG,
    IDENTITY_MANAGE_ACCESS_CAPABILITY,
    OPERATIONS_STATUS_READ_CAPABILITY,
    OWNER_CLASS_CAPABILITIES,
    PER_USER_CAPABILITIES,
    PROPERTY_READ_CAPABILITY,
    SERVICE_PRINCIPAL_CAPABILITIES,
    SETTINGS_MANAGE_CAPABILITY,
    STAFF_DEFAULT_BUNDLE_CAPABILITIES,
    UNITS_READ_CAPABILITY,
    CapabilityCatalogMismatch,
    PostgresCapabilityGrantReader,
    capability_grant_path,
)
from property_rental.identity import CapabilityGrant
from property_rental.telegram_customer_bot import CUSTOMER_STEPS
from property_rental.telegram_tenant_bot import TENANT_STEPS
from property_rental.telegram_texts import APP_KEYBOARDS, CHOICE_KEYBOARDS, KEYBOARDS, TEXTS

SOURCE = Path(__file__).parents[1] / "src" / "property_rental"
DOTTED = re.compile(r"^[a-z][a-z_]*(\.[a-z][a-z_]*)+$")
# Dotted strings that are not capabilities: request-digest and audit-action labels, log events
# and database function names (V1-059 part A adds its log events, configuration field names and
# work file names). A new label is added here; a new capability goes in the catalog.
NON_CAPABILITY_LABELS = frozenset(
    {
        # ABA QR on every Invoice (DL-180): the PayWay settings, its live host and the PDF style.
        "aba_payway.api_key_file",
        "aba_payway.host",
        "aba_payway.merchant_id_file",
        "aba_payway.payment_method_code",
        # The cloud server (DL-285): the Spaces copy settings, the copy and check log events, and
        # the jobs process's log events.
        "backup.cloud_check_succeeded",
        "backup.cloud_copy",
        "backup.cloud_copy.access_key_id_file",
        "backup.cloud_copy.bucket_file",
        "backup.cloud_copy.host",
        "backup.cloud_copy.prefix",
        "backup.cloud_copy.region",
        "backup.cloud_copy.secret_access_key_file",
        "backup.cloud_copy_succeeded",
        "jobs.config_invalid",
        "jobs.finished",
        "jobs.not_ready",
        "jobs.start_failed",
        "jobs.started",
        "jobs.stopped",
        # The Telegram bots on the cloud server (DL-286): a log event and the outbound hosts the
        # jobs' own operations file adds.
        "api.anthropic.com",
        "api.telegram.org",
        "jobs.bots_config_invalid",
        "alerts.disk_paths",
        "alerts.telegram",
        "alerts.telegram.api_host",
        "app.utility_catch_up_invoice_create",
        "app.utility_final_invoice_create",
        "application.started",
        "application.stopping",
        "backup.config_invalid",
        # Telegram bots step 1: the bots' configuration fields (their text codes, keyboards and
        # chat steps are left out in application_constants).
        "backup.database_url_file",
        "backup.directory",
        "backup.encryption_key_file",
        "backup.offhost_copy_succeeded",
        "backup.pgdump",
        "backup.skipped",
        "backup.succeeded",
        "backup.tool_failed",
        "backup.verified",
        "checkout.payway.com.kh",
        "deposit.pet.create",
        "deposit.pet_departure.record",
        "deposit.pet_refund.review",
        "deposit.receipt.record",
        "deposit.required.adjust",
        "deposit.security.create",
        "http.request",
        "invoice.css",
        "lease.cancel",
        "lease.draft",
        "lease.draft.update",
        "lease.inspection.record",
        "lease.move_out.final_inputs.record",
        "lease.move_out.record",
        "lease.notice.record",
        "lease.sign",
        "lease.signer.add",
        "lease.signer.remove",
        "lease.signer.sign",
        "lease.terminate",
        "log_retention.completed",
        "log_retention.config_invalid",
        "logs.directory",
        "opened.pgdump",
        "operations_check.completed",
        "operations_check.config_invalid",
        "operations_check.migration_recorded",
        "request.completed",
        "request.exception",
        "reservation.cancel",
        "reservation.create",
        "reservation.expire",
        "reservation.extend",
        "restore.pgdump",
        "restore_test.counts_differ",
        "restore_test.succeeded",
        "security.protected_key_file_missing",
        "unit.created",
        "unit.updated",
        "unit.status_changed",
        "unit.rent_terms_changed",
        # V1.1 rework part 1 (DL-116) audit actions.
        "unit.features_changed",
        "unit.for_rent_changed",
        "unpaid_initial.moved_in_credit",
        "unpaid_initial.never_moved_in",
        "utility.baseline.record",
        "utility.catch_up_invoice.create",
        "utility.final_invoice.create",
        # The sign-in clean-up command's log events (V1-056 slice 12c), not capabilities.
        "sign_in_prune.completed",
        "sign_in_prune.config_invalid",
        "sign_in_prune.failed",
        "sign_in_prune.usage",
        "telegram_bots.bots",
        "telegram_bots.bots.token_file",
        "telegram_bots.media_directory",
        "telegram_bots.relay_host",
        # A SQL column name in ledger_books_api.source_sql, not a capability.
        "entry.id",
        # The starts of the AI staff's text codes that the pull job sends at once
        # (telegram_send_job.QUICK_TEXT_CODES), not capabilities.
        "customer.ai_",
        "tenant.helper_",
    }
)


def dotted_constants(path: Path) -> set[str]:
    return {
        node.value
        for node in ast.walk(ast.parse(path.read_text(encoding="utf-8")))
        if isinstance(node, ast.Constant)
        and isinstance(node.value, str)
        and DOTTED.fullmatch(node.value)
    }


def application_constants() -> set[str]:
    found: set[str] = set()
    for path in SOURCE.rglob("*.py"):
        if path.name != "access_control.py":
            found |= dotted_constants(path)
    # The Telegram bots' fixed text codes, keyboards and chat steps are names of their own.
    return (
        found
        - set(TEXTS)
        - set(KEYBOARDS)
        - set(CHOICE_KEYBOARDS)
        - set(APP_KEYBOARDS)
        - TENANT_STEPS
        - CUSTOMER_STEPS
    )


def test_the_capability_catalog_names_every_capability_the_code_checks() -> None:
    found = application_constants()
    assert found - NON_CAPABILITY_LABELS <= set(CAPABILITY_CATALOG)
    assert not NON_CAPABILITY_LABELS & set(CAPABILITY_CATALOG)
    # Every label listed is still used, so the list cannot hide a removed capability.
    assert NON_CAPABILITY_LABELS <= found
    # The 68 capabilities the application checks today are all in the catalog (login sub-slice
    # L5: `service_rates.manage` and `utility_rates.manage` no longer open a route), with the
    # three V1-057 report and export rights, V1-061 `rent.below_default`, and the ledger
    # posting routes' `ledger.read` and `ledger.accounts.manage` (General Ledger phase 6 step 2),
    # and the 8 rights of the money record routes (step 3: `expenses.request`, `.approve`,
    # `.record`, `supplier_bills.pay`, `ledger.money_move`, `.owner_money`, `.petty_cash`,
    # `.cash_count`), and the 4 rights of the close routes (step 4: `ledger.adjustments.prepare`,
    # `.adjustments.approve`, `.opening_balances`, `.close`), and the 4 rights of the step 4
    # part 2 routes (`ledger.fixed_assets`, `.reconcile`, `.budgets.prepare`, `.budgets.approve`),
    # and `ledger.write_off` of part 3, and the 6 product and stock rights (V1.1 part 4, DL-121),
    # and `quotations.read` and `quotations.make` (V1.1 part 6, DL-123; the database alone checks
    # `quotations.lower_price`), and the 4 Problem report rights (V1.1 part 7, DL-124), and the
    # 5 short-stay rights (`short_stays.read`, `.desk`, `.housekeeping`, `.approve`, `.credit`),
    # and `problem_reports.costs` (DL-130), and
    # `telegram.read` and `telegram.operate` of the Telegram app pages (bots step 2c, DL-128),
    # and `telegram.contact` and `telegram.faq` of Contact office and FAQ (step 2d, DL-170),
    # and `visit_requests.read` of the Visit requests list (step 3a, DL-171), and
    # `visit_requests.work` and `visit_requests.manage` of the request steps (step 3b, DL-172),
    # and the 12 HR rights the HR routes check (HRIS phase 6), and the 2 Joint Inspection
    # rights (DL-243), and `accountant_ai.books_check` of the Books check page (DL-282), and
    # `accountant_ai.manage` of the month note's Write again (DL-283), and
    # `expenses.approve_over_limit` of the waiting-expense decision (DL-373).
    assert len(found - NON_CAPABILITY_LABELS) == 132
    # Review round 1: a capability constant added to the catalog module itself is a catalog name.
    assert dotted_constants(SOURCE / "access_control.py") - set(CAPABILITY_CATALOG) == set()


def test_the_catalog_holds_the_approved_new_names() -> None:
    # HRIS phase 1 (migration 20270430_300): 12 HR rights; daily and weekly rent: 5 rights;
    # Telegram bots: 7 rights; Joint Inspection (DL-243): 2 rights; AI Manager (DL-263): 1;
    # Tenant helper (DL-274): 2; Front desk AI (DL-280): 2; Accountant AI (DL-281): 2;
    # AI Manager upgrade (DL-288): 2 (`ai_office.view`, `staff_tasks.give`).
    assert len(CAPABILITY_CATALOG) == 149
    assert list(CAPABILITY_CATALOG) == sorted(CAPABILITY_CATALOG)
    assert all(DOTTED.fullmatch(name) and len(name) <= 128 for name in CAPABILITY_CATALOG)
    assert all(description.strip() for description in CAPABILITY_CATALOG.values())
    assert {
        SETTINGS_MANAGE_CAPABILITY,
        OPERATIONS_STATUS_READ_CAPABILITY,
        PROPERTY_READ_CAPABILITY,
        UNITS_READ_CAPABILITY,
        "rent_nonpayment.evaluate",
    } <= set(CAPABILITY_CATALOG)
    assert {
        SETTINGS_MANAGE_CAPABILITY,
        OPERATIONS_STATUS_READ_CAPABILITY,
        PROPERTY_READ_CAPABILITY,
        UNITS_READ_CAPABILITY,
        "rent_nonpayment.evaluate",
    } & application_constants() == set()


def test_each_capability_has_one_grant_path() -> None:
    """Q-2026-10-21-151 (a), Q-2026-10-21-161 (a) and Q-2026-10-21-162 (b)."""
    sets = (PER_USER_CAPABILITIES, OWNER_CLASS_CAPABILITIES, SERVICE_PRINCIPAL_CAPABILITIES)
    # Review round 2: the sets do not overlap, so no capability can silently take the first path.
    assert sum(len(found) for found in sets) == len(frozenset().union(*sets))
    paths = {capability: capability_grant_path(capability) for capability in CAPABILITY_CATALOG}
    assert {capability for capability, path in paths.items() if path != "bundle"} == {
        SETTINGS_MANAGE_CAPABILITY,
        IDENTITY_MANAGE_ACCESS_CAPABILITY,
        "rent_nonpayment.evaluate",
    }
    assert paths[SETTINGS_MANAGE_CAPABILITY] == "per_user"
    assert paths[IDENTITY_MANAGE_ACCESS_CAPABILITY] == "owner_class"
    assert paths["rent_nonpayment.evaluate"] == "service_principal"
    assert paths["billing.generate"] == "bundle"
    assert BUNDLE_CAPABILITIES == {c for c, path in paths.items() if path == "bundle"}
    assert len(BUNDLE_CAPABILITIES) == 146
    with pytest.raises(KeyError):
        capability_grant_path("reports.export")


class _FakeCursor:
    def __init__(self, rows: list[tuple[object, ...]]) -> None:
        self.rows = rows

    def __enter__(self) -> "_FakeCursor":
        return self

    def __exit__(self, *args: object) -> None:
        return None

    def execute(self, query: str, parameters: tuple[object, ...]) -> None:
        assert "app.actor_capability_grants" in query and len(parameters) == 1

    def fetchall(self) -> list[tuple[object, ...]]:
        return self.rows


class _FakeConnection:
    def __init__(self, rows: list[tuple[object, ...]]) -> None:
        self.rows = rows

    def cursor(self) -> "_FakeCursor":
        return _FakeCursor(self.rows)


def test_the_grant_reader_groups_property_ids_and_refuses_names_it_may_not_give() -> None:
    reader = PostgresCapabilityGrantReader(
        _FakeConnection([("leases.read", "p1"), ("leases.read", "p2"), ("units.read", "p1")])
    )
    assert reader.grants_for(uuid.uuid4()) == frozenset(
        {
            CapabilityGrant("leases.read", frozenset({"p1", "p2"})),
            CapabilityGrant("units.read", frozenset({"p1"})),
        }
    )
    assert PostgresCapabilityGrantReader(_FakeConnection([])).grants_for(uuid.uuid4()) == (
        frozenset()
    )
    for refused_name in ("reports.export", "rent_nonpayment.evaluate"):
        # Review round 1: also a catalog name the reader may not give (a service principal's;
        # the per-user Settings access is given from sub-slice L1d).
        with pytest.raises(CapabilityCatalogMismatch):
            PostgresCapabilityGrantReader(
                _FakeConnection([("leases.read", "p1"), (refused_name, "p1")])
            ).grants_for(uuid.uuid4())
    assert PostgresCapabilityGrantReader(
        _FakeConnection([("identity.manage_access", "p1"), ("settings.manage", "p1")])
    ).grants_for(uuid.uuid4()) == frozenset(
        {
            CapabilityGrant("identity.manage_access", frozenset({"p1"})),
            CapabilityGrant("settings.manage", frozenset({"p1"})),
        }
    )


# Owner answer (a) to Q-2026-10-21-150 (DL-081): what Staff get, with G7's two payment lines.
STAFF_APPROVED = frozenset(
    {
        "identity.read_self",
        "customers.read",
        "customers.manage",
        "reservations.read",
        "reservations.create",
        "utility.read",
        "utility_readings.record",
        "payments.read",
        "payments.record",
        "payments.allocate",
        "receipts.read",
        "final_settlements.prepare",
        "leases.read",
        "invoices.read",
        "deposits.read",
        "credits.read",
        "refunds.read",
        "customer_ledger.read",
        "rent_nonpayment.read",
        # Owner answer 2026-10-25: Staff record the day-20 and day-30 Rent letters.
        "rent_nonpayment.case_manage",
        "rent_nonpayment.event_post",
        "configuration.read",
        "units.read",
        "property.read",
        "reservations.cancel",
        "reservations.complete",
        "leases.draft",
        "lease_signers.manage",
        "leases.inspect",
        "leases.move_out",
        "utility.calculate",
        "receipts.reprint",
        "refunds.create",
        # General Ledger (owner 2026-11-03, phase 6 plan L1): every role sends Expense requests.
        "expenses.request",
        # V1.1 part 4 (DL-121): Staff see products, record Purchases and move stock.
        "products.read",
        "stock.purchase",
        "stock.transfer",
        # V1.1 part 6 (DL-123): Staff see Quotations.
        "quotations.read",
        # V1.1 part 7 (DL-124): Staff see and add Problem reports.
        "problem_reports.read",
        "problem_reports.add",
        # Telegram bots step 2d part 2 (DL-170): Staff answer Contact office.
        "telegram.contact",
        # Telegram bots step 3a (DL-171): Staff see Visit requests; 3b (DL-172): they work them.
        "visit_requests.read",
        "visit_requests.work",
        # Daily and weekly rent (migration 20270531_310): see, front desk and housekeeping.
        "short_stays.read",
        "short_stays.desk",
        "short_stays.housekeeping",
        # Joint Inspection (migration 20270805_423, DL-243): Staff do move-in and move-out ones.
        "joint_inspections.record",
    }
)
# What Staff never get (DL-081, Q-150 (a) with the owner's note, DL-080 item 2, Q-161 (a)); the
# names that are not bundle capabilities can never be in any bundle.
STAFF_NEVER = frozenset(
    {
        # AI Manager (DL-263): the Owner's private bot.
        "ai_manager.manage",
        # AI Manager upgrade (DL-288): the AI office page and giving tasks are for the Owner
        # and the Manager only.
        "ai_office.view",
        "staff_tasks.give",
        # Tenant helper (DL-274): the settings and the history are not for Staff.
        "tenant_helper.history",
        "tenant_helper.manage",
        # Front desk AI (DL-280): the settings and the history are not for Staff.
        "front_desk_ai.history",
        "front_desk_ai.manage",
        # Accountant AI (DL-281): the settings, the history and the Books check are not for Staff.
        "accountant_ai.books_check",
        "accountant_ai.manage",
        "financial.approve",
        "invoices.void",
        "audit.view",
        # DL-072 answer 5: no money reports, no audit export and no data export for Staff.
        "reports.read",
        "audit.export",
        "data.export",
        "operations.status.read",
        # Telegram bots step 1: the bot jobs and their health are for the Owner and Manager.
        "telegram.operate",
        "telegram.read",
        # Step 2d part 2: the FAQ is edited by the Owner and the Manager only (round 29).
        "telegram.faq",
        # Step 3b (DL-172): only the Owner and the Manager give Visit requests and mark Spam.
        "visit_requests.manage",
        # DL-243: only the Owner and the Manager replace a finished Joint Inspection.
        "joint_inspections.replace",
        "leases.warn",
        "utility_readings.correct",
        "utility_meters.manage",
        "utility.estimate",
        "invoices.create",
        "invoices.issue",
        "invoices.adjust",
        "damage_charges.bill",
        "deposits.manage",
        "deposits.refund.qualify",
        "reservation_deposits.refund",
        "payments.reverse",
        "payments.allocations.reverse",
        "credits.recognize",
        "credits.apply",
        "credits.reverse",
        "credits.applications.reverse",
        "late_payment.review",
        "exchange_rates.manage",
        "leases.sign",
        "reservations.extend",
        "leases.terminate",
        "billing.generate",
        "property.manage",
        # V1.1 part 4 (DL-121): only a Manager or the Owner adds products, types a Service's
        # cost or records an Adjustment; only the Owner changes mark-ups.
        "products.manage",
        "products.prices",
        "stock.adjust",
        # V1.1 part 6 (DL-123): Staff read Quotations; the Owner may tick Make Quotations for
        # Staff in Roles. Only a Manager or the Owner lowers a price.
        "quotations.make",
        "quotations.lower_price",
        # V1.1 part 7 (DL-124): only a Manager or the Owner plans, closes and joins Problem
        # reports and records the tenant's answer.
        "problem_reports.plan",
        "problem_reports.join",
        # Daily and weekly rent (owner 2026-11-03, U1/U2): a Manager approves damage charges and
        # extra discounts; only the Owner or a Manager turns late-cancel money into Credit.
        "short_stays.approve",
        "short_stays.credit",
        # DL-130: only a Manager or the Owner checks repair costs.
        "problem_reports.costs",
        # HRIS phase 1 (migration 20270430_300): Staff hold no HR right.
        "hr.employees.read",
        "hr.employees.manage",
        "hr.salaries.read",
        "hr.salaries.manage",
        "hr.loans.prepare",
        "hr.loans.approve",
        "hr.payroll.prepare",
        "hr.payroll.approve",
        "hr.payroll.pay",
        "hr.attendance.read",
        "hr.attendance.manage",
        "hr.overtime.approve",
    }
)
# Owner answer (a) to Q-2026-10-21-164: none of these nine is in the Staff bundle.
STAFF_NOT_NAMED = frozenset(
    {
        "deposits.dispose",
        "deposits.correct",
        "reservation_deposits.dispose",
        "reservation_deposits.correct",
        "reservation_deposits.override",
        "refunds.correct",
        "refunds.corrections.reverse",
        "late_payment.charge_correction",
        "late_payment.final_decision",
        # V1-061 (owner 2026-10-29, DL-110): a Rent below the Unit's default needs a Manager.
        "rent.below_default",
    }
)
# General Ledger (owner 2026-11-03, phase 6 plan L1): the Owner and Manager only.
STAFF_NOT_LEDGER = frozenset(
    {
        "expenses.approve",
        "expenses.approve_over_limit",
        "expenses.record",
        "ledger.accounts.manage",
        "ledger.adjustments.approve",
        "ledger.adjustments.prepare",
        "ledger.budgets.approve",
        "ledger.budgets.prepare",
        "ledger.cash_count",
        "ledger.close",
        "ledger.fixed_assets",
        "ledger.money_move",
        "ledger.opening_balances",
        "ledger.owner_money",
        "ledger.petty_cash",
        "ledger.read",
        "ledger.reconcile",
        "ledger.write_off",
        "supplier_bills.manage",
        "supplier_bills.pay",
    }
)
# Replaced by `settings.manage` in sub-slice L5 (Q-2026-10-21-151 (a)); not in the Staff bundle.
RATE_CAPABILITIES = frozenset({"service_rates.manage", "utility_rates.manage"})


def test_the_default_staff_bundle_holds_exactly_the_approved_daily_work() -> None:
    assert STAFF_DEFAULT_BUNDLE_CAPABILITIES == STAFF_APPROVED
    assert len(STAFF_APPROVED) == 47
    assert STAFF_APPROVED <= BUNDLE_CAPABILITIES
    groups = (STAFF_APPROVED, STAFF_NEVER, STAFF_NOT_NAMED, STAFF_NOT_LEDGER, RATE_CAPABILITIES)
    # Every bundle capability is in exactly one group, so a new bundle capability must be
    # placed by the owner before the Staff list can be called complete.
    assert sum(len(group) for group in groups) == len(BUNDLE_CAPABILITIES)
    assert frozenset().union(*groups) == BUNDLE_CAPABILITIES
    assert not STAFF_APPROVED & (
        OWNER_CLASS_CAPABILITIES | PER_USER_CAPABILITIES | SERVICE_PRINCIPAL_CAPABILITIES
    )


# DL-447 (task T145): the permissions of the Roles screen whose rights work for a Staff account only
# while its sign-in code is set up, each with all its rights. test_roles_permissions_migration.py
# checks them on the real database.
SIGN_IN_CODE_PERMISSIONS = {
    "APPROVE": frozenset(
        {
            "credits.applications.reverse",
            "credits.apply",
            "credits.recognize",
            "credits.reverse",
            "deposits.correct",
            "deposits.dispose",
            "deposits.manage",
            "deposits.refund.qualify",
            "financial.approve",
            "invoices.adjust",
            "invoices.void",
            "late_payment.charge_correction",
            "late_payment.final_decision",
            "late_payment.review",
            "payments.allocations.reverse",
            "payments.reverse",
            "refunds.correct",
            "refunds.corrections.reverse",
            "rent.below_default",
            "reservation_deposits.correct",
            "reservation_deposits.dispose",
            "reservation_deposits.override",
            "reservation_deposits.refund",
        }
    ),
    "SETUP": frozenset(
        {
            "exchange_rates.manage",
            "property.manage",
            "service_rates.manage",
            "utility_meters.manage",
            "utility_rates.manage",
        }
    ),
    "GL_REQOK": frozenset({"expenses.approve", "ledger.petty_cash"}),
    "GL_EXPOK": frozenset({"expenses.approve_over_limit"}),
    "GL_MANUAL": frozenset({"ledger.adjustments.approve", "ledger.adjustments.prepare"}),
    "GL_ACCT": frozenset(
        {
            "ledger.accounts.manage",
            "ledger.budgets.approve",
            "ledger.budgets.prepare",
            "ledger.fixed_assets",
            "ledger.opening_balances",
        }
    ),
    "GL_OWNER": frozenset({"ledger.owner_money", "ledger.write_off"}),
    "GL_EXP": frozenset(
        {
            "expenses.record",
            "ledger.cash_count",
            "ledger.money_move",
            "supplier_bills.manage",
            "supplier_bills.pay",
        }
    ),
    "GL_CLOSE": frozenset({"ledger.close", "ledger.reconcile"}),
    "HR_PAY_APPROVE": frozenset({"hr.loans.approve", "hr.payroll.approve", "hr.payroll.pay"}),
    "HR_SALARIES": frozenset(
        {"hr.loans.prepare", "hr.payroll.prepare", "hr.salaries.manage", "hr.salaries.read"}
    ),
    "PRODUCT_PRICES": frozenset({"products.prices"}),
    "QUOTATION_LOWER_PRICE": frozenset({"quotations.lower_price"}),
    "RULES": frozenset({SETTINGS_MANAGE_CAPABILITY}),
    "SHORT_STAYS_APPROVE": frozenset({"short_stays.approve"}),
    "SHORT_STAYS_CREDIT": frozenset({"short_stays.credit"}),
}
SIGN_IN_CODE_RIGHTS = frozenset().union(*SIGN_IN_CODE_PERMISSIONS.values())
# DL-447: decided not to need the code, next to the daily work of STAFF_APPROVED.
NO_SIGN_IN_CODE_RIGHTS = frozenset(
    {
        "accountant_ai.books_check",
        "accountant_ai.manage",
        "ai_manager.manage",
        "ai_office.view",
        "audit.export",
        "audit.view",
        "billing.generate",
        "damage_charges.bill",
        "data.export",
        "front_desk_ai.history",
        "front_desk_ai.manage",
        "hr.attendance.manage",
        "hr.attendance.read",
        "hr.employees.manage",
        "hr.employees.read",
        "hr.overtime.approve",
        # Only the Owner account has it, and that account always needs the code.
        "identity.manage_access",
        "invoices.create",
        "invoices.issue",
        "joint_inspections.replace",
        "leases.sign",
        "leases.terminate",
        "leases.warn",
        "ledger.read",
        "operations.status.read",
        "problem_reports.costs",
        "problem_reports.join",
        "problem_reports.plan",
        "products.manage",
        "quotations.make",
        "reports.read",
        "reservations.extend",
        "staff_tasks.give",
        "stock.adjust",
        "telegram.faq",
        "telegram.operate",
        "telegram.read",
        "tenant_helper.history",
        "tenant_helper.manage",
        "utility.estimate",
        "utility_readings.correct",
        "visit_requests.manage",
    }
)
MIGRATIONS = Path(__file__).parents[1] / "migrations" / "versions"


def test_the_rights_that_need_the_sign_in_code_are_the_decided_ones() -> None:
    """DL-447 (task T145): every right a person can hold is decided, with or without the sign-in
    code, and the code and the database hold the same list. `settings.manage` has its own older
    rule in the database (DL-081), so the migration does not name it."""
    every = set(CAPABILITY_CATALOG) - SERVICE_PRINCIPAL_CAPABILITIES
    groups = (SIGN_IN_CODE_RIGHTS, NO_SIGN_IN_CODE_RIGHTS, STAFF_APPROVED)
    undecided = sorted(every - frozenset().union(*groups))
    assert not undecided, f"decide if these rights need the sign-in code (DL-447): {undecided}"
    assert frozenset().union(*groups) == every
    assert sum(len(group) for group in groups) == len(every)
    assert (len(SIGN_IN_CODE_PERMISSIONS), len(SIGN_IN_CODE_RIGHTS)) == (16, 59)

    # Read by name, so that a missing list is reported as the fault and not as an import error.
    in_code = frozenset(getattr(access_control, "SIGN_IN_CODE_CAPABILITIES", ()))
    missing = sorted(SIGN_IN_CODE_RIGHTS - in_code)
    assert not missing, f"these rights do not need the sign-in code in the code: {missing}"
    extra = sorted(in_code - SIGN_IN_CODE_RIGHTS)
    assert not extra, f"these rights need the sign-in code in the code, not decided: {extra}"

    files = [path.name for path in MIGRATIONS.glob("*_sign_in_code_follows_rights.py")]
    assert len(files) == 1, f"one migration gives the database this rule, found: {files}"
    in_database = run_path(str(MIGRATIONS / files[0]))["CAPABILITIES"]
    assert sorted(in_database) == sorted(SIGN_IN_CODE_RIGHTS - {SETTINGS_MANAGE_CAPABILITY})
