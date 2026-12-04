"""The nightly backup copy to DigitalOcean Spaces on the cloud server (DL-285).

The signer is checked against the published AWS Signature Version 4 examples for S3; the copy,
its check and the retention run against an in-memory S3 store that refuses a body whose SHA-256
differs from the signed one, as Spaces does.
"""

from __future__ import annotations

import base64
import hashlib
import json
import re
from collections.abc import Mapping
from datetime import UTC, datetime, timedelta
from pathlib import Path
from typing import BinaryIO
from urllib.parse import parse_qs, unquote, urlsplit

import pytest

from property_rental import backup_job
from property_rental.backup_cloud_copy import (
    EMPTY_SHA256,
    Answer,
    CloudCopyError,
    CloudStore,
    authorization_headers,
    backup_time,
    check_cloud_store,
    copy_to_cloud,
    ids_to_delete,
    list_keys,
    read_store_files,
)
from property_rental.operations_status import read_status
from test_backup_job import store as store_backup

NOW = datetime(2027, 3, 15, 14, 30, tzinfo=UTC)
SUFFIX = ".pgdump.enc"
SECRET = "wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY"


def aws(**changes: object) -> dict[str, str]:
    values: dict[str, object] = {
        "method": "GET",
        "host": "examplebucket.s3.amazonaws.com",
        "path": "/test.txt",
        "query": {},
        "headers": {},
        "payload_sha256": EMPTY_SHA256,
        "region": "us-east-1",
        "access_key_id": "AKIAIOSFODNN7EXAMPLE",
        "secret_access_key": SECRET,
        "now": datetime(2013, 5, 24, tzinfo=UTC),
    }
    values.update(changes)
    return authorization_headers(**values)  # type: ignore[arg-type]


def signature(headers: Mapping[str, str]) -> str:
    return headers["authorization"].rsplit("Signature=", 1)[1]


def test_requests_are_signed_as_the_published_s3_examples() -> None:
    """AWS's own Signature Version 4 examples for S3: GET Object with a range, PUT Object with a
    body and a path that needs encoding, and a bucket list with query parameters."""
    get = aws(headers={"Range": "bytes=0-9"})
    assert signature(get) == "f0e8bdb87c964420e857bd35b5d6ed310bd44f0170aba48dd91039c6036bdb41"
    assert "SignedHeaders=host;range;x-amz-content-sha256;x-amz-date," in get["authorization"]
    body = b"Welcome to Amazon S3."
    put = aws(
        method="PUT",
        path="/test$file.text",
        headers={
            "Date": "Fri, 24 May 2013 00:00:00 GMT",
            "x-amz-storage-class": "REDUCED_REDUNDANCY",
        },
        payload_sha256=hashlib.sha256(body).hexdigest(),
    )
    assert signature(put) == "98ad721746da40c64f1a55b78f14c238d841ea1380cd77a1b5971af0ece108bd"
    listing = aws(path="/", query={"max-keys": "2", "prefix": "J"})
    assert signature(listing) == "34b48302e7b5fa45bde8084f4b7868a86f0a534bc59db6670ed5711ef69dc6f7"
    # The secret key never travels.
    assert all(SECRET not in value for value in (*get.values(), *put.values()))


class FakeSpaces:
    """An S3 bucket in memory, answering path-style requests like Spaces."""

    def __init__(self, bucket: str = "chetana-backups") -> None:
        self.bucket = bucket
        self.objects: dict[str, bytes] = {}
        self.requests: list[tuple[str, str]] = []
        self.page_size = 1000
        self.refuse_with: int | None = None
        self.shorten_on_head = False

    def __call__(
        self, method: str, address: str, headers: Mapping[str, str], body: bytes | BinaryIO | None
    ) -> Answer:
        parts = urlsplit(address)
        assert parts.scheme == "https" and parts.netloc == "sgp1.digitaloceanspaces.com"
        assert "authorization" in headers and SECRET not in headers["authorization"]
        path = unquote(parts.path)
        assert path.startswith(f"/{self.bucket}")
        key = path[len(self.bucket) + 2 :]
        self.requests.append((method, key))
        if self.refuse_with is not None:
            return Answer(self.refuse_with, b"<Error/>", {})
        if method == "PUT":
            data = body if isinstance(body, bytes) else body.read() if body else b""
            if hashlib.sha256(data).hexdigest() != headers["x-amz-content-sha256"]:
                return Answer(400, b"<Error><Code>XAmzContentSHA256Mismatch</Code></Error>", {})
            assert int(headers["content-length"]) == len(data)
            self.objects[key] = data
            return Answer(200, b"", {})
        if method == "HEAD":
            if key not in self.objects:
                return Answer(404, b"", {})
            size = len(self.objects[key]) - (1 if self.shorten_on_head else 0)
            return Answer(200, b"", {"Content-Length": str(size)})
        if method == "DELETE":
            self.objects.pop(key, None)
            return Answer(204, b"", {})
        assert method == "GET"
        if key:
            # Reading one object back (the Mac's copy of the backups, DL-286).
            if key not in self.objects:
                return Answer(404, b"<Error><Code>NoSuchKey</Code></Error>", {})
            return Answer(200, self.objects[key], {})
        query = {name: values[0] for name, values in parse_qs(parts.query).items()}
        assert query["list-type"] == "2"
        names = sorted(name for name in self.objects if name.startswith(query["prefix"]))
        start = int(query.get("continuation-token", "0"))
        page = names[start : start + self.page_size]
        more = start + self.page_size < len(names)
        contents = "".join(f"<Contents><Key>{name}</Key></Contents>" for name in page)
        token = f"<NextContinuationToken>{start + self.page_size}</NextContinuationToken>"
        xml = (
            '<ListBucketResult xmlns="http://s3.amazonaws.com/doc/2006-03-01/">'
            f"{contents}<IsTruncated>{'true' if more else 'false'}</IsTruncated>"
            f"{token if more else ''}</ListBucketResult>"
        )
        return Answer(200, xml.encode(), {})


def store() -> CloudStore:
    return CloudStore(
        host="sgp1.digitaloceanspaces.com",
        region="sgp1",
        bucket="chetana-backups",
        prefix="prm-backups",
        access_key_id="DO00EXAMPLE",
        secret_access_key=SECRET,
    )


def sealed_backup(tmp_path: Path, backup_id: str) -> tuple[Path, dict[str, object], bytes]:
    sealed = tmp_path / f"{backup_id}{SUFFIX}"
    sealed.write_bytes(f"sealed {backup_id}".encode())
    manifest: dict[str, object] = {
        "backup_id": backup_id,
        "encrypted_sha256": hashlib.sha256(sealed.read_bytes()).hexdigest(),
    }
    return sealed, manifest, json.dumps(manifest).encode()


def test_a_copy_is_sent_checked_and_old_copies_go_but_never_the_newest(tmp_path: Path) -> None:
    spaces = FakeSpaces()
    folder = "prm-backups/daily/"
    old = "prm-20270201T143000Z"  # 42 days old: past the 30 days of a daily copy
    recent = "prm-20270301T143000Z"  # 14 days old: kept
    for backup_id in (old, recent):
        spaces.objects[f"{folder}{backup_id}{SUFFIX}"] = b"x"
        spaces.objects[f"{folder}{backup_id}.json"] = b"{}"
    spaces.objects[f"{folder}notes.txt"] = b"not a backup"
    sealed, manifest, manifest_bytes = sealed_backup(tmp_path, "prm-20270315T140000Z")
    deleted = copy_to_cloud(
        store=store(),
        sealed=sealed,
        manifest=manifest,
        manifest_bytes=manifest_bytes,
        kind="daily",
        suffix=SUFFIX,
        send=spaces,
        now=lambda: NOW,
    )
    assert deleted == [old]
    assert spaces.objects[f"{folder}prm-20270315T140000Z{SUFFIX}"] == sealed.read_bytes()
    assert spaces.objects[f"{folder}prm-20270315T140000Z.json"] == manifest_bytes
    assert f"{folder}{recent}{SUFFIX}" in spaces.objects
    assert f"{folder}notes.txt" in spaces.objects
    assert not any(name.startswith(f"{folder}{old}") for name in spaces.objects)
    # The size of the copy was read back before anything was deleted.
    methods = [method for method, _ in spaces.requests]
    assert methods.index("HEAD") < methods.index("DELETE")


def test_a_weekly_copy_is_kept_about_a_year_and_the_newest_always() -> None:
    names = {"prm-20260320T150000Z", "prm-20270301T150000Z", "not-a-backup"}
    assert ids_to_delete(names, timedelta(days=366), NOW) == []
    assert ids_to_delete({"prm-20250101T000000Z"}, timedelta(days=30), NOW) == []
    assert ids_to_delete(names | {"prm-20260101T000000Z"}, timedelta(days=366), NOW) == [
        "prm-20260101T000000Z"
    ]
    assert backup_time("prm-20270315T140000Z") == datetime(2027, 3, 15, 14, tzinfo=UTC)
    assert backup_time("prm-latest") is None


def test_a_changed_backup_file_is_not_sent(tmp_path: Path) -> None:
    spaces = FakeSpaces()
    sealed, manifest, manifest_bytes = sealed_backup(tmp_path, "prm-20270315T140000Z")
    sealed.write_bytes(b"changed after the backup job checked it")
    with pytest.raises(CloudCopyError) as error:
        copy_to_cloud(
            store=store(),
            sealed=sealed,
            manifest=manifest,
            manifest_bytes=manifest_bytes,
            kind="daily",
            suffix=SUFFIX,
            send=spaces,
            now=lambda: NOW,
        )
    assert error.value.code == "backup_file_differs"
    assert spaces.requests == []


def test_a_copy_that_reads_back_wrong_fails(tmp_path: Path) -> None:
    spaces = FakeSpaces()
    spaces.shorten_on_head = True
    sealed, manifest, manifest_bytes = sealed_backup(tmp_path, "prm-20270315T140000Z")
    with pytest.raises(CloudCopyError) as error:
        copy_to_cloud(
            store=store(),
            sealed=sealed,
            manifest=manifest,
            manifest_bytes=manifest_bytes,
            kind="weekly",
            suffix=SUFFIX,
            send=spaces,
            now=lambda: NOW,
        )
    assert error.value.code == "offhost_copy_differs"
    # No manifest, so the copy is never taken as good, and nothing old is deleted.
    assert "prm-backups/weekly/prm-20270315T140000Z.json" not in spaces.objects
    assert ("DELETE", "prm-backups/weekly/prm-20270315T140000Z.json") not in spaces.requests


def test_refusals_and_network_errors_are_fixed_codes_without_addresses(tmp_path: Path) -> None:
    spaces = FakeSpaces()
    spaces.refuse_with = 403
    with pytest.raises(CloudCopyError) as refused:
        check_cloud_store(store(), send=spaces, now=lambda: NOW)
    assert refused.value.code == "cloud_access_refused"
    spaces.refuse_with = 404
    with pytest.raises(CloudCopyError) as missing:
        check_cloud_store(store(), send=spaces, now=lambda: NOW)
    assert missing.value.code == "cloud_bucket_missing"

    def broken(
        method: str, address: str, headers: Mapping[str, str], body: bytes | BinaryIO | None
    ) -> Answer:
        raise OSError(f"cannot reach {address}")

    with pytest.raises(CloudCopyError) as unreachable:
        check_cloud_store(store(), send=broken, now=lambda: NOW)
    assert unreachable.value.code == "cloud_unreachable"
    assert "digitaloceanspaces" not in str(unreachable.value)
    assert SECRET not in repr(store()) and "chetana-backups" not in repr(store())


def test_the_check_writes_reads_back_and_lists_one_small_object() -> None:
    spaces = FakeSpaces()
    check_cloud_store(store(), send=spaces, now=lambda: NOW)
    assert [method for method, _ in spaces.requests] == ["PUT", "HEAD", "GET"]
    assert list(spaces.objects) == ["prm-backups/check/prm-cloud-check.txt"]
    assert spaces.objects["prm-backups/check/prm-cloud-check.txt"].startswith(b"CHETANA")


def test_a_long_list_is_read_page_by_page() -> None:
    spaces = FakeSpaces()
    spaces.page_size = 2
    for number in range(5):
        spaces.objects[f"prm-backups/daily/prm-2027030{number}T000000Z.json"] = b"{}"
    names = list_keys(store(), "prm-backups/daily/", send=spaces, now=lambda: NOW)
    assert len(names) == 5
    assert len([method for method, _ in spaces.requests if method == "GET"]) == 3


def test_the_store_files_must_be_set_up_and_valid(tmp_path: Path) -> None:
    files = {
        "bucket_file": tmp_path / "bucket",
        "access_key_id_file": tmp_path / "key_id",
        "secret_access_key_file": tmp_path / "secret",
    }

    def read() -> CloudStore:
        return read_store_files(
            host="sgp1.digitaloceanspaces.com", region="sgp1", prefix="prm-backups", **files
        )

    with pytest.raises(CloudCopyError) as missing:
        read()
    assert missing.value.code == "cloud_not_set_up"
    files["bucket_file"].write_text("Chetana Backups\n")
    files["access_key_id_file"].write_text("DO00EXAMPLE\n")
    files["secret_access_key_file"].write_text(SECRET + "\n")
    with pytest.raises(CloudCopyError) as invalid:
        read()
    assert invalid.value.code == "cloud_bucket_invalid"
    files["bucket_file"].write_text("chetana-backups\n")
    loaded = read()
    assert (loaded.bucket, loaded.access_key_id, loaded.secret_access_key) == (
        "chetana-backups",
        "DO00EXAMPLE",
        SECRET,
    )
    assert re.fullmatch(r"CloudStore\(host='[^']+', region='sgp1'\)", repr(loaded))


# --- the backup job's cloud commands (property-rental-backup cloud-copy / cloud-check) --------

CLOUD_OPERATIONS = Path(__file__).resolve().parents[2] / "deploy" / "cloud" / "operations.json"


def cloud_config(tmp_path: Path, *, spaces_set_up: bool = True) -> Path:
    """The committed cloud operations file with every path moved into `tmp_path`."""
    document = json.loads(CLOUD_OPERATIONS.read_text(encoding="utf-8"))
    secrets = tmp_path / "secrets"
    secrets.mkdir()
    backup = document["backup"]
    backup["directory"] = str(tmp_path / "backups")
    backup["database_url_file"] = str(secrets / "backup_url")
    backup["encryption_key_file"] = str(secrets / "backup_key")
    for name in ("bucket_file", "access_key_id_file", "secret_access_key_file"):
        backup["cloud_copy"][name] = str(secrets / name)
    document["status_directory"] = str(tmp_path / "status")
    key = secrets / "backup_key"
    key.write_text(base64.b64encode(b"k" * 32).decode() + "\n")
    key.chmod(0o600)
    if spaces_set_up:
        (secrets / "bucket_file").write_text("chetana-backups\n")
        (secrets / "access_key_id_file").write_text("DO00EXAMPLE\n")
        (secrets / "secret_access_key_file").write_text(SECRET + "\n")
    path = tmp_path / "operations.json"
    path.write_text(json.dumps(document))
    return path


def test_the_cloud_copy_command_sends_the_newest_backup_and_records_it(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    config = cloud_config(tmp_path)
    store_backup(tmp_path / "backups", "hourly", "prm-20270315T130000Z", NOW - timedelta(hours=1))
    spaces = FakeSpaces()

    def copy_with_fake(**arguments: object) -> list[str]:
        return copy_to_cloud(**arguments, send=spaces, now=lambda: NOW)  # type: ignore[arg-type]

    monkeypatch.setattr(backup_job, "copy_to_cloud", copy_with_fake)
    assert backup_job.main(["--config", str(config), "cloud-copy", "--kind", "daily"]) == 0
    assert "prm-backups/daily/prm-20270315T130000Z.pgdump.enc" in spaces.objects
    assert "prm-backups/daily/prm-20270315T130000Z.json" in spaces.objects
    record = read_status(tmp_path / "status", "offhost-daily")
    assert record is not None and record["last_outcome"] == "succeeded"
    assert record["backup_id"] == "prm-20270315T130000Z"


def test_a_cloud_copy_without_spaces_set_up_is_a_recorded_failure(tmp_path: Path) -> None:
    config = cloud_config(tmp_path, spaces_set_up=False)
    store_backup(tmp_path / "backups", "hourly", "prm-20270315T130000Z", NOW - timedelta(hours=1))
    assert backup_job.main(["--config", str(config), "cloud-copy", "--kind", "weekly"]) == 1
    record = read_status(tmp_path / "status", "offhost-weekly")
    assert record is not None
    assert (record["last_outcome"], record["last_failure_code"]) == ("failed", "cloud_not_set_up")
    # The check of the set-up script fails too, and writes no status file.
    assert backup_job.main(["--config", str(config), "cloud-check"]) == 1
    assert read_status(tmp_path / "status", "offhost-daily") is None


def test_the_throwaway_restore_database_is_never_a_live_one() -> None:
    live = backup_job.DatabaseSource("restore-test-db", "5432", "prm_admin", "pw", "prm")
    with pytest.raises(backup_job.BackupJobError) as refused:
        backup_job.recreate_restore_database(live, create=True)
    assert refused.value.code == "restore_target_refused"
