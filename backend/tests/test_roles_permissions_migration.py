"""Roles and permissions on the real database (migration 20270423_273, V1.1 part 3, DL-120).

The permissions list covers every capability a person can hold once; the default roles are whole
permissions with Khmer names; a role can be turned off only without users; "Change business
rules" is a role right with the DL-081 sign-in code rule; and the old per-user Settings access
becomes that role on upgrade.
"""

from __future__ import annotations

import uuid
from collections.abc import Iterable, Iterator, Set
from dataclasses import dataclass
from typing import Any, Literal
from urllib.parse import urlsplit

import psycopg
import pytest
from alembic.config import Config
from alembic.script import ScriptDirectory

from property_rental.access_admin_api import RoleView
from property_rental.access_admin_flow import PostgresAccessAdministrationFlow
from property_rental.access_control import BUNDLE_CAPABILITIES
from test_access_admin_flow_migration import allow_admin_actions, context, live_session, refused
from test_access_control import SIGN_IN_CODE_PERMISSIONS, SIGN_IN_CODE_RIGHTS
from test_default_role_bundles_migration import SEED_QUERY
from test_migrations import _run_alembic, _temporary_migration_database, _url_with_database
from test_move_in_migration import migrated_database_url as migrated_database_url
from test_move_in_migration import runtime_database_url
from test_role_bundle_migration import add_account, add_bundle, assign, the_property
from test_settings_access_migration import add_sign_in_code

REVISION = "20270423_273"
GRANTS = "SELECT capability_id FROM app.actor_capability_grants(%s)"


@dataclass(frozen=True)
class RolesDatabase:
    owner_url: str
    runtime_url: str
    property_id: str
    owner: uuid.UUID
    manager: uuid.UUID
    staff: uuid.UUID
    defaults: tuple[uuid.UUID, uuid.UUID, uuid.UUID]


@pytest.fixture(scope="module")
def roles_database(migrated_database_url: str) -> Iterator[RolesDatabase]:
    assert migrated_database_url
    with _temporary_migration_database("prm_roles_permissions") as temporary:
        assert _run_alembic("upgrade", "head").returncode == 0
        runtime_url = _url_with_database(
            runtime_database_url(), urlsplit(temporary).path.lstrip("/")
        )
        with psycopg.connect(temporary) as setup:
            property_id = the_property(setup)
            owner = add_account(setup, "owner")
            manager = add_account(setup, "manager")
            staff = add_account(setup, "staff")
            seeded = setup.execute(SEED_QUERY, (property_id,)).fetchone()
            assert seeded is not None
            setup.commit()
        allow_admin_actions(temporary, owner, manager)
        yield RolesDatabase(
            temporary,
            runtime_url,
            str(property_id),
            owner,
            manager,
            staff,
            (uuid.UUID(str(seeded[0])), uuid.UUID(str(seeded[1])), uuid.UUID(str(seeded[2]))),
        )


def grants(database: RolesDatabase, actor: uuid.UUID) -> set[str]:
    with psycopg.connect(database.owner_url) as connection:
        return {str(row[0]) for row in connection.execute(GRANTS, (actor,)).fetchall()}


def sign_in_state(connection: psycopg.Connection[Any], actor: uuid.UUID) -> tuple[str, int]:
    """If the account must use the sign-in code, and how many of its sessions are not ended."""
    row = connection.execute(
        "SELECT account.mfa_policy_class, (SELECT count(*) FROM app.browser_sessions AS browser "
        "WHERE browser.actor_id = account.actor_id AND browser.revoked_at IS NULL) "
        "FROM app.user_accounts AS account WHERE account.actor_id = %s",
        (actor,),
    ).fetchone()
    assert row is not None
    return str(row[0]), int(row[1])


def test_migration_273_follows_the_reservation_rules() -> None:
    scripts = ScriptDirectory.from_config(Config("alembic.ini"))
    found = scripts.get_revision(REVISION)
    assert found is not None and found.down_revision == "20270422_272"
    with pytest.raises(RuntimeError, match="forward-only"):
        found.module.downgrade()


def test_every_capability_a_person_holds_is_in_exactly_one_permission(
    roles_database: RolesDatabase,
) -> None:
    with psycopg.connect(roles_database.owner_url) as connection:
        unlisted = connection.execute(
            "SELECT capability_id FROM app.capabilities WHERE grant_path <> 'service_principal' "
            "EXCEPT SELECT capability_id FROM app.permission_capabilities"
        ).fetchall()
        assert unlisted == []
        rows = connection.execute(
            "SELECT permission_code, group_code, capability_ids FROM app.permission_catalog()"
        ).fetchall()
        listed = [name for row in rows for name in row[2]]
        assert len(listed) == len(set(listed))
        assert [row[1] for row in rows if row[0] == "BASIC"] == [None]
        assert all(row[1] is not None for row in rows if row[0] != "BASIC")
        assert {"settings.manage", "identity.manage_access"} <= set(listed)
        assert "rent_nonpayment.evaluate" not in listed
        for change in (
            "UPDATE app.permissions SET name_en = 'x' WHERE permission_code = 'RULES'",
            "DELETE FROM app.permission_capabilities WHERE capability_id = 'ledger.read'",
        ):
            with pytest.raises(psycopg.errors.IntegrityConstraintViolation):
                connection.execute(change)
            connection.rollback()


def test_the_default_roles_are_whole_permissions_with_khmer_names(
    roles_database: RolesDatabase,
) -> None:
    database = roles_database
    flow = PostgresAccessAdministrationFlow(database.runtime_url)
    found = flow.roles_and_permissions(
        property_id=database.property_id, actor_id=str(database.owner), request_id="r"
    )
    by_id = {role.role_bundle_id: role for role in found.roles}
    owner_role, manager_role, staff_role = (by_id[bundle] for bundle in database.defaults)
    assert (owner_role.name_kh, manager_role.name_kh, staff_role.name_kh) == (
        "ម្ចាស់",
        "អ្នកគ្រប់គ្រង",
        "បុគ្គលិក",
    )
    assert owner_role.owner_role and not manager_role.owner_role
    assert "settings.manage" in owner_role.capability_ids
    assert "settings.manage" not in manager_role.capability_ids
    for role in (owner_role, manager_role, staff_role):
        held = set(role.capability_ids)
        for permission in found.permissions:
            given = set(permission.capability_ids) & held
            if permission.permission_code == "USERS":
                assert not given
            else:
                assert given in (set(), set(permission.capability_ids)), (
                    role.name,
                    permission.permission_code,
                )
    assert found.permissions[0].permission_code == "BASIC" and set(
        found.permissions[0].capability_ids
    ) <= set(staff_role.capability_ids)


def test_change_business_rules_is_a_role_right_with_the_sign_in_code_rule(
    roles_database: RolesDatabase,
) -> None:
    database = roles_database
    flow = PostgresAccessAdministrationFlow(database.runtime_url)
    role = flow.save_role(
        property_id=database.property_id,
        role_bundle_id=None,
        expected_version=None,
        name=f"Rules {uuid.uuid4().hex[:6]}",
        name_kh="ច្បាប់",
        capability_ids=("settings.manage", "ledger.read"),
        turned_off=False,
        audit_context=context(database.owner),
    )
    assert role.version == 1 and role.holders == 0
    assert {"settings.manage", "ledger.read", "units.read", "identity.read_self"} <= set(
        role.capability_ids
    )
    refused(
        "SIGN_IN_CODE_REQUIRED",
        409,
        flow.assign_role_bundle,
        user_id=database.staff,
        role_bundle_id=role.role_bundle_id,
        property_id=database.property_id,
        audit_context=context(database.owner),
    )
    flow.assign_role_bundle(
        user_id=database.manager,
        role_bundle_id=role.role_bundle_id,
        property_id=database.property_id,
        audit_context=context(database.owner),
    )
    assert {"settings.manage", "ledger.read"} <= grants(database, database.manager)
    with psycopg.connect(database.owner_url) as connection:
        add_sign_in_code(connection, database.staff)
        connection.commit()
    flow.assign_role_bundle(
        user_id=database.staff,
        role_bundle_id=role.role_bundle_id,
        property_id=database.property_id,
        audit_context=context(database.owner),
    )
    assert "settings.manage" in grants(database, database.staff)
    # The code reset: the right stops working (DL-081), the role stays.
    with psycopg.connect(database.owner_url) as connection:
        connection.execute(
            "UPDATE app.user_accounts SET mfa_policy_class='optional' WHERE actor_id=%s",
            (database.staff,),
        )
        connection.commit()
    assert "settings.manage" not in grants(database, database.staff)
    assert "ledger.read" in grants(database, database.staff)
    # A role with users is not turned off; taking the right away keeps the other rights.
    refused(
        "ROLE_HAS_USERS",
        409,
        flow.save_role,
        property_id=database.property_id,
        role_bundle_id=role.role_bundle_id,
        expected_version=1,
        name=role.name,
        name_kh=role.name_kh,
        capability_ids=("ledger.read",),
        turned_off=True,
        audit_context=context(database.owner),
    )
    saved = flow.save_role(
        property_id=database.property_id,
        role_bundle_id=role.role_bundle_id,
        expected_version=1,
        name=role.name,
        name_kh=role.name_kh,
        capability_ids=("ledger.read",),
        turned_off=False,
        audit_context=context(database.owner),
    )
    assert saved.version == 2 and saved.holders == 2
    assert "settings.manage" not in saved.capability_ids
    assert "settings.manage" not in grants(database, database.manager)
    assert "ledger.read" in grants(database, database.manager)


def test_a_turned_off_role_gives_nothing_and_cannot_be_given(
    roles_database: RolesDatabase,
) -> None:
    database = roles_database
    flow = PostgresAccessAdministrationFlow(database.runtime_url)
    role = flow.save_role(
        property_id=database.property_id,
        role_bundle_id=None,
        expected_version=None,
        name=f"Night desk {uuid.uuid4().hex[:6]}",
        name_kh=None,
        capability_ids=("ledger.close",),
        turned_off=False,
        audit_context=context(database.owner),
    )
    off = flow.save_role(
        property_id=database.property_id,
        role_bundle_id=role.role_bundle_id,
        expected_version=1,
        name=role.name,
        name_kh=None,
        capability_ids=("ledger.close",),
        turned_off=True,
        audit_context=context(database.owner),
    )
    assert off.turned_off and off.version == 2
    refused(
        "ROLE_TURNED_OFF",
        409,
        flow.assign_role_bundle,
        user_id=database.manager,
        role_bundle_id=role.role_bundle_id,
        property_id=database.property_id,
        audit_context=context(database.owner),
    )
    refused(
        "STALE_VERSION",
        412,
        flow.save_role,
        property_id=database.property_id,
        role_bundle_id=role.role_bundle_id,
        expected_version=1,
        name=role.name,
        name_kh=None,
        capability_ids=("ledger.close",),
        turned_off=False,
        audit_context=context(database.owner),
    )
    with psycopg.connect(database.owner_url) as connection:
        # Even a row written past the screen gives nothing while the role is off.
        connection.execute(
            "INSERT INTO app.user_role_assignments (assignment_id, actor_id, role_bundle_id, "
            "property_id, provenance) VALUES (%s, %s, %s, %s, 'test')",
            (uuid.uuid4(), database.manager, role.role_bundle_id, database.property_id),
        )
        connection.commit()
    assert role.role_bundle_id in {
        assignment.role_bundle_id
        for assignment in flow.roles_and_permissions(
            property_id=database.property_id, actor_id=str(database.owner), request_id="r"
        ).assignments
    }
    # The Manager role has no ledger.close (the Owner's own ledger work).
    assert "ledger.close" not in grants(database, database.manager)


def test_the_owner_role_is_locked_and_only_for_the_owner(roles_database: RolesDatabase) -> None:
    database = roles_database
    flow = PostgresAccessAdministrationFlow(database.runtime_url)
    owner_role = next(
        role
        for role in flow.roles_and_permissions(
            property_id=database.property_id, actor_id=str(database.owner), request_id="r"
        ).roles
        if role.owner_role
    )
    for name, turned_off in (("Boss", False), (owner_role.name, True)):
        refused(
            "OWNER_ROLE_LOCKED",
            403,
            flow.save_role,
            property_id=database.property_id,
            role_bundle_id=owner_role.role_bundle_id,
            expected_version=owner_role.version,
            name=name,
            name_kh=owner_role.name_kh,
            capability_ids=owner_role.capability_ids,
            turned_off=turned_off,
            audit_context=context(database.owner),
        )
    # One Owner: the Owner role is not given to anyone else, and the Owner keeps it.
    refused(
        "OWNER_ROLE_LOCKED",
        403,
        flow.assign_role_bundle,
        user_id=database.manager,
        role_bundle_id=owner_role.role_bundle_id,
        property_id=database.property_id,
        audit_context=context(database.owner),
    )
    if owner_role.holders == 0:
        flow.assign_role_bundle(
            user_id=database.owner,
            role_bundle_id=owner_role.role_bundle_id,
            property_id=database.property_id,
            audit_context=context(database.owner),
        )
    refused(
        "OWNER_ROLE_LOCKED",
        403,
        flow.remove_role_assignment,
        user_id=database.owner,
        role_bundle_id=owner_role.role_bundle_id,
        property_id=database.property_id,
        reason="Try to lock myself out",
        audit_context=context(database.owner),
    )
    refused(
        "FORBIDDEN",
        403,
        flow.save_role,
        property_id=database.property_id,
        role_bundle_id=None,
        expected_version=None,
        name="Not the Owner",
        name_kh=None,
        capability_ids=(),
        turned_off=False,
        audit_context=context(database.manager),
    )


def test_the_old_settings_access_becomes_the_change_business_rules_role(
    migrated_database_url: str,
) -> None:
    assert migrated_database_url
    with _temporary_migration_database("prm_roles_upgrade") as temporary:
        assert _run_alembic("upgrade", "20270422_272").returncode == 0
        with psycopg.connect(temporary) as setup:
            property_id = the_property(setup)
            owner = add_account(setup, "owner")
            manager = add_account(setup, "manager")
            setup.execute(SEED_QUERY, (property_id,))
            given: Any = setup.execute(
                "SELECT app.give_settings_access(%s, %s, %s)",
                (owner, manager, "Changes the Water Rate"),
            ).fetchone()
            setup.commit()
        assert _run_alembic("upgrade", "head").returncode == 0
        with psycopg.connect(temporary) as connection:
            removed = connection.execute(
                "SELECT reason FROM app.user_capability_grant_removals WHERE grant_id = %s",
                (given[0],),
            ).fetchone()
            assert removed is not None and "Change business rules" in str(removed[0])
            role = connection.execute(
                "SELECT bundle.name, bundle.name_kh, bundle.settings_access "
                "FROM app.user_role_assignments AS assignment "
                "JOIN app.role_bundles AS bundle USING (role_bundle_id) "
                "WHERE assignment.actor_id = %s AND bundle.settings_access",
                (manager,),
            ).fetchall()
            assert role == [("Change business rules", "ប្ដូរច្បាប់អាជីវកម្ម", True)]
            held = {str(row[0]) for row in connection.execute(GRANTS, (manager,)).fetchall()}
            assert "settings.manage" in held


def test_a_staff_account_uses_strong_rights_only_with_its_sign_in_code(
    roles_database: RolesDatabase,
) -> None:
    """DL-447 (task T145): a right that approves or moves money, shows or changes salaries, or
    changes rates, prices, Property details or business rules works for a Staff account only while
    its sign-in code is set up, whatever role gives it and whenever it was given. Its ordinary
    rights do not depend on the code; Owner and Manager accounts do not change."""
    database = roles_database
    flow = PostgresAccessAdministrationFlow(database.runtime_url)
    found = flow.roles_and_permissions(
        property_id=database.property_id, actor_id=str(database.owner), request_id="r"
    )
    # The decided list is whole permissions of the real permissions list.
    assert {
        permission.permission_code: frozenset(permission.capability_ids)
        for permission in found.permissions
        if permission.permission_code in SIGN_IN_CODE_PERMISSIONS
    } == SIGN_IN_CODE_PERMISSIONS
    by_id = {role.role_bundle_id: role for role in found.roles}
    owner_role, manager_role, staff_role = (by_id[bundle] for bundle in database.defaults)
    daily = set(staff_role.capability_ids)
    manager_strong = SIGN_IN_CODE_RIGHTS & set(manager_role.capability_ids)
    manager_ordinary = set(manager_role.capability_ids) - SIGN_IN_CODE_RIGHTS
    assert manager_strong and not daily & SIGN_IN_CODE_RIGHTS
    wrong: list[str] = []

    def new_account(name: str, account_class: Literal["manager", "staff"] = "staff") -> uuid.UUID:
        """An account the Owner makes, with the default role of its class."""
        return flow.create_user(
            property_id=database.property_id,
            username=f"code-{uuid.uuid4().hex[:8]}",
            display_name=name,
            audit_name=name,
            account_class=account_class,
            audit_context=context(database.owner),
        ).user_id

    def new_role(rights: Iterable[str]) -> RoleView:
        return flow.save_role(
            property_id=database.property_id,
            role_bundle_id=None,
            expected_version=None,
            name=f"Own role {uuid.uuid4().hex[:8]}",
            name_kh=None,
            capability_ids=tuple(sorted(rights)),
            turned_off=False,
            audit_context=context(database.owner),
        )

    def give(user_id: uuid.UUID, role_bundle_id: uuid.UUID) -> None:
        flow.assign_role_bundle(
            user_id=user_id,
            role_bundle_id=role_bundle_id,
            property_id=database.property_id,
            audit_context=context(database.owner),
        )

    def set_up_code(user_id: uuid.UUID) -> None:
        with psycopg.connect(database.owner_url) as connection:
            add_sign_in_code(connection, user_id)
            connection.commit()

    def without_code(step: str, user_id: uuid.UUID, ordinary: set[str]) -> None:
        held = grants(database, user_id)
        if held & SIGN_IN_CODE_RIGHTS:
            wrong.append(
                f"{step}: a Staff account without two-step sign-in holds: "
                f"{sorted(held & SIGN_IN_CODE_RIGHTS)}"
            )
        if ordinary - held:
            wrong.append(f"{step}: the ordinary rights are gone: {sorted(ordinary - held)}")

    def holds(step: str, user_id: uuid.UUID, expected: Set[str]) -> None:
        held = grants(database, user_id) & SIGN_IN_CODE_RIGHTS
        if held != expected:
            wrong.append(f"{step}: holds {sorted(held)}, expected {sorted(expected)}")

    def setting(step: str, user_id: uuid.UUID, policy: str, live_sessions: int) -> None:
        with psycopg.connect(database.owner_url) as connection:
            state = sign_in_state(connection, user_id)
        if state != (policy, live_sessions):
            wrong.append(
                f"{step}: the sign-in code is {state[0]!r} with {state[1]} open sessions, "
                f"expected {policy!r} with {live_sessions}"
            )

    # A strong role given while the person is signed out, and while signed in.
    step = "Manager role given to a person who is signed out"
    signed_out = new_account("Signed Out")
    give(signed_out, manager_role.role_bundle_id)
    without_code(step, signed_out, daily | manager_ordinary)
    setting(step, signed_out, "required", 0)
    step = "Manager role given to a person who is signed in"
    signed_in = new_account("Signed In")
    live_session(database.owner_url, signed_in)
    give(signed_in, manager_role.role_bundle_id)
    without_code(step, signed_in, daily | manager_ordinary)
    setting(step, signed_in, "required", 0)
    # A role of the owner's own with every right of the list; the rule never looks at the name.
    # `settings.manage` is refused before the code is set up (the test of DL-081 above).
    every_strong = SIGN_IN_CODE_RIGHTS - {"settings.manage"}
    every_strong_role = new_role(every_strong)
    own = new_account("Own Role")
    give(own, every_strong_role.role_bundle_id)
    without_code("own role with every right of the list", own, daily)
    # The salary rights alone (`HR_SALARIES`).
    salaries = SIGN_IN_CODE_PERMISSIONS["HR_SALARIES"]
    clerk = new_account("Salary Clerk")
    give(clerk, new_role(salaries).role_bundle_id)
    without_code("role with See salaries", clerk, daily)
    setting("role with See salaries", clerk, "required", 0)
    # A strong right added to a role that the person holds already.
    step = "strong rights added to a role in use"
    added = frozenset({"products.prices", "property.manage"})
    role = new_role({"ledger.read"})
    holder = new_account("Role Holder")
    live_session(database.owner_url, holder)
    give(holder, role.role_bundle_id)
    setting("role with ordinary rights only", holder, "optional", 1)
    flow.save_role(
        property_id=database.property_id,
        role_bundle_id=role.role_bundle_id,
        expected_version=role.version,
        name=role.name,
        name_kh=None,
        capability_ids=("ledger.read", *sorted(added)),
        turned_off=False,
        audit_context=context(database.owner),
    )
    without_code(step, holder, daily | {"ledger.read"})
    setting(step, holder, "required", 0)
    # Every other right a role can hold works with the password alone, and nobody is asked.
    step = "role with every right that is not on the list"
    everyday_rights = set(BUNDLE_CAPABILITIES - SIGN_IN_CODE_RIGHTS)
    everyday = new_account("Everyday Work")
    live_session(database.owner_url, everyday)
    give(everyday, new_role(everyday_rights).role_bundle_id)
    without_code(step, everyday, everyday_rights)
    setting(step, everyday, "optional", 1)

    # The code is set up: the same roles give their strong rights.
    for person in (signed_out, own, clerk, holder):
        set_up_code(person)
    holds("Manager role, code set up", signed_out, manager_strong)
    holds("own role, code set up", own, every_strong)
    holds("See salaries, code set up", clerk, salaries)
    holds("rights added to a role, code set up", holder, added)
    # The Owner resets the code (a lost phone): the rights sleep until a new code is set up.
    flow.administratively_recover_user(
        user_id=signed_out,
        property_id=database.property_id,
        reset_mfa=True,
        reason="Lost the phone",
        audit_context=context(database.owner),
    )
    without_code("Manager role, code reset", signed_out, daily | manager_ordinary)
    set_up_code(signed_out)
    holds("Manager role, new code set up", signed_out, manager_strong)
    # The code is there but the account need not use it.
    with psycopg.connect(database.owner_url) as connection:
        connection.execute(
            "UPDATE app.user_accounts SET mfa_policy_class='optional' WHERE actor_id=%s", (clerk,)
        )
        connection.commit()
    without_code("See salaries, code not required", clerk, daily)

    # A Manager account and the Owner: no change, by their class.
    manager = new_account("Manager Person", "manager")
    live_session(database.owner_url, manager)
    holds("Manager account", manager, manager_strong)
    give(manager, every_strong_role.role_bundle_id)
    holds("Manager account with the own role", manager, every_strong)
    setting("Manager account", manager, "required", 1)
    if owner_role.holders == 0:
        give(database.owner, owner_role.role_bundle_id)
    holds("Owner account", database.owner, SIGN_IN_CODE_RIGHTS)

    assert not wrong, "\n".join(wrong)


def test_staff_with_a_strong_role_at_the_upgrade_are_asked_for_the_sign_in_code(
    migrated_database_url: str,
) -> None:
    """DL-447 (task T145): on the upgrade each active Staff account that holds a right of the list
    and need not use the sign-in code is asked for it: its sessions end, and the account history
    and the audit log record it. No other account changes."""
    assert migrated_database_url
    scripts = ScriptDirectory.from_config(Config("alembic.ini"))
    # The revision before the rule, found by the name of its file, not by a number.
    before = next(
        (
            str(script.down_revision)
            for script in scripts.walk_revisions()
            if script.path.endswith("_sign_in_code_follows_rights.py")
        ),
        str(scripts.get_current_head()),
    )
    with _temporary_migration_database("prm_code_upgrade") as temporary:
        assert _run_alembic("upgrade", before).returncode == 0
        with psycopg.connect(temporary) as setup:
            property_id = the_property(setup)
            owner = add_account(setup, "owner")
            seeded = setup.execute(SEED_QUERY, (property_id,)).fetchone()
            assert seeded is not None
            manager_role, staff_role = seeded[1], seeded[2]
            salary_role = add_bundle(
                setup, property_id, tuple(sorted(SIGN_IN_CODE_PERMISSIONS["HR_SALARIES"]))
            )
            strong, salaries, ordinary, with_code = (add_account(setup) for _ in range(4))
            disabled = add_account(setup, "staff", "disabled")
            manager = add_account(setup, "manager")
            for actor, bundle in (
                (strong, manager_role),
                (salaries, salary_role),
                (ordinary, staff_role),
                (with_code, manager_role),
                (disabled, manager_role),
                (manager, manager_role),
            ):
                assign(setup, actor, bundle, property_id)
            add_sign_in_code(setup, with_code)
            setup.commit()
        for actor in (strong, salaries, ordinary, with_code, disabled, manager):
            live_session(temporary, actor)
        upgraded = _run_alembic("upgrade", "head")
        assert upgraded.returncode == 0, upgraded.stderr

        wrong: list[str] = []
        with psycopg.connect(temporary) as connection:
            for who, actor, policy, asked in (
                ("a Staff account with the Manager role", strong, "required", True),
                ("a Staff account with the salary rights", salaries, "required", True),
                ("a Staff account with the Staff role", ordinary, "optional", False),
                ("a Staff account with the code set up", with_code, "required", False),
                ("a disabled Staff account", disabled, "optional", False),
                ("a Manager account", manager, "required", False),
            ):
                setting, live_sessions = sign_in_state(connection, actor)
                if setting != policy:
                    wrong.append(f"{who} is {setting!r} after the upgrade, expected {policy!r}")
                if live_sessions != (0 if asked else 1):
                    wrong.append(f"{who} has {live_sessions} open sessions after the upgrade")
                history = connection.execute(
                    "SELECT version, changed_by_actor_id, previous_state->>'mfa_policy_class', "
                    "resulting_state->>'mfa_policy_class' FROM app.user_account_changes "
                    "WHERE actor_id = %s ORDER BY version",
                    (actor,),
                ).fetchall()
                if history != ([(2, owner, "optional", "required")] if asked else []):
                    wrong.append(f"{who} has this account history after the upgrade: {history}")
                audit = connection.execute(
                    "SELECT actor_id, action, previous_state->>'mfa_policy_class', "
                    "resulting_state->>'mfa_policy_class', source FROM app.audit_events "
                    "WHERE entity_type = 'user_account' AND entity_id = %s",
                    (actor,),
                ).fetchall()
                event = (
                    owner,
                    "identity.account.updated",
                    "optional",
                    "required",
                    "ADMINISTRATIVE",
                )
                if audit != ([event] if asked else []):
                    wrong.append(f"{who} has these audit events after the upgrade: {audit}")
        assert not wrong, "\n".join(wrong)
