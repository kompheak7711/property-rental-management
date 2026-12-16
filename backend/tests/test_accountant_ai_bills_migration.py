"""Accountant AI step 1: settings, rights, warning rules and bill photos (migrations
20270910_467 and 20270911_468, DL-281).

Owner (Accountant AI thread, phases 1 to 5 agreed 24 Nov 2026): the Accountant AI settings and
history are the Owner's; the Books check is the Owner's and may be given to a hired accountant.
A form with a bill keeps a photo of it (never deleted), or "No bill" with a reason. A repeated
bill (same supplier and amount within 3 days, or the same bill number) warns, and to send it
anyway the sender gives a reason. An expense is unusual when it is more than 200% of the usual
and at least $20.00 more (Business rules, used by the Books check in step 4).
"""

from __future__ import annotations

import json
from collections.abc import Iterator
from datetime import timedelta
from typing import Any
from uuid import UUID, uuid4

import psycopg
import pytest
from alembic.config import Config
from alembic.script import ScriptDirectory

from property_rental.ledger_money_api import ACTIONS, LedgerMoneyInvalid, PostgresLedgerMoneyFlow
from test_default_role_bundles_migration import SEED_QUERY
from test_gl_money_records_migration import Books, Borrowed
from test_migrations import _run_alembic, _temporary_migration_database
from test_move_in_migration import migrated_database_url as migrated_database_url
from test_move_in_migration import runtime_database_url
from test_role_bundle_migration import add_account, the_property
from test_unit_migration import insert_actor, insert_property

SETTINGS = "SELECT app.accountant_ai_settings(%s)"
SAVE = "SELECT app.set_accountant_ai_settings(%s, %s, %s, %s, %s, %s)"
ADD_PHOTO = "SELECT app.gl_add_bill_photo(%s, %s, %s, %s, %s)"
REPEATS = "SELECT app.gl_repeated_bills(%s, %s, %s, %s, %s, %s, %s, %s, %s, %s)"
BILL_OF = "SELECT app.gl_bill_of(%s, %s, %s, %s)"
PHOTO = "SELECT app.gl_bill_photo(%s, %s, %s)"
HELD = (
    "SELECT bundle.name, held.capability_id FROM app.role_bundles AS bundle "
    "JOIN app.role_bundle_capabilities AS held ON held.role_bundle_id = bundle.role_bundle_id "
    "AND held.version = bundle.version WHERE held.capability_id LIKE 'accountant_ai.%' "
    "ORDER BY bundle.name, held.capability_id"
)


def jpeg(mark: int) -> bytes:
    """A small JPEG-looking picture; `mark` makes each one different."""
    return b"\xff\xd8\xff\xe0" + bytes([mark % 256]) * 300


@pytest.fixture
def books(migrated_database_url: str) -> Iterator[Books]:
    with psycopg.connect(migrated_database_url) as connection:
        existing = connection.execute("SELECT id FROM app.properties").fetchone()
        if existing:
            property_id = UUID(str(existing[0]))
        else:
            property_id = insert_property(connection, insert_actor(connection))
        yield Books(connection, property_id)
        connection.rollback()


def add_photo(books: Books, actor: UUID, mark: int) -> UUID:
    added = books.scalar(ADD_PHOTO, (books.property_id, actor, jpeg(mark), 1200, 1600))
    return UUID(added["id"])


def attach(
    books: Books,
    actor: UUID,
    *,
    request: UUID | None = None,
    expense: UUID | None = None,
    photos: list[UUID] | None = None,
    no_bill: str | None = None,
    bill_number: str | None = None,
    repeat_reason: str | None = None,
) -> Any:
    return books.call(
        "gl_attach_bill",
        books.property_id,
        actor,
        request,
        expense,
        photos or [],
        no_bill,
        bill_number,
        repeat_reason,
    )


def refused_attach(books: Books, sqlstate: str, actor: UUID, **values: Any) -> psycopg.Error:
    with pytest.raises(psycopg.Error) as caught:
        with books.connection.transaction():
            attach(books, actor, **values)
    assert caught.value.sqlstate == sqlstate, caught.value
    return caught.value


def supplier(books: Books, name: str) -> UUID:
    return UUID(
        str(books.call("gl_add_supplier", books.property_id, books.manager, name, None, None))
    )


def repeats(
    books: Books,
    actor: UUID,
    supplier_id: UUID,
    currency: str,
    cents: int,
    riel: int | None,
    days_ago: int,
    bill_number: str | None = None,
) -> Any:
    return books.scalar(
        REPEATS,
        (
            books.property_id,
            actor,
            supplier_id,
            currency,
            cents,
            riel,
            books.today - timedelta(days_ago),
            bill_number,
            None,
            None,
        ),
    )


def report(books: Books, actor: UUID, cents: int, supplier: UUID | None, days_ago: int) -> UUID:
    return books.submit(
        actor,
        cents,
        "OWN_MONEY",
        kind="URGENT_REPORT",
        supplier=supplier,
        spent_on=books.today - timedelta(days_ago),
    )


def pay_later(books: Books, cents: int, supplier: UUID, bill_number: str | None) -> UUID:
    return UUID(
        str(
            books.call(
                "gl_record_expense",
                books.property_id,
                books.manager,
                books.today,
                "6050",
                "Paint",
                cents,
                "USD",
                None,
                None,
                None,
                supplier,
                bill_number,
                None,
                None,
            )
        )
    )


def test_accountant_ai_migrations_follow_465_and_are_forward_only() -> None:
    scripts = ScriptDirectory.from_config(Config("alembic.ini"))
    settings = scripts.get_revision("20270910_467")
    photos = scripts.get_revision("20270911_468")
    assert settings is not None and settings.down_revision == "20270909_465"
    assert photos is not None and photos.down_revision == "20270910_467"
    assert len(scripts.get_heads()) == 1
    for migration in (settings, photos):
        with pytest.raises(RuntimeError, match="forward-only"):
            migration.module.downgrade()


def test_the_two_rights_are_in_the_catalog_under_administration_and_ledger(
    migrated_database_url: str,
) -> None:
    with psycopg.connect(migrated_database_url) as connection:
        assert connection.execute(
            "SELECT capability_id, family, grant_path, provenance FROM app.capabilities "
            "WHERE family = 'accountant_ai' ORDER BY capability_id"
        ).fetchall() == [
            ("accountant_ai.books_check", "accountant_ai", "bundle", "accountant-ai-step-1"),
            ("accountant_ai.manage", "accountant_ai", "bundle", "accountant-ai-step-1"),
        ]
        assert connection.execute(
            "SELECT permission.permission_code, permission.group_code, permission.name_en, "
            "map.capability_id FROM app.permissions AS permission "
            "JOIN app.permission_capabilities AS map "
            "ON map.permission_code = permission.permission_code "
            "WHERE map.capability_id LIKE 'accountant_ai.%' ORDER BY permission.permission_code"
        ).fetchall() == [
            (
                "ACCOUNTANT_AI",
                "ADMIN",
                "Accountant AI (settings and history)",
                "accountant_ai.manage",
            ),
            ("GL_BOOKS_CHECK", "LEDGER", "Books check", "accountant_ai.books_check"),
        ]


def test_the_owner_role_gets_both_rights_and_the_manager_role_neither() -> None:
    with _temporary_migration_database("prm_accountant_rights") as url:
        assert _run_alembic("upgrade", "20270909_465").returncode == 0
        with psycopg.connect(url) as connection:
            property_id = the_property(connection)
            add_account(connection, "owner")
            connection.execute(SEED_QUERY, (property_id,))
            connection.commit()
            assert connection.execute(HELD).fetchall() == []
        upgraded = _run_alembic("upgrade", "20270910_467")
        assert upgraded.returncode == 0, upgraded.stderr
        with psycopg.connect(url) as connection:
            assert connection.execute(HELD).fetchall() == [
                ("Owner", "accountant_ai.books_check"),
                ("Owner", "accountant_ai.manage"),
            ]
            reasons = connection.execute(
                "SELECT DISTINCT reason FROM app.audit_events "
                "WHERE action = 'identity.role_bundle.updated' AND reason LIKE '%DL-281%'"
            ).fetchall()
            assert len(reasons) == 1 and "Books check for the Owner" in reasons[0][0]
            # A new Property's Manager role leaves both out (one Property per database).
            seed = connection.execute(
                "SELECT pg_get_functiondef('app.seed_default_role_bundles(uuid)'::regprocedure)"
            ).fetchone()
            assert seed is not None
            assert "'accountant_ai.manage', 'accountant_ai.books_check']::text[]" in seed[0]


def test_the_settings_start_off_at_20_dollars_and_save_with_a_version(books: Books) -> None:
    connection = books.connection
    start = books.scalar(SETTINGS, (books.property_id,))
    assert (start["enabled"], start["monthly_limit_usd_cents"], start["version"]) == (
        False,
        2000,
        0,
    )
    for wrong in ((0, True, 2000, " "), (0, True, 100_001, "Too much"), (5, True, 2000, "Old")):
        with pytest.raises(psycopg.Error) as caught:
            with connection.transaction():
                connection.execute(SAVE, (books.property_id, books.owner, *wrong))
        assert caught.value.sqlstate in ("22023", "40001"), wrong
    saved = books.scalar(SAVE, (books.property_id, books.owner, 0, True, 1500, "Turn it on"))
    assert (saved["enabled"], saved["monthly_limit_usd_cents"], saved["version"]) == (
        True,
        1500,
        1,
    )
    again = books.scalar(SAVE, (books.property_id, books.owner, 1, False, 2000, "Pause"))
    assert (again["enabled"], again["version"]) == (False, 2)
    audits = connection.execute(
        "SELECT reason, previous_state->>'enabled', resulting_state->>'enabled' "
        "FROM app.audit_events WHERE action = 'accountant_ai.settings.updated' "
        "AND entity_id = %s ORDER BY occurred_at, reason DESC",
        (books.property_id,),
    ).fetchall()
    assert audits == [("Turn it on", "false", "true"), ("Pause", "true", "false")]


def test_the_warning_rules_are_ledger_business_rules_in_range(books: Books) -> None:
    rows = books.connection.execute(
        "SELECT name.code, name.value_unit, rule.value FROM app.business_rule_names AS name "
        "JOIN app.business_rules AS rule ON rule.rule_name_id = name.id "
        "WHERE name.code LIKE 'EXPENSE_%%' AND name.code <> 'EXPENSE_LIMIT' "
        "AND name.area = 'LEDGER' AND name.used_by_app ORDER BY name.code"
    ).fetchall()
    assert rows == [
        ("EXPENSE_REPEAT_DAYS", "DAYS", 3),
        ("EXPENSE_UNUSUAL_MIN", "USD_CENTS", 2000),
        ("EXPENSE_UNUSUAL_PCT", "PERCENT", 20000),
    ]
    for code, value in (("EXPENSE_REPEAT_DAYS", 31), ("EXPENSE_UNUSUAL_PCT", 10000)):
        with pytest.raises(psycopg.Error) as caught:
            with books.connection.transaction():
                books.connection.execute(
                    "SELECT app.set_business_rule(%s, %s, %s, %s::date, %s, %s, gen_random_uuid())",
                    (
                        books.property_id,
                        code,
                        value,
                        books.today + timedelta(10),
                        "Try",
                        books.owner,
                    ),
                )
        assert caught.value.sqlstate == "22023", code


def test_a_bill_photo_is_uploaded_once_and_kept_with_the_expense_report(books: Books) -> None:
    connection = books.connection
    first = add_photo(books, books.staff, 1)
    assert add_photo(books, books.staff, 1) == first  # a second tap gives the same photo
    second = add_photo(books, books.staff, 2)
    for wrong in ((books.staff, b"not a jpeg" * 20, 800, 800), (books.staff, jpeg(3), 99, 800)):
        with pytest.raises(psycopg.Error) as caught:
            with connection.transaction():
                connection.execute(ADD_PHOTO, (books.property_id, *wrong))
        assert caught.value.sqlstate == "22023"
    nobody = uuid4()
    with pytest.raises(psycopg.Error) as caught:
        with connection.transaction():
            connection.execute(ADD_PHOTO, (books.property_id, nobody, jpeg(4), 800, 800))
    assert caught.value.sqlstate == "42501"
    spent = report(books, books.staff, 1_250, None, 0)
    done = attach(books, books.staff, request=spent, photos=[first, second], bill_number="A-1")
    assert done["photo_ids"] == [str(first), str(second)] and done["repeat_of"] == []
    assert connection.execute(
        "SELECT photo_count, no_bill_reason, bill_number, repeat_reason, created_by "
        "FROM app.gl_bill_checks WHERE expense_request_id = %s",
        (spent,),
    ).fetchone() == (2, None, "A-1", None, books.staff)
    # The sender and those who see the ledger see the bill; another Staff member does not.
    seen = books.scalar(BILL_OF, (books.property_id, books.staff, spent, None))
    assert [photo["id"] for photo in seen["photos"]] == [str(first), str(second)]
    assert seen["checked"] is True and seen["bill_number"] == "A-1"
    assert books.scalar(BILL_OF, (books.property_id, books.manager, spent, None)) == seen
    assert books.scalar(PHOTO, (books.property_id, books.manager, first)) == jpeg(1)
    for query, values in (
        (BILL_OF, (books.property_id, books.other_staff, spent, None)),
        (PHOTO, (books.property_id, books.other_staff, first)),
    ):
        with pytest.raises(psycopg.Error) as caught:
            with connection.transaction():
                connection.execute(query, values)
        assert caught.value.sqlstate == "42501"
    # Once only, and a joined photo is never changed or deleted.
    refused_attach(books, "55000", books.staff, request=spent, no_bill="Lost it")
    for change in (
        "UPDATE app.gl_bill_photos SET width = 900 WHERE id = %s",
        "DELETE FROM app.gl_bill_photos WHERE id = %s",
    ):
        with pytest.raises(psycopg.Error) as caught:
            with connection.transaction():
                connection.execute(change, (first,))
        assert caught.value.sqlstate == "55000"
    with pytest.raises(psycopg.Error) as caught:
        with connection.transaction():
            connection.execute(
                "UPDATE app.gl_bill_checks SET repeat_reason = 'x' WHERE expense_request_id = %s",
                (spent,),
            )
    assert caught.value.sqlstate == "55000"
    assert connection.execute(
        "SELECT resulting_state->'photo_ids' FROM app.audit_events "
        "WHERE action = 'ledger.bill.added' AND entity_id = %s",
        (spent,),
    ).fetchone() == ([str(first), str(second)],)


def test_no_bill_needs_a_reason_and_only_a_bill_form_takes_one(books: Books) -> None:
    photo = add_photo(books, books.staff, 10)
    other = add_photo(books, books.other_staff, 11)
    spent = report(books, books.staff, 800, None, 1)
    error = refused_attach(books, "22023", books.staff, request=spent)
    assert error.diag.message_hint == "BILL_NEEDED"
    refused_attach(books, "22023", books.staff, request=spent, photos=[photo], no_bill="Lost")
    refused_attach(books, "22023", books.staff, request=spent, photos=[other])
    refused_attach(books, "22023", books.staff, request=spent, photos=[photo, photo])
    refused_attach(books, "55000", books.other_staff, request=spent, photos=[other])
    refused_attach(books, "22023", books.staff, photos=[photo])
    refused_attach(books, "P0002", books.staff, request=uuid4(), photos=[photo])
    # A request before spending has no bill yet.
    asked = books.submit(books.staff, 900, "PAY_LATER")
    refused_attach(books, "22023", books.staff, request=asked, photos=[photo])
    done = attach(books, books.staff, request=spent, no_bill="The shop gives no bill")
    assert done["no_bill_reason"] == "The shop gives no bill" and done["photo_ids"] == []
    seen = books.scalar(BILL_OF, (books.property_id, books.manager, spent, None))
    assert seen["photos"] == [] and seen["no_bill_reason"] == "The shop gives no bill"
    # The photo is still free for the next form.
    later = report(books, books.staff, 700, None, 0)
    assert attach(books, books.staff, request=later, photos=[photo])["photo_ids"] == [str(photo)]


def test_a_repeated_bill_warns_and_needs_a_reason(books: Books) -> None:
    hardware = supplier(books, "Sok Hardware")
    paint = supplier(books, "Dara Paint")
    first = pay_later(books, 1_200, hardware, "INV-7")
    photo = add_photo(books, books.manager, 20)
    assert attach(books, books.manager, expense=first, photos=[photo])["repeat_of"] == []
    # The same supplier and amount within 3 days: a warning, and sending it needs a reason.
    spent = report(books, books.staff, 1_200, hardware, 2)
    photo = add_photo(books, books.staff, 21)
    error = refused_attach(books, "22023", books.staff, request=spent, photos=[photo])
    assert error.diag.message_hint == "REPEATED_BILL"
    found = json.loads(error.diag.message_detail or "[]")
    assert [(item["kind"], item["id"], item["why"]) for item in found] == [
        ("EXPENSE", str(first), "SAME_SUPPLIER_AMOUNT")
    ]
    assert found[0]["supplier_name"] == "Sok Hardware" and found[0]["amount_cents"] == 1_200
    done = attach(books, books.staff, request=spent, photos=[photo], repeat_reason="Two taps")
    assert done["repeat_reason"] == "Two taps" and len(done["repeat_of"]) == 1
    # The form's warning reads the same list before sending.
    check = repeats(books, books.staff, hardware, "USD", 1_200, None, 0)
    assert {item["id"] for item in check} == {str(first), str(spent)}
    # The same bill number repeats at any time; another supplier's bill number does not.
    by_number = repeats(books, books.manager, hardware, "USD", 99_900, None, 60, " inv-7 ")
    assert [(item["id"], item["why"]) for item in by_number] == [(str(first), "SAME_BILL_NUMBER")]
    assert repeats(books, books.manager, paint, "USD", 5, None, 0, "INV-7") == []
    # More than 3 days apart, or another amount: no warning.
    assert repeats(books, books.staff, hardware, "USD", 1_200, None, 7) == []
    assert repeats(books, books.staff, hardware, "USD", 1_201, None, 3) == []
    # A void expense is not repeated.
    books.call("gl_void_expense", first, books.manager, "Entered twice")
    assert repeats(books, books.staff, hardware, "USD", 1_200, None, 6, "INV-7") == []
    # Someone without a right to send bills cannot read repeats.
    with pytest.raises(psycopg.Error) as caught:
        with books.connection.transaction():
            repeats(books, uuid4(), hardware, "USD", 1, None, 0)
    assert caught.value.sqlstate == "42501"


def test_a_bill_never_repeats_its_own_request(books: Books) -> None:
    glass = supplier(books, "Mekong Glass")
    # The Owner's own Expense report posts its expense at once; it does not repeat itself.
    own = report(books, books.owner, 3_000, glass, 0)
    assert books.request(own)[0] == "DONE"
    done = attach(books, books.owner, request=own, photos=[add_photo(books, books.owner, 30)])
    assert done["repeat_of"] == []
    # The bill brought back for an approved request does not repeat that request.
    asked = books.submit(books.staff, 4_000, "PAY_LATER", supplier=glass)
    books.call("gl_decide_expense_request", asked, books.manager, True, None)
    expense = books.call(
        "gl_record_request_bill", asked, books.manager, 4_000, books.today, "MG-9", None, None
    )
    photo = add_photo(books, books.manager, 31)
    refused_attach(books, "22023", books.manager, expense=expense, photos=[photo], bill_number="X")
    done = attach(books, books.manager, expense=expense, photos=[photo], bill_number="MG-9")
    assert done["repeat_of"] == []
    seen = books.scalar(BILL_OF, (books.property_id, books.manager, None, expense))
    assert [item["id"] for item in seen["photos"]] == [str(photo)]
    # An expense from the Owner's report also shows the report's photos.
    posted = books.expense_of(own)
    from_report = books.scalar(BILL_OF, (books.property_id, books.manager, None, posted))
    assert len(from_report["photos"]) == 1 and from_report["photos"][0]["from_request"] is True


def test_riel_bills_repeat_by_their_riel_amount(books: Books) -> None:
    market = supplier(books, "Phsar Market")
    rate = books.rate()
    spent = books.call(
        "gl_submit_expense_request", books.property_id, books.staff, "URGENT_REPORT", "6050",
        "Cleaning soap", "For the halls", 1_176, "KHR", 48_000, rate, market, None,
        books.today, "OWN_MONEY", None,
    )  # fmt: skip
    attach(books, books.staff, request=spent, photos=[add_photo(books, books.staff, 40)])
    same = repeats(books, books.staff, market, "KHR", 1_170, 48_000, 0)
    assert [item["id"] for item in same] == [str(spent)] and same[0]["currency"] == "KHR"
    assert repeats(books, books.staff, market, "USD", 1_176, None, 0) == []


def test_photos_never_sent_with_a_form_go_after_30_days(books: Books) -> None:
    connection = books.connection
    kept = add_photo(books, books.staff, 50)
    spent = report(books, books.staff, 500, None, 0)
    attach(books, books.staff, request=spent, photos=[kept])
    fresh = add_photo(books, books.staff, 51)
    old = uuid4()
    connection.execute(
        "INSERT INTO app.gl_bill_photos (id, property_id, picture, sha256, width, height, "
        "created_at, created_by) VALUES (%s, %s, %s, encode(sha256(%s), 'hex'), 800, 800, "
        "statement_timestamp() - interval '31 days', %s)",
        (old, books.property_id, jpeg(52), jpeg(52), books.staff),
    )
    with pytest.raises(psycopg.Error) as caught:
        with connection.transaction():
            connection.execute("DELETE FROM app.gl_bill_photos WHERE id = %s", (old,))
    assert caught.value.sqlstate == "55000"
    removed = books.scalar(
        "SELECT app.gl_purge_unlinked_bill_photos(%s, statement_timestamp())",
        (books.property_id,),
    )
    assert removed == 1
    left = {
        row[0]
        for row in connection.execute(
            "SELECT id FROM app.gl_bill_photos WHERE id IN (%s, %s, %s)", (kept, fresh, old)
        ).fetchall()
    }
    assert left == {kept, fresh}


def test_the_runtime_login_reads_bill_checks_but_never_the_pictures(
    migrated_database_url: str,
) -> None:
    assert migrated_database_url
    with psycopg.connect(runtime_database_url()) as runtime:
        privileges = runtime.execute(
            "SELECT has_table_privilege('app.gl_bill_checks', 'SELECT'), "
            "has_table_privilege('app.gl_bill_checks', 'INSERT'), "
            "has_table_privilege('app.gl_bill_photos', 'SELECT'), "
            "has_table_privilege('app.accountant_ai_settings', 'SELECT'), "
            "has_table_privilege('app.accountant_ai_settings', 'UPDATE'), "
            "has_function_privilege('app.gl_attach_bill(uuid,uuid,uuid,uuid,uuid[],text,text,"
            "text,uuid)', 'EXECUTE'), "
            "has_function_privilege('app.gl_find_repeated_bills(uuid,uuid,text,bigint,bigint,"
            "date,text,uuid,uuid)', 'EXECUTE'), "
            "has_function_privilege('app.gl_sees_bills(uuid,uuid)', 'EXECUTE')"
        ).fetchone()
        assert privileges == (True, False, False, True, False, True, False, False)


def test_the_forms_send_their_bill_in_the_same_transaction(
    books: Books, monkeypatch: pytest.MonkeyPatch
) -> None:
    """Step 3: an Expense report, a bill brought back and an expense recorded straight carry
    their bill; a refused bill writes nothing (the record and the bill go together)."""
    monkeypatch.setattr(psycopg, "connect", lambda *_a, **_k: Borrowed(books.connection))
    flow = PostgresLedgerMoneyFlow("postgresql://unused")
    prop, day = books.property_id, books.today.isoformat()
    shop = supplier(books, "Mony Tools")

    def write(action: str, actor: UUID, target: UUID | None = None, **values: Any) -> UUID:
        fields: dict[str, Any] = {name: values.get(name) for name in ACTIONS[action].fields}
        saved = flow.write(action, prop, str(actor), fields | {"bill": values["bill"]}, target)
        assert saved.record_id is not None
        return saved.record_id

    def counted() -> tuple[int, int]:
        row = books.connection.execute(
            "SELECT (SELECT count(*) FROM app.gl_expense_requests WHERE property_id = %s), "
            "(SELECT count(*) FROM app.gl_expenses WHERE property_id = %s)",
            (prop, prop),
        ).fetchone()
        assert row is not None
        return int(row[0]), int(row[1])

    urgent = {
        "kind": "URGENT_REPORT",
        "account_code": "6050",
        "description": "Tap washers",
        "reason": "The tap leaked",
        "amount_cents": 1_250,
        "currency": "USD",
        "supplier_id": shop,
        "spent_on": day,
        "paid_how": "OWN_MONEY",
    }
    photo = add_photo(books, books.staff, 40)
    report_id = write(
        "submit_request",
        books.staff,
        **urgent,
        bill={"photo_ids": [photo], "bill_number": "R-9", "repeat_reason": "ignored"},
    )
    seen = books.scalar(BILL_OF, (prop, books.staff, report_id, None))
    assert [item["id"] for item in seen["photos"]] == [str(photo)]
    assert seen["bill_number"] == "R-9" and seen["repeat_reason"] is None
    # The same report again: a repeat without a reason, an unknown photo or no bill at all
    # is refused with its code, and no Expense report is written.
    before = counted()
    second = add_photo(books, books.staff, 41)
    for bill, code in (
        ({"photo_ids": [second]}, "BILL_REPEATED"),
        ({"photo_ids": [uuid4()], "repeat_reason": "Two bills"}, "BILL_PHOTO_NOT_FOUND"),
        ({"photo_ids": []}, "BILL_NEEDED"),
    ):
        with pytest.raises(LedgerMoneyInvalid) as caught:
            write("submit_request", books.staff, **urgent, bill=bill)
        assert caught.value.code == code
    assert counted() == before
    again = write(
        "submit_request",
        books.staff,
        **urgent,
        bill={"photo_ids": [second], "repeat_reason": "Two taps were fixed"},
    )
    assert books.scalar(BILL_OF, (prop, books.staff, again, None))["repeat_reason"] == (
        "Two taps were fixed"
    )
    # An expense recorded straight with No bill and its reason.
    expense = write(
        "record_expense",
        books.manager,
        expense_date=day,
        account_code="6050",
        description="Market fruit",
        amount_cents=700,
        currency="USD",
        paid_from_code="1010",
        bill={"no_bill_reason": "Market stall gives no bill"},
    )
    seen = books.scalar(BILL_OF, (prop, books.manager, None, expense))
    assert seen["photos"] == [] and seen["no_bill_reason"] == "Market stall gives no bill"
