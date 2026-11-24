"""The cloud server files keep the database and the API off the internet (DL-275).

deploy/cloud runs the live app on one cloud server behind Cloudflare Tunnel. These checks read
the files only (no Docker): nothing but the database is published, and only on 127.0.0.1; the
screens and the API are reachable only on Docker's internal network; Caddy passes on the one
visitor address that Cloudflare gives; and the secret maker keeps its strict file modes.
"""

from __future__ import annotations

import ast
import re
from pathlib import Path
from typing import Any, Final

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
    # Only the tunnel and the API go out to the internet (Cloudflare; ABA PayWay).
    going_out = sorted(
        name for name, service in services.items() if "egress" in service.get("networks", [])
    )
    assert going_out == ["api", "cloudflared"]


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
        for line in (CLOUD / dockerfile).read_text(encoding="utf-8").splitlines():
            if line.startswith("FROM "):
                image = line.split()[1]
                assert ":" in image and not image.endswith(":latest"), (dockerfile, line)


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
