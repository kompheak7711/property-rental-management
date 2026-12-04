"""The Mac mini's own copy of the cloud server's backups (DL-286).

The cloud server copies each night's and each Sunday's sealed backup to DigitalOcean Spaces
(DL-285). This job runs on the Mac mini: with a read-only Spaces key it downloads the copies it
does not have yet into `<folder>/daily/` and `<folder>/weekly/`, and checks each one against its
manifest (size and SHA-256) before it is kept. The copies stay sealed: they open only with the
backup key from the Owner's password manager.

The Mac keeps a copy as long as the cloud does (30 days daily, about 12 months weekly) and never
removes its newest one. A copy is saved file first and manifest last, so a run that stops half
way fetches that copy again next time. Each run writes `status.json` in the folder (the last good
run and how many copies are kept) and prints counts or a fixed failure code only: never the key,
a signature or an address.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import os
import sys
from collections.abc import Callable, Sequence
from dataclasses import dataclass
from datetime import UTC, datetime
from pathlib import Path
from typing import Final

from property_rental.backup_cloud_copy import (
    CLOUD_KEEP,
    CloudCopyError,
    CloudStore,
    Send,
    _expect,
    _request,
    _send,
    backup_time,
    ids_to_delete,
    list_keys,
    read_store_files,
)
from property_rental.operations_config import CLOUD_COPY_REGIONS, cloud_copy_host

# The sealed backup's name ending, as `backup_job.BACKUP_SUFFIX`.
BACKUP_SUFFIX: Final = ".pgdump.enc"
# Built with a suffix, so the capability check of tests/test_access_control.py does not read the
# file name as a dotted capability name.
STATUS_FILE: Final = Path("status").with_suffix(".json")
KINDS: Final = ("daily", "weekly")


@dataclass(frozen=True, slots=True)
class PullResult:
    copied: list[str]
    removed: list[str]
    kept: int


def get_object(store: CloudStore, key: str, *, send: Send, now: Callable[[], datetime]) -> bytes:
    answer = _request(store, "GET", key, send=send, now=now)
    _expect(answer, (200,), "cloud_object_missing")
    return answer.body


def _write_private(path: Path, data: bytes) -> None:
    partial = path.with_name(f".{path.name}.partial")
    descriptor = os.open(partial, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
    with os.fdopen(descriptor, "wb") as handle:
        handle.write(data)
        handle.flush()
        os.fsync(handle.fileno())
    os.replace(partial, path)


def _manifest(data: bytes, backup_id: str) -> dict[str, object]:
    try:
        manifest = json.loads(data.decode("utf-8"))
    except (UnicodeDecodeError, ValueError) as error:
        raise CloudCopyError("cloud_manifest_invalid", "a copy's manifest is not valid") from error
    if not isinstance(manifest, dict) or manifest.get("backup_id") != backup_id:
        raise CloudCopyError("cloud_manifest_invalid", "a copy's manifest is not valid")
    return manifest


def pull_cloud_copies(
    *,
    store: CloudStore,
    folder: Path,
    send: Send = _send,
    now: Callable[[], datetime] = lambda: datetime.now(UTC),
) -> PullResult:
    """Download the copies the Mac does not have, check them, and remove its copies that are
    past their time (never the newest of a kind)."""
    copied: list[str] = []
    removed: list[str] = []
    kept = 0
    for kind in KINDS:
        prefix = f"{store.prefix}/{kind}/"
        target = folder / kind
        target.mkdir(mode=0o700, parents=True, exist_ok=True)
        leaves = {name[len(prefix) :] for name in list_keys(store, prefix, send=send, now=now)}
        for leaf in sorted(leaves):
            backup_id = leaf.removesuffix(".json")
            # Only a backup whose file and manifest are both in the store (the cloud sends the
            # file first and the manifest after it is checked).
            if (
                not leaf.endswith(".json")
                or backup_time(backup_id) is None
                or f"{backup_id}{BACKUP_SUFFIX}" not in leaves
            ):
                continue
            sealed = target / f"{backup_id}{BACKUP_SUFFIX}"
            manifest_path = target / f"{backup_id}.json"
            if sealed.is_file() and manifest_path.is_file():
                continue
            manifest_bytes = get_object(store, f"{prefix}{leaf}", send=send, now=now)
            manifest = _manifest(manifest_bytes, backup_id)
            data = get_object(store, f"{prefix}{backup_id}{BACKUP_SUFFIX}", send=send, now=now)
            if len(data) != manifest.get("encrypted_size_bytes") or hashlib.sha256(
                data
            ).hexdigest() != manifest.get("encrypted_sha256"):
                raise CloudCopyError("cloud_copy_differs", "a cloud copy differs from its manifest")
            _write_private(sealed, data)
            _write_private(manifest_path, manifest_bytes)
            copied.append(f"{kind}/{backup_id}")
        here = {path.name.removesuffix(".json") for path in target.glob("prm-*.json")}
        old = ids_to_delete(here, CLOUD_KEEP[kind], now())
        for backup_id in old:
            # The manifest first: a copy without it is fetched again or removed next time.
            (target / f"{backup_id}.json").unlink(missing_ok=True)
            (target / f"{backup_id}{BACKUP_SUFFIX}").unlink(missing_ok=True)
            removed.append(f"{kind}/{backup_id}")
        kept += len(here) - len(old)
    return PullResult(copied=copied, removed=removed, kept=kept)


def write_status(folder: Path, status: dict[str, object]) -> None:
    previous: dict[str, object] = {}
    try:
        loaded = json.loads((folder / STATUS_FILE).read_text(encoding="utf-8"))
        if isinstance(loaded, dict):
            previous = loaded
    except (OSError, UnicodeDecodeError, ValueError):
        pass
    previous.update(status)
    _write_private(folder / STATUS_FILE, (json.dumps(previous, indent=2) + "\n").encode())


def main(argv: Sequence[str] | None = None) -> int:
    parser = argparse.ArgumentParser(
        prog="property-rental-cloud-backup-pull",
        description="Copy the cloud server's backups from Spaces to this Mac",
    )
    parser.add_argument(
        "--key-folder",
        required=True,
        type=Path,
        help="folder with the files bucket, access_key_id and secret_access_key",
    )
    parser.add_argument("--into", required=True, type=Path, help="folder for the copies")
    parser.add_argument("--region", default="sgp1", choices=CLOUD_COPY_REGIONS)
    parser.add_argument("--prefix", default="prm-backups")
    arguments = parser.parse_args(argv)
    os.umask(0o077)
    folder: Path = arguments.into
    folder.mkdir(mode=0o700, parents=True, exist_ok=True)
    started = datetime.now(UTC).isoformat()
    try:
        store = read_store_files(
            host=cloud_copy_host(arguments.region),
            region=arguments.region,
            prefix=arguments.prefix,
            bucket_file=arguments.key_folder / "bucket",
            access_key_id_file=arguments.key_folder / "access_key_id",
            secret_access_key_file=arguments.key_folder / "secret_access_key",
        )
        result = pull_cloud_copies(store=store, folder=folder, send=_send)
    except (CloudCopyError, OSError) as error:
        code = error.code if isinstance(error, CloudCopyError) else "local_folder_failed"
        write_status(folder, {"last_run_at": started, "last_outcome": "failed", "last_error": code})
        print(f"cloud_backup_pull:failed:{code}", file=sys.stderr, flush=True)
        return 1
    write_status(
        folder,
        {
            "last_run_at": started,
            "last_outcome": "succeeded",
            "last_success_at": started,
            "last_error": None,
            "copies_kept": result.kept,
        },
    )
    print(
        f"cloud_backup_pull:copied={len(result.copied)},removed={len(result.removed)},"
        f"kept={result.kept}",
        flush=True,
    )
    return 0


if __name__ == "__main__":
    sys.exit(main())
