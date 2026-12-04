"""The cloud server's timed jobs on the real database (DL-285): the jobs find the Property and its
billing helper with the runtime login, owner-setup.sh registers the helper only once, and the
restore test's throwaway database is made and removed on the database server it names."""

from __future__ import annotations

from collections.abc import Iterator

import psycopg
import pytest
from psycopg.conninfo import conninfo_to_dict

from property_rental import billing_helper_cli
from property_rental.backup_job import DatabaseSource, recreate_restore_database
from property_rental.server_jobs import billing_principal
from test_hr_employees_migration import HrDatabase, make_hr_database
from test_migrations import ADMIN_URL_ENV, _required_url
from test_move_in_migration import migrated_database_url as migrated_database_url


@pytest.fixture(scope="module")
def jobs_database(migrated_database_url: str) -> Iterator[HrDatabase]:
    assert migrated_database_url
    yield from make_hr_database("prm_cloud_jobs")


def helpers(db: HrDatabase) -> int:
    with psycopg.connect(db.owner_url) as connection:
        row = connection.execute(
            "SELECT count(*) FROM app.billing_service_principals "
            "WHERE property_id = %s AND lifecycle_state = 'active'",
            (db.property_id,),
        ).fetchone()
    assert row is not None
    return int(row[0])


def test_the_jobs_find_the_property_and_its_billing_helper(jobs_database: HrDatabase) -> None:
    db = jobs_database
    assert billing_principal(db.runtime_url) == (db.property_id, db.bot)
    # A wrong address is "not ready yet", never a crash of the jobs process.
    assert billing_principal("postgresql://nobody@127.0.0.1:1/none") is None


def test_owner_setup_registers_the_billing_helper_only_once(
    jobs_database: HrDatabase,
    monkeypatch: pytest.MonkeyPatch,
    capsys: pytest.CaptureFixture[str],
) -> None:
    db = jobs_database
    assert billing_helper_cli.property_and_owner(db.runtime_url) == (db.property_id, db.owner)
    monkeypatch.setenv("APP_DATABASE_URL", db.runtime_url)
    assert billing_helper_cli.main([]) == 0
    assert billing_helper_cli.main([]) == 0
    assert capsys.readouterr().out.splitlines() == ["The billing helper is ready."] * 2
    assert helpers(db) == 1


def test_the_restore_database_is_made_empty_and_removed(migrated_database_url: str) -> None:
    assert migrated_database_url
    parts = conninfo_to_dict(_required_url(ADMIN_URL_ENV).replace("+psycopg", ""))
    admin = DatabaseSource(
        host=str(parts.get("host") or "localhost"),
        port=str(parts.get("port") or "5432"),
        user=str(parts["user"]),
        password=str(parts.get("password") or ""),
        dbname="prm_restore_test_cloud_jobs",
    )

    def exists() -> bool:
        with psycopg.connect(admin.conninfo.replace(admin.dbname, "postgres")) as connection:
            row = connection.execute(
                "SELECT count(*) FROM pg_database WHERE datname = %s", (admin.dbname,)
            ).fetchone()
        assert row is not None
        return int(row[0]) == 1

    recreate_restore_database(admin, create=True)
    assert exists()
    with psycopg.connect(admin.conninfo, autocommit=True) as connection:
        connection.execute("CREATE TABLE left_over (id integer)")
    # Made again: empty.
    recreate_restore_database(admin, create=True)
    with psycopg.connect(admin.conninfo) as connection:
        assert connection.execute("SELECT to_regclass('left_over')").fetchone() == (None,)
    recreate_restore_database(admin, create=False)
    assert not exists()
