"""The "Update cloud" button (DL-287): only a merged version that passed CI, only after the
Owner's approval, a backup first, and the old version back when the new one does not answer.

deploy/cloud/update.sh runs here against fake docker, git and curl commands, so each failure
path is seen to leave the live version in place. The other checks read the files: the GitHub
workflow, the SSH gate, the set-up script and the compose file.
"""

from __future__ import annotations

import base64
import json
import os
import re
import stat
import subprocess
from pathlib import Path
from typing import Any, Final

import pytest
import yaml  # type: ignore[import-untyped]  # PyYAML comes with uvicorn[standard]

REPOSITORY_ROOT: Final = Path(__file__).resolve().parents[2]
CLOUD: Final = REPOSITORY_ROOT / "deploy" / "cloud"
WORKFLOW: Final = REPOSITORY_ROOT / ".github" / "workflows" / "update-cloud.yml"
COMMIT: Final = "0123456789abcdef0123456789abcdef01234567"
NEW_TAG: Final = COMMIT[:12]

FAKE_DOCKER: Final = r"""#!/bin/sh
printf 'docker %s\n' "$*" >> "$CALLS"
case "$1 $2" in
  "image ls") printf 'cloud\n%s\nold111111111\n' "$NEW_TAG"; exit 0 ;;
  "image rm"|"image prune"|"builder prune") exit 0 ;;
esac
case "$*" in *"$COMMIT"*) side=new ;; *) side=old ;; esac
for last; do :; done
case "$*" in
  *" build "*) [ -z "${FAIL_BUILD:-}" ] ;;
  *" stop "*) exit 0 ;;
  *" run --rm "*) [ -z "${FAIL_BACKUP:-}" ] ;;
  *" up -d "*)
    touch "$MARKS/$side-up"
    if [ "$side" = new ]; then [ -z "${FAIL_NEW:-}" ]; else [ -z "${FAIL_OLD:-}" ]; fi ;;
  *"exec -T postgres"*)
    if [ -e "$MARKS/new-up" ] && [ -n "${MIGRATES:-}" ]; then echo rev2; else echo rev1; fi ;;
  *"exec -T api"*)
    if [ "$side" = new ] && [ -n "${NEW_DOES_NOT_ANSWER:-}" ]; then exit 1; fi
    if [ "$side" = old ] && [ -n "${FAIL_OLD:-}" ]; then exit 1; fi
    printf '%s\n' "$last" >> "$MARKS/answered" ;;
  *) exit 0 ;;
esac
"""

FAKE_GIT: Final = r"""#!/bin/sh
printf 'git %s\n' "$*" >> "$CALLS"
[ "$1" = "-C" ] && shift 2
case "$1" in
  fetch) [ -z "${FAIL_FETCH:-}" ] ;;
  merge-base) [ -z "${NOT_MERGED:-}" ] ;;
  archive) tar -c -C "$SOURCE" . ;;
  *) exit 1 ;;
esac
"""

FAKE_CURL: Final = r"""#!/bin/sh
cat >> "$MARKS/alert"
"""


def _write(path: Path, text: str, mode: int = 0o644) -> Path:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(text, encoding="utf-8")
    path.chmod(mode)
    return path


class Server:
    """A fake cloud server in a temporary folder, as update-setup.sh leaves it."""

    def __init__(self, base: Path) -> None:
        self.base = base
        self.root = base / "opt"
        self.etc = base / "etc"
        self.state = base / "state"
        self.marks = base / "marks"
        self.calls = base / "calls.log"
        self.marks.mkdir(parents=True)
        first = self.root / "releases" / "first" / "deploy" / "cloud"
        _write(first / "compose.yaml", "name: chetana\n")
        _write(first / "update.sh", "# the old version\n")
        (self.root / "app").symlink_to("releases/first")
        (self.root / "repo.git").mkdir()
        source = base / "source" / "deploy" / "cloud"
        _write(source / "compose.yaml", "name: chetana\n")
        _write(source / "update.sh", "# the new version\n")
        self.env_file = _write(self.etc / "cloud.env", "PRM_DOMAIN=app.example.com\n")
        jobs = self.etc / "jobs-secrets"
        _write(jobs / "prm_production_telegram_bot_token", "123456:fake-token\n", 0o600)
        _write(jobs / "prm_production_telegram_chat_ids", '{"owner": "4242"}\n', 0o600)
        bin_folder = base / "bin"
        _write(bin_folder / "docker", FAKE_DOCKER, 0o755)
        _write(bin_folder / "git", FAKE_GIT, 0o755)
        _write(bin_folder / "curl", FAKE_CURL, 0o755)
        self.path = f"{bin_folder}{os.pathsep}{os.environ['PATH']}"

    def update(self, commit: str = COMMIT, **flags: str) -> subprocess.CompletedProcess[str]:
        environment = {
            "PATH": self.path,
            "HOME": str(self.base),
            "PRM_ROOT": str(self.root),
            "PRM_ETC": str(self.etc),
            "PRM_UPDATE_STATE": str(self.state),
            "PRM_UPDATE_WAIT_SECONDS": "1",
            "CALLS": str(self.calls),
            "MARKS": str(self.marks),
            "SOURCE": str(self.base / "source"),
            "COMMIT": COMMIT,
            "NEW_TAG": NEW_TAG,
            **flags,
        }
        return subprocess.run(
            ["sh", str(CLOUD / "update.sh"), commit],
            env=environment,
            capture_output=True,
            text=True,
            timeout=60,
            check=False,
        )

    def calls_list(self) -> list[str]:
        if not self.calls.exists():
            return []
        return self.calls.read_text(encoding="utf-8").splitlines()

    def live(self) -> str:
        return os.readlink(self.root / "app")

    def result(self) -> dict[str, str]:
        lines = (self.state / "last-result").read_text(encoding="utf-8").splitlines()
        return dict(line.split("=", 1) for line in lines)

    def alert(self) -> str:
        path = self.marks / "alert"
        return path.read_text(encoding="utf-8") if path.exists() else ""

    def index(self, words: str) -> int:
        for number, line in enumerate(self.calls_list()):
            if words in line:
                return number
        raise AssertionError(f"no call with {words!r}: {self.calls_list()}")


@pytest.fixture
def server(tmp_path: Path) -> Server:
    return Server(tmp_path)


def test_a_good_update_builds_first_backs_up_then_switches_to_the_new_version(
    server: Server,
) -> None:
    done = server.update()
    assert done.returncode == 0, done.stdout + done.stderr
    assert server.live() == f"releases/{COMMIT}"
    settings = server.env_file.read_text(encoding="utf-8")
    assert (
        settings
        == f"PRM_DOMAIN=app.example.com\nPRM_IMAGE_TAG={NEW_TAG}\nPRM_BUILD_VERSION={NEW_TAG}\n"
    )
    assert server.result()["result"] == "ok"
    assert (server.state / "previous").read_text(encoding="utf-8") == "id=first\ntag=cloud\n"
    # DEPLOY-054: build while the app runs, then stop, back up with the old version, then start.
    assert server.index(" build --pull api jobs web") < server.index("stop jobs api")
    assert server.index("stop jobs api") < server.index("property-rental-backup")
    assert (
        "releases/first/deploy/cloud" in server.calls_list()[server.index("property-rental-backup")]
    )
    assert server.index("property-rental-backup") < server.index(
        f"{COMMIT}/deploy/cloud/compose.yaml up -d"
    )
    # The app answered through the screens with the new version, and nobody got an alert.
    assert (server.marks / "answered").read_text(encoding="utf-8") == f"{NEW_TAG}\n"
    assert server.alert() == ""
    # Images other than the live and the previous version are removed.
    assert "docker image rm chetana-api:old111111111" in server.calls_list()
    assert "docker image rm chetana-api:cloud" not in server.calls_list()


def test_a_failed_build_changes_nothing_and_tells_the_owner(server: Server) -> None:
    done = server.update(FAIL_BUILD="1")
    assert done.returncode == 1
    assert server.live() == "releases/first"
    assert server.env_file.read_text(encoding="utf-8") == "PRM_DOMAIN=app.example.com\n"
    assert server.result()["result"] == "failed"
    assert server.result()["stage"] == "build"
    assert not any(" stop " in call for call in server.calls_list())
    alert = server.alert()
    assert "chat_id=4242" in alert and "could not be built. Nothing was changed" in alert
    # The bot token goes to curl on standard input only.
    assert "bot123456:fake-token/sendMessage" in alert


def test_a_failed_backup_starts_the_old_version_again(server: Server) -> None:
    done = server.update(FAIL_BACKUP="1")
    assert done.returncode == 1
    assert server.live() == "releases/first"
    assert server.result()["result"] == "failed"
    assert (server.marks / "old-up").exists() and not (server.marks / "new-up").exists()
    assert "the backup before the update failed" in server.alert()


def test_a_new_version_that_does_not_answer_brings_the_old_version_back(server: Server) -> None:
    done = server.update(NEW_DOES_NOT_ANSWER="1", MIGRATES="1")
    assert done.returncode == 1
    assert server.live() == "releases/first"
    assert server.env_file.read_text(encoding="utf-8") == "PRM_DOMAIN=app.example.com\n"
    assert server.result()["result"] == "rolled_back"
    # The old version starts from its own folder without its migrate step (DEPLOY-038, 055).
    old_start = server.calls_list()[server.index("releases/first/deploy/cloud/compose.yaml up -d")]
    assert "--no-deps postgres restore-test-db api web cloudflared jobs" in old_start
    assert "migrate" not in old_start.split("up -d", 1)[1]
    alert = server.alert()
    assert "the old version (cloud) runs again" in alert
    assert "database steps stay" in alert


def test_when_the_old_version_does_not_start_either_the_owner_hears_the_app_is_down(
    server: Server,
) -> None:
    done = server.update(FAIL_NEW="1", FAIL_OLD="1")
    assert done.returncode == 1
    assert server.result()["result"] == "down"
    assert "The app is DOWN. Tell Claude now." in server.alert()


def test_a_version_not_merged_into_the_main_line_is_refused(server: Server) -> None:
    done = server.update(NOT_MERGED="1")
    assert done.returncode == 1
    assert server.result()["result"] == "failed"
    assert not any("docker" in call for call in server.calls_list())
    assert "not merged" in server.alert()


def test_the_live_version_again_is_a_quiet_success(server: Server) -> None:
    (server.root / "releases" / COMMIT).mkdir()
    (server.root / "app").unlink()
    (server.root / "app").symlink_to(f"releases/{COMMIT}")
    done = server.update()
    assert done.returncode == 0
    assert server.calls_list() == []
    assert server.result()["result"] == "ok"


@pytest.mark.parametrize("commit", ["", "abc", COMMIT.upper(), COMMIT + "0", f"{COMMIT[:-1]};"])
def test_only_a_full_lower_case_commit_id_is_taken(server: Server, commit: str) -> None:
    done = server.update(commit)
    assert done.returncode == 2
    assert server.calls_list() == []


# --- the SSH gate: the update key can only start an update -------------------------------------


@pytest.mark.parametrize(
    ("request_words", "allowed"),
    [
        (f"update {COMMIT}", f"-n /usr/local/sbin/prm-cloud-update update {COMMIT}"),
        ("status", "-n /usr/local/sbin/prm-cloud-update status"),
        (f"update {COMMIT}; reboot", None),
        (f"update {COMMIT.upper()}", None),
        (f"update {COMMIT[:20]}", None),
        ("bash", None),
        ("", None),
        ("update", None),
    ],
)
def test_the_update_key_can_only_start_an_update_or_ask_the_status(
    tmp_path: Path, request_words: str, allowed: str | None
) -> None:
    record = tmp_path / "sudo.log"
    _write(tmp_path / "bin" / "sudo", f'#!/bin/sh\nprintf "%s\\n" "$*" > {record}\n', 0o755)
    done = subprocess.run(
        ["sh", str(CLOUD / "host" / "update-gate.sh")],
        env={
            "PATH": f"{tmp_path / 'bin'}{os.pathsep}/usr/bin:/bin",
            "SSH_ORIGINAL_COMMAND": request_words,
        },
        capture_output=True,
        text=True,
        timeout=30,
        check=False,
    )
    if allowed is None:
        assert done.returncode == 2
        assert not record.exists()
    else:
        assert done.returncode == 0, done.stderr
        assert record.read_text(encoding="utf-8") == allowed + "\n"


def test_the_update_runs_as_its_own_unit_and_succeeds_only_when_the_new_version_is_live() -> None:
    launcher = (CLOUD / "host" / "cloud-update.sh").read_text(encoding="utf-8")
    assert '[ "$(id -u)" = 0 ]' in launcher
    assert 'systemd-run --quiet --unit="$UNIT" --collect' in launcher
    assert '--property=StandardOutput=append:"$log"' in launcher
    assert '/bin/sh "$APP/deploy/cloud/update.sh" "$commit"' in launcher
    assert launcher.rstrip().endswith('[ "$result" = ok ]')


# --- the set-up on the server ------------------------------------------------------------------


def _setup() -> str:
    return (CLOUD / "update-setup.sh").read_text(encoding="utf-8")


def test_the_update_login_is_tied_to_the_gate_by_ssh_and_by_sudo() -> None:
    script = _setup()
    assert "printf 'restrict,command=\"/usr/local/sbin/prm-update-gate\" '" in script
    # "restrict" turns off the terminal and every forwarding for that key.
    assert "restrict," in script.split("authorized_keys.new", 1)[0].rsplit("{", 1)[1]
    # No Match block in the drop-in: it would also cover the main file's lines after the include.
    drop_in = script.split("} > /etc/ssh/sshd_config.d/10-prm.conf.new", 1)[0].rsplit("{\n", 1)[1]
    assert "Match" not in drop_in.replace("# No Match block", "")
    assert "printf 'prm-update ALL=(root) NOPASSWD: /usr/local/sbin/prm-cloud-update\\n'" in script
    assert "visudo -cqf /etc/sudoers.d/.prm-update.new" in script
    assert "sshd -t" in script
    # Passwords are turned off only when the person's own login already uses a key.
    assert (
        script.index('if [ "$key_only" = yes ]; then\n    printf \'PasswordAuthentication no') > 0
    )


def test_only_the_tunnel_network_reaches_ssh_and_the_door_closes_only_through_cloudflare() -> None:
    script = _setup()
    assert "TUNNEL_NETWORK=172.31.255.0/28" in script
    assert 'ufw allow from "$TUNNEL_NETWORK" to any port 22 proto tcp' in script
    assert "ufw delete" not in script
    closer = (CLOUD / "close-ssh.sh").read_text(encoding="utf-8")
    assert "  172.31.255.*) ;;" in closer
    assert closer.index("172.31.255.*") < closer.index("ufw delete allow OpenSSH")
    compose = yaml.safe_load((CLOUD / "compose.yaml").read_text(encoding="utf-8"))
    services: dict[str, Any] = compose["services"]
    on_ssh = sorted(
        name for name, item in services.items() if "sshhost" in item.get("networks", [])
    )
    assert on_ssh == ["cloudflared"]
    assert compose["networks"]["sshhost"]["ipam"]["config"] == [
        {"subnet": "172.31.255.0/28", "gateway": "172.31.255.1"}
    ]


def test_the_set_up_keeps_the_client_secret_out_of_command_lines() -> None:
    script = _setup()
    assert script.count("stty -echo") == 1
    for line in script.splitlines():
        stripped = line.strip()
        if stripped.startswith(("curl", "python3", "git", "ssh-keygen", "sh ", "ufw")):
            assert "$client_secret" not in stripped and "$bundle" not in stripped, stripped
    assert (
        'printf \'%s\\n\' "$ssh_host" "$domain" "$client_id" "$client_secret" "$host_key"' in script
    )
    assert 'rm -f "$work/key"' in script
    assert "\\033[3J\\033[2J\\033[H" in script


def _program(text: str, start: str, end: str) -> str:
    body = text.split(start, 1)[1].split(end, 1)[0]
    return body


def test_the_line_for_github_opens_into_the_server_login_files(tmp_path: Path) -> None:
    maker = _program(_setup(), "python3 -I -c '\n", "\n'\n)")
    private_key = (
        "-----BEGIN OPENSSH PRIVATE KEY-----\nAAAA\nBBBB\n-----END OPENSSH PRIVATE KEY-----\n"
    )
    values = "\n".join(
        [
            "ssh.example.com",
            "app.example.com",
            "0123456789abcdef0123456789abcdef.access",
            "s3cr3tS3cr3tS3cr3tS3cr3tS3cr3tS3cr3t",
            "ssh-ed25519 AAAAC3NzaHostKey",
        ]
    )
    made = subprocess.run(
        ["python3", "-I", "-c", maker],
        input=values + "\n" + private_key,
        capture_output=True,
        text=True,
        check=True,
    )
    line = made.stdout.strip()
    assert "\n" not in line
    value = json.loads(base64.b64decode(line))
    assert value["known_host"] == "ssh.example.com ssh-ed25519 AAAAC3NzaHostKey"
    assert value["key"] == private_key
    assert value["user"] == "prm-update"

    workflow = yaml.safe_load(WORKFLOW.read_text(encoding="utf-8"))
    prepare = workflow["jobs"]["update"]["steps"][1]["run"]
    reader = prepare.split("<<'PY'\n", 1)[1].split("\nPY\n", 1)[0]
    folder = tmp_path / "prm-update"
    folder.mkdir(mode=0o700)
    github_env = tmp_path / "github.env"
    old_mask = os.umask(0o077)
    try:
        read = subprocess.run(
            ["python3", "-I", "-", str(folder)],
            input=reader,
            env={
                "ACCESS": line,
                "GITHUB_ENV": str(github_env),
                "CLOUDFLARED_IMAGE": "cloudflare/cloudflared:2025.8.1",
                "PATH": os.environ["PATH"],
            },
            capture_output=True,
            text=True,
            check=False,
        )
    finally:
        os.umask(old_mask)
    assert read.returncode == 0, read.stderr
    config = (folder / "ssh_config").read_text(encoding="utf-8")
    assert "HostName ssh.example.com" in config and "User prm-update" in config
    assert "StrictHostKeyChecking yes" in config and "BatchMode yes" in config
    assert "s3cr3t" not in config
    assert re.search(r"ProxyCommand docker run --rm -i --env-file \S+access\.env ", config)
    assert (folder / "access.env").read_text(encoding="utf-8") == (
        "TUNNEL_SERVICE_TOKEN_ID=0123456789abcdef0123456789abcdef.access\n"
        "TUNNEL_SERVICE_TOKEN_SECRET=s3cr3tS3cr3tS3cr3tS3cr3tS3cr3tS3cr3t\n"
    )
    assert (folder / "key").read_text(encoding="utf-8") == private_key
    assert stat.S_IMODE((folder / "key").stat().st_mode) == 0o600
    assert github_env.read_text(encoding="utf-8") == "APP_HOST=app.example.com\n"
    # The secrets are masked in the job's log.
    assert "::add-mask::s3cr3t" in read.stdout


# --- the GitHub workflow -----------------------------------------------------------------------


def test_the_workflow_runs_only_by_hand_and_updates_only_after_the_owners_approval() -> None:
    text = WORKFLOW.read_text(encoding="utf-8")
    workflow = yaml.safe_load(text)
    # PyYAML reads the "on" key as True.
    assert list(workflow[True]) == ["workflow_dispatch"]
    assert workflow["permissions"] == {"contents": "read", "actions": "read"}
    assert workflow["concurrency"] == {"group": "update-cloud", "cancel-in-progress": False}
    check = workflow["jobs"]["check"]
    update = workflow["jobs"]["update"]
    assert check["if"] == "github.ref == 'refs/heads/implementation/foundation'"
    assert "environment" not in check
    assert update["needs"] == "check"
    assert update["environment"] == "cloud"
    # The secret appears once, in the update job, after the approval.
    assert text.count("secrets.") == 1
    assert "secrets.CLOUD_UPDATE_ACCESS" in str(update)
    # Values reach the scripts as settings, never written into a run line.
    for job in workflow["jobs"].values():
        for item in job["steps"]:
            assert "${{" not in item.get("run", ""), item.get("name")
            uses = item.get("uses")
            if uses:
                assert re.fullmatch(r"[\w./-]+@[0-9a-f]{40}", uses), uses


def test_the_workflow_takes_only_a_merged_version_whose_ci_passed() -> None:
    workflow = yaml.safe_load(WORKFLOW.read_text(encoding="utf-8"))
    pick = workflow["jobs"]["check"]["steps"][1]["run"]
    assert 'git merge-base --is-ancestor "$commit" HEAD' in pick
    assert "actions/workflows/ci.yml/runs?branch=implementation/foundation&event=push" in pick
    assert 'if [ "$result" != success ]; then' in pick
    update = workflow["jobs"]["update"]["steps"]
    assert update[2]["run"] == 'ssh -F "$RUNNER_TEMP/prm-update/ssh_config" cloud "update $COMMIT"'
    assert update[-1]["if"] == "always()"


def test_the_versions_carry_their_own_image_tags_and_server_setup_keeps_the_live_one() -> None:
    compose = yaml.safe_load((CLOUD / "compose.yaml").read_text(encoding="utf-8"))
    services = compose["services"]
    for name, image in (("api", "chetana-api"), ("jobs", "chetana-jobs"), ("web", "chetana-web")):
        assert services[name]["image"] == image + ":${PRM_IMAGE_TAG:-cloud}"
    # The database server is not part of an update.
    assert services["postgres"]["image"] == "chetana-postgres:cloud"
    setup = (CLOUD / "server-setup.sh").read_text(encoding="utf-8")
    assert "grep -E '^PRM_(IMAGE_TAG|BUILD_VERSION)=' /etc/prm/cloud.env" in setup
