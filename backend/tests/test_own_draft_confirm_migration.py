"""DL-372 (finance fix 2): nobody confirms a money draft they prepared; the Owner may, with a note.

Each test works inside one transaction that is rolled back, so the single Owner account it may
add never stays in the shared test database.
"""

from __future__ import annotations

from collections.abc import Iterator
from uuid import UUID, uuid4

import psycopg
import pytest
from psycopg.types.json import Jsonb

from property_rental.financial_draft import FINANCIAL_APPROVE_CAPABILITY
from test_lease_lifecycle_migration import (
    migrated_database_url,  # noqa: F401
    setup_sources,
)

CONFIRM = "SELECT app.confirm_financial_draft_record(%s,%s,%s,%s,%s,%s)"
NOTE = "SELECT app.note_own_financial_draft(%s,%s,%s,%s)"


@pytest.fixture
def connection(
    migrated_database_url: str,  # noqa: F811
) -> Iterator[psycopg.Connection[tuple[object, ...]]]:
    with psycopg.connect(migrated_database_url) as opened:
        yield opened
        opened.rollback()


def _human(connection: psycopg.Connection[tuple[object, ...]], name: str, mfa: str) -> UUID:
    actor_id = uuid4()
    connection.execute(
        """
        INSERT INTO app.user_accounts(
            actor_id, normalized_username, display_name, audit_name,
            lifecycle_state, mfa_policy_class, provenance
        ) VALUES (%s,%s,%s,%s,'active',%s,'test')
        """,
        (actor_id, f"{name}-{actor_id}", name, name, mfa),
    )
    return actor_id


def _owner(connection: psycopg.Connection[tuple[object, ...]]) -> UUID:
    """The one Owner account: the existing one, or a new one inside this test's transaction."""
    row = connection.execute(
        "SELECT actor_id FROM app.user_account_classes WHERE account_class = 'owner'"
    ).fetchone()
    if row is not None:
        return UUID(str(row[0]))
    owner = _human(connection, "owner", "required")
    connection.execute(
        "INSERT INTO app.user_account_classes(actor_id,account_class,provenance) "
        "VALUES (%s,'owner','own-draft-test')",
        (owner,),
    )
    return owner


def _manager(connection: psycopg.Connection[tuple[object, ...]]) -> UUID:
    """A person who can sign in: every such account has an account class."""
    manager = _human(connection, "manager", "required")
    connection.execute(
        "INSERT INTO app.user_account_classes(actor_id,account_class,provenance) "
        "VALUES (%s,'manager','own-draft-test')",
        (manager,),
    )
    return manager


def _draft(
    connection: psycopg.Connection[tuple[object, ...]], property_id: UUID, preparer: UUID
) -> UUID:
    draft_id = uuid4()
    connection.execute(
        "SELECT app.insert_financial_draft(%s,%s,%s,%s,%s,%s,%s,%s)",
        (
            property_id,
            preparer,
            draft_id,
            "REFUND",
            "refunds.create",
            Jsonb({"amount_usd_cents": 30_000}),
            "revision-1",
            "Customer asked for the rest of the deposit",
        ),
    )
    return draft_id


def _confirm(
    connection: psycopg.Connection[tuple[object, ...]],
    property_id: UUID,
    actor_id: UUID,
    draft_id: UUID,
) -> object:
    row = connection.execute(
        CONFIRM,
        (
            property_id,
            actor_id,
            draft_id,
            "REFUND",
            Jsonb({"refund_id": str(uuid4())}),
            FINANCIAL_APPROVE_CAPABILITY,
        ),
    ).fetchone()
    assert row is not None
    return row[0]


def _refused(
    connection: psycopg.Connection[tuple[object, ...]],
    sqlstate: str,
    message: str,
    query: str,
    arguments: tuple[object, ...],
) -> None:
    with pytest.raises(psycopg.Error) as refused, connection.transaction():
        connection.execute(query, arguments)
    assert refused.value.sqlstate == sqlstate
    assert refused.value.diag.message_primary == message


def _decision(
    connection: psycopg.Connection[tuple[object, ...]], draft_id: UUID
) -> tuple[object, ...] | None:
    return connection.execute(
        "SELECT decision, decided_by, reason FROM app.financial_draft_decisions "
        "WHERE draft_id = %s",
        (draft_id,),
    ).fetchone()


def test_the_preparer_cannot_confirm_and_someone_else_can(
    connection: psycopg.Connection[tuple[object, ...]],
) -> None:
    _, property_id, *_ = setup_sources(connection)
    manager = _manager(connection)
    accountant = _human(connection, "accountant", "optional")
    draft_id = _draft(connection, property_id, manager)
    arguments = (
        property_id,
        manager,
        draft_id,
        "REFUND",
        Jsonb({}),
        FINANCIAL_APPROVE_CAPABILITY,
    )
    _refused(
        connection,
        "42501",
        "The person who prepared this draft cannot confirm it",
        CONFIRM,
        arguments,
    )
    # Only the Owner may write the note, so a Manager cannot get round the rule with one.
    _refused(
        connection,
        "42501",
        "Only the Owner notes a draft the Owner prepared",
        NOTE,
        (property_id, manager, draft_id, "I checked it myself"),
    )
    assert _decision(connection, draft_id) is None
    _confirm(connection, property_id, accountant, draft_id)
    assert _decision(connection, draft_id) == ("CONFIRMED", accountant, None)


def test_the_owner_confirms_their_own_draft_after_a_note(
    connection: psycopg.Connection[tuple[object, ...]],
) -> None:
    _, property_id, *_ = setup_sources(connection)
    owner = _owner(connection)
    draft_id = _draft(connection, property_id, owner)
    _refused(
        connection,
        "42501",
        "The person who prepared this draft cannot confirm it",
        CONFIRM,
        (property_id, owner, draft_id, "REFUND", Jsonb({}), FINANCIAL_APPROVE_CAPABILITY),
    )
    for bad in ("", " Paid back ", "x" * 501, None):
        _refused(
            connection,
            "22023",
            "The note is invalid",
            NOTE,
            (property_id, owner, draft_id, bad),
        )
    note = "Paid back by ABA, checked the statement"
    connection.execute(NOTE, (property_id, owner, draft_id, note))
    # The same note again answers the same draft; another note is refused.
    connection.execute(NOTE, (property_id, owner, draft_id, note))
    _refused(
        connection,
        "23505",
        "This draft already has another note",
        NOTE,
        (property_id, owner, draft_id, "Another note"),
    )
    _confirm(connection, property_id, owner, draft_id)
    # The note is kept as the decision's reason.
    assert _decision(connection, draft_id) == ("CONFIRMED", owner, note)


def test_the_owner_notes_only_their_own_waiting_draft_and_notes_are_kept(
    connection: psycopg.Connection[tuple[object, ...]],
) -> None:
    _, property_id, *_ = setup_sources(connection)
    manager = _manager(connection)
    owner = _owner(connection)
    theirs = _draft(connection, property_id, manager)
    _refused(
        connection,
        "42501",
        "Only the Owner notes a draft the Owner prepared",
        NOTE,
        (property_id, owner, theirs, "Not mine"),
    )
    mine = _draft(connection, property_id, owner)
    connection.execute(NOTE, (property_id, owner, mine, "Checked the receipt"))
    for change in (
        "UPDATE app.financial_draft_own_notes SET note = 'Changed' WHERE draft_id = %s",
        "DELETE FROM app.financial_draft_own_notes WHERE draft_id = %s",
    ):
        with pytest.raises(psycopg.Error), connection.transaction():
            connection.execute(change, (mine,))
    _confirm(connection, property_id, owner, mine)
    # A decided draft takes no new note.
    with pytest.raises(psycopg.Error), connection.transaction():
        connection.execute(NOTE, (property_id, owner, mine, "Checked the receipt"))


def test_only_the_financial_login_may_write_a_note(
    connection: psycopg.Connection[tuple[object, ...]],
) -> None:
    rights = connection.execute(
        """
        SELECT has_function_privilege('prm_financial', %(f)s, 'EXECUTE'),
               has_function_privilege('prm_runtime', %(f)s, 'EXECUTE'),
               has_table_privilege('prm_runtime', 'app.financial_draft_own_notes', 'SELECT'),
               has_table_privilege('prm_financial', 'app.financial_draft_own_notes', 'INSERT')
        """,
        {"f": "app.note_own_financial_draft(uuid,uuid,uuid,text)"},
    ).fetchone()
    assert rights == (True, False, False, False)


def test_an_account_that_cannot_sign_in_keeps_the_older_one_person_flow(
    connection: psycopg.Connection[tuple[object, ...]],
) -> None:
    """Older test fixtures use people with no account class; nobody like that can sign in, so
    the rule is not needed for them and their one-person confirm still works."""
    person, property_id, *_ = setup_sources(connection)
    assert (
        connection.execute(
            "SELECT 1 FROM app.user_account_classes WHERE actor_id = %s", (person,)
        ).fetchone()
        is None
    )
    draft_id = _draft(connection, property_id, person)
    _confirm(connection, property_id, person, draft_id)
    assert _decision(connection, draft_id) == ("CONFIRMED", person, None)
