"""Login sub-slice L7c: the local run on the Mac mini (owner answers (a) to Q-2026-10-21-155 and
Q-2026-10-21-159; technical points Q-2026-10-24-189). The scripts of `scripts/local` pass no
secret as a command argument and print none; the helper opens the root-only key file and runs
one command as the sudo user with only that key descriptor."""

from __future__ import annotations

import ast
import os
import pwd
import shutil
import stat
import subprocess
import sys
import tomllib
from collections.abc import Iterator
from pathlib import Path
from typing import Final

import pytest

from property_rental.bootstrap_cli import _parser

REPOSITORY_ROOT: Final = Path(__file__).resolve().parents[2]
LOCAL_SCRIPTS: Final = REPOSITORY_ROOT / "scripts" / "local"
HELPER: Final = LOCAL_SCRIPTS / "with-protected-key.py"
NOBODY: Final = 65534
running_as_root = pytest.mark.skipif(
    os.geteuid() != 0, reason="the helper's privilege drop can only be tried as root"
)


@pytest.fixture
def copied_repository(tmp_path: Path) -> Iterator[Path]:
    """A copy of the local scripts and the blocklist in a throwaway repository folder."""
    shutil.copytree(LOCAL_SCRIPTS, tmp_path / "scripts" / "local")
    (tmp_path / "config").mkdir()
    shutil.copy(REPOSITORY_ROOT / "config" / "password-blocklist.txt", tmp_path / "config")
    yield tmp_path


def test_every_local_script_parses_and_reads_secrets_only_from_files() -> None:
    scripts = sorted(LOCAL_SCRIPTS.glob("*.sh"))
    assert {script.name for script in scripts} == {
        "billing-worker.sh",
        "bootstrap-owner.sh",
        "cloud-backup-copy.sh",
        "common.sh",
        "database.sh",
        "make-certificate.sh",
        "make-secrets.sh",
        "migrate.sh",
        "outside-access-setup.sh",
        "prune-sign-in-tries.sh",
        "seed-design-data.sh",
        "setup-property.sh",
        "start-api.sh",
        "start-test-app.sh",
        "telegram-jobs.sh",
        "telegram-setup.sh",
        "website-publish.sh",
    }
    for script in scripts:
        assert subprocess.run(["sh", "-n", str(script)], check=False).returncode == 0
        text = script.read_text(encoding="utf-8")
        # No secret value in a command line: database addresses are read into the process
        # (`read -r`) or opened as descriptors, never expanded from `cat` into an argument.
        assert "$(cat" not in text
        assert "`cat" not in text
        assert "set -x" not in text
    start_api = (LOCAL_SCRIPTS / "start-api.sh").read_text(encoding="utf-8")
    assert 'IFS= read -r APP_DATABASE_URL < "$PRM_SECRETS/runtime_database_url"' in start_api
    # T55: the Mac test app runs as development, the one environment with the long session.
    environments = [line for line in start_api.splitlines() if line.startswith("APP_ENVIRONMENT=")]
    assert environments == ["APP_ENVIRONMENT=development"], (
        "scripts/local/start-api.sh does not start the API as development: "
        "a session on the Mac ends after 30 minutes"
    )
    assert "APP_TOTP_KEY_FILE=/dev/fd/4" in start_api
    assert "--host 127.0.0.1 --port 8000" in start_api
    bootstrap = (LOCAL_SCRIPTS / "bootstrap-owner.sh").read_text(encoding="utf-8")
    assert '3< "$PRM_SECRETS/bootstrap_database_url"' in bootstrap
    assert '5< "$PRM_BLOCKLIST"' in bootstrap


def test_the_secrets_script_makes_private_files_and_prints_no_secret(
    copied_repository: Path,
) -> None:
    script = copied_repository / "scripts" / "local" / "make-secrets.sh"
    first = subprocess.run(
        ["sh", str(script)],
        capture_output=True,
        text=True,
        check=False,
        env={**os.environ, "POSTGRES_PORT": "5433"},
    )
    assert first.returncode == 0, first.stderr
    secrets = copied_repository / ".local" / "secrets"
    assert stat.S_IMODE(secrets.stat().st_mode) == 0o700
    names = "admin migration runtime financial backup restore human_admin bootstrap".split()
    passwords = {}
    for name in names:
        file = secrets / f"postgres_{name}_password"
        # The database container reads it as its own postgres user; the 0700 folder keeps it
        # private on the Mac.
        assert stat.S_IMODE(file.stat().st_mode) == 0o444
        passwords[name] = file.read_text(encoding="utf-8").strip()
        assert len(passwords[name]) == 48
    assert len(set(passwords.values())) == 8
    roles = {"migration": "prm_migrator", "runtime": "prm_runtime"}
    roles |= {"financial": "prm_financial", "bootstrap": "prm_bootstrap"}
    for name, role in roles.items():
        address = secrets / f"{name}_database_url"
        assert stat.S_IMODE(address.stat().st_mode) == 0o600
        expected = f"postgresql://{role}:{passwords[name]}@127.0.0.1:5433/prm\n"
        assert address.read_text(encoding="utf-8") == expected
    for password in passwords.values():
        assert password not in first.stdout + first.stderr

    # A second run keeps every file as it is.
    before = {file.name: file.read_bytes() for file in secrets.iterdir()}
    second = subprocess.run(["sh", str(script)], capture_output=True, text=True, check=False)
    assert second.returncode == 0, second.stderr
    assert {file.name: file.read_bytes() for file in secrets.iterdir()} == before
    assert "made: 0 of 8" in second.stdout


@pytest.mark.skipif(shutil.which("openssl") is None, reason="openssl is not installed")
def test_the_certificate_covers_the_local_name_and_localhost_and_chains_to_the_local_authority(
    copied_repository: Path,
) -> None:
    script = copied_repository / "scripts" / "local" / "make-certificate.sh"
    result = subprocess.run(
        ["sh", str(script)],
        capture_output=True,
        text=True,
        check=False,
        env={**os.environ, "PRM_LOCAL_HOSTNAME": "office-mac"},
    )
    assert result.returncode == 0, result.stderr
    folder = copied_repository / ".local" / "https"
    for name in ("local-ca-key.pem", "server-key.pem"):
        assert stat.S_IMODE((folder / name).stat().st_mode) == 0o600
        assert (folder / name).read_text(encoding="ascii") not in result.stdout
    text = subprocess.run(
        ["openssl", "x509", "-in", str(folder / "server.pem"), "-noout", "-text"],
        capture_output=True,
        text=True,
        check=True,
    ).stdout
    assert "DNS:office-mac.local, DNS:localhost, IP Address:127.0.0.1" in text
    assert "TLS Web Server Authentication" in text
    assert "CA:FALSE" in text
    verified = subprocess.run(
        ["openssl", "verify", "-CAfile", str(folder / "local-ca.pem"), str(folder / "server.pem")],
        capture_output=True,
        text=True,
        check=False,
    )
    assert verified.returncode == 0, verified.stderr

    refused = subprocess.run(
        ["sh", str(script)],
        capture_output=True,
        text=True,
        check=False,
        env={**os.environ, "PRM_LOCAL_HOSTNAME": "office mac;rm"},
    )
    assert refused.returncode == 1
    assert "not usable" in refused.stderr


def test_the_local_address_is_lower_case_as_browsers_send_it(copied_repository: Path) -> None:
    common = copied_repository / "scripts" / "local" / "common.sh"
    result = subprocess.run(
        ["sh", "-c", '. "$0"; prm_origin', str(common)],
        capture_output=True,
        text=True,
        check=True,
        env={**os.environ, "PRM_LOCAL_HOSTNAME": "Soks-Mac-mini"},
    )
    assert result.stdout == "https://soks-mac-mini.local:5173\n"

    # A name the API could never match is refused before the API starts (review round 2).
    refused = subprocess.run(
        ["sh", "-c", '. "$0"; prm_origin', str(common)],
        capture_output=True,
        text=True,
        check=False,
        env={**os.environ, "PRM_LOCAL_HOSTNAME": "Soks Mac"},
    )
    assert refused.returncode != 0
    assert refused.stdout == ""
    assert "not usable" in refused.stderr


def test_the_inner_parts_refuse_to_start_without_the_key_descriptor(
    copied_repository: Path,
) -> None:
    script = copied_repository / "scripts" / "local" / "start-api.sh"
    environment = {k: v for k, v in os.environ.items() if k != "PRM_PROTECTED_KEY_FD"}
    # Without the helper's variable, and with the variable but no descriptor 4 open (review
    # round 2): both refused before any address file is read.
    for extra in ({}, {"PRM_PROTECTED_KEY_FD": "4"}):
        result = subprocess.run(
            ["sh", str(script), "--inner", "/bin/false", "https://office-mac.local:5173"],
            capture_output=True,
            text=True,
            check=False,
            env={**environment, **extra},
        )
        assert result.returncode == 1
        assert "Start it with: sh scripts/local/start-api.sh" in result.stderr
        # The Owner set-up's inner part checks the same (review round 3).
        bootstrap = copied_repository / "scripts" / "local" / "bootstrap-owner.sh"
        result = subprocess.run(
            ["sh", str(bootstrap), "--inner", "/bin/false", "--username", "owner"],
            capture_output=True,
            text=True,
            check=False,
            env={**environment, **extra},
        )
        assert result.returncode == 1
        assert "Start it with: sh scripts/local/bootstrap-owner.sh" in result.stderr


def test_the_owner_set_up_says_whether_the_owner_was_made(copied_repository: Path) -> None:
    """The set-up prints no result itself, so the script says it (login L8 review): made, or
    stopped with nothing saved and what to do next."""
    script = copied_repository / "scripts" / "local" / "bootstrap-owner.sh"
    secrets = copied_repository / ".local" / "secrets"
    secrets.mkdir(parents=True)
    (secrets / "bootstrap_database_url").write_text("unused\n", encoding="ascii")
    (copied_repository / "backend").mkdir()
    environment = {**os.environ, "PRM_PROTECTED_KEY_FD": "4"}
    for uv_stand_in, expected, code in (
        ("/bin/true", "The first Owner account is made", 0),
        ("/bin/false", "The set-up stopped and saved nothing", 1),
    ):
        # Descriptor 4 stands for the key: any open file passes the script's own check.
        result = subprocess.run(
            [
                "sh",
                "-c",
                'exec sh "$0" --inner "$1" --username owner 4< "$0"',
                str(script),
                uv_stand_in,
            ],
            capture_output=True,
            text=True,
            check=False,
            env=environment,
        )
        assert result.returncode == code
        assert expected in result.stdout + result.stderr


def test_the_owner_set_up_refuses_the_options_it_sets_itself(copied_repository: Path) -> None:
    script = copied_repository / "scripts" / "local" / "bootstrap-owner.sh"
    for option in ("--totp-key-fd=9", "--database-url-fd", "--ceremony-timeout-seconds=60"):
        controller, terminal = os.openpty()
        try:
            result = subprocess.run(
                ["sh", str(script), "--username", "owner", option],
                stdin=terminal,
                stdout=terminal,
                stderr=subprocess.PIPE,
                text=True,
                check=False,
            )
        finally:
            os.close(controller)
            os.close(terminal)
        assert result.returncode == 1
        assert "is set by this script" in result.stderr
    # The set-up itself takes no shortened option, which could slip past that check.
    with pytest.raises(SystemExit):
        _parser().parse_args(["--username", "o", "--totp-key-f", "9"])


def test_the_helper_is_python_3_9_syntax_for_macos() -> None:
    ast.parse(HELPER.read_text(encoding="utf-8"), feature_version=(3, 9))
    assert HELPER.read_text(encoding="utf-8").startswith("#!/usr/bin/python3 -I\n")


def test_the_telegram_setup_asks_tokens_hidden_and_keeps_them_off_command_lines(
    copied_repository: Path,
) -> None:
    """Owner ask 07/11/2026: the bots on the Mac test run. Tokens are typed into Terminal with
    echo off and reach Telegram and Cloudflare only through standard input."""
    setup = (LOCAL_SCRIPTS / "telegram-setup.sh").read_text(encoding="utf-8")
    assert "stty -echo" in setup and "stty echo" in setup
    assert "--config -" in setup
    assert 'wrangler secret put "$1" --config "$CFG" < "$2"' in setup
    assert 'put_secret LINK_CHECK_KEY "$TG/link-check.key"' in setup
    assert "WRANGLER_VERSION=4.151.3" in setup
    jobs = (LOCAL_SCRIPTS / "telegram-jobs.sh").read_text(encoding="utf-8")
    assert 'IFS= read -r APP_DATABASE_URL < "$PRM_SECRETS/runtime_database_url"' in jobs
    start = (LOCAL_SCRIPTS / "start-test-app.sh").read_text(encoding="utf-8")
    assert 'if [ -s "$PRM_LOCAL/telegram/operations.json" ]; then' in start
    result = subprocess.run(
        ["sh", str(copied_repository / "scripts" / "local" / "telegram-setup.sh")],
        stdin=subprocess.DEVNULL,
        capture_output=True,
        text=True,
        check=False,
    )
    assert result.returncode == 1
    assert "Run it in Terminal" in result.stderr


def test_the_mac_copy_of_the_cloud_backups_keeps_the_key_off_command_lines(
    copied_repository: Path,
) -> None:
    """DL-286: the Mac mini keeps its own copy of the cloud backups with a read-only Spaces key,
    typed with the echo off and saved by the shell's own printf into private files."""
    script = (LOCAL_SCRIPTS / "cloud-backup-copy.sh").read_text(encoding="utf-8")
    assert script.count("stty -echo") == 1
    assert 'printf \'%s\\n\' "$secret" > "$KEYS/secret_access_key"' in script
    assert 'chmod 600 "$KEYS/bucket" "$KEYS/access_key_id" "$KEYS/secret_access_key"' in script
    assert 'property-rental-cloud-backup-pull --key-folder "$KEYS" --into "$COPIES"' in script
    assert "<key>Hour</key><integer>23</integer>" in script
    assert "Permission Read" in script or "permission Read" in script
    launcher = (REPOSITORY_ROOT / "Copy cloud backups.command").read_text(encoding="utf-8")
    assert "sh scripts/local/cloud-backup-copy.sh setup" in launcher
    copied = copied_repository / "scripts" / "local" / "cloud-backup-copy.sh"
    for mode, message in (
        ("setup", "Run it in Terminal"),
        ("run", "Run Copy cloud backups.command first."),
    ):
        result = subprocess.run(
            ["sh", str(copied), mode],
            stdin=subprocess.DEVNULL,
            capture_output=True,
            text=True,
            check=False,
        )
        assert result.returncode == 1 and message in result.stderr


def test_the_outside_address_opens_only_behind_cloudflare_access(copied_repository: Path) -> None:
    """DL-391: the Mac test app opened from anywhere. The tunnel starts only while Cloudflare
    Access guards the address, it checks the screen server's certificate, the address file is
    used only when it holds a plain address, and the set-up refuses to run without Terminal."""
    setup = (LOCAL_SCRIPTS / "outside-access-setup.sh").read_text(encoding="utf-8")
    assert "service: https://127.0.0.1:5173" in setup
    assert "originServerName: $name.local" in setup
    assert "caPool: '$PRM_HTTPS/local-ca.pem'" in setup
    assert "  - service: http_status:404" in setup
    assert "noTLSVerify" not in setup
    start = (LOCAL_SCRIPTS / "start-test-app.sh").read_text(encoding="utf-8")
    assert start.index('elif prm_outside_guarded "$outside_host"; then') < start.index(
        "cloudflared tunnel --no-autoupdate"
    )
    assert '[ -z "$tunnel" ] || kill "$tunnel"' in start
    start_api = (LOCAL_SCRIPTS / "start-api.sh").read_text(encoding="utf-8")
    assert 'APP_OUTSIDE_BROWSER_ORIGIN="https://$outside_host"' in start_api
    launcher = REPOSITORY_ROOT / "Set up outside access.command"
    assert "sh scripts/local/outside-access-setup.sh" in launcher.read_text(encoding="utf-8")

    common = copied_repository / "scripts" / "local" / "common.sh"
    outside = copied_repository / ".local" / "outside"
    outside.mkdir(parents=True)

    def outside_host() -> str:
        return subprocess.run(
            ["sh", "-c", '. "$0"; prm_outside_host', str(common)],
            capture_output=True,
            text=True,
            check=True,
        ).stdout

    assert outside_host() == ""
    for written, used in (
        ("test.chetana-residence.com\n", "test.chetana-residence.com\n"),
        ("Test.Chetana-Residence.com\n", ""),
        ("test.example.com; touch x\n", ""),
        ("localhost\n", ""),
        ("-test.example.com\n", ""),
    ):
        (outside / "address").write_text(written, encoding="utf-8")
        assert outside_host() == used

    # A stand-in curl gives the address Cloudflare would send a visitor to.
    bin_folder = copied_repository / "bin"
    bin_folder.mkdir()
    curl = bin_folder / "curl"
    for sent_to, guarded in (
        ("https://chetana.cloudflareaccess.com/cdn-cgi/access/login/test.example.com?kid=1", True),
        ("", False),
        ("https://test.example.com/", False),
        ("https://evil.example/a.cloudflareaccess.com/", False),
        ("https://evil.example?a.cloudflareaccess.com/", False),
    ):
        curl.write_text(f"#!/bin/sh\nprintf '%s' '{sent_to}'\n", encoding="utf-8")
        curl.chmod(0o755)
        result = subprocess.run(
            ["sh", "-c", '. "$0"; prm_outside_guarded test.example.com', str(common)],
            check=False,
            env={**os.environ, "PATH": f"{bin_folder}:{os.environ['PATH']}"},
        )
        assert (result.returncode == 0) is guarded

    script = copied_repository / "scripts" / "local" / "outside-access-setup.sh"
    refused = subprocess.run(
        ["sh", str(script)],
        stdin=subprocess.DEVNULL,
        capture_output=True,
        text=True,
        check=False,
    )
    assert refused.returncode == 1 and "Run it in Terminal" in refused.stderr
    (outside / "config.yml").write_text("tunnel: x\n", encoding="utf-8")
    off = subprocess.run(
        ["sh", str(script), "off"],
        stdin=subprocess.DEVNULL,
        capture_output=True,
        text=True,
        check=False,
    )
    assert off.returncode == 0
    assert sorted(path.name for path in outside.iterdir()) == ["address.off", "config.yml.off"]
    assert outside_host() == ""


def run_website_publish(
    repository: Path, *arguments: str, answer: str, terminal: bool = True
) -> tuple[subprocess.CompletedProcess[str], list[str]]:
    """Runs the website script with stand-ins for npx, node and curl. `answer` picks what curl
    says: "guarded" (the Access sign-in page), "www-open" (www shows the site) or "none"."""
    bin_folder = repository / "bin"
    bin_folder.mkdir(exist_ok=True)
    npx_log = repository / "npx.log"
    npx_log.write_text("", encoding="utf-8")
    stand_ins = {
        "npx": (
            '#!/bin/sh\nprintf \'%s\\n\' "$*" >> "$NPX_LOG"\n'
            'case "$*" in *whoami*) echo "You are logged in" ;; esac\n'
        ),
        "node": "#!/bin/sh\necho 22\n",
        "curl": (
            "#!/bin/sh\n"
            "for url do :; done\n"
            "host=${url#https://}\nhost=${host%/}\n"
            'case "$CURL_ANSWER" in\n'
            "  none) printf '000 '; exit 7 ;;\n"
            "  www-open) case \"$host\" in www.*) printf '200 '; exit 0 ;; esac ;;\n"
            "esac\n"
            "printf '302 https://chetana.cloudflareaccess.com/cdn-cgi/access/login/%s?kid=1' "
            '"$host"\n'
        ),
    }
    for name, text in stand_ins.items():
        (bin_folder / name).write_text(text, encoding="utf-8")
        (bin_folder / name).chmod(0o755)
    environment = {
        **os.environ,
        "PATH": f"{bin_folder}:{os.environ['PATH']}",
        "NPX_LOG": str(npx_log),
        "CURL_ANSWER": answer,
        "PRM_WEBSITE_CHECK_WAIT": "0",
        "PRM_WEBSITE_CHECK_TRIES": "2",
    }
    script = repository / "scripts" / "local" / "website-publish.sh"
    if terminal:
        leader, follower = os.openpty()
        try:
            result = subprocess.run(
                ["sh", str(script), *arguments],
                stdin=follower,
                capture_output=True,
                text=True,
                check=False,
                env=environment,
            )
        finally:
            os.close(leader)
            os.close(follower)
    else:
        result = subprocess.run(
            ["sh", str(script), *arguments],
            stdin=subprocess.DEVNULL,
            capture_output=True,
            text=True,
            check=False,
            env=environment,
        )
    return result, npx_log.read_text(encoding="utf-8").splitlines()


def test_the_website_goes_online_only_behind_cloudflare_access(copied_repository: Path) -> None:
    """DL-393: the CHETANA Residence website goes online as a preview. It is served only at the
    two addresses that Cloudflare Access guards (no workers.dev or preview address), and the
    script takes it down again when either address shows it without the Access sign-in, or
    does not answer."""
    config = tomllib.loads((REPOSITORY_ROOT / "website" / "wrangler.toml").read_text("utf-8"))
    assert config["name"] == "chetana-website"
    assert config["workers_dev"] is False
    assert config["preview_urls"] is False
    assert config["routes"] == [
        {"pattern": "chetana-residence.com", "custom_domain": True},
        {"pattern": "www.chetana-residence.com", "custom_domain": True},
    ]
    assert config["assets"] == {"directory": "./site"}
    assert "main" not in config
    page = (REPOSITORY_ROOT / "website" / "site" / "index.html").read_text(encoding="utf-8")
    assert page.startswith("<!DOCTYPE html>\n")
    assert '<meta name="viewport" content="width=device-width' in page
    assert sorted(path.name for path in (REPOSITORY_ROOT / "website" / "site").iterdir()) == [
        "index.html"
    ]
    launcher = REPOSITORY_ROOT / "Put website online.command"
    assert "sh scripts/local/website-publish.sh" in launcher.read_text(encoding="utf-8")
    assert os.access(launcher, os.X_OK)

    (copied_repository / "website" / "site").mkdir(parents=True)
    shutil.copy(REPOSITORY_ROOT / "website" / "wrangler.toml", copied_repository / "website")
    (copied_repository / "website" / "site" / "index.html").write_text(
        "<!DOCTYPE html>\n", encoding="utf-8"
    )
    config_path = copied_repository / "website" / "wrangler.toml"
    deploy = f"--yes wrangler@4.151.3 deploy --config {config_path}"
    delete = f"--yes wrangler@4.151.3 delete --config {config_path} --force"

    refused, calls = run_website_publish(copied_repository, answer="guarded", terminal=False)
    assert refused.returncode == 1 and "Run it in Terminal" in refused.stderr
    assert calls == []

    guarded, calls = run_website_publish(copied_repository, answer="guarded")
    assert guarded.returncode == 0, guarded.stderr
    assert "Done. The website preview is online at https://chetana-residence.com" in (
        guarded.stdout
    )
    assert deploy in calls and delete not in calls

    www_open, calls = run_website_publish(copied_repository, answer="www-open")
    assert www_open.returncode == 1
    assert "https://www.chetana-residence.com opens without the Access sign-in" in www_open.stdout
    assert "The website is offline." in www_open.stdout
    assert calls.index(deploy) < calls.index(delete)

    silent, calls = run_website_publish(copied_repository, answer="none")
    assert silent.returncode == 1
    assert "Taking the website down to be safe" in silent.stdout
    assert calls.index(deploy) < calls.index(delete)

    off, calls = run_website_publish(copied_repository, "off", answer="guarded", terminal=False)
    assert off.returncode == 0 and "The website is offline." in off.stdout
    assert calls == [delete]


def test_the_owner_set_up_refuses_to_run_without_a_terminal(copied_repository: Path) -> None:
    script = copied_repository / "scripts" / "local" / "bootstrap-owner.sh"
    result = subprocess.run(
        ["sh", str(script), "--username", "owner"],
        stdin=subprocess.DEVNULL,
        capture_output=True,
        text=True,
        check=False,
    )
    assert result.returncode == 1
    assert "Run it in Terminal" in result.stderr


def run_helper(
    key: Path,
    *command: str,
    uid: int = NOBODY,
    gid: int = NOBODY,
    fd: int = 4,
    pass_fds: tuple[int, ...] = (),
) -> subprocess.CompletedProcess[str]:
    environment = {
        "PATH": "/usr/bin:/bin",
        "SUDO_UID": str(uid),
        "SUDO_GID": str(gid),
        "USERNAME": "root",
        "MAIL": "/var/mail/root",
    }
    return subprocess.run(
        [sys.executable, "-I", str(HELPER), "--key", str(key), "--fd", str(fd), "--", *command],
        capture_output=True,
        text=True,
        check=False,
        env=environment,
        pass_fds=pass_fds,
    )


@pytest.fixture
def protected_key(tmp_path: Path) -> Path:
    folder = tmp_path / "keys"
    folder.mkdir(mode=0o755)
    key = folder / "totp_protection_key"
    key.write_text("ab" * 32 + "\n", encoding="ascii")
    os.chmod(key, 0o600)
    os.chmod(tmp_path, 0o755)
    return key


@running_as_root
def test_the_helper_runs_the_command_as_the_sudo_user_with_only_the_key_descriptor(
    protected_key: Path,
) -> None:
    probe = (
        "import os,sys;"
        "print(os.getuid(),os.geteuid(),os.getgid());"
        "print(os.environ['PRM_PROTECTED_KEY_FD'],os.environ['USER'],os.environ['HOME']);"
        "print(len(os.read(4,128)));"
        "print(sorted(int(n) for n in os.listdir('/proc/self/fd')));"
        "print(sorted(k for k in os.environ if k.startswith('SUDO_') or k in ('USERNAME','MAIL')));"
        "print(sorted(os.getgroups()), os.environ['SHELL'])"
    )
    # Another descriptor is passed on to the helper too (as sudo might leave one): it closes it.
    with open(protected_key.parent.parent / "other", "w", encoding="ascii") as other:
        assert other.fileno() > 4
        result = run_helper(
            protected_key, sys.executable, "-I", "-c", probe, pass_fds=(other.fileno(),)
        )
    assert result.returncode == 0, result.stderr
    lines = result.stdout.splitlines()
    assert lines[0] == f"{NOBODY} {NOBODY} {NOBODY}"
    assert lines[1].split()[:2] == ["4", "nobody"]
    assert lines[2] == "65"
    # 0, 1 and 2, the key on 4, and 3, the descriptor `listdir` itself opened: nothing else.
    assert lines[3] == "[0, 1, 2, 3, 4]"
    assert lines[4] == "[]"
    nobody = pwd.getpwuid(NOBODY)
    groups = sorted(set(os.getgrouplist(nobody.pw_name, NOBODY)))
    assert lines[5] == f"{groups} {nobody.pw_shell}"
    assert "ab" * 32 not in result.stdout + result.stderr


@running_as_root
def test_the_helper_refuses_an_unprotected_key_root_itself_a_missing_sudo_user_and_other_files(
    protected_key: Path,
) -> None:
    os.chmod(protected_key, 0o640)
    refused = run_helper(protected_key, "/bin/true")
    assert refused.returncode == 1
    assert "only root can read" in refused.stderr
    os.chmod(protected_key, 0o600)
    os.chown(protected_key, NOBODY, NOBODY)
    refused = run_helper(protected_key, "/bin/true")
    assert refused.returncode == 1
    assert "only root can read" in refused.stderr
    os.chown(protected_key, 0, 0)

    refused = run_helper(protected_key, "/bin/true", uid=0)
    assert refused.returncode == 1
    assert "not from root" in refused.stderr

    missing = subprocess.run(
        [sys.executable, "-I", str(HELPER), "--key", str(protected_key), "--fd", "4", "--", "true"],
        capture_output=True,
        text=True,
        check=False,
        env={"PATH": "/usr/bin:/bin"},
    )
    assert missing.returncode == 1
    assert "with sudo from your own account" in missing.stderr

    for fd in ("2", "10"):
        refused = run_helper(protected_key, "/bin/true", fd=int(fd))
        assert refused.returncode == 1
        assert "--fd must be between 3 and 9" in refused.stderr

    # Only a file called totp_protection_key: the helper cannot pass on another root-only file.
    other = protected_key.with_name("other_root_only_file")
    other.write_text("not a key\n", encoding="ascii")
    os.chmod(other, 0o600)
    refused = run_helper(other, "/bin/cat", "/dev/fd/4")
    assert refused.returncode == 1
    assert "must name a file called totp_protection_key" in refused.stderr
    assert "not a key" not in refused.stdout

    # Nor under that name: a hard link, a symbolic link, a folder, or a folder others can change.
    elsewhere = protected_key.parent.parent / "elsewhere"
    elsewhere.mkdir(mode=0o755)
    linked = elsewhere / "totp_protection_key"
    os.link(other, linked)
    refused = run_helper(linked, "/bin/cat", "/dev/fd/4")
    assert refused.returncode == 1
    assert "only root can read" in refused.stderr
    assert "not a key" not in refused.stdout
    linked.unlink()
    linked.symlink_to(other)
    refused = run_helper(linked, "/bin/cat", "/dev/fd/4")
    assert refused.returncode == 1
    assert "cannot be opened" in refused.stderr
    linked.unlink()
    linked.mkdir()
    refused = run_helper(linked, "/bin/true")
    assert refused.returncode == 1
    assert "only root can read" in refused.stderr
    os.chmod(protected_key.parent, 0o777)
    refused = run_helper(protected_key, "/bin/true")
    os.chmod(protected_key.parent, 0o755)
    assert refused.returncode == 1
    assert "folder only root can change" in refused.stderr

    refused = run_helper(protected_key, "/bin/true", gid=NOBODY - 1)
    assert refused.returncode == 1
    assert "group does not match" in refused.stderr


def test_the_helper_refuses_to_run_without_root() -> None:
    command = [sys.executable, "-I", str(HELPER), "--fd", "4", "--", "/bin/true"]
    if os.geteuid() == 0:
        if shutil.which("setpriv") is None:
            pytest.skip("setpriv is not installed")
        command = ["setpriv", f"--reuid={NOBODY}", f"--regid={NOBODY}", "--clear-groups"]
        command += [sys.executable, "-I", str(HELPER), "--fd", "4", "--", "/bin/true"]
    result = subprocess.run(command, capture_output=True, text=True, check=False)
    assert result.returncode == 1
    assert "run it with sudo" in result.stderr
