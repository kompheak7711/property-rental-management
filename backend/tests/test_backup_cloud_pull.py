"""The Mac mini's own copy of the cloud backups (DL-286): it downloads the copies it does not have,
checks each one against its manifest, keeps them as long as the cloud does, and never shows the
key or an address."""

from __future__ import annotations

import hashlib
import json
import stat
from datetime import UTC, datetime, timedelta
from pathlib import Path

import pytest

from property_rental import backup_cloud_pull
from property_rental.backup_cloud_copy import CloudCopyError, copy_to_cloud
from property_rental.backup_cloud_pull import pull_cloud_copies
from test_backup_cloud_copy import SECRET, SUFFIX, FakeSpaces, store

NOW = datetime(2027, 3, 15, 14, 30, tzinfo=UTC)


def send_copy(spaces: FakeSpaces, tmp_path: Path, backup_id: str, kind: str) -> bytes:
    """The cloud server's own copy step, so the Mac reads exactly what the server sends."""
    sealed = tmp_path / f"{backup_id}{SUFFIX}"
    sealed.write_bytes(f"sealed {backup_id}".encode())
    manifest: dict[str, object] = {
        "backup_id": backup_id,
        "encrypted_size_bytes": sealed.stat().st_size,
        "encrypted_sha256": hashlib.sha256(sealed.read_bytes()).hexdigest(),
    }
    copy_to_cloud(
        store=store(),
        sealed=sealed,
        manifest=manifest,
        manifest_bytes=json.dumps(manifest).encode(),
        kind=kind,
        suffix=SUFFIX,
        send=spaces,
        now=lambda: NOW,
    )
    return sealed.read_bytes()


def test_the_mac_copies_what_it_does_not_have_and_checks_it(tmp_path: Path) -> None:
    spaces = FakeSpaces()
    sent = {
        "daily/prm-20270314T140000Z": send_copy(spaces, tmp_path, "prm-20270314T140000Z", "daily"),
        "daily/prm-20270315T140000Z": send_copy(spaces, tmp_path, "prm-20270315T140000Z", "daily"),
        "weekly/prm-20270314T150000Z": send_copy(
            spaces, tmp_path, "prm-20270314T150000Z", "weekly"
        ),
    }
    # A copy still being sent (its manifest is not there yet) is left for the next run.
    spaces.objects[f"prm-backups/daily/prm-20270315T150000Z{SUFFIX}"] = b"half"
    folder = tmp_path / "cloud-backups"
    result = pull_cloud_copies(store=store(), folder=folder, send=spaces, now=lambda: NOW)
    assert result.copied == sorted(sent)
    assert result.removed == [] and result.kept == 3
    for name, data in sent.items():
        copy = folder / f"{name}{SUFFIX}"
        assert copy.read_bytes() == data
        assert stat.S_IMODE(copy.stat().st_mode) == 0o600
        assert json.loads((folder / f"{name}.json").read_text())["backup_id"] == name.split("/")[1]
    assert stat.S_IMODE((folder / "daily").stat().st_mode) == 0o700
    assert not (folder / "daily" / f"prm-20270315T150000Z{SUFFIX}").exists()

    # The next run only lists: nothing is fetched again.
    spaces.requests.clear()
    again = pull_cloud_copies(store=store(), folder=folder, send=spaces, now=lambda: NOW)
    assert again.copied == [] and again.kept == 3
    assert all(key == "" for _method, key in spaces.requests)


def test_a_half_saved_copy_is_fetched_again_and_a_wrong_copy_is_not_kept(tmp_path: Path) -> None:
    spaces = FakeSpaces()
    data = send_copy(spaces, tmp_path, "prm-20270315T140000Z", "daily")
    folder = tmp_path / "cloud-backups"
    (folder / "daily").mkdir(parents=True)
    # The file arrived but the run stopped before the manifest was saved.
    (folder / "daily" / f"prm-20270315T140000Z{SUFFIX}").write_bytes(b"cut short")
    result = pull_cloud_copies(store=store(), folder=folder, send=spaces, now=lambda: NOW)
    assert result.copied == ["daily/prm-20270315T140000Z"]
    assert (folder / "daily" / f"prm-20270315T140000Z{SUFFIX}").read_bytes() == data

    spaces.objects[f"prm-backups/weekly/prm-20270314T150000Z{SUFFIX}"] = b"changed"
    spaces.objects["prm-backups/weekly/prm-20270314T150000Z.json"] = json.dumps(
        {
            "backup_id": "prm-20270314T150000Z",
            "encrypted_size_bytes": 7,
            "encrypted_sha256": hashlib.sha256(b"another").hexdigest(),
        }
    ).encode()
    with pytest.raises(CloudCopyError) as differs:
        pull_cloud_copies(store=store(), folder=folder, send=spaces, now=lambda: NOW)
    assert differs.value.code == "cloud_copy_differs"
    assert list((folder / "weekly").iterdir()) == []


def test_the_mac_keeps_copies_as_long_as_the_cloud_and_always_its_newest(tmp_path: Path) -> None:
    folder = tmp_path / "cloud-backups"
    daily = folder / "daily"
    daily.mkdir(parents=True)
    for backup_id in ("prm-20270101T140000Z", "prm-20270301T140000Z", "notes"):
        (daily / f"{backup_id}{SUFFIX}").write_bytes(b"x")
        (daily / f"{backup_id}.json").write_text("{}")
    later = NOW + timedelta(days=400)
    result = pull_cloud_copies(store=store(), folder=folder, send=FakeSpaces(), now=lambda: later)
    # Both are past 30 days, but the newest is kept; a name that is not a backup is left alone.
    assert result.removed == ["daily/prm-20270101T140000Z"]
    assert result.kept == 1
    assert sorted(path.name for path in daily.iterdir()) == [
        "notes.json",
        f"notes{SUFFIX}",
        "prm-20270301T140000Z.json",
        f"prm-20270301T140000Z{SUFFIX}",
    ]


def test_the_command_prints_counts_or_a_code_and_never_the_key(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]
) -> None:
    keys = tmp_path / "key"
    folder = tmp_path / "cloud-backups"
    arguments = ["--key-folder", str(keys), "--into", str(folder)]
    assert backup_cloud_pull.main(arguments) == 1
    assert capsys.readouterr().err == "cloud_backup_pull:failed:cloud_not_set_up\n"
    status = json.loads((folder / "status.json").read_text())
    assert status["last_outcome"] == "failed" and status["last_error"] == "cloud_not_set_up"

    keys.mkdir()
    (keys / "bucket").write_text("chetana-backups\n")
    (keys / "access_key_id").write_text("DO00EXAMPLE\n")
    (keys / "secret_access_key").write_text(SECRET + "\n")
    spaces = FakeSpaces()
    send_copy(spaces, tmp_path, "prm-20270315T140000Z", "daily")
    monkeypatch.setattr(backup_cloud_pull, "_send", spaces)
    assert backup_cloud_pull.main(arguments) == 0
    out = capsys.readouterr()
    assert out.out == "cloud_backup_pull:copied=1,removed=0,kept=1\n"
    assert SECRET not in out.out + out.err
    status = json.loads((folder / "status.json").read_text())
    assert status["last_outcome"] == "succeeded" and status["copies_kept"] == 1
    assert status["last_error"] is None and status["last_success_at"] == status["last_run_at"]
    assert stat.S_IMODE((folder / "status.json").stat().st_mode) == 0o600
