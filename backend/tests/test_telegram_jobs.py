"""The office side of the Telegram bots: the pull job, the send job, the relay calls, phone
numbers, the fixed texts and the health warnings (bots plan 03/11/2026, step 1)."""

from __future__ import annotations

import base64
import hashlib
import hmac
import json
from collections.abc import Iterator
from contextlib import contextmanager
from datetime import UTC, datetime, timedelta
from pathlib import Path
from types import SimpleNamespace
from typing import Any
from uuid import UUID

import psycopg
import pytest
from cryptography.hazmat.primitives.asymmetric import rsa

from property_rental import front_desk_ai_answer, telegram_relay_client, tenant_helper_answer
from property_rental.operations_status import evaluate_warnings
from property_rental.telegram_phone import normalize_phone
from property_rental.telegram_pull_job import (
    ITEMS_EVERY_SECONDS,
    PullResult,
    answers_waiting,
    items_due,
    note_items,
    queue_warnings,
    run_asks,
    run_handovers,
    run_pull,
)
from property_rental.telegram_relay_client import RelayClient, RelayError, signature
from property_rental.telegram_seal import seal_for_tests
from property_rental.telegram_send_job import load_bot_tokens, run_send, send_quick
from property_rental.telegram_store import StaffBotUnavailable
from property_rental.telegram_texts import TextError, render

PULL_KEY = bytes.fromhex("11" * 32)
NOW = 1_793_000_000
TOKEN = "123456:" + "A" * 35


@pytest.fixture(scope="module")
def office_key() -> rsa.RSAPrivateKey:
    return rsa.generate_private_key(public_exponent=65537, key_size=3072)


class FakeRelay:
    """The relay's office API, checking every signature like the real one."""

    def __init__(self, key: rsa.RSAPrivateKey) -> None:
        self.public = key.public_key()
        self.items: dict[str, dict[str, Any]] = {}
        self.media: dict[str, bytes] = {}
        self.calls: list[str] = []
        self.fail_confirm = False
        self.pushed: list[tuple[str, Any]] = []

    def add(
        self, item_id: str, plain: dict[str, Any], media: dict[str, bytes] | None = None
    ) -> None:
        media = media or {}
        for media_id, data in media.items():
            self.media[media_id] = seal_for_tests(self.public, data, media_id)
        self.items[item_id] = {
            "id": item_id,
            "bot": "TENANT",
            "kind": "update",
            "received_at": "2026-11-04T09:00:00+00:00",
            "sealed": base64.b64encode(
                seal_for_tests(self.public, json.dumps(plain).encode(), item_id)
            ).decode(),
            "media": list(media),
        }

    def transport(
        self, method: str, url: str, headers: dict[str, str], body: bytes
    ) -> tuple[int, bytes]:
        path = url.removeprefix("https://relay.example.workers.dev")
        moment = int(headers["X-Office-Time"])
        expected = signature(PULL_KEY, moment, method, path, body)
        if not hmac.compare_digest(expected, headers["X-Office-Signature"]):
            return 401, b""
        self.calls.append(f"{method} {path}")
        if path.startswith("/office/items"):
            answer = {
                "items": list(self.items.values()),
                "waiting": len(self.items),
                "oldest_at": None,
                "dropped": 2,
            }
            return 200, json.dumps(answer).encode()
        if path.startswith("/office/media/"):
            return 200, self.media[path.rsplit("/", 1)[1]]
        if (
            path.startswith(("/office/access/", "/office/choices/", "/office/offline/"))
            and method == "PUT"
        ):
            self.pushed.append((path, json.loads(body)))
            return 200, b'{"count": 1}'
        if path == "/office/confirm":
            if self.fail_confirm:
                return 503, b""
            ids = json.loads(body)["ids"]
            for item_id in ids:
                self.items.pop(item_id, None)
            return 200, json.dumps({"deleted": len(ids)}).encode()
        return 404, b""


class FakeStore:
    def __init__(self) -> None:
        self.items: dict[str, dict[str, Any]] = {}
        self.runs: list[dict[str, Any]] = []
        self.queued: list[dict[str, Any]] = []
        self.due: list[dict[str, Any]] = []
        self.attempts: list[tuple[str, str, str | None, int | None]] = []
        # The Tenant bot side (migration 20270520_282), kept in memory.
        self.languages: dict[int, str] = {}
        self.steps: dict[int, tuple[str, dict[str, Any]]] = {}
        self.replies: list[dict[str, Any]] = []
        self.reply_to: list[str | None] = []
        self.phones: set[int] = set()
        self.links: dict[int, dict[str, Any]] = {}
        self.link_answers: list[dict[str, Any]] = []
        self.link_tries: list[tuple[int, str, str]] = []
        # The Problem report forms (migration 20270521_283).
        self.form_data: dict[str, Any] = {"choices": {"types": []}, "users": []}
        self.report_answers: list[dict[str, Any]] = []
        self.reports: list[tuple[str, dict[str, Any], list[str]]] = []
        # The Tenant bot while the office is away (migration 20270708_380, DL-210).
        self.offline_data: dict[str, Any] = {"people": [], "units": {}, "alert": {}}
        self.helper = False
        self.asks: list[tuple[str, int, str]] = []
        # Tenant helper buttons (migration 20270831_458).
        self.pays: list[tuple[int, str]] = []
        self.pay_answer: dict[str, Any] = {"result": "NOT_LINKED"}
        self.drafts_sent: list[tuple[str, int, str]] = []
        self.desk_asks: list[tuple[str, int, str]] = []
        self.marked: list[tuple[str, dict[str, Any]]] = []
        self.front_desk = False
        self.relay_alerted: list[bool] = []
        # The tenant's check and My requests (migration 20270523_285).
        self.check_answers: list[dict[str, Any]] = []
        self.checks: list[tuple[int, bool]] = []
        self.my_reports: dict[str, Any] = {"result": "OK", "unit_number": "", "reports": []}
        # Contact office and FAQ (migration 20270524_286).
        self.contacts: list[tuple[str, str, int, int, str, str | None, str]] = []
        self.faq: list[dict[str, Any]] = []
        # The Customer bot (migration 20270525_287).
        self.choices: dict[str, Any] = {"today": "2026-11-05", "unit_types": [], "phone": None}
        self.inquiries: list[tuple[str, int, int, str, dict[str, Any]]] = []
        self.inquiry_answers: list[dict[str, Any]] = []
        self.reminder_runs = 0
        self.invoice_reminder_runs = 0
        self.receipt_runs = 0
        self.joint_inspection_runs = 0
        self.joint_inspections: dict[str, dict[str, Any]] = {}
        self.warning_runs = 0
        self.rent_steps: list[str] = []
        self.blocked = False
        # The Staff bot (migration 20270620_331); None is a job given no service actor.
        self.staff_ready = True
        self.staff: dict[int, dict[str, Any]] = {}
        self.staff_waiting: set[int] = set()
        self.staff_joins: list[tuple[int, str, str]] = []
        self.staff_scans: list[tuple[str, int, dict[str, Any], str]] = []
        self.staff_answers: list[dict[str, Any]] = []
        self.staff_taps: list[tuple[str, int, int, str]] = []
        self.work_taps: list[tuple[str, int, int, str]] = []
        self.work_notes: list[tuple[str, int, int, int, str]] = []
        self.work_note_answer: dict[str, Any] = {"result": "NOT_A_NOTE"}
        # DL-290: the AI Manager's questions and the Front desk hand-over in the Staff bot.
        self.question_taps: list[tuple[str, int, int, str]] = []
        self.handover_taps: list[tuple[str, int, int, str]] = []
        self.staff_replies: list[tuple[str, int, int, int, str]] = []
        self.staff_reply_answer: dict[str, Any] = {"result": "NOT_A_REPLY"}
        self.manager_on = False
        self.handovers_sent = 0
        self.handover_closing: list[dict[str, Any]] = []
        self.handovers_closed: list[tuple[str, str]] = []
        self.reminders_sent = 0
        self.staff_data: dict[str, Any] = {"choices": {}, "users": []}
        self.photos_due: list[dict[str, Any]] = []
        self.photos_removed: list[str] = []
        # The Customer and Staff bots while the office is away (migration 20270711_383, DL-213).
        self.clock: dict[str, Any] = {"timezone_name": "Asia/Phnom_Penh", "utc_offset_minutes": 420}
        self.staff_join_state = "WAITING"
        # The one-time QR (migration 20270712_384, DL-214).
        self.code_answers: list[dict[str, Any]] = []
        self.code_tries: list[tuple[int, str]] = []
        self.start_codes: list[dict[str, Any]] = []
        self.bot_names: dict[str, str] = {}

    def record_item(self, item: dict[str, Any]) -> dict[str, Any]:
        if item["relay_item_id"] in self.items:
            return {"saved": False}
        self.items[item["relay_item_id"]] = item
        return {"saved": True, "inbound_id": item["relay_item_id"]}

    def record_run(self, run: dict[str, Any]) -> None:
        self.runs.append(run)

    def queue(self, message: dict[str, Any]) -> None:
        self.queued.append(message)

    def remove_old_payloads(self) -> int:
        return 0

    def outbox_due(self, limit: int) -> list[dict[str, Any]]:
        return self.due[:limit]

    def record_attempt(
        self, outbox_id: str, outcome: str, error_code: str | None, message_id: int | None
    ) -> str:
        self.attempts.append((outbox_id, outcome, error_code, message_id))
        return outcome

    def health(self) -> dict[str, Any]:
        return {}

    def bot_state(self, bot: str, user: int) -> dict[str, Any]:
        step, data = self.steps.get(user, (None, {}))
        return {
            "language": self.languages.get(user),
            "has_phone": user in self.phones,
            "step": step,
            "data": data,
            "link": self.links.get(user),
            "blocked_until": None,
        }

    def bot_reply(
        self,
        bot: str,
        user: int,
        chat: int,
        step: str | None,
        data: dict[str, Any] | None,
        language: str,
        messages: list[dict[str, Any]],
        reply_to: str | None = None,
    ) -> None:
        self.reply_to.append(reply_to)
        if step is not None:
            self.steps[user] = (step, data or {})
        for message in messages:
            self.replies.append({"bot": bot, "chat_id": chat, "language": language, **message})

    def choose_language(self, bot: str, user: int, language: str) -> None:
        self.languages[user] = language

    def tenant_link(self, user: int, name: str, unit: str) -> dict[str, Any]:
        self.link_tries.append((user, name, unit))
        answer = self.link_answers.pop(0)
        if answer["result"] == "LINKED":
            self.links[user] = {"name": answer["name"], "unit_number": answer["unit_number"]}
        return answer

    def tenant_end_finished_links(self) -> int:
        return 0

    def remove_old_link_attempts(self) -> int:
        return 0

    def visit_reminders(self) -> int:
        self.reminder_runs += 1
        return 0

    def invoice_reminders(self) -> int:
        self.invoice_reminder_runs += 1
        return 0

    def receipts_queue(self) -> int:
        self.receipt_runs += 1
        return 0

    def joint_inspections_queue(self) -> int:
        self.joint_inspection_runs += 1
        return 0

    def joint_inspection_for_outbox(self, outbox_id: str) -> dict[str, Any] | None:
        return self.joint_inspections.get(outbox_id)

    def rent_notices_run(self) -> int:
        self.rent_steps.append("notices")
        return 0

    def warnings_queue(self) -> int:
        self.warning_runs += 1
        self.rent_steps.append("queue")
        return 0

    def short_stay_notices_run(self) -> int:
        self.rent_steps.append("short_stays")
        return 0

    def housekeeping_auto_assign(self) -> int:
        self.rent_steps.append("housekeeping")
        return 0

    def visit_requests_remove_old(self) -> int:
        return 0

    def tenant_form_data(self) -> dict[str, Any]:
        return self.form_data

    def tenant_offline_data(self) -> dict[str, Any]:
        return self.offline_data

    def offline_clock(self) -> dict[str, Any]:
        return self.clock

    def tenant_link_code(self, user: int, code: str) -> dict[str, Any]:
        self.code_tries.append((user, code))
        answer = self.code_answers.pop(0)
        if answer["result"] == "LINKED":
            self.links[user] = {"name": answer["name"], "unit_number": answer["unit_number"]}
        return answer

    def link_codes_offline(self) -> list[dict[str, Any]]:
        return self.start_codes

    def bot_name_set(self, bot: str, username: str) -> bool:
        changed = self.bot_names.get(bot) != username
        self.bot_names[bot] = username
        return changed

    def tenant_problem_report(
        self,
        inbound_id: str,
        form: dict[str, Any],
        media_ids: list[str],
        relay_alerted: bool = False,
    ) -> dict[str, Any]:
        self.reports.append((inbound_id, form, media_ids))
        self.relay_alerted.append(relay_alerted)
        return self.report_answers.pop(0)

    def tenant_report_check(self, user: int, fixed: bool) -> dict[str, Any]:
        self.checks.append((user, fixed))
        return self.check_answers.pop(0)

    def tenant_my_reports(self, user: int) -> dict[str, Any]:
        return self.my_reports

    def contact_add(
        self,
        bot: str,
        inbound_id: str,
        user: int,
        chat: int,
        language: str,
        name: str | None,
        message: str,
    ) -> dict[str, Any]:
        self.contacts.append((bot, inbound_id, user, chat, language, name, message))
        return {"result": "BLOCKED"} if self.blocked else {"result": "SAVED", "id": "c1"}

    def faq_for_bot(self, bot: str) -> list[dict[str, Any]]:
        return self.faq

    def tenant_helper_on(self) -> bool:
        return self.helper

    def tenant_helper_ask(self, inbound_id: str, user: int, words: str) -> dict[str, Any]:
        self.asks.append((inbound_id, user, words))
        if user in self.links:
            return {"result": "SAVED", "id": inbound_id, "person": "LINKED"}
        return {"result": "NOT_LINKED"}

    def tenant_helper_pay(self, user: int, number: str) -> dict[str, Any]:
        self.pays.append((user, number))
        return self.pay_answer

    def tenant_helper_report_sent(self, draft: str, user: int, report: str) -> dict[str, Any]:
        self.drafts_sent.append((draft, user, report))
        return {"result": "SENT"}

    def front_desk_ai_on(self) -> bool:
        return self.front_desk

    def front_desk_ai_ask(
        self, inbound_id: str, user: int, chat: int, sender: str | None, words: str
    ) -> dict[str, Any]:
        self.desk_asks.append((inbound_id, user, words))
        if user in self.links:
            return {"result": "TENANT", "language": "en"}
        return {"result": "SAVED", "id": inbound_id, "language": "en"}

    def front_desk_ai_mark_request(self, inbound_id: str, card: dict[str, Any]) -> None:
        self.marked.append((inbound_id, card))

    def customer_choices(self, user: int) -> dict[str, Any]:
        return self.choices

    def visit_request_add(
        self, inbound_id: str, user: int, chat: int, language: str, request: dict[str, Any]
    ) -> dict[str, Any]:
        self.inquiries.append((inbound_id, user, chat, language, dict(request)))
        return self.inquiry_answers.pop(0)

    def _staff_ready(self) -> None:
        if not self.staff_ready:
            raise StaffBotUnavailable("no service actor")

    def staff_who(self, user: int) -> dict[str, Any]:
        self._staff_ready()
        if user in self.staff:
            return {"linked": True, **self.staff[user]}
        return {"linked": False, "waiting": user in self.staff_waiting}

    def staff_task_tap(self, inbound_id: str, user: int, chat: int, data: str) -> dict[str, Any]:
        self._staff_ready()
        self.staff_taps.append((inbound_id, user, chat, data))
        return {"result": "DONE"}

    def staff_work_tap(self, inbound_id: str, user: int, chat: int, data: str) -> dict[str, Any]:
        self._staff_ready()
        self.work_taps.append((inbound_id, user, chat, data))
        return {"result": "DONE"}

    def staff_work_note(
        self, inbound_id: str, user: int, chat: int, reply_to: int, text: str
    ) -> dict[str, Any]:
        self._staff_ready()
        self.work_notes.append((inbound_id, user, chat, reply_to, text))
        return self.work_note_answer

    def staff_question_tap(
        self, inbound_id: str, user: int, chat: int, data: str
    ) -> dict[str, Any]:
        self._staff_ready()
        self.question_taps.append((inbound_id, user, chat, data))
        return {"result": "SAVED"}

    def staff_handover_tap(
        self, inbound_id: str, user: int, chat: int, data: str
    ) -> dict[str, Any]:
        self._staff_ready()
        self.handover_taps.append((inbound_id, user, chat, data))
        return {"result": "ASKED"}

    def staff_reply(
        self, inbound_id: str, user: int, chat: int, reply_to: int, text: str
    ) -> dict[str, Any]:
        self._staff_ready()
        self.staff_replies.append((inbound_id, user, chat, reply_to, text))
        return self.staff_reply_answer

    def ai_manager_on(self) -> bool:
        return self.manager_on

    def front_desk_handovers_send(self) -> int:
        self.handovers_sent += 1
        return 0

    def front_desk_handover_closing(self) -> list[dict[str, Any]]:
        return self.handover_closing

    def front_desk_handover_closed(self, send_id: str, outcome: str) -> bool:
        self.handovers_closed.append((send_id, outcome))
        return True

    def staff_task_reminders(self) -> int:
        self._staff_ready()
        self.reminders_sent += 1
        return 0

    def staff_join(self, user: int, name: str, phone: str) -> dict[str, Any]:
        self._staff_ready()
        self.staff_joins.append((user, name, phone))
        if self.staff_join_state == "LINKED":
            self.staff[user] = {"name_km": name}
            return {"ok": True, "state": "LINKED"}
        self.staff_waiting.add(user)
        return {"ok": True, "state": "WAITING", "request_id": "r1"}

    def staff_check(self, user: int, scan: dict[str, Any], at: str) -> dict[str, Any]:
        self._staff_ready()
        self.staff_scans.append(("CHECK", user, scan, at))
        return self.staff_answers.pop(0)

    def staff_card(self, user: int, scan: dict[str, Any], at: str) -> dict[str, Any]:
        self._staff_ready()
        self.staff_scans.append(("CARD", user, scan, at))
        return self.staff_answers.pop(0)

    def staff_photos_due(self) -> list[dict[str, Any]]:
        return self.photos_due

    def staff_photo_removed(self, file_id: str) -> None:
        self.photos_removed.append(file_id)

    def staff_form_data(self) -> dict[str, Any]:
        return self.staff_data

    def staff_problem_report(
        self,
        inbound_id: str,
        form: dict[str, Any],
        media_ids: list[str],
        relay_alerted: bool = False,
    ) -> dict[str, Any]:
        self.relay_alerted.append(relay_alerted)
        self.staff_scans.append(("REPORT", 0, {"form": form, "media": media_ids}, inbound_id))
        return self.staff_answers.pop(0)

    def staff_close_job(
        self, inbound_id: str, form: dict[str, Any], media_ids: list[str]
    ) -> dict[str, Any]:
        self.staff_scans.append(("CLOSE", 0, {"form": form, "media": media_ids}, inbound_id))
        return self.staff_answers.pop(0)

    def staff_meter_readings(
        self, inbound_id: str, form: dict[str, Any], media_ids: list[str]
    ) -> dict[str, Any]:
        self.staff_scans.append(("METER", 0, {"form": form, "media": media_ids}, inbound_id))
        return self.staff_answers.pop(0)

    def staff_meter_check(
        self, inbound_id: str, form: dict[str, Any], media_ids: list[str]
    ) -> dict[str, Any]:
        self.staff_scans.append(("METER_CHECK", 0, {"form": form, "media": media_ids}, inbound_id))
        return self.staff_answers.pop(0)

    def staff_checklist(
        self, inbound_id: str, form: dict[str, Any], media_ids: list[str]
    ) -> dict[str, Any]:
        self.staff_scans.append(("CHECKLIST", 0, {"form": form, "media": media_ids}, inbound_id))
        return self.staff_answers.pop(0)

    def staff_patrol(
        self, inbound_id: str, form: dict[str, Any], media_ids: list[str]
    ) -> dict[str, Any]:
        self.staff_scans.append(("PATROL", 0, {"form": form, "media": media_ids}, inbound_id))
        return self.staff_answers.pop(0)

    def staff_daily_summary(self) -> int:
        return 0

    def staff_unit_check(
        self, inbound_id: str, form: dict[str, Any], media_ids: list[str]
    ) -> dict[str, Any]:
        self.staff_scans.append(("UNIT_CHECK", 0, {"form": form, "media": media_ids}, inbound_id))
        return self.staff_answers.pop(0)

    def staff_maintenance_check(
        self, inbound_id: str, form: dict[str, Any], media_ids: list[str]
    ) -> dict[str, Any]:
        self.staff_scans.append(("MAINT_CHECK", 0, {"form": form, "media": media_ids}, inbound_id))
        return self.staff_answers.pop(0)


def _client(relay: FakeRelay) -> RelayClient:
    return RelayClient(
        "relay.example.workers.dev", PULL_KEY, transport=relay.transport, clock=lambda: NOW
    )


def _update(text: str, update_id: int = 10, **message: Any) -> dict[str, Any]:
    return {
        "v": 1,
        "update_id": update_id,
        "telegram_user_id": 777,
        "chat_id": 777,
        "language_code": "km",
        "payload": {
            "update_id": update_id,
            "message": {"from": {"id": 777}, "chat": {"id": 777}, "text": text, **message},
        },
        "media": [],
    }


def test_pull_saves_each_item_once_keeps_photos_and_confirms(
    office_key: rsa.RSAPrivateKey, tmp_path: Path
) -> None:
    relay, store = FakeRelay(office_key), FakeStore()
    photo = b"\xff\xd8\xff photo bytes"
    plain = _update("water leak", 11)
    plain["media"] = [
        {
            "id": "media-0001",
            "content_type": "image/jpeg",
            "sha256": hashlib.sha256(photo).hexdigest(),
            "size": len(photo),
            "width": 1280,
            "height": 960,
            "file_unique_id": "AQADabc",
        }
    ]
    relay.add("item-0001", plain, {"media-0001": photo})
    relay.add("item-0002", _update("ping", 12))
    result = run_pull(
        client=_client(relay), key=office_key, store=store, media_directory=tmp_path, log=print
    )
    assert (result.received, result.saved, result.refused) == (2, 2, 0)
    assert relay.items == {}
    saved = store.items["item-0001"]
    assert saved["media"][0]["storage_path"].endswith(hashlib.sha256(photo).hexdigest())
    assert (tmp_path / saved["media"][0]["storage_path"]).read_bytes() == photo
    assert saved["account"] == {"language": "km", "phone": None}
    # "ping" is the owner's setup test: the bot answers that the connection works.
    assert store.queued == [
        {
            "bot": "TENANT",
            "chat_id": 777,
            "text_code": "base.ping_reply",
            "language": "km",
            "details": {"bot": "CHETANA Residence support"},
            # The answer names the message it answers, so the outbox keeps it once (DL-202 (B)).
            "dedupe_key": "ping:item-0002",
        }
    ]
    run = store.runs[-1]
    assert run["outcome"] == "OK" and run["relay_dropped"] == 2 and run["items_saved"] == 2

    # The same items again (the office was not able to confirm): saved once, no new reply.
    relay.add("item-0002", _update("ping", 12))
    again = run_pull(client=_client(relay), key=office_key, store=store, media_directory=tmp_path)
    assert (again.saved, again.repeated) == (0, 1)
    assert len(store.queued) == 1


def test_each_run_makes_the_rent_notices_before_it_queues_the_messages() -> None:
    # DL-237: the notice the app records by itself goes to the tenant in the same run.
    store = FakeStore()
    queue_warnings(store)
    # DL-238: the short-stay guest notices run in the same step, after the Lease messages; DL-242:
    # then the Housekeeping tasks are given out.
    assert store.rent_steps == ["notices", "queue", "short_stays", "housekeeping"]


def test_an_item_that_cannot_be_opened_or_whose_photo_changed_stays_in_the_relay(
    office_key: rsa.RSAPrivateKey, tmp_path: Path
) -> None:
    relay, store = FakeRelay(office_key), FakeStore()
    other = rsa.generate_private_key(public_exponent=65537, key_size=3072)
    stranger = FakeRelay(other)
    stranger.add("item-0009", _update("hi"))
    relay.items["item-0009"] = stranger.items["item-0009"]
    plain = _update("photo", 13)
    plain["media"] = [
        {"id": "media-0002", "content_type": "image/jpeg", "sha256": "0" * 64, "size": 5}
    ]
    relay.add("item-0003", plain, {"media-0002": b"12345"})
    result = run_pull(client=_client(relay), key=office_key, store=store, media_directory=tmp_path)
    assert result.refused == 2
    assert sorted(result.refused_codes) == ["cannot_open", "media_fingerprint_differs"]
    assert set(relay.items) == {"item-0009", "item-0003"}
    assert store.items == {}
    assert not any(tmp_path.rglob("*"))


def test_a_shared_phone_counts_only_when_it_is_the_persons_own(
    office_key: rsa.RSAPrivateKey, tmp_path: Path
) -> None:
    relay, store = FakeRelay(office_key), FakeStore()
    relay.add(
        "item-0004",
        _update("", 14, contact={"user_id": 777, "phone_number": "855 12 345 678"}),
    )
    relay.add(
        "item-0005",
        _update("", 15, contact={"user_id": 999, "phone_number": "+85599111222"}),
    )
    run_pull(client=_client(relay), key=office_key, store=store, media_directory=tmp_path)
    assert store.items["item-0004"]["account"]["phone"] == "+85512345678"
    assert store.items["item-0005"]["account"]["phone"] is None


def test_a_failed_pull_or_confirm_is_recorded_with_a_fixed_code(
    office_key: rsa.RSAPrivateKey, tmp_path: Path
) -> None:
    relay, store = FakeRelay(office_key), FakeStore()
    wrong = RelayClient(
        "relay.example.workers.dev",
        bytes.fromhex("22" * 32),
        transport=relay.transport,
        clock=lambda: NOW,
    )
    with pytest.raises(RelayError) as refused:
        run_pull(client=wrong, key=office_key, store=store, media_directory=tmp_path)
    assert refused.value.code == "relay_refused_signature"
    assert store.runs[-1]["outcome"] == "FAILED"
    assert store.runs[-1]["error_code"] == "relay_refused_signature"

    relay.add("item-0006", _update("hello", 16))
    relay.fail_confirm = True
    with pytest.raises(RelayError):
        run_pull(client=_client(relay), key=office_key, store=store, media_directory=tmp_path)
    assert "item-0006" in store.items
    assert store.runs[-1]["error_code"] == "relay_http_503"


def test_send_job_sends_records_and_reports_fixed_codes() -> None:
    store = FakeStore()
    store.due = [
        {
            "id": "m1",
            "bot": "TENANT",
            "chat_id": 777,
            "text_code": "base.ping_reply",
            "language": "en",
            "details": {"bot": "CHETANA Residence support"},
            "buttons": None,
        },
        {
            "id": "m2",
            "bot": "TENANT",
            "chat_id": 778,
            "text_code": "base.ping_reply",
            "language": "km",
            "details": {"bot": "x"},
            "buttons": None,
        },
        {
            "id": "m3",
            "bot": "STAFF",
            "chat_id": 779,
            "text_code": "base.ping_reply",
            "language": "km",
            "details": {"bot": "x"},
            "buttons": None,
        },
        {
            "id": "m4",
            "bot": "TENANT",
            "chat_id": 780,
            "text_code": "no.such_text",
            "language": "km",
            "details": {},
            "buttons": None,
        },
    ]
    posts: list[tuple[str, dict[str, Any]]] = []

    def post(address: str, body: dict[str, Any]) -> tuple[int, bytes]:
        posts.append((address, body))
        if body["chat_id"] == 778:
            return 403, b""
        return 200, json.dumps({"ok": True, "result": {"message_id": 55}}).encode()

    result = run_send(
        store=store,
        api_host="api.telegram.org",
        tokens={"TENANT": TOKEN},
        post_json=post,
        log=print,
    )
    assert (result.sent, result.failed, result.skipped) == (1, 2, 1)
    assert store.attempts == [
        ("m1", "SENT", None, 55),
        ("m2", "FAILED", "telegram_blocked_by_person", None),
        ("m4", "FAILED", "text_unknown", None),
    ]
    assert posts[0][0] == f"https://api.telegram.org/bot{TOKEN}/sendMessage"
    assert posts[0][1]["text"].startswith("✅ The office app received your message")


def test_an_invoice_and_its_reminder_read_as_the_tenant_gets_them() -> None:
    """DL-211: the Invoice message and the reminder, from what the database queues."""
    details = {
        "number": "INV-2026-0042",
        "unit": "Unit 305",
        "list": "• Monthly Rent: $350.00\n• Water: $4.50",
        "total": "$354.50",
        "to_pay": "$354.50",
        "due": "05/12/2026",
    }
    store = FakeStore()
    store.due = [
        {
            "id": f"i{number}",
            "bot": "TENANT",
            "chat_id": 777,
            "text_code": code,
            "language": language,
            "details": details,
            "buttons": None,
        }
        for number, (code, language) in enumerate(
            [
                ("tenant.invoice", "en"),
                ("tenant.invoice_reminder", "en"),
                ("tenant.invoice_paid", "en"),
                ("tenant.invoice", "km"),
            ]
        )
    ]
    posts: list[dict[str, Any]] = []

    def post(address: str, body: dict[str, Any]) -> tuple[int, bytes]:
        posts.append(body)
        return 200, json.dumps({"ok": True, "result": {"message_id": 9}}).encode()

    result = run_send(
        store=store, api_host="api.telegram.org", tokens={"TENANT": TOKEN}, post_json=post
    )
    assert result.sent == 4
    invoice, reminder, paid, khmer = (body["text"] for body in posts)
    assert invoice.startswith("🧾 New Invoice INV-2026-0042\nUnit 305")
    assert "• Water: $4.50" in invoice and "To pay: $354.50" in invoice
    assert "Due date: 05/12/2026" in invoice
    assert reminder.startswith("⏰ Reminder: Invoice INV-2026-0042 for Unit 305 is due on 05/12")
    assert "Already paid in full" in paid and "To pay" not in paid
    assert "INV-2026-0042" in khmer and "$354.50" in khmer
    assert all("reply_markup" not in body for body in posts)


def test_bot_keys_are_read_only_when_they_look_like_keys(tmp_path: Path) -> None:
    good, placeholder = tmp_path / "tenant", tmp_path / "staff"
    good.write_text(TOKEN + "\n")
    placeholder.write_text("REPLACE_ME")
    tokens = load_bot_tokens(
        {"TENANT": good, "STAFF": placeholder, "CUSTOMER": tmp_path / "missing"}
    )
    assert tokens == {"TENANT": TOKEN}


@pytest.mark.parametrize(
    ("given", "expected"),
    [
        ("012 345 678", "+85512345678"),
        ("+855 12 345 678", "+85512345678"),
        ("85512345678", "+85512345678"),
        ("+855012345678", "+85512345678"),
        ("0085512345678", "+85512345678"),
        ("+66 81 234 5678", "+66812345678"),
        ("hello", None),
        ("", None),
        ("+12", None),
    ],
)
def test_phone_numbers_in_one_format(given: str, expected: str | None) -> None:
    assert normalize_phone(given) == expected


def test_texts_fill_only_their_own_fields() -> None:
    text = render("base.ping_reply", "km", {"bot": "CHETANA", "phone": "+85512345678"})
    assert "CHETANA" in text and "+855" not in text
    with pytest.raises(TextError):
        render("base.ping_reply", "km", {})
    with pytest.raises(TextError):
        render("missing.code", "km", {})


def test_signed_calls_match_the_relay_format() -> None:
    body = b'{"ids":[]}'
    expected = hmac.new(
        PULL_KEY,
        f"{NOW}\nPOST\n/office/confirm\n{hashlib.sha256(body).hexdigest()}".encode(),
        hashlib.sha256,
    ).hexdigest()
    assert signature(PULL_KEY, NOW, "POST", "/office/confirm", body) == expected
    with pytest.raises(RelayError):
        RelayClient("not a host!", PULL_KEY)


def test_bot_warnings_show_only_when_the_bots_are_on() -> None:
    now = datetime(2026, 11, 4, 10, 0, tzinfo=UTC)
    fresh = (now - timedelta(minutes=1)).isoformat()
    old = (now - timedelta(minutes=30)).isoformat()
    base: dict[str, dict[str, object] | None] = {"checks": {"checked_at": fresh}}

    def codes(files: dict[str, dict[str, object] | None]) -> set[str]:
        return {
            warning.code
            for warning in evaluate_warnings({**base, **files}, now)
            if warning.code.startswith("telegram_bots")
        }

    assert codes({}) == set()
    healthy: dict[str, dict[str, object] | None] = {
        "telegram-pull": {"last_run_at": fresh, "last_success_at": fresh, "relay_dropped": 0},
        "telegram-send": {"last_run_at": fresh, "outbox_failing_12h": 0, "outbox_gave_up_7d": 0},
    }
    assert codes(healthy) == set()
    assert codes(
        {
            "telegram-pull": {"last_run_at": fresh, "last_success_at": old, "relay_dropped": 3},
            "telegram-send": {"last_run_at": old, "outbox_failing_12h": 1, "outbox_gave_up_7d": 1},
        }
    ) == {
        "telegram_bots_jobs_stale",
        "telegram_bots_not_pulled",
        "telegram_bots_relay_dropped",
        "telegram_bots_send_failing",
        "telegram_bots_send_gave_up",
    }


def test_the_office_names_itself_to_the_relay(monkeypatch: pytest.MonkeyPatch) -> None:
    """Cloudflare refuses Python's default name with 403 (owner's Mac test run, 07/11/2026)."""
    seen: dict[str, Any] = {}

    class Answer:
        status = 200

        def __enter__(self) -> Answer:
            return self

        def __exit__(self, *_: object) -> None:
            return None

        def read(self, _limit: int) -> bytes:
            return b"{}"

    def urlopen(request: Any, **_: Any) -> Answer:
        seen["agent"] = request.get_header("User-agent")
        seen["signed"] = request.get_header("X-office-signature")
        return Answer()

    monkeypatch.setattr("urllib.request.urlopen", urlopen)
    status, _ = telegram_relay_client._urllib_transport(
        "GET", "https://relay.example/office/items", {"X-Office-Signature": "s"}, b""
    )
    assert status == 200
    assert seen == {"agent": "CHETANA-Residence-office/1", "signed": "s"}


def test_the_items_are_collected_every_150_seconds(tmp_path: Path) -> None:
    # DL-219: the relay answers at once; the job runs every 10 seconds but collects every 150.
    start = datetime(2026, 11, 11, 7, 0, tzinfo=UTC)
    assert ITEMS_EVERY_SECONDS == 150
    assert items_due(tmp_path, start, 150) is True
    note_items(tmp_path, start)
    assert items_due(tmp_path, start + timedelta(seconds=10), 150) is False
    assert items_due(tmp_path, start + timedelta(seconds=149), 150) is False
    assert items_due(tmp_path, start + timedelta(seconds=150), 150) is True
    # A clock set back, or 0 seconds, collects at once.
    assert items_due(tmp_path, start - timedelta(seconds=5), 150) is True
    assert items_due(tmp_path, start + timedelta(seconds=10), 0) is True


def test_the_tenant_helpers_questions_come_every_run_only_while_it_is_on(
    office_key: rsa.RSAPrivateKey, tmp_path: Path
) -> None:
    # DL-273: the quick lane collects only the questions, and is not kept as a pull run.
    relay, store = FakeRelay(office_key), FakeStore()
    relay.add("item-0001", _update("How much do I owe?", 21))
    lines: list[str] = []
    off = run_asks(
        client=_client(relay),
        key=office_key,
        store=store,
        media_directory=tmp_path,
        log=lines.append,
    )
    assert off is None and relay.calls == [] and "item-0001" in relay.items
    store.helper = True
    result = run_asks(
        client=_client(relay),
        key=office_key,
        store=store,
        media_directory=tmp_path,
        log=lines.append,
    )
    assert result is not None and (result.received, result.saved) == (1, 1)
    assert relay.calls[0] == "GET /office/items?limit=50&bot=ask"
    assert relay.items == {} and store.runs == []
    assert lines == ["tenant_helper_asks:received=1,saved=1"]
    # A relay that does not answer is logged and tried again on the next run.
    broken = RelayClient(
        "relay.example.workers.dev", b"\x00" * 32, transport=relay.transport, clock=lambda: NOW
    )
    assert (
        run_asks(
            client=broken,
            key=office_key,
            store=store,
            media_directory=tmp_path,
            log=lines.append,
        )
        is None
    )
    assert lines[-1].startswith("tenant_helper_asks:failed:")


def test_the_front_desk_ais_questions_come_every_run_while_only_it_is_on(
    office_key: rsa.RSAPrivateKey, tmp_path: Path
) -> None:
    # DL-279: the same quick lane collects the Front desk AI's questions.
    relay, store = FakeRelay(office_key), FakeStore()
    relay.add("item-0002", _update("Do you have a studio?", 22))
    store.front_desk = True
    result = run_asks(client=_client(relay), key=office_key, store=store, media_directory=tmp_path)
    assert result is not None and result.received == 1
    assert relay.calls[0] == "GET /office/items?limit=50&bot=ask"


def test_the_ai_managers_staff_bot_buttons_come_every_run_while_it_is_on(
    office_key: rsa.RSAPrivateKey, tmp_path: Path
) -> None:
    # DL-290: the AI Manager's question and hand-over buttons use the same quick lane.
    relay, store = FakeRelay(office_key), FakeStore()
    relay.add("item-0003", _update("ok", 23))
    store.manager_on = True
    result = run_asks(client=_client(relay), key=office_key, store=store, media_directory=tmp_path)
    assert result is not None and result.received == 1
    assert relay.calls[0] == "GET /office/items?limit=50&bot=ask"


def test_hand_overs_go_out_and_the_answered_ones_are_edited_each_run(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    # DL-290: every run sends new hand-overs (the database picks who) and edits the Front desk's
    # messages of answered questions; a database failure is logged and never stops the run.
    store = FakeStore()
    store.handover_closing = [
        {
            "send_id": "s1",
            "chat_id": 601,
            "telegram_message_id": 901,
            "text_code": "staff.handover",
            "details": {"source": "Tenant helper", "who": "A", "summary": "B", "words": "C"},
            "answered_by": "សុភា",
        }
    ]
    lines: list[str] = []
    no_staff = SimpleNamespace(bot_token_files={}, api_host="api.telegram.org")
    run_handovers(store, no_staff, lines.append)
    assert store.handovers_sent == 1 and store.handovers_closed == [] and lines == []

    staff = tmp_path / "staff"
    staff.write_text(TOKEN)
    bots = SimpleNamespace(bot_token_files={"STAFF": staff}, api_host="api.example")
    posts: list[tuple[str, dict[str, Any]]] = []

    def post(url: str, body: dict[str, Any]) -> tuple[int, bytes]:
        posts.append((url, body))
        return 200, b'{"ok":true}'

    monkeypatch.setattr("property_rental.telegram_send_job._post_json", post)
    run_handovers(store, bots, lines.append)
    assert store.handovers_sent == 2 and store.handovers_closed == [("s1", "EDITED")]
    [(url, body)] = posts
    assert url == f"https://api.example/bot{TOKEN}/editMessageText"
    assert (body["chat_id"], body["message_id"]) == (601, 901)
    assert body["reply_markup"] == {"inline_keyboard": []}
    assert body["text"].endswith("✅ ឆ្លើយដោយ សុភា")

    def unreachable(url: str, body: dict[str, Any]) -> tuple[int, bytes]:
        raise OSError("down")

    monkeypatch.setattr("property_rental.telegram_send_job._post_json", unreachable)
    store.handovers_closed.clear()
    run_handovers(store, bots, lines.append)
    assert store.handovers_closed == []  # tried again on the next run

    def broken() -> int:
        raise psycopg.OperationalError("down")

    store.front_desk_handovers_send = broken  # type: ignore[method-assign]
    store.front_desk_handover_closing = broken  # type: ignore[method-assign,assignment]
    run_handovers(store, bots, lines.append)
    assert lines == ["front_desk_handover:send_failed", "front_desk_handover:close_failed"]


def test_the_ai_staffs_answers_go_at_once_and_one_sender_works_at_a_time(tmp_path: Path) -> None:
    # Owner 28 Nov 2026: "Pay with ABA QR" took more than 20 seconds. The pull job sends the
    # Tenant helper's and the Front desk AI's answers at once; every other message waits for the
    # send job, and nothing goes while the send job holds the lock.
    store = FakeStore()
    message = {"chat_id": 777, "language": "en", "details": {"reply": "Hi", "bot": "x"}}
    store.due = [
        message | {"id": "m1", "bot": "TENANT", "text_code": "base.ping_reply"},
        message | {"id": "m2", "bot": "TENANT", "text_code": "tenant.helper_answer"},
        message | {"id": "m3", "bot": "CUSTOMER", "text_code": "customer.ai_off"},
    ]
    (tmp_path / "tenant").write_text(TOKEN)
    (tmp_path / "customer").write_text(TOKEN)
    bots = SimpleNamespace(
        api_host="api.telegram.org",
        relay_host="relay.example.workers.dev",
        bot_token_files={"TENANT": tmp_path / "tenant", "CUSTOMER": tmp_path / "customer"},
    )
    held: list[bool] = [False]

    @contextmanager
    def lock(database_url: str, property_id: UUID) -> Iterator[bool]:
        yield held[0]

    sent: list[str] = []

    def post(address: str, body: dict[str, Any]) -> tuple[int, bytes]:
        sent.append(body["text"])
        return 200, json.dumps({"ok": True, "result": {"message_id": 9}}).encode()

    lines: list[str] = []

    def quick() -> Any:
        return send_quick(
            store=store,
            database_url="postgresql://unused",
            property_id=UUID(int=1),
            actor_id=UUID(int=2),
            bots=bots,
            status_directory=tmp_path,
            lock=lock,
            post_json=post,
            log=lines.append,
        )

    assert quick() is None and sent == [] and store.attempts == []
    held[0] = True
    result = quick()
    assert result is not None and result.sent == 2
    assert [attempt[0] for attempt in store.attempts] == ["m2", "m3"]
    assert sent == ["Hi\n\n🤖 AI", "Please use the buttons below, or Contact office."]
    assert lines == ["telegram_quick_send:sent=2,failed=0,gave_up=0"]


def test_the_quick_send_runs_only_when_the_ai_staff_has_an_answer_waiting() -> None:
    assert not answers_waiting(None, None, None)
    assert not answers_waiting(
        PullResult(), tenant_helper_answer.AnswerResult(), front_desk_ai_answer.AnswerResult()
    )
    # A tap like "Pay with ABA QR" is answered as it is saved.
    assert answers_waiting(PullResult(received=1, saved=1), None, None)
    assert answers_waiting(None, tenant_helper_answer.AnswerResult(handed_over=1), None)
    assert answers_waiting(None, None, front_desk_ai_answer.AnswerResult(cards=1))
    # An AI answer that failed sends nothing now; it is tried again on the next run.
    assert not answers_waiting(None, tenant_helper_answer.AnswerResult(failed=1), None)


def test_a_full_batch_after_a_stop_is_collected_again_at_the_next_run(
    office_key: rsa.RSAPrivateKey, tmp_path: Path
) -> None:
    # DL-294: after the server was away, a full batch means more wait in the relay; the job
    # collects again on its next run (10 seconds), not 150 seconds later.
    relay, store = FakeRelay(office_key), FakeStore()
    for number in range(3):
        relay.add(f"item-01{number}", _update(f"hello {number}", 40 + number))
    full = run_pull(
        client=_client(relay), key=office_key, store=store, media_directory=tmp_path, limit=3
    )
    assert (full.received, full.more) == (3, True)
    relay.add("item-0200", _update("last one", 50))
    rest = run_pull(
        client=_client(relay), key=office_key, store=store, media_directory=tmp_path, limit=3
    )
    assert (rest.received, rest.more) == (1, False)
