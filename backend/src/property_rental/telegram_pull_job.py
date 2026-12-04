"""The pull job (bots plan, "The office app side"): ask the relay for what waits, open each item
with the office key, save it once, then confirm so the relay deletes it. Since DL-219 (owner 11
Nov 2026) the relay answers every message at once and the job collects the items every 150
seconds; it runs every 10 seconds for the rest (what the relay needs, Receipts, warnings).

Photos and voice notes come with their item: each is fetched, opened, checked against the
fingerprint the relay took before sealing, and kept once on the office disk by that
fingerprint (inside the encrypted backups). An item that cannot be opened or saved is not
confirmed: it stays in the relay, the run counts it as refused, and after 7 days the relay
removes it and the health page shows a warning.

After an item is saved, the handler for its bot and kind runs: "ping" to any bot answers that the
connection works (the owner's setup test); the Tenant bot answers chat messages and saves Problem
report forms (steps 2a and 2b). After each pull the job sends the relay the Tenant bot access list
and form choices when they changed, and what it needs to answer the Tenant bot while the office
is away (DL-210, telegram_offline.py). The Staff bot (step 4a) joins staff and records check-in and
card scans with the HR service actor; a card scan's photo goes to the HR files folder, not with
the Telegram photos, so the HR rule can remove it after 90 days.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import os
import re
import sys
from collections.abc import Callable, Sequence
from dataclasses import dataclass, field
from datetime import UTC, datetime, timedelta
from pathlib import Path
from typing import Any, Final, cast
from uuid import UUID

import psycopg

from property_rental import (
    aba_qr,
    accountant_ai_books_run,
    accountant_ai_month_note,
    accountant_ai_read,
    ai_manager_answer,
    ai_manager_bot,
    ai_manager_cards,
    ai_manager_report,
    ai_manager_review,
    front_desk_ai_answer,
    payway,
    report_feed,
    reports_group,
    telegram_send_job,
    tenant_helper_answer,
)
from property_rental.ai_manager_tools import PostgresAiManagerTools
from property_rental.operations_config import (
    BOT_CODES,
    OperationsConfigError,
    load_operations_config,
)
from property_rental.operations_status import format_time, utc_now, write_status
from property_rental.telegram_customer_bot import handle_customer_update
from property_rental.telegram_offline import push_offline
from property_rental.telegram_phone import normalize_phone
from property_rental.telegram_relay_client import RelayClient, RelayError, RelayItem, read_pull_key
from property_rental.telegram_seal import SealError, load_office_private_key, open_sealed
from property_rental.telegram_staff_bot import (
    close_handover_messages,
    handle_staff_form,
    handle_staff_update,
    remove_old_card_photos,
)
from property_rental.telegram_store import PostgresTelegramStore, TelegramStore
from property_rental.telegram_tenant_bot import (
    handle_tenant_form,
    handle_tenant_update,
    relay_person,
)

MEDIA_TYPES: Final = frozenset(
    {
        "image/jpeg",
        "image/png",
        "image/webp",
        "video/mp4",
        "audio/ogg",
        "audio/mpeg",
        "audio/mp4",
        "audio/webm",
    }
)
FORM_DATA_FILES: Final = {
    "TENANT": "telegram-form-data.sha256",
    "STAFF": "telegram-staff-form-data.sha256",
}
MAX_MEDIA_BYTES: Final = 20 * 1024 * 1024
# DL-219 (owner 11 Nov 2026): the relay answers every message at once, and the app collects the
# messages every 150 seconds. The job itself runs every 10 seconds, so a new QR code, an access
# list change or a new Receipt still reaches the relay or the tenant within seconds.
ITEMS_EVERY_SECONDS: Final = 150
ITEMS_FILE: Final = "telegram-items-pulled.at"
# My requests in one language, at most (the relay keeps 8192 characters for one person).
MAX_REQUESTS_CHARS: Final = 3000
BOT_NAMES: Final = {
    "CUSTOMER": "CHETANA Residence",
    "TENANT": "CHETANA Residence support",
    "STAFF": "CHETANA staff",
}


class ItemRefused(ValueError):
    """The item cannot be saved; `code` is a fixed word."""

    def __init__(self, code: str) -> None:
        super().__init__(code)
        self.code = code


Handler = Callable[[str, dict[str, Any], dict[str, Any], TelegramStore], None]


def _ping(bot: str, plain: dict[str, Any], saved: dict[str, Any], store: TelegramStore) -> None:
    message = plain.get("payload", {}).get("message")
    if not isinstance(message, dict):
        return
    text = message.get("text")
    chat = plain.get("chat_id")
    if (
        isinstance(text, str)
        and text.strip().lower() in {"ping", "/ping"}
        and isinstance(chat, int)
    ):
        answer: dict[str, Any] = {
            "bot": bot,
            "chat_id": chat,
            "text_code": "base.ping_reply",
            "language": "km" if plain.get("language_code") == "km" else "en",
            "details": {"bot": BOT_NAMES[bot]},
        }
        inbound = saved.get("inbound_id")
        if isinstance(inbound, str) and inbound:
            # One answer per saved message, kept by the outbox itself (DL-202 (B)).
            answer["dedupe_key"] = f"ping:{inbound}"
        store.queue(answer)


HANDLERS: Final[dict[str, list[Handler]]] = {
    "update": [_ping, handle_tenant_update, handle_customer_update, handle_staff_update],
    "form": [handle_tenant_form, handle_staff_form],
}


def push_form_data(
    *,
    client: RelayClient,
    store: TelegramStore,
    status_directory: Path,
    log: Callable[[str], None] = lambda line: print(line, flush=True),
) -> bool:
    """Send the relay who may open the Tenant and Staff bot forms and what the forms show. Only
    a change is sent (the relay's free plan counts writes); a failed send is tried again next
    minute. True when anything was sent."""
    sent = False
    for bot, read in (("TENANT", store.tenant_form_data), ("STAFF", store.staff_form_data)):
        data = read()
        if bot == "TENANT":
            data = _with_requests(data, store)
        fingerprint = hashlib.sha256(
            json.dumps(data, sort_keys=True, separators=(",", ":")).encode()
        ).hexdigest()
        marker = status_directory / FORM_DATA_FILES[bot]
        try:
            if marker.read_text(encoding="utf-8").strip() == fingerprint:
                continue
        except OSError:
            pass
        users = data.get("users")
        choices = data.get("choices")
        if not isinstance(users, list) or not isinstance(choices, dict):
            log(f"telegram_pull:form_data_invalid:{bot}")
            continue
        try:
            client.set_access(bot, users)
            client.set_choices(bot, choices)
        except RelayError as error:
            log(f"telegram_pull:form_data_not_sent:{bot}:{error.code}")
            continue
        status_directory.mkdir(parents=True, exist_ok=True)
        marker.write_text(fingerprint + "\n", encoding="utf-8")
        sent = True
    return sent


def _with_requests(data: dict[str, Any], store: TelegramStore) -> dict[str, Any]:
    """DL-219: each linked person's My requests and the repair waiting for Fixed or Not fixed,
    so the relay answers those at once too."""
    users = data.get("users")
    if not isinstance(users, list):
        return data
    people: list[Any] = []
    for user in users:
        person = user.get("data") if isinstance(user, dict) else None
        if isinstance(user, dict) and isinstance(user.get("id"), int) and isinstance(person, dict):
            extra = relay_person(store.tenant_my_reports(user["id"]))
            requests = extra.get("requests")
            if isinstance(requests, dict):
                extra["requests"] = {
                    language: str(lines)[:MAX_REQUESTS_CHARS]
                    for language, lines in requests.items()
                }
            user = user | {"data": person | extra}
        people.append(user)
    return data | {"users": people}


def items_due(status_directory: Path, now: datetime, every: int) -> bool:
    """True when the last collection of the relay's items is `every` seconds old or more."""
    if every <= 0:
        return True
    try:
        last = float((status_directory / ITEMS_FILE).read_text(encoding="utf-8").strip())
    except (OSError, ValueError):
        return True
    return not 0 <= now.timestamp() - last < every


def note_items(status_directory: Path, now: datetime) -> None:
    status_directory.mkdir(parents=True, exist_ok=True)
    (status_directory / ITEMS_FILE).write_text(f"{now.timestamp():.0f}\n", encoding="utf-8")


def store_media(directory: Path, sha256: str, data: bytes) -> str:
    """Keep one file by its fingerprint; a file already there is the same file."""
    relative = f"{sha256[:2]}/{sha256}"
    target = directory / relative
    if target.exists():
        return relative
    target.parent.mkdir(parents=True, exist_ok=True, mode=0o750)
    partial = target.parent / f".{sha256}.partial"
    descriptor = os.open(partial, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o640)
    try:
        with os.fdopen(descriptor, "wb") as handle:
            handle.write(data)
            handle.flush()
            os.fsync(handle.fileno())
        partial.replace(target)
    except BaseException:
        partial.unlink(missing_ok=True)
        raise
    return relative


def _int(value: object) -> int | None:
    return value if isinstance(value, int) and not isinstance(value, bool) else None


def _phone_from(payload: dict[str, Any]) -> str | None:
    message = payload.get("message")
    if not isinstance(message, dict):
        return None
    contact = message.get("contact")
    sender = message.get("from")
    if not isinstance(contact, dict) or not isinstance(sender, dict):
        return None
    # Only the person's own number counts (Telegram's "share my phone"), never a forwarded one.
    if contact.get("user_id") != sender.get("id"):
        return None
    number = contact.get("phone_number")
    return normalize_phone(number) if isinstance(number, str) else None


@dataclass
class PullResult:
    received: int = 0
    saved: int = 0
    repeated: int = 0
    refused: int = 0
    confirmed: int = 0
    refused_codes: list[str] = field(default_factory=list)
    # ABA told the relay a QR was paid (DL-180): the transactions to check with ABA now.
    aba_tran_ids: list[str] = field(default_factory=list)
    # DL-294: the batch was full, so more wait in the relay (after the server was away).
    more: bool = False


def save_item(
    item: RelayItem,
    *,
    client: RelayClient,
    key: Any,
    store: TelegramStore,
    media_directory: Path,
) -> tuple[dict[str, Any], dict[str, Any]]:
    if item.bot not in BOT_CODES:
        raise ItemRefused("unknown_bot")
    try:
        plain = json.loads(open_sealed(key, item.sealed, item.item_id))
    except SealError as error:
        raise ItemRefused("cannot_open") from error
    except (UnicodeDecodeError, json.JSONDecodeError) as error:
        raise ItemRefused("not_json") from error
    if not isinstance(plain, dict) or plain.get("v") != 1:
        raise ItemRefused("unknown_format")
    payload = plain.get("payload")
    if not isinstance(payload, dict):
        raise ItemRefused("no_payload")
    described = plain.get("media", [])
    if not isinstance(described, list) or [
        m.get("id") for m in described if isinstance(m, dict)
    ] != list(item.media_ids):
        raise ItemRefused("media_list_differs")
    media: list[dict[str, Any]] = []
    # A caretaker's card scan photo is held for the HR files folder (90-day rule), not kept
    # with the Telegram photos.
    form = payload.get("form")
    hold = item.bot == "STAFF" and isinstance(form, dict) and form.get("type") == "CARD"
    held: list[dict[str, Any]] = []
    for entry in described:
        content_type, sha256, size = (
            entry.get("content_type"),
            entry.get("sha256"),
            entry.get("size"),
        )
        if content_type not in MEDIA_TYPES or not isinstance(sha256, str) or _int(size) is None:
            raise ItemRefused("media_not_allowed")
        if not 0 < size <= MAX_MEDIA_BYTES:
            raise ItemRefused("media_too_big")
        try:
            data = open_sealed(key, client.media(entry["id"]), entry["id"])
        except SealError as error:
            raise ItemRefused("media_cannot_open") from error
        if len(data) != size or hashlib.sha256(data).hexdigest() != sha256:
            raise ItemRefused("media_fingerprint_differs")
        if hold:
            held.append({"content_type": content_type, "sha256": sha256, "data": data})
            continue
        media.append(
            {
                "sha256": sha256,
                "content_type": content_type,
                "size_bytes": size,
                "storage_path": store_media(media_directory, sha256, data),
                "width": _int(entry.get("width")),
                "height": _int(entry.get("height")),
                "duration_seconds": _int(entry.get("duration")),
                "telegram_file_unique_id": entry.get("file_unique_id"),
            }
        )
    language = plain.get("language_code")
    record = {
        "relay_item_id": item.item_id,
        "bot": item.bot,
        "kind": item.kind,
        "received_at": item.received_at,
        "update_id": _int(plain.get("update_id")),
        "telegram_user_id": _int(plain.get("telegram_user_id")),
        "chat_id": _int(plain.get("chat_id")),
        "account": {
            "language": language if language in {"km", "en"} else None,
            "phone": _phone_from(payload),
        },
        "summary": {"kind": item.kind, "media": len(media), "held_media": len(held)},
        "payload": _without_codes(payload) if item.bot == "STAFF" else payload,
        "media": media,
    }
    # What the office adds for the handlers; never saved.
    plain["office"] = {"received_at": item.received_at, "held_media": held}
    return plain, store.record_item(record)


def _without_codes(payload: dict[str, Any]) -> dict[str, Any]:
    """A Staff form as kept: the scanned QR and card texts stay out (HR keeps only their hash)."""
    form = payload.get("form")
    if not isinstance(form, dict):
        return payload
    kept = {key: value for key, value in form.items() if key not in {"qr", "card"}}
    return payload | {"form": kept}


ABA_KIND: Final = "aba"
ABA_TRAN_ID: Final = re.compile(r"[A-Za-z0-9-]{1,20}")


def aba_tran_id(item: RelayItem, key: Any) -> str | None:
    """The transaction id in ABA's message to the relay, or None when it cannot be read."""
    try:
        plain = json.loads(open_sealed(key, item.sealed, item.item_id))
    except (SealError, UnicodeDecodeError, json.JSONDecodeError):
        return None
    payload = plain.get("payload") if isinstance(plain, dict) else None
    tran_id = payload.get("tran_id") if isinstance(payload, dict) else None
    return tran_id if isinstance(tran_id, str) and ABA_TRAN_ID.fullmatch(tran_id) else None


def run_pull(
    *,
    client: RelayClient,
    key: Any,
    store: TelegramStore,
    media_directory: Path,
    hr_files_directory: Path | None = None,
    limit: int = 50,
    now: Callable[[], datetime] = utc_now,
    log: Callable[[str], None] = lambda line: print(line, flush=True),
    lane: str | None = None,
) -> PullResult:
    """Collect, save and answer what waits in the relay. `lane` "ASK" collects only the Tenant
    helper's questions (DL-273), every 10 seconds; those quick runs are not kept as pull runs."""
    started = now()
    result = PullResult()
    try:
        batch = client.pull(limit, lane)
    except RelayError as error:
        if lane is not None:
            raise
        store.record_run(
            {
                "started_at": format_time(started),
                "finished_at": format_time(now()),
                "outcome": "FAILED",
                "error_code": error.code,
            }
        )
        raise
    result.received = len(batch.items)
    result.more = result.received >= limit
    done: list[str] = []
    for item in batch.items:
        if item.kind == ABA_KIND:
            # Only a hint: the payment itself is always read from ABA's answer to our check.
            tran_id = aba_tran_id(item, key)
            if tran_id is None:
                result.refused += 1
                result.refused_codes.append("aba_unreadable")
            elif tran_id not in result.aba_tran_ids:
                result.aba_tran_ids.append(tran_id)
            done.append(item.item_id)
            continue
        try:
            plain, saved = save_item(
                item, client=client, key=key, store=store, media_directory=media_directory
            )
        except ItemRefused as refused:
            result.refused += 1
            result.refused_codes.append(refused.code)
            log(f"telegram_pull:refused:{refused.code}")
            continue
        except RelayError as error:
            result.refused += 1
            result.refused_codes.append(error.code)
            log(f"telegram_pull:refused:{error.code}")
            continue
        done.append(item.item_id)
        if saved.get("saved") is True:
            result.saved += 1
            plain["office"]["hr_files"] = str(hr_files_directory) if hr_files_directory else ""
            for handler in HANDLERS.get(item.kind, []):
                handler(item.bot, plain, saved, store)
        else:
            result.repeated += 1
    error_code: str | None = None
    try:
        result.confirmed = client.confirm(done)
    except RelayError as error:
        # The items are saved; the next pull gets them again and saves each once.
        error_code = error.code
    if lane is not None:
        if error_code:
            raise RelayError(error_code)
        return result
    store.record_run(
        {
            "started_at": format_time(started),
            "finished_at": format_time(now()),
            "outcome": "FAILED" if error_code else "OK",
            "error_code": error_code,
            "items_received": result.received,
            "items_saved": result.saved,
            "items_repeated": result.repeated,
            "items_refused": result.refused,
            "relay_waiting": batch.waiting,
            "relay_oldest_at": batch.oldest_at,
            "relay_dropped": batch.dropped,
        }
    )
    if error_code:
        raise RelayError(error_code)
    return result


def queue_warnings(store: TelegramStore) -> None:
    """The messages about unpaid Rent, Lease warnings and short-stay guest notices of this run."""
    # The unpaid-Rent notice of day 10, 20 or 25, by itself from 09:00 (DL-237). It comes
    # first, so the same run queues its message.
    store.rent_notices_run()
    # Each Rent notice, termination letter and Lease warning, to the Lease's links (DL-217).
    store.warnings_queue()
    # Short-stay guests: the check-out reminder, the late check-out notice, a charge still
    # unpaid, and what staff wrote that was not sent yet (DL-238).
    store.short_stay_notices_run()
    # Housekeeping tasks due today and never given to anyone go to the cleaner with the fewest
    # tasks, who gets them in the Staff bot (DL-242).
    store.housekeeping_auto_assign()


# The relay refused this office's pull key (DL-286): another office, the cloud server or the
# Mac test app, now holds the relay. The Mac's bot loop stops on it instead of trying every 10
# seconds; the cloud server's health check sends the Owner an alert.
RELAY_REFUSED_EXIT_CODE: Final = 3


def failed_exit_code(code: str) -> int:
    return RELAY_REFUSED_EXIT_CODE if code == "relay_refused_signature" else 1


def main(argv: Sequence[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Pull what waits in the Telegram relay")
    parser.add_argument("--config", required=True, type=Path)
    parser.add_argument("--property-id", required=True, type=UUID)
    parser.add_argument("--actor-id", required=True, type=UUID)
    # The HR service actor the Staff bot calls the HR functions with; empty while not set up.
    parser.add_argument("--service-actor-id", default="", type=str)
    # DL-219: collect the relay's items every 150 seconds; 0 collects them on every run.
    parser.add_argument("--items-every", default=ITEMS_EVERY_SECONDS, type=int)
    args = parser.parse_args(argv)
    try:
        service_actor = UUID(args.service_actor_id) if args.service_actor_id else None
    except ValueError:
        parser.error("--service-actor-id is not a UUID")
    hr_folder = os.environ.get("APP_HR_FILES_DIRECTORY")
    hr_files = Path(hr_folder) if hr_folder else None
    database_url = os.environ.get("APP_DATABASE_URL")
    if not database_url:
        parser.error("APP_DATABASE_URL is required")
    try:
        config = load_operations_config(args.config)
    except OperationsConfigError as error:
        print(f"telegram_pull:config:{error}", file=sys.stderr, flush=True)
        return 2
    bots = config.telegram_bots
    if bots is None or not bots.enabled:
        print("telegram_pull:not_enabled", flush=True)
        return 0
    store = PostgresTelegramStore(
        database_url,
        property_id=args.property_id,
        actor_id=args.actor_id,
        service_actor_id=service_actor,
    )
    started = utc_now()
    status: dict[str, object] = {"last_run_at": format_time(started)}
    try:
        client = RelayClient(bots.relay_host, read_pull_key(bots.relay_pull_key_file))
        key = load_office_private_key(bots.office_private_key_file)
        # The Tenant helper's and the Front desk AI's questions (DL-273, DL-279): on every run
        # (every 10 seconds) while either is on, first, so their answers go out quickly. DL-290:
        # the Staff bot's answer buttons and reply-box answers too, while the AI Manager is on.
        asked: PullResult | None = None
        if bots.bot_token_files.keys() & {"TENANT", "CUSTOMER", "STAFF"}:
            asked = run_asks(
                client=client,
                key=key,
                store=store,
                media_directory=bots.media_directory,
                hr_files_directory=hr_files,
            )
        result = PullResult()
        if items_due(config.status_directory, started, args.items_every):
            result = run_pull(
                client=client,
                key=key,
                store=store,
                media_directory=bots.media_directory,
                hr_files_directory=hr_files,
            )
            # DL-294: after a stop, a full batch means more wait: the next run (10 seconds
            # later) collects again, not 150 seconds later.
            if not result.more:
                note_items(config.status_directory, started)
            if result.aba_tran_ids:
                check_aba(
                    config, database_url, args.property_id, args.actor_id, result.aba_tran_ids
                )
        # The Tenant helper answers the waiting questions (DL-272), on every run.
        helped: tenant_helper_answer.AnswerResult | None = None
        if "TENANT" in bots.bot_token_files:
            helped = run_tenant_helper(
                tenant_helper_answer.PostgresTenantHelperStore(
                    database_url, args.property_id, args.actor_id
                ),
                lambda: ai_manager_answer.claude_client(
                    ai_manager_answer.read_api_key(bots.ai_manager_api_key_file)
                ),
            )
        # The Front desk AI answers the new customers' waiting questions (DL-278), on every run.
        fronted: front_desk_ai_answer.AnswerResult | None = None
        if "CUSTOMER" in bots.bot_token_files:
            fronted = run_front_desk_ai(
                front_desk_ai_answer.PostgresFrontDeskStore(
                    database_url, args.property_id, args.actor_id, client
                ),
                lambda: ai_manager_answer.claude_client(
                    ai_manager_answer.read_api_key(bots.ai_manager_api_key_file)
                ),
            )
        # Their answers (a tapped "Pay with ABA QR" too) go now, not at the send job's next run
        # (owner 28 Nov 2026: the QR came after more than 20 seconds).
        if answers_waiting(asked, helped, fronted):
            telegram_send_job.send_quick(
                store=store,
                database_url=database_url,
                property_id=args.property_id,
                actor_id=args.actor_id,
                bots=bots,
                status_directory=config.status_directory,
            )
        # The Owner's AI Manager bot (DL-264): its items on every run (every 10 seconds).
        if "MANAGER" in bots.bot_token_files:
            answerer = manager_answerer(
                bots,
                database_url,
                args.property_id,
                args.actor_id,
                config.status_directory,
            )
            run_manager(
                client=client,
                key=key,
                store=ai_manager_answer.PostgresAiManagerAnswerStore(
                    database_url, args.property_id
                ),
                status_directory=config.status_directory,
                answer=answerer,
                tap=answerer.tap,
                group=answerer.group,
            )
        # The Accountant AI reads the bills waiting on Expense forms (DL-281), on every run.
        run_bill_readings(
            accountant_ai_read.PostgresBillReaderStore(
                database_url, args.property_id, args.actor_id
            ),
            lambda: ai_manager_answer.claude_client(
                ai_manager_answer.read_api_key(bots.ai_manager_api_key_file)
            ),
        )
        # The Accountant AI's Books check night run (DL-282): once a night from 02:00.
        run_books_check(
            accountant_ai_books_run.PostgresBooksRunStore(
                database_url, args.property_id, args.actor_id
            ),
            lambda: ai_manager_answer.claude_client(
                ai_manager_answer.read_api_key(bots.ai_manager_api_key_file)
            ),
        )
        # The Accountant AI's month note of a month just closed (DL-283), on every run.
        run_month_note(
            accountant_ai_month_note.PostgresMonthNoteStore(
                database_url, args.property_id, args.actor_id
            ),
            lambda: ai_manager_answer.claude_client(
                ai_manager_answer.read_api_key(bots.ai_manager_api_key_file)
            ),
        )
        store.remove_old_payloads()
        store.tenant_end_finished_links()
        store.remove_old_link_attempts()
        store.visit_reminders()
        # The Invoice reminder 3 days before the due date (DL-211).
        store.invoice_reminders()
        # Each new Receipt to the people linked to its Lease or stay (DL-215).
        store.receipts_queue()
        # The copy of each Done Joint Inspection to the people linked to its Lease (DL-244).
        store.joint_inspections_queue()
        queue_warnings(store)
        # DL-290: new hand-overs to the Front desk on duty, late ones to the Manager, and the
        # Front desk's messages of answered ones say who answered.
        run_handovers(store, bots)
        store.visit_requests_remove_old()
        # The 18:00 summary of the staff checklists for the Authorizers, once a day.
        store.staff_daily_summary()
        if service_actor is not None:
            remove_old_card_photos(store, hr_files)
            # The 09:00 reminder of the staff tasks due today (DL-289), even with the AI
            # Manager off.
            store.staff_task_reminders()
        push_form_data(client=client, store=store, status_directory=config.status_directory)
        push_offline(
            client=client,
            store=store,
            relay_host=bots.relay_host,
            link_key_file=bots.link_check_key_file,
            status_directory=config.status_directory,
        )
    except (RelayError, SealError) as error:
        code = error.code if isinstance(error, RelayError) else "office_key_unreadable"
        print(f"telegram_pull:failed:{code}", file=sys.stderr, flush=True)
        status.update({"last_outcome": "failed", "last_error": code})
        _write(config.status_directory, status, store)
        return failed_exit_code(code)
    print(
        f"telegram_pull:received={result.received},saved={result.saved},"
        f"repeated={result.repeated},refused={result.refused},"
        f"seconds={(utc_now() - started).total_seconds():.1f}",
        flush=True,
    )
    status.update({"last_outcome": "ok", "last_success_at": format_time(utc_now())})
    _write(config.status_directory, status, store)
    return 0


def run_handovers(
    store: TelegramStore,
    bots: Any,
    log: Callable[[str], None] = lambda line: print(line, flush=True),
) -> None:
    """The Front desk hand-over (DL-290). A failure is logged and tried again on the next run;
    it never stops the other work."""
    try:
        store.front_desk_handovers_send()
    except psycopg.Error:
        log("front_desk_handover:send_failed")
    token = (
        telegram_send_job.load_bot_tokens({"STAFF": bots.bot_token_files["STAFF"]}).get("STAFF")
        if "STAFF" in bots.bot_token_files
        else None
    )
    if token is None:
        return

    def edit(chat: int, message_id: int, text: str) -> int:
        try:
            status, _ = telegram_send_job._post_json(
                f"https://{bots.api_host}/bot{token}/editMessageText",
                {
                    "chat_id": chat,
                    "message_id": message_id,
                    "text": text,
                    "reply_markup": {"inline_keyboard": []},
                },
            )
        except OSError:
            return 0
        return status

    try:
        close_handover_messages(store, edit)
    except psycopg.Error:
        log("front_desk_handover:close_failed")


def answers_waiting(
    asked: PullResult | None,
    helped: tenant_helper_answer.AnswerResult | None,
    fronted: front_desk_ai_answer.AnswerResult | None,
) -> bool:
    """True when this run gave the Tenant helper or the Front desk AI something to answer: a
    question or a tap collected (answered at once, like "Pay with ABA QR"), or an AI answer."""
    return bool(
        (asked is not None and asked.saved)
        or (helped is not None and (helped.answered or helped.handed_over or helped.limited))
        or (
            fronted is not None
            and (fronted.answered or fronted.handed_over or fronted.cards or fronted.limited)
        )
    )


def run_asks(
    *,
    client: RelayClient,
    key: Any,
    store: TelegramStore,
    media_directory: Path,
    hr_files_directory: Path | None = None,
    log: Callable[[str], None] = lambda line: print(line, flush=True),
) -> PullResult | None:
    """Collect the Tenant helper's and the Front desk AI's questions while the Owner has either
    on (DL-273, DL-279). Collecting tells the relay the office is open, so it says "Checking..."
    and not that the office is closed. A failure here is logged and tried again in 10 seconds; it
    never stops the other work."""
    try:
        # DL-290: the AI Manager's Staff bot buttons and reply-box answers come in this lane too.
        if not (store.tenant_helper_on() or store.front_desk_ai_on() or store.ai_manager_on()):
            return None
        result = run_pull(
            client=client,
            key=key,
            store=store,
            media_directory=media_directory,
            hr_files_directory=hr_files_directory,
            log=log,
            lane="ASK",
        )
    except RelayError as error:
        log(f"tenant_helper_asks:failed:{error.code}")
        return None
    except psycopg.Error:
        log("tenant_helper_asks:failed:database")
        return None
    if result.received:
        log(f"tenant_helper_asks:received={result.received},saved={result.saved}")
    return result


def run_tenant_helper(
    store: tenant_helper_answer.TenantHelperStore,
    client: Callable[[], Any | None],
    now: Callable[[], datetime] = utc_now,
    log: Callable[[str], None] = lambda line: print(line, flush=True),
) -> tenant_helper_answer.AnswerResult | None:
    """Reply to the Tenant helper's waiting questions (DL-272). A failure is logged and tried
    again in 10 seconds; it never stops the other work."""
    try:
        result = tenant_helper_answer.answer_questions(
            store=store, client=client, now=now(), log=log
        )
    except psycopg.Error:
        log("tenant_helper_answer:failed:database")
        return None
    if result.answered or result.handed_over or result.limited or result.failed:
        log(
            f"tenant_helper_answer:answered={result.answered},handed_over={result.handed_over},"
            f"limited={result.limited},failed={result.failed}"
        )
    return result


def run_front_desk_ai(
    store: front_desk_ai_answer.FrontDeskStore,
    client: Callable[[], Any | None],
    now: Callable[[], datetime] = utc_now,
    log: Callable[[str], None] = lambda line: print(line, flush=True),
) -> front_desk_ai_answer.AnswerResult | None:
    """Reply to the Front desk AI's waiting questions (DL-278). A failure is logged and tried
    again in 10 seconds; it never stops the other work."""
    try:
        result = front_desk_ai_answer.answer_questions(
            store=store, client=client, now=now(), log=log
        )
    except psycopg.Error:
        log("front_desk_ai_answer:failed:database")
        return None
    if result.answered or result.handed_over or result.limited or result.failed:
        log(
            f"front_desk_ai_answer:answered={result.answered},cards={result.cards},"
            f"handed_over={result.handed_over},limited={result.limited},failed={result.failed}"
        )
    # The 12-month clean-up of the saved chats (owner: kept 12 months, then deleted), each run
    # like the other clean-ups here; it finds nothing to delete almost every time.
    try:
        removed = store.remove_old_chats(now())
    except psycopg.Error:
        log("front_desk_ai_answer:clean_up_failed:database")
    else:
        if removed:
            log(f"front_desk_ai_answer:removed_old={removed}")
    return result


def run_bill_readings(
    store: accountant_ai_read.BillReaderStore,
    client: Callable[[], Any | None],
    now: Callable[[], datetime] = utc_now,
    log: Callable[[str], None] = lambda line: print(line, flush=True),
) -> accountant_ai_read.ReadResult | None:
    """Read the bills waiting on Expense forms (DL-281). A failure is logged and tried again in 10
    seconds; it never stops the other work."""
    try:
        result = accountant_ai_read.read_bills(store=store, client=client, now=now(), log=log)
    except psycopg.Error:
        log("accountant_ai_read:failed:database")
        return None
    if result.read or result.unreadable or result.failed:
        log(
            f"accountant_ai_read:read={result.read},unreadable={result.unreadable},"
            f"failed={result.failed}"
        )
    # Readings are kept 12 months; photos never sent with a form go after 30 days.
    try:
        readings, photos = store.clean_up(now())
    except psycopg.Error:
        log("accountant_ai_read:clean_up_failed:database")
    else:
        if readings or photos:
            log(f"accountant_ai_read:removed_readings={readings},removed_photos={photos}")
    return result


def run_books_check(
    store: accountant_ai_books_run.BooksRunStore,
    client: Callable[[], Any | None],
    now: Callable[[], datetime] = utc_now,
    log: Callable[[str], None] = lambda line: print(line, flush=True),
) -> accountant_ai_books_run.BooksRunResult | None:
    """The Books check night run (DL-282): the database starts it once a night from 02:00 and
    answers nothing at other times. A failure is logged and tried again in 10 seconds; it never
    stops the other work."""
    try:
        result = accountant_ai_books_run.check_books(store=store, client=client, now=now(), log=log)
    except psycopg.Error:
        log("accountant_ai_books:failed:database")
        return None
    if result is not None:
        log(
            f"accountant_ai_books:{result.status.lower()}:fix={result.fix},check={result.check},"
            f"info={result.info},asked={result.asked},reasons={result.reasons}"
            + (f",why={result.why}" if result.why else "")
        )
        # Night runs are kept 12 months; once a night is enough.
        try:
            removed = store.purge(now())
        except psycopg.Error:
            log("accountant_ai_books:clean_up_failed:database")
        else:
            if removed:
                log(f"accountant_ai_books:removed_runs={removed}")
    return result


def run_month_note(
    store: accountant_ai_month_note.MonthNoteStore,
    client: Callable[[], Any | None],
    now: Callable[[], datetime] = utc_now,
    log: Callable[[str], None] = lambda line: print(line, flush=True),
) -> accountant_ai_month_note.MonthNoteResult | None:
    """The month note (DL-283): the database starts one when a month was just closed or the Owner
    tapped "Write again", and answers nothing at other times. A failure is logged and tried again
    in 10 seconds; it never stops the other work."""
    try:
        result = accountant_ai_month_note.write_month_note(
            store=store, client=client, now=now(), log=log
        )
    except psycopg.Error:
        log("accountant_ai_month_note:failed:database")
        return None
    if result is not None:
        log(
            f"accountant_ai_month_note:{result.status.lower()}:month={result.month},"
            f"numbers={result.numbers}" + (f",why={result.why}" if result.why else "")
        )
    return result


def run_manager(
    *,
    client: RelayClient,
    key: Any,
    store: ai_manager_bot.AiManagerBotStore,
    status_directory: Path,
    answer: Callable[[ai_manager_answer.AiManagerAnswerStore], None] | None = None,
    log: Callable[[str], None] = lambda line: print(line, flush=True),
    tap: ai_manager_bot.TapHandler | None = None,
    group: ai_manager_bot.GroupHandler | None = None,
) -> ai_manager_bot.CollectResult | None:
    """Collect the AI Manager bot's items, send the relay the Owner's and the Manager's accounts,
    then answer the questions and send the answers (DL-265, DL-288). A failure here is logged
    and tried again in 10 seconds; it never stops the other bots' work."""
    try:
        ai_manager_bot.push_owner(
            client=client, store=store, status_directory=status_directory, log=log
        )
        result = ai_manager_bot.collect(
            client=client, key=key, store=store, log=log, tap=tap, group=group
        )
        if answer is not None:
            answer(cast(ai_manager_answer.AiManagerAnswerStore, store))
    except RelayError as error:
        log(f"ai_manager_bot:failed:{error.code}")
        return None
    except psycopg.Error:
        log("ai_manager_bot:failed:database")
        return None
    if result.received:
        log(
            f"ai_manager_bot:received={result.received},questions={len(result.questions)},"
            f"blocked={result.blocked},skipped={result.skipped},refused={result.refused},"
            f"taps={result.taps},groups={result.groups}"
        )
    return result


class ManagerAnswerer:
    """Answers the Owner's questions with the Claude API as the Owner's app account (DL-265) and
    the Manager's as the Manager's app user (DL-288), makes the morning report and the warnings
    (DL-266) with the 07:30 and 18:00 reviews and their suggestion cards (DL-289) and FAQ
    suggestion cards (DL-290), reads the card taps, and sends and edits the app's messages with
    the AI Manager bot. It also runs the Reports group (DL-293): the group items, the posts and
    the member check."""

    def __init__(
        self,
        bots: Any,
        database_url: str,
        property_id: UUID,
        actor_id: UUID,
        status_directory: Path,
    ) -> None:
        from property_rental.telegram_send_job import load_bot_tokens

        self._bots = bots
        self._database_url = database_url
        self._property = property_id
        self._actor = actor_id
        self._status = status_directory
        self._token = load_bot_tokens({"MANAGER": bots.bot_token_files["MANAGER"]}).get("MANAGER")
        self._client = ai_manager_answer.claude_client(
            ai_manager_answer.read_api_key(bots.ai_manager_api_key_file)
        )
        self._tools = PostgresAiManagerTools(database_url)
        self._cards = ai_manager_cards.PostgresCardStore(database_url, property_id)
        self._answers = ai_manager_answer.PostgresAiManagerAnswerStore(database_url, property_id)
        self._group = reports_group.ReportsGroup(
            store=reports_group.PostgresReportsGroupStore(database_url, property_id),
            call=self._call,
            own_id=reports_group.bot_id(self._token),
            notify=self._notify_owner,
        )

    def _post(self, method: str, body: dict[str, object]) -> tuple[int, bytes]:
        from property_rental.telegram_send_job import _post_json

        return _post_json(f"https://{self._bots.api_host}/bot{self._token}/{method}", body)

    def _call(self, method: str, body: dict[str, object]) -> tuple[int, bytes]:
        """A Bot API call that keeps Telegram's answer to a refusal (DL-293)."""
        return telegram_send_job.post_json_answer(
            f"https://{self._bots.api_host}/bot{self._token}/{method}", body
        )

    def _notify_owner(self, message_id: str, body: str) -> None:
        """A notice about the Reports group to the Owner's private chat (DL-293)."""
        owner = ai_manager_bot.owner_account(self._answers.settings())
        if owner is None:
            return
        self._answers.record(
            {
                "id": message_id,
                "kind": "NOTICE",
                "chat_role": ai_manager_bot.OWNER_ROLE,
                "telegram_user_id": owner,
                "body": body,
            }
        )

    def group(self, plain: dict[str, Any], owner: int | None, manager: int | None) -> bool:
        """A group item for the Reports group (DL-293); False when it is not from a group."""
        if self._token is None:
            return False
        return self._group.handle(plain, owner, manager)

    def send(self, chat: int, text: str, /, *buttons: object) -> tuple[int, bytes]:
        body: dict[str, object] = {"chat_id": chat, "text": text}
        if buttons and isinstance(buttons[0], dict):
            # DL-290: "Write your answer" to a hand-over opens the reply box.
            body["reply_markup"] = buttons[0]
        elif buttons:
            # DL-288: the hello to the Manager carries the language buttons; DL-289: a card
            # carries Give task, Change and Not now; DL-290: a hand-over carries Reply.
            body["reply_markup"] = {"inline_keyboard": buttons[0]}
        return self._post("sendMessage", body)

    def edit(
        self, chat: int, message_id: int, text: str, buttons: list[list[dict[str, str]]]
    ) -> int:
        """Edits a card (DL-289); no buttons removes them."""
        status, _ = self._post(
            "editMessageText",
            {
                "chat_id": chat,
                "message_id": message_id,
                "text": text,
                "reply_markup": {"inline_keyboard": buttons},
            },
        )
        return status

    def tap(self, plain: dict[str, Any], owner: int | None, manager: int | None) -> bool:
        """A card tap (DL-289), the Manager's tap or answer for a hand-over, or an FAQ card tap
        (DL-290): False when the item is none of these. The Owner decides as the bot jobs' app
        account, the Manager as the Manager's app user, each in their own language."""
        handover = ai_manager_cards.parse_handover(plain, manager)
        if handover is not None:
            return self._handover(handover)
        faq = ai_manager_cards.parse_faq_tap(plain, owner, manager)
        found = ai_manager_cards.parse_tap(plain, owner, manager) if faq is None else None
        chat_role = faq.chat_role if faq else found.chat_role if found else None
        if chat_role is None:
            return False
        if self._token is None:
            print("ai_manager_cards:no_bot_token", flush=True)
            return False
        settings = self._answers.settings()
        if chat_role == ai_manager_bot.MANAGER_ROLE:
            manager_actor = settings.get("manager_actor_id")
            if not manager_actor:
                return True
            actor = UUID(str(manager_actor))
            picked = settings.get("manager_language")
            language = picked if picked in ("km", "en") else "km"
        else:
            actor, language = self._actor, "en"
        if faq is not None:
            result = ai_manager_cards.handle_faq_tap(
                tap=faq, store=self._cards, edit=self.edit, actor_id=actor, language=str(language)
            )
        elif found is not None:
            result = ai_manager_cards.handle_tap(
                tap=found,
                store=self._cards,
                edit=self.edit,
                actor_id=actor,
                language=str(language),
                today=utc_now().astimezone(ai_manager_cards.ZONE).date(),
            )
        else:
            return False
        # The notice's id comes from Telegram's id of the tap, so a tap tried again saves it once.
        callback = plain["payload"]["callback_query"]
        for number, notice in enumerate(result.notices):
            self._answers.record(
                notice | {"id": ai_manager_cards.card_id("notice", callback.get("id"), number)}
            )
        return True

    def _handover(self, found: ai_manager_cards.HandoverItem) -> bool:
        """DL-290: a tap under a hand-over is always taken; an answer in the reply box is taken
        when it answers a "Write your answer", or else it is a question to the AI Manager."""
        manager_actor = self._answers.settings().get("manager_actor_id")
        if not manager_actor:
            return found.data is not None
        try:
            result = ai_manager_cards.handle_handover(found, self._cards, UUID(str(manager_actor)))
        except psycopg.errors.InsufficientPrivilege:
            # The account is not the Manager's any more (or the AI Manager is off).
            print("ai_manager_handover:refused:not_the_manager", flush=True)
            return found.data is not None
        return found.data is not None or result != "NOT_A_REPLY"

    def __call__(self, store: ai_manager_answer.AiManagerAnswerStore) -> None:
        self.answer(store)

    def answer(self, store: ai_manager_answer.AiManagerAnswerStore) -> None:
        client, tools, token = self._client, self._tools, self._token
        actor_id, property_id, status_directory = self._actor, self._property, self._status
        database_url = self._database_url
        now = utc_now()
        answered = ai_manager_answer.answer_questions(
            store=store,
            tools=tools,
            client=client,
            actor_id=actor_id,
            property_id=property_id,
            now=now,
            asked_at=_cambodia_time,
        )
        reports = ai_manager_report.run_reports(
            store=store,
            tools=tools,
            warnings=ai_manager_report.PostgresWarningSource(database_url),
            actor_id=actor_id,
            property_id=property_id,
            now=now,
            status_directory=status_directory,
            reviews=ai_manager_review.PostgresReviewSource(database_url),
            client=client,
            cards=self._cards,
            faqs=self._cards,
            feed=report_feed.PostgresReportFeedStore(database_url, property_id),
        )
        if token is None:
            print("ai_manager_send:no_bot_token", flush=True)
            return
        # DL-293: the Reports group first, so a link found broken sends the reports privately.
        try:
            settings = store.settings()
            self._group.check_members(
                ai_manager_bot.owner_account(settings), ai_manager_bot.manager_account(settings)
            )
            self._group.post(quiet=ai_manager_report.in_quiet_hours(settings, now))
        except psycopg.Error:
            print("reports_group:failed:database", flush=True)
        sent = ai_manager_answer.deliver(store=store, send=self.send, now=now)
        # DL-289: the cards of a decided suggestion, and those nobody tapped in time, are edited.
        try:
            ai_manager_cards.close_cards(store=self._cards, edit=self.edit, actor_id=actor_id)
        except psycopg.Error:
            print("ai_manager_cards:close_failed:database", flush=True)
        # DL-290: the same for the FAQ suggestion cards.
        try:
            ai_manager_cards.close_faq_cards(store=self._cards, edit=self.edit, actor_id=actor_id)
        except psycopg.Error:
            print("ai_manager_faq:close_failed:database", flush=True)
        made = int(reports.morning_report) + int(reports.day_review) + reports.warnings
        if (
            answered.answered
            or answered.limited
            or answered.notices
            or made
            or sent.sent
            or sent.failed
            or sent.in_group
        ):
            print(
                f"ai_manager_answer:answered={answered.answered},limited={answered.limited},"
                f"notices={answered.notices},report={int(reports.morning_report)},"
                f"review={int(reports.day_review)},"
                f"warnings={reports.warnings},sent={sent.sent},failed={sent.failed},"
                f"in_group={sent.in_group}",
                flush=True,
            )


def manager_answerer(
    bots: Any, database_url: str, property_id: UUID, actor_id: UUID, status_directory: Path
) -> ManagerAnswerer:
    return ManagerAnswerer(bots, database_url, property_id, actor_id, status_directory)


def _cambodia_time(iso: str) -> str:
    """A saved time as the Owner reads it (Cambodia, UTC+7, no summer time)."""
    try:
        moment = datetime.fromisoformat(iso)
    except ValueError:
        return iso
    return (moment.astimezone(UTC) + timedelta(hours=7)).strftime("%Y-%m-%d %H:%M")


def check_aba(
    config: Any, database_url: str, property_id: UUID, actor_id: UUID, tran_ids: list[str]
) -> None:
    """Check with ABA the QRs ABA told the relay about, and record the paid ones (DL-180)."""
    try:
        job = aba_qr.load_job(
            config,
            database_url=database_url,
            financial_database_url=os.environ.get("APP_FINANCIAL_DATABASE_URL"),
            property_id=property_id,
            actor_id=actor_id,
        )
        if job is None:
            print("aba_check:not_set_up", flush=True)
            return
        checked = aba_qr.check_payments(
            store=job.store, config=job.config, record_payment=job.record_payment, only=tran_ids
        )
    except payway.PayWayError as error:
        print(f"aba_check:failed:{error.code}", flush=True)
        return
    except Exception as error:  # the 10-minute check in the send job tries again
        print(f"aba_check:failed:{type(error).__name__}", flush=True)
        return
    print(
        f"aba_check:checked={checked.checked},recorded={checked.recorded},"
        f"needs_check={checked.needs_check},failed={checked.failed}",
        flush=True,
    )


def _write(directory: Path, status: dict[str, object], store: TelegramStore) -> None:
    try:
        health = store.health()
    except Exception:
        health = {}
    status["relay_dropped"] = health.get("relay_dropped", 0)
    write_status(directory, "telegram-pull", status)


if __name__ == "__main__":  # pragma: no cover
    raise SystemExit(main())
