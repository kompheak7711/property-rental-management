"""V1-059 production operations configuration checks (DL-071 answers 1 to 8 and 17).

`scripts/validate-deployment-config.py check-examples` refuses an operations configuration that
turns remote access on, adds an outbound host other than Telegram, changes the backup times,
retention or 90-day log rule, puts a secret value in the file, or commits a Telegram token.
"""

from __future__ import annotations

import copy
import importlib.util
import json
import subprocess
from pathlib import Path
from types import ModuleType
from typing import Any

import pytest

from property_rental.operations_config import OperationsConfigError, load_operations_config

REPOSITORY_ROOT = Path(__file__).resolve().parents[2]
CONFIG_ROOT = REPOSITORY_ROOT / "config" / "deployment"
VALIDATOR = REPOSITORY_ROOT / "scripts" / "validate-deployment-config.py"


def validator() -> ModuleType:
    spec = importlib.util.spec_from_file_location("validate_deployment_config", VALIDATOR)
    assert spec is not None and spec.loader is not None
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def operations() -> dict[str, Any]:
    value: dict[str, Any] = json.loads((CONFIG_ROOT / "production-operations.json").read_text())
    return value


def production() -> dict[str, Any]:
    value: dict[str, Any] = json.loads((CONFIG_ROOT / "production.json").read_text())
    return value


def test_the_committed_configuration_passes_and_loads() -> None:
    result = subprocess.run(
        ["python3", str(VALIDATOR), "check-examples"],
        cwd=REPOSITORY_ROOT,
        capture_output=True,
        text=True,
        check=False,
    )
    assert result.returncode == 0, result.stderr
    config = load_operations_config(CONFIG_ROOT / "production-operations.json")
    assert config.telegram.recipients == ("owner", "manager")
    assert config.log_retention.days == 90
    assert config.restore_test_interval.days == 92
    assert config.telegram_bots is not None and config.telegram_bots.enabled is False


def test_the_relay_is_allowed_out_when_the_bots_are_on() -> None:
    module = validator()
    document = copy.deepcopy(operations())
    document["telegram_bots"]["enabled"] = True
    document["egress_allowlist"] = ["api.telegram.org", "chetana-relay.example.workers.dev"]
    module.check_operations(document, production())


def test_the_claude_api_is_allowed_out_only_with_the_ai_manager_key() -> None:
    """DL-265: the AI Manager's Claude API host joins the allowed list only with its key file."""
    module = validator()
    document = copy.deepcopy(operations())
    bots = document["telegram_bots"]
    bots["enabled"] = True
    bots["bots"]["MANAGER"] = {"token_file": "/run/secrets/prm_production_manager_bot_token"}
    bots["ai_manager_api_key_file"] = "/run/secrets/prm_production_ai_manager_api_key"
    relay = "chetana-relay.example.workers.dev"
    document["egress_allowlist"] = ["api.telegram.org", relay]
    with pytest.raises(module.ValidationError, match="Claude API"):
        module.check_operations(document, production())
    document["egress_allowlist"] = ["api.telegram.org", relay, "api.anthropic.com"]
    module.check_operations(document, production())
    del bots["bots"]["MANAGER"]
    with pytest.raises(module.ValidationError, match="MANAGER"):
        module.check_operations(document, production())


def _set(document: dict[str, Any], path: str, value: object) -> None:
    *parents, last = path.split(".")
    target = document
    for part in parents:
        target = target[part]
    target[last] = value


@pytest.mark.parametrize(
    ("path", "value", "message"),
    [
        ("remote_access.enabled", True, "remote access must be off"),
        ("egress_allowlist", ["api.telegram.org", "example.com"], "allowed list"),
        ("egress_allowlist", [], "allowed list"),
        ("backup.interval_minutes", 120, "every 60 minutes"),
        ("backup.retention.hourly_days", 1, "retention"),
        ("backup.never_delete_last_good_copy", False, "last good backup"),
        ("backup.offhost.cloud_storage", True, "no cloud storage"),
        ("backup.restore_test_interval_days", 120, "92 days"),
        ("backup.restore_test_interval_days", 30, "92 days"),
        (
            "backup.database_url_file",
            "/run/secrets/prm_production_runtime_database_url",
            "backup database identity",
        ),
        ("backup.encryption_key_file", "/etc/key", "/run/secrets/prm_production_"),
        ("alerts.telegram.api_host", "telegram.example", "Telegram host"),
        ("alerts.telegram.recipients", ["owner"], "Owner and the Manager"),
        ("alerts.telegram.optional", False, "optional"),
        (
            "alerts.telegram.bot_token_file",
            "/run/secrets/prm_production_application_secret",
            "separate",
        ),
        ("alerts.telegram.bot_token", "x", "direct secret value"),
        ("logs.operational_retention_days", 30, "90 days"),
        ("property_time_zone", "UTC", "Asia/Phnom_Penh"),
        # The Telegram bots (bots plan rule R1): the relay is allowed only when the bots are on.
        ("telegram_bots.enabled", True, "allowed list"),
        ("telegram_bots.enabled", "yes", "true or false"),
        ("telegram_bots.relay_host", "relay.example.com", "workers.dev"),
        ("telegram_bots.relay_pull_key_file", "/etc/pull", "/run/secrets/prm_production_"),
        (
            "telegram_bots.bots.TENANT.token_file",
            "/run/secrets/prm_production_telegram_bot_token",
            "its own file",
        ),
        (
            "telegram_bots.bots.STAFF.token_file",
            "/run/secrets/prm_production_customer_bot_token",
            "its own file",
        ),
        ("telegram_bots.bots", {"TENANT": {}}, "Customer, Tenant and Staff"),
        ("telegram_bots.media_directory", "/tmp/media", "/var/lib/prm"),
    ],
)
def test_a_configuration_that_breaks_dl_071_is_refused(
    path: str, value: object, message: str
) -> None:
    module = validator()
    document = copy.deepcopy(operations())
    _set(document, path, value)
    with pytest.raises(module.ValidationError, match=message):
        module.check_operations(document, production())


def test_a_committed_telegram_token_is_refused(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    module = validator()
    (tmp_path / "leak.json").write_text('{"x": "123456789:' + "C" * 35 + '"}', encoding="utf-8")
    monkeypatch.setattr(module, "CONFIG_ROOT", tmp_path)
    with pytest.raises(module.ValidationError, match="never be committed"):
        module.check_no_telegram_token_in_repository_config()


def test_resolved_production_warns_but_passes_without_telegram(tmp_path: Path) -> None:
    module = validator()
    warning = module.check_resolved_operations(tmp_path)
    assert warning is not None and "optional" in warning
    secrets = tmp_path / "run" / "secrets"
    secrets.mkdir(parents=True)
    (secrets / "prm_production_telegram_bot_token").write_text("123456789:" + "D" * 35)
    (secrets / "prm_production_telegram_chat_ids").write_text('{"owner":"1","manager":"2"}')
    assert module.check_resolved_operations(tmp_path) is None


# --- the cloud server's operations file (DL-275, DL-285) --------------------------------------

CLOUD_OPERATIONS = REPOSITORY_ROOT / "deploy" / "cloud" / "operations.json"


def cloud_operations() -> dict[str, Any]:
    value: dict[str, Any] = json.loads(CLOUD_OPERATIONS.read_text())
    return value


def test_the_cloud_operations_file_passes_and_alerts_only_the_owner() -> None:
    validator().check_cloud_operations(cloud_operations(), production())
    config = load_operations_config(CLOUD_OPERATIONS)
    assert config.telegram.recipients == ("owner",)
    assert config.readiness_url == "http://api:8000/api/v1/health/ready"
    assert config.cloud_copy is not None
    assert (config.cloud_copy.region, config.cloud_copy.host) == (
        "sgp1",
        "sgp1.digitaloceanspaces.com",
    )
    assert str(config.cloud_copy.secret_access_key_file).startswith("/run/secrets/prm_production_")
    # Same backup rules as the office file (DL-071): hourly, the three classes, 92-day tests.
    office = operations()["backup"]
    cloud = cloud_operations()["backup"]
    for key in ("interval_minutes", "retention", "never_delete_last_good_copy"):
        assert cloud[key] == office[key]
    assert config.restore_test_interval.days == 92
    assert config.disk_paths == (Path("/var/lib/prm/backups"),)


@pytest.mark.parametrize(
    ("path", "value", "message"),
    [
        ("alerts.telegram.recipients", ["owner", "manager"], "Owner only"),
        ("remote_access", {"enabled": False}, "Cloudflare Tunnel"),
        ("backup.offhost.cloud_storage", False, "cloud storage"),
        ("egress_allowlist", ["api.telegram.org"], "last outbound allowed host"),
        ("egress_allowlist", ["api.telegram.org", "example.com"], "last outbound allowed host"),
        ("backup.cloud_copy.region", "us-east-1", "Spaces region"),
        ("backup.cloud_copy.host", "s3.example.com", "region's Spaces host"),
        ("backup.cloud_copy.prefix", "../backups", "plain folder name"),
        ("backup.cloud_copy.bucket_file", "/etc/bucket", "/run/secrets/prm_production_"),
        (
            "backup.cloud_copy.secret_access_key_file",
            "/run/secrets/prm_production_telegram_bot_token",
            "its own file",
        ),
        ("alerts.readiness_url", "http://127.0.0.1:8000/api/v1/health/ready", "Docker network"),
        # Every office rule still holds (checked by check_operations).
        ("backup.interval_minutes", 120, "every 60 minutes"),
        ("logs.operational_retention_days", 30, "90 days"),
    ],
)
def test_a_cloud_file_that_leaves_the_agreed_differences_is_refused(
    path: str, value: object, message: str
) -> None:
    module = validator()
    document = copy.deepcopy(cloud_operations())
    _set(document, path, value)
    with pytest.raises(module.ValidationError, match=message):
        module.check_cloud_operations(document, production())


def test_the_cloud_copy_settings_are_checked_when_read(tmp_path: Path) -> None:
    document = cloud_operations()
    document["backup"]["cloud_copy"]["host"] = "nyc3.digitaloceanspaces.com"
    target = tmp_path / "operations.json"
    target.write_text(json.dumps(document))
    with pytest.raises(OperationsConfigError, match="region's Spaces host"):
        load_operations_config(target)
    # The office file has no cloud copy.
    assert load_operations_config(CONFIG_ROOT / "production-operations.json").cloud_copy is None
