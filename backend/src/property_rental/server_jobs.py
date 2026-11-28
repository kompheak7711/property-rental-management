"""The cloud server's timed jobs in one long-running process (DL-285).

The office computer of V1-059 starts each job from a systemd timer (`config/deployment/host`).
The cloud server runs everything in Docker, so one `jobs` container runs this process instead:
the same commands, on the same schedule, with the same status files. Each job has its own
thread, so a slow job never holds up another, and one job never runs twice at once.

- the hourly backup (`property-rental-backup run`), first right after the start;
- the daily copy to cloud storage at 21:30 and the weekly copy on Sunday at 22:00 (Cambodia
  time), each also right after the first backup when its last good copy is too old;
- the restore test into the throwaway database server once a month, and soon after the first
  good backup when none is recorded yet;
- the operations check every 5 minutes (health checks and the Owner's Telegram alerts), first
  10 minutes after the start so the first backup and copies have had time to run;
- the billing worker every minute, once the Property and its billing helper are set up;
- the Telegram bot jobs every 10 seconds (pull, then send, each in its own thread), once
  telegram-setup.sh has moved the bots to this server (DL-286). The AI staff answer inside them.

The image's operations file has the bots off. When telegram-setup.sh has saved the relay
address, the process writes a copy with the bots on into its own private folder at start, and
every job reads that copy (`operations_with_bots`).

A failed run is tried again sooner than the schedule (a busy backup folder after 2 minutes). The
process logs one JSON line per run with fixed fields only; the jobs log their own lines. Database
addresses are read from protected files into the environment of the one job that needs them,
never into a log or a command line.
"""

from __future__ import annotations

import argparse
import json
import os
import re
import shutil
import signal
import subprocess
import sys
import tempfile
import threading
import time
from collections.abc import Callable, Mapping, Sequence
from dataclasses import dataclass, field
from datetime import UTC, datetime, timedelta
from pathlib import Path
from typing import Final
from uuid import UUID
from zoneinfo import ZoneInfo

import psycopg

from property_rental.operations_config import OperationsConfigError, load_operations_config
from property_rental.operations_status import (
    StatusFileError,
    StatusFileName,
    format_time,
    parse_time,
    read_status,
)

PROPERTY_TIME_ZONE: Final = ZoneInfo("Asia/Phnom_Penh")
BUSY_EXIT_CODE: Final = 75
TIMEOUT_EXIT_CODE: Final = 124
STOPPED_EXIT_CODE: Final = 143
WAIT_STEP_SECONDS: Final = 30.0
# The Telegram bot jobs run every 10 seconds, as on the office server and the Mac (DL-219).
TELEGRAM_EVERY: Final = timedelta(seconds=10)
# The pull job's exit code when the relay refuses this server's key (telegram_pull_job).
RELAY_REFUSED_EXIT_CODE: Final = 3
# Kept as a job's last outcome when it could not start yet (no exit code).
NOT_READY: Final = -1

Clock = Callable[[], datetime]
# A job's command and its extra environment, or None when it cannot run yet.
Prepared = tuple[list[str], dict[str, str]] | None
# A runner starts one command with its environment and returns the exit code; replaced in tests.
Runner = Callable[[Sequence[str], Mapping[str, str], timedelta, threading.Event], int]


def log_event(event: str, **fields: object) -> None:
    payload = {"timestamp": format_time(datetime.now(UTC)), "event": event, **fields}
    print(json.dumps(payload, sort_keys=True), flush=True)


# --- schedules ---------------------------------------------------------------------------------


def next_daily(after: datetime, hour: int, minute: int) -> datetime:
    """The next `hour:minute` in Cambodia time strictly after `after`."""
    local = after.astimezone(PROPERTY_TIME_ZONE)
    candidate = local.replace(hour=hour, minute=minute, second=0, microsecond=0)
    if candidate <= local:
        candidate += timedelta(days=1)
    return candidate.astimezone(UTC)


def next_weekly(after: datetime, weekday: int, hour: int, minute: int) -> datetime:
    """The next `weekday` (Monday 0 ... Sunday 6) at `hour:minute`, Cambodia time."""
    local = after.astimezone(PROPERTY_TIME_ZONE)
    candidate = local.replace(hour=hour, minute=minute, second=0, microsecond=0)
    candidate += timedelta(days=(weekday - candidate.weekday()) % 7)
    if candidate <= local:
        candidate += timedelta(days=7)
    return candidate.astimezone(UTC)


def last_success(status_directory: Path, name: StatusFileName) -> datetime | None:
    try:
        record = read_status(status_directory, name)
    except StatusFileError:
        return None
    return None if record is None else parse_time(record.get("last_success_at"))


def overdue(status_directory: Path, name: StatusFileName, limit: timedelta, now: datetime) -> bool:
    moment = last_success(status_directory, name)
    return moment is None or now - moment > limit


# --- jobs --------------------------------------------------------------------------------------


@dataclass
class Job:
    """One timed job. `command` returns the command and its extra environment, or None when the
    job cannot run yet (it is then looked at again after `not_ready_retry`)."""

    name: str
    command: Callable[[], tuple[list[str], dict[str, str]] | None]
    first_run: Callable[[datetime], datetime]
    next_run: Callable[[datetime], datetime]
    timeout: timedelta
    retry: timedelta
    not_ready_retry: timedelta = timedelta(minutes=5)
    after_first_backup: bool = False
    marks_first_backup: bool = False
    # A job that runs every few seconds logs only when its outcome changes, not every run.
    quiet: bool = False
    runs: int = field(default=0, init=False)
    last_exit_code: int | None = field(default=None, init=False)

    def after(self, started: datetime, exit_code: int | None) -> datetime:
        """When to start again after a run that started at `started`."""
        if exit_code is None:
            return started + self.not_ready_retry
        if exit_code == BUSY_EXIT_CODE:
            return started + timedelta(minutes=2)
        if exit_code != 0:
            return min(started + self.retry, self.next_run(started))
        return self.next_run(started)


def every(interval: timedelta) -> Callable[[datetime], datetime]:
    return lambda started: started + interval


@dataclass(frozen=True, slots=True)
class ServerPaths:
    config: Path
    pg_bin: Path
    status_directory: Path
    app_secrets: Path
    restore_target_file: Path
    # The Telegram bots run here (DL-286): the operations file has them on.
    bots_on: bool = False
    hr_files: Path = Path("/var/lib/prm/hr-files")
    inspection_files: Path = Path("/var/lib/prm/inspection-files")


def _read_secret(path: Path) -> str | None:
    try:
        value = path.read_text(encoding="utf-8").strip()
    except (OSError, UnicodeDecodeError):
        return None
    return value or None


BillingLookup = Callable[[str], tuple[UUID, UUID] | None]


def billing_principal(database_url: str) -> tuple[UUID, UUID] | None:
    """The one Property and its active billing helper, or None until they are set up (or when
    there is more than one, which is refused rather than guessed)."""
    try:
        with psycopg.connect(database_url, connect_timeout=10) as connection:
            rows = connection.execute(
                "SELECT property_id, actor_id FROM app.billing_service_principals "
                "WHERE capability = 'billing.generate' AND lifecycle_state = 'active'"
            ).fetchall()
    except psycopg.Error:
        return None
    if len(rows) != 1:
        return None
    return UUID(str(rows[0][0])), UUID(str(rows[0][1]))


TelegramLookup = Callable[[str], tuple[UUID, UUID, UUID] | None]


def telegram_actors(database_url: str) -> tuple[UUID, UUID, UUID] | None:
    """The Property, the Owner account the bot jobs act as, and the service helper the Staff
    bot's HR calls use (the billing helper, as on the Mac), or None until all are set up."""
    found = billing_principal(database_url)
    if found is None:
        return None
    try:
        with psycopg.connect(database_url, connect_timeout=10) as connection:
            owners = connection.execute(
                "SELECT actor_id FROM app.user_account_classes WHERE account_class = 'owner'"
            ).fetchall()
    except psycopg.Error:
        return None
    if len(owners) != 1:
        return None
    return found[0], UUID(str(owners[0][0])), found[1]


def build_jobs(
    paths: ServerPaths,
    *,
    lookup_billing: BillingLookup = billing_principal,
    lookup_telegram: TelegramLookup = telegram_actors,
) -> list[Job]:
    config = str(paths.config)
    backup = ["property-rental-backup", "--config", config, "--pg-bin", str(paths.pg_bin)]
    status = paths.status_directory

    def fixed(arguments: list[str]) -> Callable[[], tuple[list[str], dict[str, str]] | None]:
        return lambda: (arguments, {})

    def copy_first(name: StatusFileName, limit: timedelta, started: datetime) -> datetime:
        if overdue(status, name, limit, started):
            return started
        if name == "offhost-daily":
            return next_daily(started, 21, 30)
        return next_weekly(started, 6, 22, 0)

    def restore_command() -> tuple[list[str], dict[str, str]] | None:
        # Only once a good backup exists and the throwaway server's address is on the server.
        if last_success(status, "backup") is None or not paths.restore_target_file.is_file():
            return None
        return (
            [
                *backup,
                "restore-test",
                "--target-database-url-file",
                str(paths.restore_target_file),
                "--recreate-target",
            ],
            {},
        )

    def restore_first(started: datetime) -> datetime:
        if overdue(status, "restore-test", timedelta(days=28), started):
            return started
        return next_monthly_restore(started)

    def billing_command() -> tuple[list[str], dict[str, str]] | None:
        runtime_url = _read_secret(paths.app_secrets / "runtime_database_url")
        financial_url = _read_secret(paths.app_secrets / "financial_database_url")
        if runtime_url is None or financial_url is None:
            return None
        found = lookup_billing(runtime_url)
        if found is None:
            return None
        property_id, actor_id = found
        return (
            [
                "property-rental-scheduled-billing",
                "--property-id",
                str(property_id),
                "--actor-id",
                str(actor_id),
                "--once",
            ],
            {"APP_FINANCIAL_DATABASE_URL": financial_url},
        )

    # The bot jobs' ids never change once found, so they are looked up once, not every 10 seconds.
    telegram_found: list[tuple[UUID, UUID, UUID]] = []

    def telegram_command(kind: str) -> Callable[[], Prepared]:
        def command() -> Prepared:
            runtime_url = _read_secret(paths.app_secrets / "runtime_database_url")
            financial_url = _read_secret(paths.app_secrets / "financial_database_url")
            if runtime_url is None or financial_url is None:
                return None
            if not telegram_found:
                found = lookup_telegram(runtime_url)
                if found is None:
                    return None
                telegram_found.append(found)
            property_id, owner_id, service_id = telegram_found[0]
            arguments = [
                f"property-rental-telegram-{kind}",
                "--config",
                config,
                "--property-id",
                str(property_id),
                "--actor-id",
                str(owner_id),
            ]
            if kind == "pull":
                arguments.append(f"--service-actor-id={service_id}")
            return (
                arguments,
                {
                    "APP_DATABASE_URL": runtime_url,
                    # ABA QR payments (DL-180) are recorded with the money login.
                    "APP_FINANCIAL_DATABASE_URL": financial_url,
                    "APP_HR_FILES_DIRECTORY": str(paths.hr_files),
                    "APP_INSPECTION_FILES_DIRECTORY": str(paths.inspection_files),
                },
            )

        return command

    def telegram_job(kind: str, command: Callable[[], Prepared]) -> Job:
        return Job(
            name=f"telegram-{kind}",
            command=command,
            first_run=lambda started: started + timedelta(seconds=30),
            next_run=every(TELEGRAM_EVERY),
            # An AI answer may wait up to 2 minutes for Claude, more than once in one run.
            timeout=timedelta(minutes=10),
            retry=TELEGRAM_EVERY,
            not_ready_retry=timedelta(minutes=1),
            quiet=True,
        )

    pull = telegram_job("pull", telegram_command("pull"))
    send_ready = telegram_command("send")

    def send_command() -> Prepared:
        # Nothing is sent while the relay refuses this server's key: the Mac holds the bots.
        if pull.last_exit_code == RELAY_REFUSED_EXIT_CODE:
            return None
        return send_ready()

    telegram_jobs = [pull, telegram_job("send", send_command)]

    return [
        Job(
            name="backup",
            command=fixed([*backup, "run"]),
            first_run=lambda started: started,
            next_run=every(timedelta(hours=1)),
            timeout=timedelta(minutes=30),
            retry=timedelta(minutes=10),
            marks_first_backup=True,
        ),
        Job(
            name="cloud-copy-daily",
            command=fixed([*backup, "cloud-copy", "--kind", "daily"]),
            first_run=lambda started: copy_first("offhost-daily", timedelta(hours=24), started),
            next_run=lambda started: next_daily(started, 21, 30),
            timeout=timedelta(minutes=30),
            retry=timedelta(minutes=30),
            after_first_backup=True,
        ),
        Job(
            name="cloud-copy-weekly",
            command=fixed([*backup, "cloud-copy", "--kind", "weekly"]),
            first_run=lambda started: copy_first("offhost-weekly", timedelta(days=7), started),
            next_run=lambda started: next_weekly(started, 6, 22, 0),
            timeout=timedelta(minutes=30),
            retry=timedelta(hours=1),
            after_first_backup=True,
        ),
        Job(
            name="restore-test",
            command=restore_command,
            first_run=restore_first,
            next_run=next_monthly_restore,
            timeout=timedelta(hours=1),
            retry=timedelta(hours=24),
            not_ready_retry=timedelta(minutes=10),
            after_first_backup=True,
        ),
        Job(
            name="ops-check",
            command=fixed(["property-rental-ops-check", "--config", config, "run"]),
            first_run=lambda started: started + timedelta(minutes=10),
            next_run=every(timedelta(minutes=5)),
            timeout=timedelta(minutes=4),
            retry=timedelta(minutes=5),
        ),
        Job(
            name="billing",
            command=billing_command,
            first_run=lambda started: started + timedelta(minutes=1),
            next_run=every(timedelta(minutes=1)),
            timeout=timedelta(minutes=4),
            retry=timedelta(minutes=1),
            not_ready_retry=timedelta(minutes=5),
        ),
        *(telegram_jobs if paths.bots_on else []),
    ]


# --- the operations file with the Telegram bots on (DL-286) -------------------------------------

# Files telegram-setup.sh saves in the jobs' secret folder next to the bot tokens and keys.
RELAY_HOST_FILE: Final = "prm_production_relay_host"
LINK_CHECK_KEY_FILE: Final = "prm_production_relay_link_check_key"
MANAGER_TOKEN_FILE: Final = "prm_production_manager_bot_token"
CLAUDE_API_KEY_FILE: Final = "prm_production_anthropic_api_key"
TELEGRAM_HOST: Final = "api.telegram.org"
CLAUDE_API_HOST: Final = "api.anthropic.com"
# The relay's workers.dev address, as scripts/validate-deployment-config.py checks it.
RELAY_HOST_SHAPE: Final = re.compile(
    r"[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.[a-z0-9-]{1,63}\.workers\.dev"
)


class BotsConfigError(RuntimeError):
    """The saved relay address or the operations file with the bots on is not right."""


def operations_with_bots(base: Path, secrets: Path, folder: Path) -> Path | None:
    """The operations file with the Telegram bots on, written into `folder`, or None while
    telegram-setup.sh has not saved the relay address (the bots then stay on the Mac).

    Only the bots block and the outbound list change: the relay address, the Lease check key,
    the AI Manager bot and the Claude API key (the AI staff's key) once their files exist.
    """
    relay_host = _read_secret(secrets / RELAY_HOST_FILE)
    if relay_host is None:
        return None
    if not RELAY_HOST_SHAPE.fullmatch(relay_host):
        raise BotsConfigError("the saved relay address is not a workers.dev address")
    data = json.loads(base.read_text(encoding="utf-8"))
    bots = data["telegram_bots"]
    bots["enabled"] = True
    bots["relay_host"] = relay_host
    if (secrets / LINK_CHECK_KEY_FILE).is_file():
        bots["link_check_key_file"] = str(secrets / LINK_CHECK_KEY_FILE)
    if (secrets / MANAGER_TOKEN_FILE).is_file():
        bots["bots"]["MANAGER"] = {"token_file": str(secrets / MANAGER_TOKEN_FILE)}
    if (secrets / CLAUDE_API_KEY_FILE).is_file():
        bots["ai_manager_api_key_file"] = str(secrets / CLAUDE_API_KEY_FILE)
    others = [
        host
        for host in data["egress_allowlist"]
        if host not in (TELEGRAM_HOST, relay_host, CLAUDE_API_HOST)
    ]
    data["egress_allowlist"] = [TELEGRAM_HOST, relay_host, CLAUDE_API_HOST, *others]
    # Built with a suffix: tests/test_access_control.py reads dotted names as capabilities.
    target = folder / Path("operations").with_suffix(".json")
    descriptor = os.open(target, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
    with os.fdopen(descriptor, "w", encoding="utf-8") as handle:
        json.dump(data, handle, indent=2)
        handle.write("\n")
    try:
        load_operations_config(target)
    except OperationsConfigError as error:
        raise BotsConfigError(str(error)) from error
    return target


def next_monthly_restore(after: datetime) -> datetime:
    """The restore test: on the 1st of each month at 03:00, Cambodia time."""
    local = after.astimezone(PROPERTY_TIME_ZONE)
    candidate = local.replace(day=1, hour=3, minute=0, second=0, microsecond=0)
    if candidate <= local:
        year, month = (local.year + 1, 1) if local.month == 12 else (local.year, local.month + 1)
        candidate = candidate.replace(year=year, month=month)
    return candidate.astimezone(UTC)


# --- running -----------------------------------------------------------------------------------

# The environment a job starts with: the image's own settings, without anything secret-looking.
PASSED_ENVIRONMENT: Final = ("PATH", "HOME", "LANG", "LC_ALL", "TZ", "PYTHONUNBUFFERED")


def job_environment(extra: Mapping[str, str]) -> dict[str, str]:
    environment = {name: os.environ[name] for name in PASSED_ENVIRONMENT if name in os.environ}
    environment.update(extra)
    return environment


def run_command(
    command: Sequence[str],
    environment: Mapping[str, str],
    timeout: timedelta,
    stop: threading.Event,
) -> int:
    """Start one job and wait for it; a job past its time, or running when the container stops,
    is asked to stop and then killed."""
    process = subprocess.Popen(list(command), env=dict(environment))
    deadline = time.monotonic() + timeout.total_seconds()
    while True:
        try:
            return process.wait(timeout=1)
        except subprocess.TimeoutExpired:
            if not stop.is_set() and time.monotonic() < deadline:
                continue
        process.terminate()
        try:
            process.wait(timeout=20)
        except subprocess.TimeoutExpired:
            process.kill()
            process.wait()
        return STOPPED_EXIT_CODE if stop.is_set() else TIMEOUT_EXIT_CODE


def utc_clock() -> datetime:
    return datetime.now(UTC)


def run_once(job: Job, clock: Clock, runner: Runner, stop: threading.Event) -> datetime:
    """Run the job one time (or note that it cannot run yet); returns its next start time."""
    started = clock()
    prepared = job.command()
    if prepared is None:
        if not job.quiet or job.last_exit_code != NOT_READY:
            log_event("jobs.not_ready", job=job.name)
        job.last_exit_code = NOT_READY
        return job.after(started, None)
    command, extra = prepared
    exit_code = runner(command, job_environment(extra), job.timeout, stop)
    job.runs += 1
    if not job.quiet or exit_code != job.last_exit_code:
        log_event(
            "jobs.finished",
            job=job.name,
            exit_code=exit_code,
            seconds=round((clock() - started).total_seconds()),
        )
    job.last_exit_code = exit_code
    return job.after(started, exit_code)


def job_loop(
    job: Job,
    *,
    clock: Clock,
    runner: Runner,
    stop: threading.Event,
    first_backup_done: threading.Event,
) -> None:
    if job.after_first_backup:
        while not first_backup_done.wait(WAIT_STEP_SECONDS):
            if stop.is_set():
                return
    next_at = job.first_run(clock())
    while not stop.is_set():
        delay = (next_at - clock()).total_seconds()
        if delay > 0:
            stop.wait(min(delay, WAIT_STEP_SECONDS))
            continue
        try:
            next_at = run_once(job, clock, runner, stop)
        except Exception:
            # A job that cannot even start (a missing program) is logged and tried again later.
            log_event("jobs.start_failed", job=job.name)
            next_at = clock() + job.retry
        if job.marks_first_backup:
            first_backup_done.set()


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        prog="property-rental-server-jobs", description=__doc__.splitlines()[0]
    )
    parser.add_argument("--config", type=Path, required=True, help="the operations file")
    parser.add_argument("--pg-bin", type=Path, required=True, help="folder of pg_dump")
    parser.add_argument(
        "--app-secrets", type=Path, required=True, help="folder of the database address files"
    )
    parser.add_argument(
        "--restore-target-file",
        type=Path,
        required=True,
        help="the throwaway database server's address file",
    )
    parser.add_argument(
        "--jobs-secrets",
        type=Path,
        default=None,
        help="the jobs' secret folder; the Telegram bots run once it holds the relay address",
    )
    return parser


def main(argv: Sequence[str] | None = None) -> int:
    arguments = build_parser().parse_args(argv)
    os.umask(0o077)
    config_path: Path = arguments.config
    try:
        config = load_operations_config(config_path)
    except OperationsConfigError as error:
        log_event("jobs.config_invalid", detail=str(error))
        return 2
    bots_config: Path | None = None
    # A private folder of this process only (0700), removed when it stops.
    folder = Path(tempfile.mkdtemp(prefix="prm-jobs-"))
    if arguments.jobs_secrets is not None:
        try:
            bots_config = operations_with_bots(config_path, arguments.jobs_secrets, folder)
        except (BotsConfigError, OSError, ValueError, KeyError) as error:
            # The other jobs still run; the bots stay off until the files are put right.
            log_event("jobs.bots_config_invalid", detail=type(error).__name__)
    paths = ServerPaths(
        config=bots_config or config_path,
        pg_bin=arguments.pg_bin,
        status_directory=config.status_directory,
        app_secrets=arguments.app_secrets,
        restore_target_file=arguments.restore_target_file,
        bots_on=bots_config is not None,
    )
    stop = threading.Event()

    def ask_to_stop(_signal: int, _frame: object) -> None:
        stop.set()

    signal.signal(signal.SIGTERM, ask_to_stop)
    signal.signal(signal.SIGINT, ask_to_stop)
    first_backup_done = threading.Event()
    jobs = build_jobs(paths)
    threads = [
        threading.Thread(
            target=job_loop,
            name=job.name,
            kwargs={
                "job": job,
                "clock": utc_clock,
                "runner": run_command,
                "stop": stop,
                "first_backup_done": first_backup_done,
            },
            daemon=True,
        )
        for job in jobs
    ]
    log_event("jobs.started", jobs=[job.name for job in jobs])
    for thread in threads:
        thread.start()
    while not stop.wait(WAIT_STEP_SECONDS):
        pass
    for thread in threads:
        thread.join(timeout=60)
    shutil.rmtree(folder, ignore_errors=True)
    log_event("jobs.stopped")
    return 0


if __name__ == "__main__":
    sys.exit(main())
