"""Helpers of the PostgreSQL administration flow (login slice sub-slice L2b-2)."""

import re
import sys
import unicodedata
from collections.abc import Iterator
from contextlib import contextmanager
from dataclasses import dataclass
from datetime import UTC, datetime
from pathlib import Path
from typing import cast
from uuid import UUID, uuid4

import psycopg
import pytest

from property_rental.access_admin_api import (
    AccessAdministrationNotFound,
    AccessAdministrationRejected,
    AccessAdministrationUnavailable,
    AdministrationAuditContext,
)
from property_rental.access_admin_flow import (
    ACCOUNTS,
    ASSIGNMENTS,
    BUNDLES,
    CORRELATION_NAMESPACE,
    ISSUE_ONE_TIME_PASSWORD,
    KNOWN_REFUSALS,
    RECENT_REAUTHENTICATION,
    ROLES,
    Connection,
    PostgresAccessAdministrationFlow,
    _page,
    _refusal,
    correlation_id,
    normalized_name,
    normalized_username,
)
from property_rental.local_authentication import normalize_local_username
from property_rental.visible_text import SPACE_SEPARATORS


def test_the_request_id_is_the_correlation_id_or_a_stable_uuid5_of_it() -> None:
    request_id = uuid4()
    assert correlation_id(str(request_id)) == request_id
    assert correlation_id("access-admin-test") == correlation_id("access-admin-test")
    assert correlation_id("access-admin-test").version == 5
    assert correlation_id("access-admin-test") != correlation_id("access-admin-other")
    assert CORRELATION_NAMESPACE == UUID("6d3c1f0e-5b7a-4c2e-9f41-0a8e2b7d5c13")


def test_names_are_nfc_with_single_spaces_and_usernames_lower_case() -> None:
    decomposed = "Cafe\u0301   Owner\u00a0Desk\u3000"
    assert normalized_name(decomposed) == "Caf\u00e9 Owner Desk"
    assert normalized_name("\u179f\u17bb\u1781\u17b6  \u1785\u17b6\u1793\u17cb") == (
        "\u179f\u17bb\u1781\u17b6 \u1785\u17b6\u1793\u17cb"
    )
    # Review round 1: control characters and line breaks are not folded into spaces; the
    # database name check refuses them.
    for kept in ("Dara\tSok", "Dara\nSok", "Dara\u2028Sok", "Dara\x1fSok"):
        assert normalized_name(kept) == kept
    assert normalized_username(" Dara.Sok ") == "dara.sok"
    assert normalized_username("Cafe\u0301") == "caf\u00e9"
    # Review round 1 (security): no white space but U+0020 in a username. Q-2026-10-22-170 (a)
    # (sub-slice L2d): other spaces are now tidied into one U+0020 instead of refused.
    for spaced in ("ann\u00a0lee", "ann\u2009lee", "ann\u3000lee"):
        assert normalized_username(spaced) == "ann lee"
    with pytest.raises(AccessAdministrationRejected) as caught:
        normalized_username("ann\tlee")
    assert (caught.value.status_code, caught.value.code) == (422, "INVALID_NAME")


def test_database_errors_become_stable_refusals_without_database_text() -> None:
    def rejected(exc: psycopg.Error) -> tuple[int, str]:
        refusal = _refusal(exc)
        assert isinstance(refusal, AccessAdministrationRejected)
        assert "app." not in refusal.message
        return refusal.status_code, refusal.code

    assert rejected(psycopg.errors.SerializationFailure()) == (412, "STALE_VERSION")
    assert rejected(psycopg.errors.UniqueViolation()) == (409, "CONFLICT")
    assert rejected(psycopg.errors.InvalidParameterValue()) == (422, "VALIDATION_ERROR")
    assert rejected(psycopg.errors.CheckViolation()) == (409, "TRY_AGAIN")
    assert rejected(psycopg.errors.DeadlockDetected()) == (409, "TRY_AGAIN")
    assert rejected(psycopg.DataError()) == (422, "VALIDATION_ERROR")
    assert isinstance(_refusal(psycopg.errors.NoDataFound()), AccessAdministrationNotFound)
    # Review round 1: a 42501 other than the Owner check (for example a missing grant) is a
    # misconfiguration, not a refusal of the actor.
    for unknown in (
        psycopg.errors.InsufficientPrivilege(),
        psycopg.errors.ObjectNotInPrerequisiteState(),
        psycopg.errors.UndefinedFunction(),
        psycopg.OperationalError(),
    ):
        assert isinstance(_refusal(unknown), AccessAdministrationUnavailable)


def test_pages_follow_the_text_order_after_the_cursor() -> None:
    items = ["c", "a", "d", "b"]
    first, cursor = _page(items, lambda item: item, None, 2)
    assert (first, cursor) == (("a", "b"), "b")
    second, cursor = _page(items, lambda item: item, cursor, 2)
    assert (second, cursor) == (("c", "d"), None)


def test_every_known_database_message_is_word_for_word_in_the_migrations() -> None:
    """Review round 1: a later change of a database message must not quietly turn its refusal
    into a generic or an unavailable answer."""
    versions = Path(__file__).parents[1] / "migrations" / "versions"
    sources = "\n".join(path.read_text(encoding="utf-8") for path in versions.glob("*.py"))
    messages = [key for key in KNOWN_REFUSALS if " " in key]
    assert set(KNOWN_REFUSALS) - set(messages) == {
        "user_accounts_normalized_username_key",
        "role_bundles_property_lower_name_key",
        "role_bundles_name_check",
        # Q-2026-10-22-169 (a): the bundle name check of sub-slice L2c (migration 20270126_183).
        "role_bundles_name_visible_check",
        # V1.1 part 3: the Khmer role name check (migration 20270423_273).
        "role_bundles_name_kh_check",
    }
    for message in messages:
        assert f"'{message}'" in sources, message


def test_names_usernames_and_the_sign_in_lookup_lose_the_zero_width_space() -> None:
    """DL-081, Q-2026-10-22-169 (a) (sub-slice L2c): every save path removes U+200B from a name
    and a username, and the sign-in lookup uses the creation rule (NFC, U+200B removed)."""
    sokha, chan = "\u179f\u17bb\u1781\u17b6", "\u1785\u17b6\u1793\u17cb"
    assert normalized_name(f"\u200b{sokha}\u200b {chan}\u200b") == f"{sokha} {chan}"
    assert normalized_name(f"{sokha}\u200b\u200b{chan}") == f"{sokha}{chan}"
    assert normalized_username("\u200bDara.Sok\u200b ") == "dara.sok"
    assert normalize_local_username(" Cafe\u0301\u200b.Desk ") == "caf\u00e9.desk"
    assert normalize_local_username("Dara.Sok") == normalized_username("Dara.Sok")


def test_usernames_are_tidied_like_the_sign_in_lookup_and_other_white_space_is_refused() -> None:
    """DL-081, Q-2026-10-22-170 (a) (sub-slice L2d): a username typed with odd or double spaces
    is saved with one ordinary space between words and none at either end, exactly as the
    sign-in lookup tidies the typed username; a tab or a line break is still refused."""
    for typed in (
        "Sokha  Chan",
        " Sokha\u00a0Chan ",
        "Sokha\u3000\u2009 Chan",
        "\u200bSokha \u202f Chan\u205f",
        "SOKHA\u1680CHAN",
    ):
        assert normalized_username(typed) == "sokha chan", typed
        assert normalize_local_username(typed) == "sokha chan", typed
    assert normalized_name("Sokha  Chan") == "Sokha Chan"
    for refused in ("Sokha\tChan", "Sokha\nChan", "Sokha\u2028Chan", "Sokha\x85Chan"):
        with pytest.raises(AccessAdministrationRejected) as caught:
            normalized_username(refused)
        assert (caught.value.status_code, caught.value.code) == (422, "INVALID_NAME")


def test_the_tidied_spaces_are_exactly_the_unicode_space_separators() -> None:
    """DL-081, Q-2026-10-22-170 (a) (sub-slice L2d review round 1): the spaces that are tidied
    are exactly the code points of Unicode category Zs, so every space a keyboard can type is
    tidied and nothing else is."""
    space_separators = {
        point for point in range(sys.maxunicode + 1) if unicodedata.category(chr(point)) == "Zs"
    }
    tidied = {
        point
        for point in range(sys.maxunicode + 1)
        if not 0xD800 <= point <= 0xDFFF and SPACE_SEPARATORS.fullmatch(chr(point))
    }
    assert tidied == space_separators


STAND_IN_PROPERTY = "a3c5e1d2-6f70-4b18-9c2d-5e4f3a2b1c0d"
STAND_IN_CONTEXT = AdministrationAuditContext(
    actor_id="b7d9f3e4-1a2b-4c3d-8e5f-6a7b8c9d0e1f",
    request_id="stand-in",
    session_token="stand-in-session",
    reauthentication_token="stand-in-reauthentication",
)


@dataclass
class StandInAccount:
    account_class: str
    mfa_policy_class: str
    lifecycle_state: str = "active"
    names: tuple[str, str, str] = ("stand.in", "Stand In", "Stand In")
    version: int = 1


@dataclass
class StandInRole:
    capability_ids: tuple[str, ...]
    name: str
    version: int = 1
    turned_off: bool = False


class StandInRows:
    def __init__(self, rows: list[tuple[object, ...]]) -> None:
        self._rows = rows

    def fetchone(self) -> tuple[object, ...] | None:
        return self._rows[0] if self._rows else None

    def fetchall(self) -> list[tuple[object, ...]]:
        return self._rows


class StandInDatabase:
    """Answers the flow's statements from plain records. It shows only what the flow asks the
    database to do: that a right does not work without the code is a rule of the database, proved
    in test_roles_permissions_migration.py."""

    def __init__(self, default_staff_role: tuple[str, ...]) -> None:
        self.accounts: dict[UUID, StandInAccount] = {}
        self.roles: dict[UUID, StandInRole] = {}
        self.given: list[tuple[UUID, UUID]] = []
        self.asked: list[UUID] = []
        self.transactions = 0
        self.default_staff_role = self.add_role(*default_staff_role)

    def add_account(
        self, account_class: str, mfa_policy_class: str, lifecycle_state: str = "active"
    ) -> UUID:
        user_id = uuid4()
        self.accounts[user_id] = StandInAccount(account_class, mfa_policy_class, lifecycle_state)
        return user_id

    def add_role(self, *capability_ids: str) -> UUID:
        role_id = uuid4()
        self.roles[role_id] = StandInRole(capability_ids, f"Role {len(self.roles) + 1}")
        return role_id

    def execute(self, query: str, parameters: tuple[object, ...] = ()) -> StandInRows:
        return StandInRows(self._rows(query, parameters))

    def _rows(self, query: str, parameters: tuple[object, ...]) -> list[tuple[object, ...]]:
        if query == RECENT_REAUTHENTICATION:
            return [(1,)]
        if query == ISSUE_ONE_TIME_PASSWORD:
            return [(uuid4(), datetime(2027, 1, 2, 3, 0, tzinfo=UTC), False, False, False, 0)]
        if query == ACCOUNTS:
            return [
                (
                    str(user_id),
                    *account.names,
                    account.lifecycle_state,
                    account.mfa_policy_class,
                    account.account_class,
                    False,
                    account.version,
                )
                for user_id, account in self.accounts.items()
            ]
        if query == ROLES:
            return [
                (
                    str(role_id),
                    STAND_IN_PROPERTY,
                    role.name,
                    None,
                    role.version,
                    role.turned_off,
                    False,
                    list(role.capability_ids),
                    sum(given == role_id for _, given in self.given),
                )
                for role_id, role in self.roles.items()
            ]
        if query == BUNDLES:
            return [
                (
                    str(role_id),
                    STAND_IN_PROPERTY,
                    role.name,
                    role.version,
                    list(role.capability_ids),
                )
                for role_id, role in self.roles.items()
            ]
        if query == ASSIGNMENTS:
            return [(str(user_id), str(role_id)) for user_id, role_id in self.given]
        if "FROM app.properties" in query:
            return [(STAND_IN_PROPERTY,)]
        called = re.search(r"app\.(admin_\w+)\(", query)
        return [(self._change(called.group(1) if called else query, parameters),)]

    def _change(self, function: str, parameters: tuple[object, ...]) -> object:
        """What an `app.admin_*` function changes, without its checks and its audit event."""
        if function == "admin_create_account":
            username, display_name, audit_name, account_class = map(str, parameters[1:5])
            mfa_policy_class = "required" if account_class == "manager" else "optional"
            user_id = self.add_account(account_class, mfa_policy_class)
            self.accounts[user_id].names = (username, display_name, audit_name)
            self.given.append((user_id, self.default_staff_role))
            return user_id
        target = UUID(str(parameters[1]))
        if function == "admin_assign_role_bundle":
            self.given.append((target, UUID(str(parameters[2]))))
            return uuid4()
        if function == "admin_update_account":
            account = self.accounts[target]
            # Only the setting changes: no name, not disabled, and from the version just read.
            assert parameters[2:7] == (account.version, None, None, False, "required")
            account.mfa_policy_class = "required"
            account.version += 1
            self.asked.append(target)
            return account.version
        if function in ("admin_change_role", "admin_update_role_bundle"):
            role = self.roles[target]
            rights = parameters[5] if function == "admin_change_role" else parameters[4]
            role.capability_ids = tuple(cast(list[str], rights))
            role.version += 1
            return role.version
        raise AssertionError(f"the stand-in database has no answer for: {function}")


class StandInFlow(PostgresAccessAdministrationFlow):
    def __init__(self, database: StandInDatabase) -> None:
        super().__init__("postgresql://stand-in.invalid/none")
        self._stand_in = database

    @contextmanager
    def _transaction(self) -> Iterator[Connection]:
        self._stand_in.transactions += 1
        yield cast(Connection, self._stand_in)


def test_giving_a_strong_role_asks_the_staff_account_for_its_sign_in_code() -> None:
    """DL-447 (task T145): a Staff account that gets a right of the sign-in code list, by a role
    given, by a right added to its role or by the default Staff role at creation, is asked for the
    sign-in code in the same transaction. Nobody else is asked: not for ordinary rights, not an
    account that must use the code already, not a disabled one."""
    database = StandInDatabase(default_staff_role=("payments.record", "ledger.cash_count"))
    flow = StandInFlow(database)
    wrong: list[str] = []

    def check(step: str, *expected: UUID) -> None:
        asked, database.asked = database.asked, []
        if set(expected) - set(asked):
            wrong.append(f"{step} and the sign-in code was not asked for")
        if set(asked) - set(expected) or len(asked) != len(set(asked)):
            wrong.append(f"{step} and the sign-in code was asked for without need")

    def give(user_id: UUID, role_id: UUID) -> None:
        flow.assign_role_bundle(
            user_id=user_id,
            role_bundle_id=role_id,
            property_id=STAND_IN_PROPERTY,
            audit_context=STAND_IN_CONTEXT,
        )

    ordinary = database.add_role("payments.record", "leases.sign")
    strong = database.add_role("payments.record", "financial.approve")
    salaries = database.add_role(
        "hr.loans.prepare", "hr.payroll.prepare", "hr.salaries.manage", "hr.salaries.read"
    )
    staff = database.add_account("staff", "optional")
    clerk = database.add_account("staff", "optional")
    with_code = database.add_account("staff", "required")
    manager = database.add_account("manager", "required")
    disabled = database.add_account("staff", "optional", "disabled")

    give(staff, ordinary)
    check("a role with ordinary rights was given")
    give(staff, strong)
    check("the role with financial.approve was given", staff)
    give(clerk, salaries)
    check("the role with the salary rights was given", clerk)
    give(with_code, strong)
    check("the role was given to a Staff account that must use the code")
    give(manager, strong)
    check("the role was given to a Manager account")

    # A right added to a role that people hold already, by the Roles screen and by the older route.
    first, second = (database.add_account("staff", "optional") for _ in range(2))
    desk, night_desk = (database.add_role("payments.record") for _ in range(2))
    for user_id in (first, with_code, manager, disabled):
        database.given.append((user_id, desk))
    for user_id in (second, with_code, manager, disabled):
        database.given.append((user_id, night_desk))
    flow.save_role(
        property_id=STAND_IN_PROPERTY,
        role_bundle_id=desk,
        expected_version=1,
        name=database.roles[desk].name,
        name_kh=None,
        capability_ids=("payments.record", "property.manage"),
        turned_off=False,
        audit_context=STAND_IN_CONTEXT,
    )
    check("property.manage was added to a role in use", first)
    flow.update_role_bundle(
        role_bundle_id=night_desk,
        property_id=STAND_IN_PROPERTY,
        expected_version=1,
        name=None,
        capability_ids=("payments.record", "credits.apply"),
        revoke_affected_sessions_on_capability_reduction=True,
        audit_context=STAND_IN_CONTEXT,
    )
    check("credits.apply was added to a role in use (older route)", second)

    # The owner may put such a right in the default Staff role, here `ledger.cash_count`.
    created = flow.create_user(
        property_id=STAND_IN_PROPERTY,
        username="new.operator",
        display_name="New Operator",
        audit_name="New Operator",
        account_class="staff",
        audit_context=STAND_IN_CONTEXT,
    )
    check("a user was made with ledger.cash_count in the default Staff role", created.user_id)
    assert created.one_time_password is not None

    assert not wrong, "\n".join(wrong)
    # One transaction for each of the eight actions: the change and the demand go together.
    assert database.transactions == 8
