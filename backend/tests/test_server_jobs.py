"""The cloud server's timed jobs (DL-285): the schedule in Cambodia time, the catch-up after a
start, the retries, the billing helper lookup and the way a job is started and stopped."""

from __future__ import annotations

import sys
import threading
from datetime import UTC, datetime, timedelta
from pathlib import Path
from uuid import UUID

import pytest

from property_rental.operations_status import write_status
from property_rental.server_jobs import (
    BUSY_EXIT_CODE,
    TIMEOUT_EXIT_CODE,
    Job,
    ServerPaths,
    build_jobs,
    job_environment,
    next_daily,
    next_monthly_restore,
    next_weekly,
    run_command,
    run_once,
)

# Monday 15 March 2027, 21:00 in Cambodia (UTC+7).
NOW = datetime(2027, 3, 15, 14, 0, tzinfo=UTC)
PROPERTY = UUID("11111111-1111-4111-8111-111111111111")
HELPER = UUID("22222222-2222-4222-8222-222222222222")


def paths(tmp_path: Path) -> ServerPaths:
    status = tmp_path / "status"
    status.mkdir()
    secrets = tmp_path / "app-secrets"
    secrets.mkdir()
    return ServerPaths(
        config=Path("/opt/prm/operations.json"),
        pg_bin=Path("/usr/lib/postgresql/17/bin"),
        status_directory=status,
        app_secrets=secrets,
        restore_target_file=tmp_path / "restore_test_database_url",
    )


def jobs_by_name(server: ServerPaths, lookup: object = None) -> dict[str, Job]:
    found = (lambda _url: None) if lookup is None else lookup
    return {job.name: job for job in build_jobs(server, lookup_billing=found)}  # type: ignore[arg-type]


def succeeded(server: ServerPaths, name: str, at: datetime) -> None:
    write_status(
        server.status_directory,
        name,  # type: ignore[arg-type]
        {
            "last_outcome": "succeeded",
            "last_run_at": at.isoformat(),
            "last_success_at": at.isoformat(),
        },
    )


def test_the_schedule_follows_cambodia_time() -> None:
    # The daily copy at 21:30 Cambodia time is 14:30 UTC, later the same day.
    assert next_daily(NOW, 21, 30) == datetime(2027, 3, 15, 14, 30, tzinfo=UTC)
    assert next_daily(datetime(2027, 3, 15, 14, 30, tzinfo=UTC), 21, 30) == datetime(
        2027, 3, 16, 14, 30, tzinfo=UTC
    )
    # The weekly copy on Sunday 22:00 Cambodia time.
    assert next_weekly(NOW, 6, 22, 0) == datetime(2027, 3, 21, 15, 0, tzinfo=UTC)
    # The restore test on the 1st at 03:00 Cambodia time, which is the evening before in UTC.
    assert next_monthly_restore(NOW) == datetime(2027, 3, 31, 20, 0, tzinfo=UTC)
    assert next_monthly_restore(datetime(2027, 12, 5, tzinfo=UTC)) == datetime(
        2027, 12, 31, 20, 0, tzinfo=UTC
    )


def test_after_a_start_the_overdue_copies_run_at_once_and_the_rest_on_schedule(
    tmp_path: Path,
) -> None:
    server = paths(tmp_path)
    jobs = jobs_by_name(server)
    assert jobs["backup"].first_run(NOW) == NOW
    assert jobs["backup"].marks_first_backup
    assert jobs["cloud-copy-daily"].first_run(NOW) == NOW
    assert jobs["cloud-copy-weekly"].first_run(NOW) == NOW
    assert jobs["restore-test"].first_run(NOW) == NOW
    assert all(
        jobs[name].after_first_backup
        for name in ("cloud-copy-daily", "cloud-copy-weekly", "restore-test")
    )
    # The health check waits 10 minutes, so the first backup and copies have run.
    assert jobs["ops-check"].first_run(NOW) == NOW + timedelta(minutes=10)

    succeeded(server, "offhost-daily", NOW - timedelta(hours=3))
    succeeded(server, "offhost-weekly", NOW - timedelta(days=2))
    succeeded(server, "restore-test", NOW - timedelta(days=5))
    jobs = jobs_by_name(server)
    assert jobs["cloud-copy-daily"].first_run(NOW) == next_daily(NOW, 21, 30)
    assert jobs["cloud-copy-weekly"].first_run(NOW) == next_weekly(NOW, 6, 22, 0)
    assert jobs["restore-test"].first_run(NOW) == next_monthly_restore(NOW)


def test_a_failed_or_busy_run_is_tried_again_sooner(tmp_path: Path) -> None:
    jobs = jobs_by_name(paths(tmp_path))
    backup = jobs["backup"]
    assert backup.after(NOW, 0) == NOW + timedelta(hours=1)
    assert backup.after(NOW, 1) == NOW + timedelta(minutes=10)
    daily = jobs["cloud-copy-daily"]
    assert daily.after(NOW, BUSY_EXIT_CODE) == NOW + timedelta(minutes=2)
    assert daily.after(NOW, 1) == NOW + timedelta(minutes=30)
    assert daily.after(NOW, 0) == next_daily(NOW, 21, 30)
    # A failed restore test is tried again the next day, not every hour.
    assert jobs["restore-test"].after(NOW, 1) == NOW + timedelta(hours=24)


def test_the_restore_test_waits_for_a_good_backup_and_its_server(tmp_path: Path) -> None:
    server = paths(tmp_path)
    restore = jobs_by_name(server)["restore-test"]
    assert restore.command() is None
    succeeded(server, "backup", NOW)
    assert restore.command() is None
    server.restore_target_file.write_text("postgresql://example\n")
    prepared = restore.command()
    assert prepared is not None
    command, environment = prepared
    assert command[-4:] == [
        "restore-test",
        "--target-database-url-file",
        str(server.restore_target_file),
        "--recreate-target",
    ]
    assert environment == {}
    assert restore.after(NOW, None) == NOW + timedelta(minutes=10)


def test_billing_starts_once_the_property_and_its_helper_are_set_up(tmp_path: Path) -> None:
    server = paths(tmp_path)
    seen: list[str] = []

    def lookup(url: str) -> tuple[UUID, UUID] | None:
        seen.append(url)
        return (PROPERTY, HELPER) if len(seen) > 1 else None

    billing = jobs_by_name(server, lookup)["billing"]
    # No database address files yet.
    assert billing.command() is None and seen == []
    (server.app_secrets / "runtime_database_url").write_text("postgresql://runtime\n")
    (server.app_secrets / "financial_database_url").write_text("postgresql://money\n")
    assert billing.command() is None
    prepared = billing.command()
    assert prepared is not None
    command, environment = prepared
    assert command == [
        "property-rental-scheduled-billing",
        "--property-id",
        str(PROPERTY),
        "--actor-id",
        str(HELPER),
        "--once",
    ]
    # The money login reaches only this job's environment, never its command line.
    assert environment == {"APP_FINANCIAL_DATABASE_URL": "postgresql://money"}
    assert seen == ["postgresql://runtime", "postgresql://runtime"]
    assert billing.after(NOW, 0) == NOW + timedelta(minutes=1)
    assert billing.after(NOW, None) == NOW + timedelta(minutes=5)


def test_a_job_starts_with_only_plain_settings_and_its_own_extras(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setenv("PATH", "/opt/venv/bin:/usr/bin")
    monkeypatch.setenv("APP_DATABASE_URL", "postgresql://not-for-every-job")
    monkeypatch.setenv("AWS_SECRET_ACCESS_KEY", "never")
    environment = job_environment({"APP_FINANCIAL_DATABASE_URL": "postgresql://money"})
    assert environment["PATH"] == "/opt/venv/bin:/usr/bin"
    assert environment["APP_FINANCIAL_DATABASE_URL"] == "postgresql://money"
    assert "APP_DATABASE_URL" not in environment and "AWS_SECRET_ACCESS_KEY" not in environment


def test_a_job_past_its_time_is_stopped_and_an_exit_code_passes_through() -> None:
    stop = threading.Event()
    environment = job_environment({})
    assert (
        run_command(
            [sys.executable, "-c", "raise SystemExit(3)"], environment, timedelta(seconds=30), stop
        )
        == 3
    )
    slow = [sys.executable, "-c", "import time; time.sleep(60)"]
    assert run_command(slow, environment, timedelta(seconds=1), stop) == TIMEOUT_EXIT_CODE


def test_one_run_records_the_outcome_and_the_next_start(tmp_path: Path) -> None:
    calls: list[list[str]] = []

    def runner(command: object, environment: object, timeout: timedelta, stop: object) -> int:
        calls.append(list(command))  # type: ignore[call-overload]
        return 0

    backup = jobs_by_name(paths(tmp_path))["backup"]
    next_at = run_once(backup, lambda: NOW, runner, threading.Event())
    assert next_at == NOW + timedelta(hours=1)
    assert calls == [
        [
            "property-rental-backup",
            "--config",
            "/opt/prm/operations.json",
            "--pg-bin",
            "/usr/lib/postgresql/17/bin",
            "run",
        ]
    ]
    assert backup.runs == 1
    other = tmp_path / "other"
    other.mkdir()
    # Billing is not ready (no Property yet): nothing starts, and it is looked at again later.
    billing = jobs_by_name(paths(other))["billing"]
    assert run_once(billing, lambda: NOW, runner, threading.Event()) == NOW + timedelta(minutes=5)
    assert len(calls) == 1 and billing.runs == 0
