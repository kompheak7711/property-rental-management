"""The nightly backup copy to cloud storage on the cloud server (DL-285).

On the cloud server the "off-host" copies of DL-071 answer 4 go to DigitalOcean Spaces, an
S3-compatible store, instead of a drive: the daily copy is kept 30 days and the weekly copy about
12 months, and the newest copy is never deleted. A copy is the backup file exactly as the hourly
job sealed it (AES-256-GCM, `backup_encryption`) plus its manifest, so the store never holds
anything readable without the backup key, which stays on the server.

Every request is signed with AWS Signature Version 4 and sends the SHA-256 of its body; the store
refuses a body that does not match, so a copy that arrives is the copy that was sent. After the
upload the object's size is read back and compared too.

The access key and the bucket name are read from protected files; this module never puts the
secret key, a signature or a request address in a log, a status file or an error message (only
fixed failure codes leave it). Addresses are path-style (`https://<host>/<bucket>/<key>`), so the
one outbound host is the fixed regional host of the configuration (DEPLOY-016).
"""

from __future__ import annotations

import base64
import hashlib
import hmac
import ssl
import urllib.error
import urllib.parse
import urllib.request
import xml.etree.ElementTree as ElementTree
from collections.abc import Callable, Mapping
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from pathlib import Path
from typing import BinaryIO, Final

REQUEST_TIMEOUT_SECONDS: Final = 120
EMPTY_SHA256: Final = hashlib.sha256(b"").hexdigest()
S3_NAMESPACE: Final = "{http://s3.amazonaws.com/doc/2006-03-01/}"
CLOUD_KEEP: Final[dict[str, timedelta]] = {
    "daily": timedelta(days=30),
    "weekly": timedelta(days=366),
}
CHECK_OBJECT: Final = "check/prm-cloud-check.txt"


class CloudCopyError(RuntimeError):
    """A cloud storage step failed; `code` is the fixed failure code for the status file."""

    def __init__(self, code: str, message: str) -> None:
        super().__init__(message)
        self.code = code


@dataclass(frozen=True, slots=True)
class CloudStore:
    """Where the copies go. The secret key is kept in memory only and never shown."""

    host: str
    region: str
    bucket: str
    prefix: str
    access_key_id: str
    secret_access_key: str

    def __repr__(self) -> str:
        return f"CloudStore(host={self.host!r}, region={self.region!r})"


@dataclass(frozen=True, slots=True)
class Answer:
    status: int
    body: bytes
    headers: Mapping[str, str]


# A sender makes one HTTPS request and returns the answer; it is replaced in tests. The body is
# bytes, an open file (sent with its Content-Length) or None.
Send = Callable[[str, str, Mapping[str, str], bytes | BinaryIO | None], Answer]


def _hmac(key: bytes, text: str) -> bytes:
    return hmac.new(key, text.encode("utf-8"), hashlib.sha256).digest()


def _quote(value: str, safe: str = "-_.~") -> str:
    return urllib.parse.quote(value, safe=safe)


def canonical_query(query: Mapping[str, str]) -> str:
    return "&".join(f"{_quote(name)}={_quote(value)}" for name, value in sorted(query.items()))


def authorization_headers(
    *,
    method: str,
    host: str,
    path: str,
    query: Mapping[str, str],
    headers: Mapping[str, str],
    payload_sha256: str,
    region: str,
    access_key_id: str,
    secret_access_key: str,
    now: datetime,
) -> dict[str, str]:
    """The request headers with the Signature Version 4 `Authorization` header (S3 rules: the
    path is encoded once, each segment, keeping the slashes)."""
    moment = now.astimezone(UTC)
    amz_date = moment.strftime("%Y%m%dT%H%M%SZ")
    day = moment.strftime("%Y%m%d")
    signed = {name.lower(): " ".join(value.split()) for name, value in headers.items()}
    signed["host"] = host
    signed["x-amz-content-sha256"] = payload_sha256
    signed["x-amz-date"] = amz_date
    names = sorted(signed)
    canonical_request = "\n".join(
        [
            method,
            _quote(path, safe="/-_.~"),
            canonical_query(query),
            "".join(f"{name}:{signed[name]}\n" for name in names),
            ";".join(names),
            payload_sha256,
        ]
    )
    scope = f"{day}/{region}/s3/aws4_request"
    string_to_sign = "\n".join(
        [
            "AWS4-HMAC-SHA256",
            amz_date,
            scope,
            hashlib.sha256(canonical_request.encode("utf-8")).hexdigest(),
        ]
    )
    key = _hmac(("AWS4" + secret_access_key).encode("utf-8"), day)
    for part in (region, "s3", "aws4_request"):
        key = _hmac(key, part)
    signature = hmac.new(key, string_to_sign.encode("utf-8"), hashlib.sha256).hexdigest()
    result = {name: value for name, value in signed.items() if name != "host"}
    result["authorization"] = (
        f"AWS4-HMAC-SHA256 Credential={access_key_id}/{scope}, "
        f"SignedHeaders={';'.join(names)}, Signature={signature}"
    )
    return result


def _send(
    method: str, address: str, headers: Mapping[str, str], body: bytes | BinaryIO | None
) -> Answer:
    request = urllib.request.Request(address, data=body, method=method, headers=dict(headers))
    context = ssl.create_default_context()
    try:
        with urllib.request.urlopen(
            request, timeout=REQUEST_TIMEOUT_SECONDS, context=context
        ) as answer:
            return Answer(int(answer.status), answer.read(), dict(answer.headers.items()))
    except urllib.error.HTTPError as error:
        # An S3 error answer (403, 404, 400 for a changed body, ...) is still an answer.
        return Answer(int(error.code), error.read(), dict(error.headers.items()))


def _request(
    store: CloudStore,
    method: str,
    key: str,
    *,
    send: Send,
    now: Callable[[], datetime],
    query: Mapping[str, str] | None = None,
    headers: Mapping[str, str] | None = None,
    body: bytes | BinaryIO | None = None,
    payload_sha256: str = EMPTY_SHA256,
) -> Answer:
    path = f"/{store.bucket}/{key}" if key else f"/{store.bucket}"
    signed = authorization_headers(
        method=method,
        host=store.host,
        path=path,
        query=query or {},
        headers=headers or {},
        payload_sha256=payload_sha256,
        region=store.region,
        access_key_id=store.access_key_id,
        secret_access_key=store.secret_access_key,
        now=now(),
    )
    address = f"https://{store.host}{_quote(path, safe='/-_.~')}"
    if query:
        address += "?" + canonical_query(query)
    try:
        return send(method, address, signed, body)
    except (OSError, ValueError) as error:
        # The network library's text may hold the address; only a fixed code leaves here.
        raise CloudCopyError("cloud_unreachable", "the cloud storage is not answering") from error


def _expect(answer: Answer, statuses: tuple[int, ...], code: str) -> None:
    if answer.status in statuses:
        return
    if answer.status in (401, 403):
        raise CloudCopyError("cloud_access_refused", "the cloud storage refused the access key")
    if answer.status == 404 and code != "cloud_object_missing":
        raise CloudCopyError("cloud_bucket_missing", "the cloud storage bucket was not found")
    raise CloudCopyError(code, "the cloud storage answered with an error")


def file_digests(path: Path) -> tuple[str, str, int]:
    """SHA-256 (hex), MD5 (base64, for Content-MD5) and the size of one file."""
    sha256 = hashlib.sha256()
    md5 = hashlib.md5(usedforsecurity=False)
    size = 0
    with path.open("rb") as handle:
        for block in iter(lambda: handle.read(1024 * 1024), b""):
            sha256.update(block)
            md5.update(block)
            size += len(block)
    return sha256.hexdigest(), base64.b64encode(md5.digest()).decode("ascii"), size


def put_file(
    store: CloudStore,
    key: str,
    path: Path,
    digests: tuple[str, str, int],
    *,
    send: Send,
    now: Callable[[], datetime],
) -> None:
    """Upload one file whose `file_digests` are given; the store checks the SHA-256."""
    sha256, md5, size = digests
    with path.open("rb") as handle:
        answer = _request(
            store,
            "PUT",
            key,
            send=send,
            now=now,
            headers={
                "Content-Length": str(size),
                "Content-MD5": md5,
                "Content-Type": "application/octet-stream",
            },
            body=handle,
            payload_sha256=sha256,
        )
    _expect(answer, (200,), "cloud_upload_failed")


def put_bytes(
    store: CloudStore, key: str, data: bytes, *, send: Send, now: Callable[[], datetime]
) -> None:
    md5 = base64.b64encode(hashlib.md5(data, usedforsecurity=False).digest()).decode("ascii")
    answer = _request(
        store,
        "PUT",
        key,
        send=send,
        now=now,
        headers={
            "Content-Length": str(len(data)),
            "Content-MD5": md5,
            "Content-Type": "application/json" if key.endswith(".json") else "text/plain",
        },
        body=data,
        payload_sha256=hashlib.sha256(data).hexdigest(),
    )
    _expect(answer, (200,), "cloud_upload_failed")


def object_size(store: CloudStore, key: str, *, send: Send, now: Callable[[], datetime]) -> int:
    answer = _request(store, "HEAD", key, send=send, now=now)
    _expect(answer, (200,), "cloud_object_missing")
    for name, value in answer.headers.items():
        if name.lower() == "content-length":
            try:
                return int(value)
            except ValueError:
                break
    raise CloudCopyError("cloud_object_missing", "the copy's size cannot be read back")


def list_keys(
    store: CloudStore, prefix: str, *, send: Send, now: Callable[[], datetime]
) -> list[str]:
    """Every object name under `prefix` (ListObjectsV2, page by page)."""
    keys: list[str] = []
    token: str | None = None
    for _ in range(1000):
        query = {"list-type": "2", "prefix": prefix}
        if token is not None:
            query["continuation-token"] = token
        answer = _request(store, "GET", "", send=send, now=now, query=query)
        _expect(answer, (200,), "cloud_list_failed")
        try:
            root = ElementTree.fromstring(answer.body)
        except ElementTree.ParseError as error:
            raise CloudCopyError("cloud_list_failed", "the list answer is not valid") from error
        for item in root.iter(f"{S3_NAMESPACE}Contents"):
            name = item.findtext(f"{S3_NAMESPACE}Key")
            if name:
                keys.append(name)
        if root.findtext(f"{S3_NAMESPACE}IsTruncated") != "true":
            return keys
        token = root.findtext(f"{S3_NAMESPACE}NextContinuationToken")
        if not token:
            return keys
    raise CloudCopyError("cloud_list_failed", "the list answer does not end")


def delete_key(store: CloudStore, key: str, *, send: Send, now: Callable[[], datetime]) -> None:
    answer = _request(store, "DELETE", key, send=send, now=now)
    _expect(answer, (200, 204), "cloud_delete_failed")


def backup_time(backup_id: str) -> datetime | None:
    """The time in a backup name `prm-YYYYMMDDTHHMMSSZ`, or None for any other name."""
    try:
        return datetime.strptime(backup_id, "prm-%Y%m%dT%H%M%SZ").replace(tzinfo=UTC)
    except ValueError:
        return None


def ids_to_delete(backup_ids: set[str], keep: timedelta, now: datetime) -> list[str]:
    """Copies older than `keep`; never the newest one, never a name that is not a backup."""
    dated = {backup_id: backup_time(backup_id) for backup_id in backup_ids}
    known = {backup_id: moment for backup_id, moment in dated.items() if moment is not None}
    if not known:
        return []
    newest = max(known, key=lambda backup_id: (known[backup_id], backup_id))
    return sorted(
        backup_id
        for backup_id, moment in known.items()
        if backup_id != newest and now - moment > keep
    )


def copy_to_cloud(
    *,
    store: CloudStore,
    sealed: Path,
    manifest: Mapping[str, object],
    manifest_bytes: bytes,
    kind: str,
    suffix: str,
    send: Send = _send,
    now: Callable[[], datetime] = lambda: datetime.now(UTC),
) -> list[str]:
    """Upload one sealed backup and its manifest under `<prefix>/<kind>/`, check the copy, then
    delete the copies of that kind that are past their time. Returns the deleted backup names."""
    if kind not in CLOUD_KEEP:
        raise CloudCopyError("offhost_kind_invalid", "the copy kind must be daily or weekly")
    backup_id = str(manifest["backup_id"])
    folder = f"{store.prefix}/{kind}/"
    digests = file_digests(sealed)
    if digests[0] != manifest.get("encrypted_sha256"):
        # The file changed since the backup job checked it: it is not sent.
        raise CloudCopyError("backup_file_differs", "the backup file differs from its manifest")
    put_file(store, f"{folder}{sealed.name}", sealed, digests, send=send, now=now)
    if object_size(store, f"{folder}{sealed.name}", send=send, now=now) != digests[2]:
        raise CloudCopyError("offhost_copy_differs", "the copy differs from the backup")
    put_bytes(store, f"{folder}{backup_id}.json", manifest_bytes, send=send, now=now)
    stored: set[str] = set()
    for name in list_keys(store, folder, send=send, now=now):
        leaf = name[len(folder) :]
        if leaf.endswith(suffix):
            stored.add(leaf.removesuffix(suffix))
        elif leaf.endswith(".json"):
            stored.add(leaf.removesuffix(".json"))
    stored.add(backup_id)
    deleted = ids_to_delete(stored, CLOUD_KEEP[kind], now())
    for old_id in deleted:
        delete_key(store, f"{folder}{old_id}{suffix}", send=send, now=now)
        delete_key(store, f"{folder}{old_id}.json", send=send, now=now)
    return deleted


def check_cloud_store(
    store: CloudStore,
    *,
    send: Send = _send,
    now: Callable[[], datetime] = lambda: datetime.now(UTC),
) -> None:
    """Write, read back and list one small check object: the key, the bucket and the network
    all work. The check object holds only a fixed sentence and the time."""
    key = f"{store.prefix}/{CHECK_OBJECT}"
    text = f"CHETANA cloud copy check {now().isoformat(timespec='seconds')}\n".encode()
    put_bytes(store, key, text, send=send, now=now)
    if object_size(store, key, send=send, now=now) != len(text):
        raise CloudCopyError("offhost_copy_differs", "the check object differs")
    list_keys(store, f"{store.prefix}/check/", send=send, now=now)


def read_store_files(
    *,
    host: str,
    region: str,
    prefix: str,
    bucket_file: Path,
    access_key_id_file: Path,
    secret_access_key_file: Path,
) -> CloudStore:
    """The store from its protected files; a missing or empty file is `cloud_not_set_up`."""
    values: list[str] = []
    for path in (bucket_file, access_key_id_file, secret_access_key_file):
        try:
            value = path.read_text(encoding="utf-8").strip()
        except (OSError, UnicodeDecodeError) as error:
            raise CloudCopyError(
                "cloud_not_set_up", "the cloud storage is not set up on this server"
            ) from error
        if not value:
            raise CloudCopyError(
                "cloud_not_set_up", "the cloud storage is not set up on this server"
            )
        values.append(value)
    bucket, access_key_id, secret_access_key = values
    if not _valid_bucket(bucket):
        raise CloudCopyError("cloud_bucket_invalid", "the bucket name is not valid")
    if any(character.isspace() for character in access_key_id + secret_access_key):
        raise CloudCopyError("cloud_not_set_up", "the access key files are not valid")
    return CloudStore(
        host=host,
        region=region,
        bucket=bucket,
        prefix=prefix,
        access_key_id=access_key_id,
        secret_access_key=secret_access_key,
    )


def _valid_bucket(name: str) -> bool:
    """S3 bucket names: 3 to 63 lower-case letters, digits, dots and hyphens."""
    return (
        3 <= len(name) <= 63
        and name[0].isalnum()
        and name[-1].isalnum()
        and all(character in "abcdefghijklmnopqrstuvwxyz0123456789.-" for character in name)
        and ".." not in name
    )
