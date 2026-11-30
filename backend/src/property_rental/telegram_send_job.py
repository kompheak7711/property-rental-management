"""The send job (bots plan, "The office app side"): every 10 seconds, send each message waiting in
the outbox to Telegram and record the try. A failed try is tried again after a growing wait
(the database decides when); after 7 days of failures the message is given up. Messages failing
for 12 hours show on the health page.

Each bot's key is a secret file under /run/secrets. A key, like the alert bot's, never goes
into a log or an error: only fixed codes leave this module.

The answers of the Tenant helper and the Front desk AI go at once from the pull job, which made
them (``send_quick``; owner 28 Nov 2026: "Pay with ABA QR" took more than 20 seconds). Only one
sender works at a time (a database lock), so no message goes twice when both jobs run together.
The ABA sticker picture is uploaded to Telegram once; later messages name Telegram's copy.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import os
import ssl
import sys
import urllib.error
import urllib.request
import uuid
from collections.abc import Callable, Iterator, Sequence
from contextlib import AbstractContextManager, contextmanager
from dataclasses import dataclass
from pathlib import Path
from typing import Any, Final, Protocol
from uuid import UUID

import psycopg

from property_rental import aba_qr, payway
from property_rental.invoice_pdf import InvoicePdfError
from property_rental.joint_inspection_pdf import file_name as joint_inspection_file_name
from property_rental.joint_inspection_pdf import joint_inspection_pdf
from property_rental.joint_inspections_api import InspectionFiles
from property_rental.operations_config import OperationsConfigError, load_operations_config
from property_rental.operations_status import format_time, utc_now, write_status
from property_rental.telegram_alerts import TELEGRAM_TOKEN_PATTERN
from property_rental.telegram_store import PostgresTelegramStore, TelegramStore
from property_rental.telegram_texts import TextError, keyboard_markup, render

SEND_TIMEOUT_SECONDS: Final = 10
# A sender posts JSON to an address and returns (HTTP status, answer). Tests replace it.
PostJson = Callable[[str, dict[str, Any]], tuple[int, bytes]]
# A document sender posts form fields and one file (name, bytes) and returns the same.
PostDocument = Callable[[str, dict[str, str], tuple[str, bytes]], tuple[int, bytes]]
# The Invoice PDF for an outbox message (DL-180), or None for a message without one.
InvoiceDocuments = Callable[[str], "aba_qr.InvoiceDocument | None"]
# The Joint Inspection copy for an outbox message (DL-244), or None for a message without one.
InspectionDocuments = Callable[[str], "InspectionDocument | None"]
INSPECTION_MESSAGES: Final = frozenset({"tenant.joint_inspection"})
# Pay with ABA QR (DL-272): the full ABA sticker saved in Settings goes as a picture (DL-271).
PHOTO_MESSAGES: Final = frozenset({"tenant.helper_pay"})
# The business's own ABA QR code (PNG), or None when none is saved.
QrPicture = Callable[[], "bytes | None"]
# A Unit type's photos from Settings (Front desk AI step 5, DL-278): each shown photo's JPEG by
# its id, or None when it was removed since the answer.
UNIT_PHOTO_MESSAGES: Final = frozenset({"customer.ai_photos"})
UnitPhotos = Callable[[str], "bytes | None"]
# The answers the pull job sends at once, by the start of their text code: the Tenant helper's
# (DL-272) and the Front desk AI's (DL-278). Every other message waits for the send job.
QUICK_TEXT_CODES: Final = ("tenant.helper_", "customer.ai_")
# Telegram's name of the ABA sticker picture once it was uploaded (one picture, one bot).
PHOTO_IDS_FILE: Final = "telegram-qr-photo.json"
# A files sender posts form fields and files (field, file name, type, bytes); tests replace it.
PostFiles = Callable[[str, dict[str, str], list[tuple[str, str, str, bytes]]], tuple[int, bytes]]
MAX_GROUP: Final = 10  # Telegram's largest photo group
CAPTION_LIMIT: Final = 1024  # Telegram's longest caption


def _post_json(address: str, body: dict[str, Any]) -> tuple[int, bytes]:
    request = urllib.request.Request(
        address,
        data=json.dumps(body).encode("utf-8"),
        method="POST",
        headers={"Content-Type": "application/json"},
    )
    context = ssl.create_default_context()
    try:
        with urllib.request.urlopen(
            request, timeout=SEND_TIMEOUT_SECONDS, context=context
        ) as answer:
            return int(answer.status), answer.read(65536)
    except urllib.error.HTTPError as error:
        return int(error.code), b""


def post_json_answer(address: str, body: dict[str, Any]) -> tuple[int, bytes]:
    """As _post_json, but a refused call keeps Telegram's answer: its description says why (the
    Reports group, DL-293, tells a deleted topic from a removed bot)."""
    request = urllib.request.Request(
        address,
        data=json.dumps(body).encode("utf-8"),
        method="POST",
        headers={"Content-Type": "application/json"},
    )
    context = ssl.create_default_context()
    try:
        with urllib.request.urlopen(
            request, timeout=SEND_TIMEOUT_SECONDS, context=context
        ) as answer:
            return int(answer.status), answer.read(65536)
    except urllib.error.HTTPError as error:
        return int(error.code), error.read(65536)


def _post_document(
    address: str, fields: dict[str, str], document: tuple[str, bytes]
) -> tuple[int, bytes]:
    """multipart/form-data with the fields and the PDF, as Telegram's sendDocument takes it (or
    a PNG picture, as sendPhoto takes it)."""
    file_name, data = document
    field, kind = (
        ("photo", "image/png") if file_name.endswith(".png") else ("document", "application/pdf")
    )
    return _post_files(address, fields, [(field, file_name, kind, data)])


def _post_files(
    address: str, fields: dict[str, str], files: list[tuple[str, str, str, bytes]]
) -> tuple[int, bytes]:
    """multipart/form-data with the fields and the files, as Telegram's sendPhoto,
    sendDocument and sendMediaGroup take them."""
    boundary = uuid.uuid4().hex
    parts: list[bytes] = []
    for name, value in fields.items():
        parts.append(
            f'--{boundary}\r\nContent-Disposition: form-data; name="{name}"\r\n\r\n'.encode()
            + value.encode("utf-8")
            + b"\r\n"
        )
    for field, file_name, kind, data in files:
        parts.append(
            f'--{boundary}\r\nContent-Disposition: form-data; name="{field}"; '
            f'filename="{file_name}"\r\nContent-Type: {kind}\r\n\r\n'.encode()
            + data
            + b"\r\n"
        )
    parts.append(f"--{boundary}--\r\n".encode())
    request = urllib.request.Request(
        address,
        data=b"".join(parts),
        method="POST",
        headers={"Content-Type": f"multipart/form-data; boundary={boundary}"},
    )
    context = ssl.create_default_context()
    try:
        with urllib.request.urlopen(
            request, timeout=SEND_TIMEOUT_SECONDS * 3, context=context
        ) as answer:
            return int(answer.status), answer.read(65536)
    except urllib.error.HTTPError as error:
        return int(error.code), b""


def caption_of(text: str) -> str:
    """The message as the PDF's caption; a very long one is cut (the PDF has every line)."""
    return text if len(text) <= CAPTION_LIMIT else text[: CAPTION_LIMIT - 1].rstrip() + "…"


def load_bot_tokens(files: dict[str, Path]) -> dict[str, str]:
    """The keys of the bots that are set up; a missing or placeholder file is left out."""
    tokens: dict[str, str] = {}
    for code, path in files.items():
        try:
            token = path.read_text(encoding="utf-8").strip()
        except (OSError, UnicodeDecodeError):
            continue
        if TELEGRAM_TOKEN_PATTERN.fullmatch(token):
            tokens[code] = token
    return tokens


def _error_code(status: int) -> str:
    return {
        400: "telegram_bad_request",
        401: "telegram_key_refused",
        403: "telegram_blocked_by_person",
        429: "telegram_too_many",
    }.get(status, f"telegram_http_{status}" if 100 <= status <= 599 else "telegram_failed")


@dataclass(frozen=True)
class InspectionDocument:
    pdf: bytes
    file_name: str


class InspectionFilesMissing(RuntimeError):
    """The folder of the inspection photos and signatures is not set up for the send job."""


class SignatureFiles(Protocol):
    def read(self, key: str, sha256: str) -> bytes: ...


def inspection_document(
    outbox_id: str, *, store: TelegramStore, files: SignatureFiles | None
) -> InspectionDocument | None:
    """The PDF of a Joint Inspection copy message, with both signatures, or None when the
    message is not one. Without the files folder the copy waits: it is never sent unsigned."""
    found = store.joint_inspection_for_outbox(outbox_id)
    if found is None:
        return None
    inspection = found.get("inspection")
    if not isinstance(inspection, dict):
        return None
    stored = found.get("files") if isinstance(found.get("files"), dict) else {}
    signatures = (
        inspection.get("signatures") if isinstance(inspection.get("signatures"), dict) else {}
    )

    def picture(role: str) -> bytes | None:
        signed = signatures.get(role) if isinstance(signatures, dict) else None
        if not isinstance(signed, dict):
            return None
        where = stored.get(str(signed.get("file_id"))) if isinstance(stored, dict) else None
        if not isinstance(where, dict):
            return None
        if files is None:
            raise InspectionFilesMissing("inspection_files_not_set")
        return files.read(str(where["storage_key"]), str(where["sha256"]))

    return InspectionDocument(
        pdf=joint_inspection_pdf(
            inspection, tenant_signature=picture("tenant"), staff_signature=picture("staff")
        ),
        file_name=joint_inspection_file_name(inspection),
    )


@dataclass
class SendResult:
    sent: int = 0
    failed: int = 0
    gave_up: int = 0
    skipped: int = 0


class PhotoIds:
    """Telegram's name (file_id) of the ABA sticker picture once a bot uploaded it, kept in the
    status folder by the picture's fingerprint: a new picture in Settings is uploaded again. A
    file that cannot be read or written only means one more upload."""

    def __init__(self, status_directory: Path) -> None:
        self._file = status_directory / PHOTO_IDS_FILE

    def get(self, bot: str, digest: str) -> str | None:
        try:
            saved = json.loads(self._file.read_text(encoding="utf-8"))
        except (OSError, ValueError):
            return None
        if not isinstance(saved, dict) or saved.get("bot") != bot or saved.get("sha256") != digest:
            return None
        file_id = saved.get("file_id")
        return file_id if isinstance(file_id, str) and file_id else None

    def put(self, bot: str, digest: str, file_id: str | None) -> None:
        try:
            if file_id is None:
                self._file.unlink(missing_ok=True)
                return
            data = {"bot": bot, "sha256": digest, "file_id": file_id}
            self._file.write_text(json.dumps(data), encoding="utf-8")
        except OSError:
            pass


def _photo_file_id(answer: bytes) -> str | None:
    """The largest size's file_id in Telegram's answer to sendPhoto, or None."""
    try:
        sizes = json.loads(answer)["result"]["photo"]
        file_id = sizes[-1]["file_id"]
    except (ValueError, KeyError, TypeError, IndexError):
        return None
    return file_id if isinstance(file_id, str) and file_id else None


def run_send(
    *,
    store: TelegramStore,
    api_host: str,
    tokens: dict[str, str],
    post_json: PostJson = _post_json,
    app_host: str | None = None,
    invoice_documents: InvoiceDocuments | None = None,
    inspection_documents: InspectionDocuments | None = None,
    qr_picture: QrPicture | None = None,
    post_document: PostDocument = _post_document,
    unit_photos: UnitPhotos | None = None,
    post_files: PostFiles = _post_files,
    limit: int = 50,
    log: Callable[[str], None] = lambda line: print(line, flush=True),
    only_codes: tuple[str, ...] | None = None,
    photo_ids: PhotoIds | None = None,
) -> SendResult:
    """Send the messages due in the outbox. `only_codes` sends only the messages whose text code
    starts with one of them (the pull job's quick send); the others stay for the send job."""
    result = SendResult()
    for message in store.outbox_due(limit):
        if only_codes is not None and not str(message.get("text_code") or "").startswith(
            only_codes
        ):
            continue
        token = tokens.get(message["bot"])
        if token is None:
            # The bot is not set up yet: the message waits, and the health page shows it.
            result.skipped += 1
            continue
        try:
            details = message.get("details") or {}
            text = render(message["text_code"], message["language"], details)
            markup = keyboard_markup(
                message.get("keyboard"), message["language"], app_host, details
            )
        except TextError:
            outcome = store.record_attempt(message["id"], "FAILED", "text_unknown", None)
            result.gave_up += outcome == "GAVE_UP"
            result.failed += outcome == "FAILED"
            log("telegram_send:text_unknown")
            continue
        body: dict[str, Any] = {"chat_id": message["chat_id"], "text": text}
        if message.get("buttons"):
            body["reply_markup"] = {"inline_keyboard": message["buttons"]}
        elif markup is not None:
            body["reply_markup"] = markup
        # An Invoice to pay goes as the PDF with the business's own ABA QR from Settings (DL-270)
        # or else its PayWay QR (DL-180). With neither it goes as text, as before; a PayWay
        # problem waits and is tried again.
        invoice_file: aba_qr.InvoiceDocument | InspectionDocument | None = None
        # A Done Joint Inspection goes as its PDF (DL-244). A copy that cannot be made yet (no
        # files folder, the database) waits and is tried again; it never goes as text only.
        if inspection_documents is not None and message.get("text_code") in INSPECTION_MESSAGES:
            try:
                invoice_file = inspection_documents(str(message["id"]))
            except Exception as error:
                code = (
                    "inspection_files_not_set"
                    if isinstance(error, InspectionFilesMissing)
                    else "inspection_pdf_failed"
                )
                outcome = store.record_attempt(message["id"], "FAILED", code, None)
                result.gave_up += outcome == "GAVE_UP"
                result.failed += outcome == "FAILED"
                log(f"telegram_send:failed:{code}:{type(error).__name__}")
                continue
        if invoice_documents is not None and message.get("text_code") in aba_qr.INVOICE_MESSAGES:
            try:
                invoice_file = invoice_documents(str(message["id"]))
            except payway.PayWayError as error:
                outcome = store.record_attempt(message["id"], "FAILED", error.code, None)
                result.gave_up += outcome == "GAVE_UP"
                result.failed += outcome == "FAILED"
                log(f"telegram_send:failed:{error.code}")
                continue
            except InvoicePdfError as error:
                log(f"telegram_send:invoice_pdf:{error}")
            except Exception as error:
                # The QR or the PDF could not be made (database, fonts): tried again later. The
                # log names the kind of error only (never its text, which may hold data).
                outcome = store.record_attempt(message["id"], "FAILED", "invoice_pdf_failed", None)
                result.gave_up += outcome == "GAVE_UP"
                result.failed += outcome == "FAILED"
                log(f"telegram_send:failed:invoice_pdf_failed:{type(error).__name__}")
                continue
        photo: bytes | None = None
        if qr_picture is not None and message.get("text_code") in PHOTO_MESSAGES:
            try:
                photo = qr_picture()
            except Exception as error:
                outcome = store.record_attempt(message["id"], "FAILED", "qr_picture_failed", None)
                result.gave_up += outcome == "GAVE_UP"
                result.failed += outcome == "FAILED"
                log(f"telegram_send:failed:qr_picture_failed:{type(error).__name__}")
                continue
        pictures: list[bytes] = []
        if unit_photos is not None and message.get("text_code") in UNIT_PHOTO_MESSAGES:
            try:
                pictures = unit_type_pictures(details, unit_photos)
            except Exception as error:
                outcome = store.record_attempt(message["id"], "FAILED", "photos_failed", None)
                result.gave_up += outcome == "GAVE_UP"
                result.failed += outcome == "FAILED"
                log(f"telegram_send:failed:photos_failed:{type(error).__name__}")
                continue
        try:
            if len(pictures) == 1:
                fields = {"chat_id": str(message["chat_id"]), "caption": caption_of(text)}
                status, answer = post_files(
                    f"https://{api_host}/bot{token}/sendPhoto",
                    fields,
                    [("photo", "unit-photo.jpg", "image/jpeg", pictures[0])],
                )
            elif pictures:
                group = [
                    {"type": "photo", "media": f"attach://photo{number}"}
                    | ({"caption": caption_of(text)} if number == 0 else {})
                    for number in range(len(pictures))
                ]
                status, answer = post_files(
                    f"https://{api_host}/bot{token}/sendMediaGroup",
                    {"chat_id": str(message["chat_id"]), "media": json.dumps(group)},
                    [
                        (f"photo{number}", f"photo{number}.jpg", "image/jpeg", picture)
                        for number, picture in enumerate(pictures)
                    ],
                )
            elif photo is not None:
                status, answer = _send_qr_photo(
                    address=f"https://{api_host}/bot{token}/sendPhoto",
                    bot=str(message["bot"]),
                    body=body,
                    caption=caption_of(text),
                    photo=photo,
                    photo_ids=photo_ids,
                    post_json=post_json,
                    post_document=post_document,
                )
            elif invoice_file is not None:
                fields = {"chat_id": str(message["chat_id"]), "caption": caption_of(text)}
                if "reply_markup" in body:
                    fields["reply_markup"] = json.dumps(body["reply_markup"])
                status, answer = post_document(
                    f"https://{api_host}/bot{token}/sendDocument",
                    fields,
                    (invoice_file.file_name, invoice_file.pdf),
                )
            else:
                status, answer = post_json(f"https://{api_host}/bot{token}/sendMessage", body)
        except Exception:
            status, answer = 0, b""
        message_id: int | None = None
        if status == 200:
            try:
                document = json.loads(answer)
                sent = document["result"] if document.get("ok") else None
                # A photo group answers with each photo's message; the first one is kept.
                sent = sent[0] if isinstance(sent, list) and sent else sent
                candidate = sent["message_id"] if isinstance(sent, dict) else None
                if isinstance(candidate, int) and candidate > 0:
                    message_id = candidate
            except (ValueError, KeyError, TypeError):
                message_id = None
        if message_id is not None:
            store.record_attempt(message["id"], "SENT", None, message_id)
            result.sent += 1
            continue
        code = "telegram_unreachable" if status == 0 else _error_code(status)
        if status == 200:
            code = "telegram_bad_answer"
        outcome = store.record_attempt(message["id"], "FAILED", code, None)
        if outcome == "GAVE_UP":
            result.gave_up += 1
        else:
            result.failed += 1
        log(f"telegram_send:failed:{code}")
    return result


def _send_qr_photo(
    *,
    address: str,
    bot: str,
    body: dict[str, Any],
    caption: str,
    photo: bytes,
    photo_ids: PhotoIds | None,
    post_json: PostJson,
    post_document: PostDocument,
) -> tuple[int, bytes]:
    """The ABA sticker picture with the words as its caption. Once Telegram has the picture, the
    message names Telegram's copy, so nothing is uploaded again (quicker on a slow line); a copy
    Telegram no longer knows (400) is forgotten and the picture is uploaded."""
    digest = hashlib.sha256(photo).hexdigest()
    known = photo_ids.get(bot, digest) if photo_ids is not None else None
    if known is not None:
        named: dict[str, Any] = {"chat_id": body["chat_id"], "photo": known, "caption": caption}
        if "reply_markup" in body:
            named["reply_markup"] = body["reply_markup"]
        status, answer = post_json(address, named)
        if status != 400:
            return status, answer
        assert photo_ids is not None
        photo_ids.put(bot, digest, None)
    fields = {"chat_id": str(body["chat_id"]), "caption": caption}
    if "reply_markup" in body:
        fields["reply_markup"] = json.dumps(body["reply_markup"])
    status, answer = post_document(address, fields, ("aba-qr.png", photo))
    if status == 200 and photo_ids is not None:
        file_id = _photo_file_id(answer)
        if file_id is not None:
            photo_ids.put(bot, digest, file_id)
    return status, answer


@contextmanager
def send_lock(database_url: str, property_id: UUID) -> Iterator[bool]:
    """One sender at a time: True while this job holds the Property's send lock, False when the
    other job is sending now (then this one leaves the messages for it or for its next run). The
    lock goes with the connection, also when the job stops."""
    with psycopg.connect(database_url, autocommit=True, connect_timeout=5) as connection:
        row = connection.execute(
            "SELECT pg_try_advisory_lock(hashtextextended(%s, 0))",
            (f"telegram-send/{property_id}",),
        ).fetchone()
        yield bool(row and row[0])


SendLock = Callable[[str, UUID], AbstractContextManager[bool]]


def send_quick(
    *,
    store: TelegramStore,
    database_url: str,
    property_id: UUID,
    actor_id: UUID,
    bots: Any,
    status_directory: Path,
    lock: SendLock = send_lock,
    post_json: PostJson = _post_json,
    log: Callable[[str], None] = lambda line: print(line, flush=True),
) -> SendResult | None:
    """Send the Tenant helper's and the Front desk AI's answers now, from the pull job that made
    them, instead of at the send job's next run. None when the send job is sending now, or a
    problem stopped it (logged; the send job sends them as usual)."""
    try:
        with lock(database_url, property_id) as locked:
            if not locked:
                return None
            qr_store = aba_qr.PostgresAbaStore(
                database_url, property_id=property_id, actor_id=actor_id
            )
            result = run_send(
                store=store,
                api_host=bots.api_host,
                tokens=load_bot_tokens(bots.bot_token_files),
                post_json=post_json,
                app_host=bots.relay_host,
                qr_picture=qr_store.invoice_qr_picture,
                unit_photos=unit_photo_reader(database_url, property_id),
                photo_ids=PhotoIds(status_directory),
                only_codes=QUICK_TEXT_CODES,
                limit=200,
                log=log,
            )
    except psycopg.Error:
        log("telegram_quick_send:failed:database")
        return None
    except Exception as error:  # the send job sends them as usual; the pull job goes on
        log(f"telegram_quick_send:failed:{type(error).__name__}")
        return None
    if result.sent or result.failed or result.gave_up:
        log(
            f"telegram_quick_send:sent={result.sent},failed={result.failed},"
            f"gave_up={result.gave_up}"
        )
    return result


def unit_type_pictures(details: dict[str, Any], unit_photos: UnitPhotos) -> list[bytes]:
    """The JPEGs of a Unit type's photos message, in order; a photo removed since the answer
    is left out (with none left, the caption goes as text)."""
    ids = details.get("photo_ids")
    pictures: list[bytes] = []
    for photo_id in ids if isinstance(ids, list) else []:
        picture = unit_photos(str(photo_id))
        if picture:
            pictures.append(picture)
    return pictures[:MAX_GROUP]


def unit_photo_reader(database_url: str, property_id: UUID) -> UnitPhotos:
    """Reads one shown Unit type photo from the database (migration 20270908_464)."""

    def read(photo_id: str) -> bytes | None:
        try:
            UUID(photo_id)
        except ValueError:
            return None
        with psycopg.connect(database_url, connect_timeout=5) as connection:
            row = connection.execute(
                "SELECT app.front_desk_ai_photo(%s, %s)", (property_id, photo_id)
            ).fetchone()
        return bytes(row[0]) if row is not None and row[0] is not None else None

    return read


BOT_NAMES_FILE: Final = "telegram-bot-names.day"


def learn_bot_names(
    *,
    store: TelegramStore,
    api_host: str,
    tokens: dict[str, str],
    status_directory: Path,
    today: str,
    post_json: PostJson = _post_json,
    log: Callable[[str], None] = lambda line: print(line, flush=True),
) -> int:
    """Once a day, ask Telegram each bot's user name (getMe) and save it, so the app can make the
    t.me link of a QR (DL-214). Returns how many names changed."""
    marker = status_directory / BOT_NAMES_FILE
    try:
        if marker.read_text(encoding="utf-8").strip() == today:
            return 0
    except OSError:
        pass
    changed = 0
    learned = True
    for bot, token in sorted(tokens.items()):
        try:
            status, answer = post_json(f"https://{api_host}/bot{token}/getMe", {})
            document = json.loads(answer) if status == 200 else {}
            username = document["result"]["username"] if document.get("ok") else None
        except Exception:
            username = None
        if not isinstance(username, str) or not username:
            learned = False
            log(f"telegram_send:bot_name_unknown:{bot}")
            continue
        try:
            changed += store.bot_name_set(bot, username)
        except Exception:
            learned = False
            log(f"telegram_send:bot_name_not_saved:{bot}")
    if learned and tokens:
        try:
            marker.write_text(today + "\n", encoding="utf-8")
        except OSError:
            log("telegram_send:bot_names_marker_not_written")
    return changed


def invoice_documents(
    qr_store: aba_qr.GeneralQrStore, payway_documents: InvoiceDocuments | None
) -> InvoiceDocuments:
    """The PDF of each Invoice message (DL-270): with the business's own ABA QR code when one is
    saved in Settings (read at every message, so a new upload counts at once), else with its
    PayWay QR when PayWay is set up, else none (the message goes as text)."""

    def documents(outbox_id: str) -> aba_qr.InvoiceDocument | None:
        picture = qr_store.invoice_qr_picture()
        if picture is not None:
            return aba_qr.general_invoice_document(outbox_id, store=qr_store, picture=picture)
        return None if payway_documents is None else payway_documents(outbox_id)

    return documents


def main(argv: Sequence[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Send the Telegram messages waiting in the outbox")
    parser.add_argument("--config", required=True, type=Path)
    parser.add_argument("--property-id", required=True, type=UUID)
    parser.add_argument("--actor-id", required=True, type=UUID)
    args = parser.parse_args(argv)
    database_url = os.environ.get("APP_DATABASE_URL")
    if not database_url:
        parser.error("APP_DATABASE_URL is required")
    try:
        config = load_operations_config(args.config)
    except OperationsConfigError as error:
        print(f"telegram_send:config:{error}", file=sys.stderr, flush=True)
        return 2
    bots = config.telegram_bots
    if bots is None or not bots.enabled:
        print("telegram_send:not_enabled", flush=True)
        return 0
    started = utc_now()
    store = PostgresTelegramStore(
        database_url, property_id=args.property_id, actor_id=args.actor_id
    )
    tokens = load_bot_tokens(bots.bot_token_files)
    learn_bot_names(
        store=store,
        api_host=bots.api_host,
        tokens=tokens,
        status_directory=config.status_directory,
        today=format_time(utc_now())[:10],
    )
    # ABA PayWay (DL-180): the Invoice PDF with its QR, and every 10 minutes a check of the
    # open QRs (a payment ABA tells the relay about is checked by the pull job at once).
    aba: aba_qr.AbaJob | None = None
    try:
        aba = aba_qr.load_job(
            config,
            database_url=database_url,
            financial_database_url=os.environ.get("APP_FINANCIAL_DATABASE_URL"),
            property_id=args.property_id,
            actor_id=args.actor_id,
        )
    except payway.PayWayError as error:
        print(f"telegram_send:payway:{error.code}", flush=True)
        aba_broken = True
    except Exception as error:
        print(f"telegram_send:payway:{type(error).__name__}", flush=True)
        aba_broken = True
    else:
        aba_broken = False
    payway_documents: InvoiceDocuments | None = None
    if aba_broken:
        # PayWay is on but not ready: Invoice messages wait for their QR (owner: every Invoice
        # comes with its QR); the other messages go.
        def payway_documents(outbox_id: str) -> aba_qr.InvoiceDocument | None:
            raise payway.PayWayError("payway_not_ready")

    elif aba is not None:
        job = aba

        def payway_documents(outbox_id: str) -> aba_qr.InvoiceDocument | None:
            return aba_qr.invoice_document(outbox_id, store=job.store, config=job.config)

    # DL-270 (owner 23 Nov 2026): the business's own ABA QR code saved in Settings goes on every
    # Invoice, and then no PayWay QR is made. Without it the Invoice goes as before.
    qr_store = aba_qr.PostgresAbaStore(
        database_url, property_id=args.property_id, actor_id=args.actor_id
    )

    documents = invoice_documents(qr_store, payway_documents)
    # The Joint Inspection copy (DL-244) reads the signatures from the app's files folder.
    folder = os.environ.get("APP_INSPECTION_FILES_DIRECTORY")
    signature_files = InspectionFiles(folder) if folder else None

    def inspections(outbox_id: str) -> InspectionDocument | None:
        return inspection_document(outbox_id, store=store, files=signature_files)

    # One sender at a time: while the pull job sends the AI staff's answers, this run leaves the
    # messages for the next one (10 seconds later).
    with send_lock(database_url, args.property_id) as locked:
        if locked:
            result = run_send(
                store=store,
                api_host=bots.api_host,
                tokens=tokens,
                app_host=bots.relay_host,
                invoice_documents=documents,
                inspection_documents=inspections,
                qr_picture=qr_store.invoice_qr_picture,
                unit_photos=unit_photo_reader(database_url, args.property_id),
                photo_ids=PhotoIds(config.status_directory),
            )
        else:
            result = SendResult()
            print("telegram_send:busy", flush=True)
    print(
        f"telegram_send:sent={result.sent},failed={result.failed},gave_up={result.gave_up},"
        f"skipped={result.skipped},seconds={(utc_now() - started).total_seconds():.1f}",
        flush=True,
    )
    if aba is not None:
        marker = config.status_directory / "aba-payway-check.time"
        if aba_qr.check_due(marker, utc_now()):
            try:
                checked = aba_qr.check_payments(
                    store=aba.store, config=aba.config, record_payment=aba.record_payment
                )
            except Exception as error:  # tried again at the next run
                print(f"aba_check:failed:{type(error).__name__}", flush=True)
            else:
                aba_qr.mark_checked(marker, utc_now())
                print(
                    f"aba_check:checked={checked.checked},recorded={checked.recorded},"
                    f"needs_check={checked.needs_check},failed={checked.failed}",
                    flush=True,
                )
    health = store.health()
    write_status(
        config.status_directory,
        "telegram-send",
        {
            "last_run_at": format_time(utc_now()),
            "outbox_waiting": health.get("outbox_waiting", 0),
            "outbox_failing_12h": health.get("outbox_failing_12h", 0),
            "outbox_gave_up_7d": health.get("outbox_gave_up_7d", 0),
        },
    )
    return 0


if __name__ == "__main__":  # pragma: no cover
    raise SystemExit(main())
