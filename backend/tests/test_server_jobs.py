"""The cloud server's timed jobs (DL-285): the schedule in Cambodia time, the catch-up after a
start, the retries, the billing helper lookup and the way a job is started and stopped; and the
Telegram bot jobs once the bots are moved to the server (DL-286)."""

from __future__ import annotations

import json
import stat
import sys
import threading
from collections.abc import Mapping, Sequence
from dataclasses import replace
from datetime import UTC, datetime, timedelta
from pathlib import Path
from uuid import UUID

import pytest

from property_rental.operations_config import load_operations_config
from property_rental.operations_status import write_status
from property_rental.server_jobs import (
    BUSY_EXIT_CODE,
    RELAY_REFUSED_EXIT_CODE,
    TIMEOUT_EXIT_CODE,
    BotsConfigError,
    Job,
    ServerPaths,
    build_jobs,
    job_environment,
    next_daily,
    next_monthly_restore,
    next_weekly,
    operations_with_bots,
    run_command,
    run_once,
)
from property_rental.telegram_pull_job import RELAY_REFUSED_EXIT_CODE as PULL_REFUSED
from property_rental.telegram_pull_job import failed_exit_code

# Monday 15 March 2027, 21:00 in Cambodia (UTC+7).
NOW = datetime(2027, 3, 15, 14, 0, tzinfo=UTC)
PROPERTY = UUID("11111111-1111-4111-8111-111111111111")
HELPER = UUID("22222222-2222-4222-8222-222222222222")
OWNER = UUID("33333333-3333-4333-8333-333333333333")
CLOUD_OPERATIONS = Path(__file__).resolve().parents[2] / "deploy" / "cloud" / "operations.json"
RELAY = "chetana-relay.example-office.workers.dev"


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


def jobs_by_name(
    server: ServerPaths, lookup: object = None, telegram: object = None
) -> dict[str, Job]:
    found = (lambda _url: None) if lookup is None else lookup
    actors = (lambda _url: None) if telegram is None else telegram
    return {
        job.name: job
        for job in build_jobs(server, lookup_billing=found, lookup_telegram=actors)  # type: ignore[arg-type]
    }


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


# --- the Telegram bots on the server (DL-286) --------------------------------------------------


def bot_secrets(tmp_path: Path, relay: str | None = RELAY) -> Path:
    secrets = tmp_path / "jobs-secrets"
    secrets.mkdir()
    if relay is not None:
        (secrets / "prm_production_relay_host").write_text(relay + "\n")
    return secrets


def test_the_bots_stay_off_until_telegram_setup_saved_the_relay_address(tmp_path: Path) -> None:
    folder = tmp_path / "private"
    folder.mkdir()
    assert operations_with_bots(CLOUD_OPERATIONS, bot_secrets(tmp_path, None), folder) is None
    assert list(folder.iterdir()) == []
    wrong = tmp_path / "wrong"
    wrong.mkdir()
    (wrong / "prm_production_relay_host").write_text("relay.example.com\n")
    with pytest.raises(BotsConfigError):
        operations_with_bots(CLOUD_OPERATIONS, wrong, folder)


def test_with_the_relay_address_saved_only_the_bots_and_outbound_list_change(
    tmp_path: Path,
) -> None:
    secrets = bot_secrets(tmp_path)
    folder = tmp_path / "private"
    folder.mkdir()
    written = operations_with_bots(CLOUD_OPERATIONS, secrets, folder)
    assert written is not None and written == folder / "operations.json"
    assert stat.S_IMODE(written.stat().st_mode) == 0o600
    base = json.loads(CLOUD_OPERATIONS.read_text(encoding="utf-8"))
    data = json.loads(written.read_text(encoding="utf-8"))
    assert {
        key: value
        for key, value in data.items()
        if key not in ("telegram_bots", "egress_allowlist")
    } == {
        key: value
        for key, value in base.items()
        if key not in ("telegram_bots", "egress_allowlist")
    }
    # Telegram first and the Spaces host last, as in the image's file.
    assert data["egress_allowlist"] == [
        "api.telegram.org",
        RELAY,
        "api.anthropic.com",
        "sgp1.digitaloceanspaces.com",
    ]
    bots = load_operations_config(written).telegram_bots
    assert bots is not None and bots.enabled and bots.relay_host == RELAY
    assert set(bots.bot_token_files) == {"CUSTOMER", "TENANT", "STAFF"}
    assert bots.link_check_key_file is None and bots.ai_manager_api_key_file is None

    # The AI Manager bot, the Lease check key and the AI staff's Claude key once they are saved.
    for name in (
        "prm_production_manager_bot_token",
        "prm_production_relay_link_check_key",
        "prm_production_anthropic_api_key",
    ):
        (secrets / name).write_text("saved\n")
    again = operations_with_bots(CLOUD_OPERATIONS, secrets, folder)
    assert again is not None
    bots = load_operations_config(again).telegram_bots
    assert bots is not None
    assert bots.bot_token_files["MANAGER"] == secrets / "prm_production_manager_bot_token"
    assert bots.link_check_key_file == secrets / "prm_production_relay_link_check_key"
    assert bots.ai_manager_api_key_file == secrets / "prm_production_anthropic_api_key"


def test_the_bot_jobs_run_every_10_seconds_with_their_own_logins(tmp_path: Path) -> None:
    server = paths(tmp_path)
    assert not any(name.startswith("telegram") for name in jobs_by_name(server))
    seen: list[str] = []

    def lookup(url: str) -> tuple[UUID, UUID, UUID]:
        seen.append(url)
        return PROPERTY, OWNER, HELPER

    jobs = jobs_by_name(replace(server, bots_on=True), telegram=lookup)
    pull, send = jobs["telegram-pull"], jobs["telegram-send"]
    assert pull.command() is None and send.command() is None and seen == []
    (server.app_secrets / "runtime_database_url").write_text("postgresql://runtime\n")
    (server.app_secrets / "financial_database_url").write_text("postgresql://money\n")
    pulled, send_prepared = pull.command(), send.command()
    assert pulled is not None and send_prepared is not None
    assert pulled[0] == [
        "property-rental-telegram-pull",
        "--config",
        "/opt/prm/operations.json",
        "--property-id",
        str(PROPERTY),
        "--actor-id",
        str(OWNER),
        f"--service-actor-id={HELPER}",
    ]
    assert send_prepared[0] == ["property-rental-telegram-send", *pulled[0][1:-1]]
    assert (
        pulled[1]
        == send_prepared[1]
        == {
            "APP_DATABASE_URL": "postgresql://runtime",
            "APP_FINANCIAL_DATABASE_URL": "postgresql://money",
            "APP_HR_FILES_DIRECTORY": "/var/lib/prm/hr-files",
            "APP_INSPECTION_FILES_DIRECTORY": "/var/lib/prm/inspection-files",
        }
    )
    # Looked up once, then kept.
    assert seen == ["postgresql://runtime"]
    assert pull.first_run(NOW) == NOW + timedelta(seconds=30)
    assert pull.after(NOW, 0) == NOW + timedelta(seconds=10)
    assert pull.after(NOW, 1) == NOW + timedelta(seconds=10)
    assert pull.after(NOW, None) == NOW + timedelta(minutes=1)


def test_nothing_is_sent_while_the_relay_refuses_the_server(tmp_path: Path) -> None:
    # The pull job and this process agree on the code.
    assert PULL_REFUSED == RELAY_REFUSED_EXIT_CODE
    assert failed_exit_code("relay_refused_signature") == 3
    assert failed_exit_code("relay_unreachable") == 1
    server = paths(tmp_path)
    (server.app_secrets / "runtime_database_url").write_text("postgresql://runtime\n")
    (server.app_secrets / "financial_database_url").write_text("postgresql://money\n")
    jobs = jobs_by_name(
        replace(server, bots_on=True), telegram=lambda _url: (PROPERTY, OWNER, HELPER)
    )
    pull, send = jobs["telegram-pull"], jobs["telegram-send"]
    answers = [RELAY_REFUSED_EXIT_CODE, 0]
    calls: list[str] = []

    def runner(
        command: Sequence[str], environment: Mapping[str, str], timeout: timedelta, stop: object
    ) -> int:
        calls.append(command[0])
        return answers.pop(0) if calls[-1].endswith("pull") else 0

    stop = threading.Event()
    run_once(pull, lambda: NOW, runner, stop)
    assert run_once(send, lambda: NOW, runner, stop) == NOW + timedelta(minutes=1)
    assert calls == ["property-rental-telegram-pull"]
    run_once(pull, lambda: NOW, runner, stop)
    run_once(send, lambda: NOW, runner, stop)
    assert calls[-1] == "property-rental-telegram-send"


def test_a_job_every_10_seconds_logs_only_when_its_outcome_changes(
    tmp_path: Path, capsys: pytest.CaptureFixture[str]
) -> None:
    server = paths(tmp_path)
    (server.app_secrets / "runtime_database_url").write_text("postgresql://runtime\n")
    (server.app_secrets / "financial_database_url").write_text("postgresql://money\n")
    pull = jobs_by_name(
        replace(server, bots_on=True), telegram=lambda _url: (PROPERTY, OWNER, HELPER)
    )["telegram-pull"]
    codes = [0, 0, 0, 1, 1, 0]
    for code in codes:
        run_once(pull, lambda: NOW, lambda *_, given=code: given, threading.Event())
    lines = [json.loads(line) for line in capsys.readouterr().out.splitlines()]
    assert [line["exit_code"] for line in lines] == [0, 1, 0]
    assert pull.runs == len(codes)
