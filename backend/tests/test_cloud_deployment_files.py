"""The cloud server files keep the database and the API off the internet (DL-275), the timed
jobs' secrets away from the API (DL-285), and move the Telegram bots to the server with secrets
kept out of command lines (DL-286).

deploy/cloud runs the live app on one cloud server behind Cloudflare Tunnel. These checks read
the files only (no Docker): nothing but the database is published, and only on 127.0.0.1; the
screens and the API are reachable only on Docker's internal network; Caddy passes on the one
visitor address that Cloudflare gives; and the secret maker keeps its strict file modes.
"""

from __future__ import annotations

import ast
import hashlib
import importlib.util
import json
import re
from pathlib import Path
from types import ModuleType
from typing import Any, Final

import pytest
import yaml  # type: ignore[import-untyped]  # PyYAML comes with uvicorn[standard]

REPOSITORY_ROOT: Final = Path(__file__).resolve().parents[2]
CLOUD: Final = REPOSITORY_ROOT / "deploy" / "cloud"


def _compose() -> dict[str, Any]:
    loaded = yaml.safe_load((CLOUD / "compose.yaml").read_text(encoding="utf-8"))
    assert isinstance(loaded, dict)
    return loaded


def test_only_the_database_is_published_and_only_on_the_loopback_address() -> None:
    services = _compose()["services"]
    published = {name: service["ports"] for name, service in services.items() if "ports" in service}
    assert published == {"postgres": ["127.0.0.1:5432:5432"]}


def test_the_screens_and_the_api_sit_on_the_internal_network() -> None:
    compose = _compose()
    assert compose["networks"]["internal"] == {"internal": True}
    services = compose["services"]
    assert services["web"]["networks"] == ["internal"]
    assert "internal" in services["api"]["networks"]
    assert services["migrate"]["networks"] == ["internal"]
    # Only the tunnel, the API and the timed jobs go out to the internet (Cloudflare; ABA
    # PayWay; Spaces and Telegram, DL-285).
    going_out = sorted(
        name for name, service in services.items() if "egress" in service.get("networks", [])
    )
    assert going_out == ["api", "cloudflared", "jobs"]


def test_secrets_come_from_root_only_host_folders_never_from_the_repository() -> None:
    services = _compose()["services"]
    assert "/etc/prm/db-passwords:/run/prm-db-passwords:ro" in services["postgres"]["volumes"]
    assert "/etc/prm/key:/run/prm-key:ro" in services["api"]["volumes"]
    assert "/etc/prm/app-secrets:/run/prm-secrets:ro" in services["api"]["volumes"]
    assert services["cloudflared"]["env_file"] == "/etc/prm/cloudflared.env"
    for name, service in services.items():
        for line in (
            service.get("environment", {}).values()
            if isinstance(service.get("environment"), dict)
            else []
        ):
            assert "password" not in str(line).lower() or str(line).startswith("/run/"), name


def test_images_are_pinned_to_a_version() -> None:
    services = _compose()["services"]
    assert re.fullmatch(r"cloudflare/cloudflared:\d{4}\.\d+\.\d+", services["cloudflared"]["image"])
    for dockerfile in ("api.Dockerfile", "web.Dockerfile", "db.Dockerfile"):
        stages: set[str] = set()
        for line in (CLOUD / dockerfile).read_text(encoding="utf-8").splitlines():
            if line.startswith("FROM "):
                words = line.split()
                image = words[1]
                if image not in stages:
                    # An earlier stage of the same file (the jobs image, DL-285) needs no tag.
                    assert ":" in image and not image.endswith(":latest"), (dockerfile, line)
                if len(words) == 4 and words[2] == "AS":
                    stages.add(words[3])


def test_caddy_passes_on_only_the_visitor_address_that_cloudflare_gives() -> None:
    caddyfile = (CLOUD / "Caddyfile").read_text(encoding="utf-8")
    assert "trusted_proxies static private_ranges" in caddyfile
    assert re.search(r"client_ip_headers\s+Cf-Connecting-Ip\s*$", caddyfile, re.MULTILINE)
    assert caddyfile.count("reverse_proxy api:8000") == 2
    assert caddyfile.count("header_up X-Forwarded-For {client_ip}") == 2
    assert "auto_https off" in caddyfile and "admin off" in caddyfile
    assert re.search(r"^:8080 \{", caddyfile, re.MULTILINE)


def test_the_api_starts_with_the_one_app_address_and_production_settings() -> None:
    script = (CLOUD / "container" / "start-api.sh").read_text(encoding="utf-8")
    assert "APP_ENVIRONMENT=production" in script
    assert "APP_ALLOWED_BROWSER_ORIGIN=$(prm_origin)" in script
    assert "prm_with_key" in script
    # DL-276: every account needs the sign-in code on the cloud.
    assert "APP_EVERY_ACCOUNT_NEEDS_SIGN_IN_CODE=true" in script
    common = (CLOUD / "container" / "common.sh").read_text(encoding="utf-8")
    assert "printf 'https://%s\\n' \"$host\"" in common


def _assigned_constants(path: Path) -> dict[str, object]:
    tree = ast.parse(path.read_text(encoding="utf-8"))
    values: dict[str, object] = {}
    for node in tree.body:
        if isinstance(node, ast.Assign) and isinstance(node.value, ast.Constant):
            for target in node.targets:
                if isinstance(target, ast.Name):
                    values[target.id] = node.value.value
    return values


def test_the_secret_maker_never_replaces_a_file_and_keeps_strict_modes() -> None:
    path = CLOUD / "container" / "make-secrets.py"
    text = path.read_text(encoding="utf-8")
    constants = _assigned_constants(path)
    assert constants["POSTGRES_GID"] == 999
    # A file is only ever created new (O_EXCL), never written over: a new sign-in code key
    # would lock every account out.
    assert "os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW" in text
    assert "write_new(path, secrets.token_hex(24), 0o440)" in text
    assert "write_new(KEY_FILE, secrets.token_hex(32), 0o600)" in text
    assert "os.chmod(KEY_FILE, 0o600)" in text
    assert "(KEY_FOLDER, 0, 0o700)" in text
    assert "print(" in text and "token_hex" not in text.split("print(")[-1]


def test_the_timed_jobs_alone_hold_the_backup_key_and_the_storage_key() -> None:
    """DL-285: the jobs container reads /etc/prm/jobs-secrets (the backup login and key, the
    Spaces key, the alert bot); no other container sees that folder."""
    compose = _compose()
    services = compose["services"]
    jobs = services["jobs"]
    assert jobs["user"] == "10001:10001"
    assert jobs["build"]["target"] == "jobs"
    assert "/etc/prm/jobs-secrets:/run/secrets:ro" in jobs["volumes"]
    assert "/etc/prm/app-secrets:/run/prm-secrets:ro" in jobs["volumes"]
    assert "/etc/prm/key:/run/prm-key:ro" not in jobs["volumes"]
    assert jobs["command"][0] == "property-rental-server-jobs"
    assert "--config=/opt/prm/operations.json" in jobs["command"]
    for name, service in services.items():
        if name != "jobs":
            assert not any("jobs-secrets" in volume for volume in service.get("volumes", [])), name
    # The API, the migration step and the set-up tools are built from the plain API image.
    assert compose["x-app"]["build"]["target"] == "runtime"


def test_the_restore_test_has_its_own_database_server_on_the_internal_network() -> None:
    services = _compose()["services"]
    restore = services["restore-test-db"]
    assert restore["networks"] == ["internal"]
    assert "ports" not in restore
    assert "/etc/prm/restore-test-db-passwords:/run/prm-db-passwords:ro" in restore["volumes"]
    assert not any("/etc/prm/db-passwords" in volume for volume in restore["volumes"])
    assert "postgres_data" not in " ".join(restore["volumes"])
    assert restore["image"] == services["postgres"]["image"]


def test_the_jobs_image_has_the_postgresql_17_tools_on_a_named_debian() -> None:
    dockerfile = (CLOUD / "api.Dockerfile").read_text(encoding="utf-8")
    assert "FROM runtime AS jobs" in dockerfile
    assert "postgresql-client-17" in dockerfile
    assert "/usr/lib/postgresql/17/bin/pg_dump --version" in dockerfile
    assert dockerfile.count("FROM python:3.11-slim-trixie AS") == 2
    assert "COPY deploy/cloud/operations.json /opt/prm/operations.json" in dockerfile
    ignore = (CLOUD / "api.Dockerfile.dockerignore").read_text(encoding="utf-8")
    assert "!deploy/cloud/operations.json" in ignore.splitlines()


def test_the_secret_maker_makes_the_backup_key_once_for_the_jobs_only() -> None:
    path = CLOUD / "container" / "make-secrets.py"
    text = path.read_text(encoding="utf-8")
    constants = _assigned_constants(path)
    assert constants["APP_UID"] == 10001
    # Never replaced: the copies made with the backup key open only with it.
    assert "if not os.path.exists(BACKUP_KEY_FILE):" in text
    assert "base64.b64encode(secrets.token_bytes(32))" in text
    assert "os.chmod(BACKUP_KEY_FILE, 0o400)" in text
    assert "(JOBS, 0, 0o755)" in text and "(RESTORE_PASSWORDS, POSTGRES_GID, 0o750)" in text
    # The throwaway server has passwords of its own, never the live administrator's.
    assert "for folder in (PASSWORDS, RESTORE_PASSWORDS):" in text
    assert '"restore-test-db"' in text and '"prm_restore_test"' in text


def test_the_jobs_setup_keeps_every_secret_out_of_command_lines() -> None:
    script = (CLOUD / "jobs-setup.sh").read_text(encoding="utf-8")
    # Secrets are typed with the echo off, saved by the shell's own printf, readable by 10001 only.
    assert script.count("stty -echo") == 1
    assert 'printf \'%s\\n\' "$2" > "$J/.$1.new"' in script
    assert "chown 10001:10001" in script and "chmod 0400" in script
    # Telegram is called with the token in a curl configuration on standard input.
    assert "curl --silent --show-error --max-time 30 --config -" in script
    assert "bot%s/%s" in script
    for line in script.splitlines():
        stripped = line.strip()
        if stripped.startswith("curl"):
            assert "$bot_token" not in stripped and "$answer" not in stripped
    # The alerts go to the Owner's chat only.
    assert '{\\"owner\\": \\"$chat\\"}' in script
    assert '\\"manager\\"' not in script


def test_owner_setup_also_sets_up_the_property_and_its_billing_helper() -> None:
    owner = (CLOUD / "owner-setup.sh").read_text(encoding="utf-8")
    assert owner.index("run --rm owner-setup") < owner.index("run --rm property-setup")
    container = (CLOUD / "container" / "setup-property.sh").read_text(encoding="utf-8")
    assert "property_rental.property_setup_cli" in container
    assert "property_rental.billing_helper_cli" in container
    services = _compose()["services"]
    assert services["property-setup"]["profiles"] == ["tools"]
    assert services["property-setup"]["user"] == "10001:10001"
    setup = (CLOUD / "server-setup.sh").read_text(encoding="utf-8")
    assert "for folder in hr-files inspection-files backups media; do" in setup
    assert "install -d -o 10001 -g 10001 -m 2750 /var/lib/prm/status" in setup


# --- the Telegram bots on the server (DL-286) --------------------------------------------------


def _relay_keys() -> ModuleType:
    spec = importlib.util.spec_from_file_location(
        "relay_keys", CLOUD / "container" / "relay-keys.py"
    )
    assert spec is not None and spec.loader is not None
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


ACCOUNT: Final = "0123456789abcdef0123456789abcdef"
OTHER_ACCOUNT: Final = "fedcba9876543210fedcba9876543210"
CLOUDFLARE_TOKEN: Final = "cf-token-for-tests-only-0123456789"


class FakeCloudflare:
    def __init__(self, scripts: dict[str, list[str]], status: int = 200) -> None:
        self.scripts = scripts
        self.status = status
        self.calls: list[tuple[str, str, dict[str, Any] | None]] = []

    def __call__(
        self, method: str, url: str, headers: dict[str, str], body: bytes | None
    ) -> tuple[int, bytes]:
        assert headers["Authorization"] == f"Bearer {CLOUDFLARE_TOKEN}"
        assert CLOUDFLARE_TOKEN not in url
        path = url.removeprefix("https://api.cloudflare.com/client/v4")
        self.calls.append((method, path, None if body is None else json.loads(body)))
        if self.status != 200:
            return self.status, b'{"success": false}'
        result: Any = None
        if path == "/accounts?per_page=50":
            result = [{"id": account} for account in self.scripts]
        elif path.endswith("/workers/scripts"):
            result = [{"id": name} for name in self.scripts[path.split("/")[2]]]
        elif path.endswith("/workers/subdomain"):
            result = {"subdomain": "chetana-office"}
        elif path.endswith("/workers/scripts/chetana-relay/secrets") and method == "PUT":
            result = {"name": "ok"}
        return 200, json.dumps({"success": True, "result": result}).encode()


def test_the_relay_is_found_in_the_one_account_that_holds_it() -> None:
    relay_keys = _relay_keys()
    cloudflare = FakeCloudflare({OTHER_ACCOUNT: ["website"], ACCOUNT: ["chetana-relay"]})
    assert relay_keys.find_relay(CLOUDFLARE_TOKEN, cloudflare) == (
        ACCOUNT,
        "chetana-relay.chetana-office.workers.dev",
    )
    # Reading only: nothing is changed while the relay is looked for.
    assert {method for method, _path, _body in cloudflare.calls} == {"GET"}
    with pytest.raises(relay_keys.RelayKeysError, match=re.escape("Set up Telegram test.command")):
        relay_keys.find_relay(CLOUDFLARE_TOKEN, FakeCloudflare({ACCOUNT: ["website"]}))
    with pytest.raises(relay_keys.RelayKeysError, match="Workers Scripts, Edit"):
        relay_keys.find_relay(CLOUDFLARE_TOKEN, FakeCloudflare({ACCOUNT: []}, status=403))


def test_the_relay_gets_this_servers_three_keys_without_their_line_ends(tmp_path: Path) -> None:
    relay_keys = _relay_keys()
    files = {}
    for name, value in (
        ("OFFICE_PUBLIC_KEY", "-----BEGIN PUBLIC KEY-----\nAAAA\n-----END PUBLIC KEY-----\n"),
        ("OFFICE_PULL_KEY", "ab" * 32 + "\n"),
        ("LINK_CHECK_KEY", "cd" * 32 + "\n"),
    ):
        files[name] = tmp_path / name
        files[name].write_text(value, encoding="utf-8")
    cloudflare = FakeCloudflare({ACCOUNT: ["chetana-relay"]})
    relay_keys.put_keys(CLOUDFLARE_TOKEN, ACCOUNT, files, cloudflare)
    assert cloudflare.calls == [
        (
            "PUT",
            f"/accounts/{ACCOUNT}/workers/scripts/chetana-relay/secrets",
            {"name": name, "text": files[name].read_text().rstrip(), "type": "secret_text"},
        )
        for name in ("OFFICE_PUBLIC_KEY", "OFFICE_PULL_KEY", "LINK_CHECK_KEY")
    ]
    with pytest.raises(relay_keys.RelayKeysError):
        relay_keys.put_keys(CLOUDFLARE_TOKEN, "not-an-account", files, cloudflare)


def test_the_relay_gets_the_alert_bot_for_this_servers_office_key_only(tmp_path: Path) -> None:
    # DL-294: the relay tells the Owner when this server stops collecting. The alert bot is tied
    # to this server's office key, so after a move back to the Mac the relay sends no alert.
    relay_keys = _relay_keys()
    pem = "-----BEGIN PUBLIC KEY-----\nAAAA\n-----END PUBLIC KEY-----\n"
    public, token, chats = tmp_path / "office.pub.pem", tmp_path / "token", tmp_path / "chats"
    public.write_text(pem, encoding="utf-8")
    token.write_text("123456:" + "A" * 35 + "\n", encoding="utf-8")
    chats.write_text('{"owner": "880088"}\n', encoding="utf-8")
    secret = json.loads(relay_keys.alert_secret(public, token, chats, now=1_800_000_000.7))
    assert secret == {
        "token": "123456:" + "A" * 35,
        "chat_id": "880088",
        # relay/src/away.ts: the SHA-256 of the key as the relay keeps it, line ends left out.
        "office": hashlib.sha256(pem.strip().encode("utf-8")).hexdigest(),
        # No alert until this server has collected once after the move.
        "since": 1_800_000_000,
    }
    files = {"OFFICE_PUBLIC_KEY": public}
    for name in ("OFFICE_PULL_KEY", "LINK_CHECK_KEY"):
        files[name] = tmp_path / name
        files[name].write_text("ab" * 32, encoding="utf-8")
    cloudflare = FakeCloudflare({ACCOUNT: ["chetana-relay"]})
    relay_keys.put_keys(CLOUDFLARE_TOKEN, ACCOUNT, files, cloudflare, alert=json.dumps(secret))
    assert [body["name"] for _method, _path, body in cloudflare.calls if body] == [
        "OFFICE_PUBLIC_KEY",
        "OFFICE_PULL_KEY",
        "LINK_CHECK_KEY",
        "ALERT_BOT",
    ]
    for bad_token, bad_chats in (("not a token", '{"owner": "1"}'), (token.read_text(), "{}")):
        token.write_text(bad_token, encoding="utf-8")
        chats.write_text(bad_chats, encoding="utf-8")
        with pytest.raises(relay_keys.RelayKeysError, match=re.escape("jobs-setup.sh")):
            relay_keys.alert_secret(public, token, chats)
    script = (CLOUD / "telegram-setup.sh").read_text(encoding="utf-8")
    # Given only when jobs-setup.sh made the alert bot; the files are named, never read here.
    assert '[ -s "$J/prm_production_telegram_bot_token" ]' in script
    assert '--alert-token "$J/prm_production_telegram_bot_token"' in script
    assert '--alert-chats "$J/prm_production_telegram_chat_ids"' in script


def test_the_telegram_setup_keeps_every_secret_out_of_command_lines() -> None:
    script = (CLOUD / "telegram-setup.sh").read_text(encoding="utf-8")
    # Typed with the echo off, saved by the shell's own printf, readable by user 10001 only.
    assert script.count("stty -echo") == 1
    assert 'printf \'%s\\n\' "$2" > "$J/.$1.new"' in script
    assert "chown 10001:10001" in script and "chmod 0400" in script
    assert "curl --silent --show-error --max-time 30 --config -" in script
    # The Cloudflare token reaches the helper on standard input only, and is never saved.
    assert (
        script.count('printf \'%s\\n\' "$cf_token" | python3 -I "$here/container/relay-keys.py"')
        == 2
    )
    assert "save prm_production_cloudflare" not in script
    for line in script.splitlines():
        stripped = line.strip()
        if stripped.startswith(("curl", "python3", "openssl", "sh ")):
            for secret in ("$bot_token", "$answer", "$cf_token", "$api_key"):
                assert secret not in stripped, stripped
    # The relay takes this server's keys before the relay address is saved (which turns the
    # bots on here), and the jobs restart last.
    assert script.index('relay-keys.py" put') < script.index("save prm_production_relay_host")
    assert script.index("save prm_production_relay_host") < script.index("--force-recreate jobs")


def test_the_jobs_run_the_bots_with_the_files_they_need() -> None:
    jobs = _compose()["services"]["jobs"]
    assert "--jobs-secrets=/run/secrets" in jobs["command"]
    assert "/var/lib/prm/media:/var/lib/prm/media" in jobs["volumes"]
    assert "/var/lib/prm/hr-files:/var/lib/prm/hr-files" in jobs["volumes"]
    # The Joint Inspection signatures are only read.
    assert "/var/lib/prm/inspection-files:/var/lib/prm/inspection-files:ro" in jobs["volumes"]
    # The Mac's bot loop stops when the relay refuses its key, and then sends nothing.
    loop = (REPOSITORY_ROOT / "scripts" / "local" / "telegram-jobs.sh").read_text(encoding="utf-8")
    assert 'if [ "$pulled" -eq 3 ]; then' in loop
    assert loop.index("refused=0\n    # Nothing is sent") < loop.index(
        "property-rental-telegram-send"
    )
