"""The database calls of the Telegram jobs (migrations 20270430_281 to 20270525_287). Each call
is one SQL function that checks the job's account holds the right on the Property."""

from __future__ import annotations

import json
from typing import Any, Protocol
from uuid import UUID

import psycopg


class StaffBotUnavailable(RuntimeError):
    """The Staff bot needs the HR service actor, and the job was not given one."""


class TelegramStore(Protocol):
    def record_item(self, item: dict[str, Any]) -> dict[str, Any]: ...

    def record_run(self, run: dict[str, Any]) -> None: ...

    def queue(self, message: dict[str, Any]) -> None: ...

    def remove_old_payloads(self) -> int: ...

    def outbox_due(self, limit: int) -> list[dict[str, Any]]: ...

    def record_attempt(
        self, outbox_id: str, outcome: str, error_code: str | None, message_id: int | None
    ) -> str: ...

    def health(self) -> dict[str, Any]: ...

    def bot_state(self, bot: str, user: int) -> dict[str, Any]: ...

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
    ) -> None: ...

    def choose_language(self, bot: str, user: int, language: str) -> None: ...

    def tenant_link(self, user: int, name: str, unit: str) -> dict[str, Any]: ...

    def tenant_end_finished_links(self) -> int: ...

    def remove_old_link_attempts(self) -> int: ...

    def visit_reminders(self) -> int: ...

    def invoice_reminders(self) -> int: ...

    def receipts_queue(self) -> int: ...

    def joint_inspections_queue(self) -> int: ...

    def joint_inspection_for_outbox(self, outbox_id: str) -> dict[str, Any] | None: ...

    def rent_notices_run(self) -> int: ...
    def short_stay_notices_run(self) -> int: ...

    def housekeeping_auto_assign(self) -> int: ...

    def warnings_queue(self) -> int: ...

    def visit_requests_remove_old(self) -> int: ...

    def tenant_form_data(self) -> dict[str, Any]: ...

    def tenant_offline_data(self) -> dict[str, Any]: ...

    def offline_clock(self) -> dict[str, Any]: ...

    def tenant_link_code(self, user: int, code: str) -> dict[str, Any]: ...

    def link_codes_offline(self) -> list[dict[str, Any]]: ...

    def bot_name_set(self, bot: str, username: str) -> bool: ...

    def tenant_problem_report(
        self,
        inbound_id: str,
        form: dict[str, Any],
        media_ids: list[str],
        relay_alerted: bool = False,
    ) -> dict[str, Any]: ...

    def tenant_report_check(self, user: int, fixed: bool) -> dict[str, Any]: ...

    def tenant_my_reports(self, user: int) -> dict[str, Any]: ...

    def contact_add(
        self,
        bot: str,
        inbound_id: str,
        user: int,
        chat: int,
        language: str,
        name: str | None,
        message: str,
    ) -> dict[str, Any]: ...

    def faq_for_bot(self, bot: str) -> list[dict[str, Any]]: ...

    def tenant_helper_on(self) -> bool: ...

    def tenant_helper_ask(self, inbound_id: str, user: int, words: str) -> dict[str, Any]: ...

    def tenant_helper_pay(self, user: int, number: str) -> dict[str, Any]: ...

    def tenant_helper_report_sent(self, draft: str, user: int, report: str) -> dict[str, Any]: ...

    def front_desk_ai_on(self) -> bool: ...

    def front_desk_ai_ask(
        self, inbound_id: str, user: int, chat: int, sender: str | None, words: str
    ) -> dict[str, Any]: ...

    def front_desk_ai_mark_request(self, inbound_id: str, card: dict[str, Any]) -> None: ...

    def customer_choices(self, user: int) -> dict[str, Any]: ...

    def visit_request_add(
        self, inbound_id: str, user: int, chat: int, language: str, request: dict[str, Any]
    ) -> dict[str, Any]: ...

    def staff_who(self, user: int) -> dict[str, Any]: ...

    def staff_join(self, user: int, name: str, phone: str) -> dict[str, Any]: ...

    def staff_task_tap(
        self, inbound_id: str, user: int, chat: int, data: str
    ) -> dict[str, Any]: ...

    def staff_work_tap(
        self, inbound_id: str, user: int, chat: int, data: str
    ) -> dict[str, Any]: ...

    def staff_work_note(
        self, inbound_id: str, user: int, chat: int, reply_to: int, text: str
    ) -> dict[str, Any]: ...

    def staff_check(self, user: int, scan: dict[str, Any], at: str) -> dict[str, Any]: ...

    def staff_card(self, user: int, scan: dict[str, Any], at: str) -> dict[str, Any]: ...

    def staff_photos_due(self) -> list[dict[str, Any]]: ...

    def staff_photo_removed(self, file_id: str) -> None: ...

    def staff_form_data(self) -> dict[str, Any]: ...

    def staff_problem_report(
        self,
        inbound_id: str,
        form: dict[str, Any],
        media_ids: list[str],
        relay_alerted: bool = False,
    ) -> dict[str, Any]: ...

    def staff_close_job(
        self, inbound_id: str, form: dict[str, Any], media_ids: list[str]
    ) -> dict[str, Any]: ...

    def staff_meter_readings(
        self, inbound_id: str, form: dict[str, Any], media_ids: list[str]
    ) -> dict[str, Any]: ...

    def staff_meter_check(
        self, inbound_id: str, form: dict[str, Any], media_ids: list[str]
    ) -> dict[str, Any]: ...

    def staff_checklist(
        self, inbound_id: str, form: dict[str, Any], media_ids: list[str]
    ) -> dict[str, Any]: ...

    def staff_patrol(
        self, inbound_id: str, form: dict[str, Any], media_ids: list[str]
    ) -> dict[str, Any]: ...

    def staff_daily_summary(self) -> int: ...

    def staff_task_reminders(self) -> int: ...

    def staff_question_tap(
        self, inbound_id: str, user: int, chat: int, data: str
    ) -> dict[str, Any]: ...

    def staff_handover_tap(
        self, inbound_id: str, user: int, chat: int, data: str
    ) -> dict[str, Any]: ...

    def staff_reply(
        self, inbound_id: str, user: int, chat: int, reply_to: int, text: str
    ) -> dict[str, Any]: ...

    def ai_manager_on(self) -> bool: ...

    def front_desk_handovers_send(self) -> int: ...

    def front_desk_handover_closing(self) -> list[dict[str, Any]]: ...

    def front_desk_handover_closed(self, send_id: str, outcome: str) -> bool: ...

    def staff_unit_check(
        self, inbound_id: str, form: dict[str, Any], media_ids: list[str]
    ) -> dict[str, Any]: ...

    def staff_maintenance_check(
        self, inbound_id: str, form: dict[str, Any], media_ids: list[str]
    ) -> dict[str, Any]: ...


class PostgresTelegramStore:
    def __init__(
        self,
        database_url: str,
        *,
        property_id: UUID,
        actor_id: UUID,
        service_actor_id: UUID | None = None,
    ) -> None:
        self._url = database_url
        self._property = property_id
        self._actor = actor_id
        # The HR staff functions take only a service actor (migration 20270430_300).
        self._service = service_actor_id

    def __repr__(self) -> str:
        return f"PostgresTelegramStore(property={self._property})"

    def _one(self, query: str, *values: object) -> Any:
        with psycopg.connect(self._url, autocommit=True) as connection:
            row = connection.execute(query, values).fetchone()
        assert row is not None
        return row[0]

    def record_item(self, item: dict[str, Any]) -> dict[str, Any]:
        result = self._one(
            "SELECT app.telegram_record_pulled_item(%s, %s::jsonb, %s)",
            self._property,
            json.dumps(item),
            self._actor,
        )
        assert isinstance(result, dict)
        return result

    def record_run(self, run: dict[str, Any]) -> None:
        self._one(
            "SELECT app.telegram_record_pull_run(%s, %s::jsonb, %s)",
            self._property,
            json.dumps(run),
            self._actor,
        )

    def queue(self, message: dict[str, Any]) -> None:
        self._one(
            "SELECT app.telegram_queue_message(%s, %s::jsonb, %s)",
            self._property,
            json.dumps(message),
            self._actor,
        )

    def remove_old_payloads(self) -> int:
        return int(
            self._one(
                "SELECT app.telegram_remove_old_payloads(%s, %s)", self._property, self._actor
            )
        )

    def outbox_due(self, limit: int) -> list[dict[str, Any]]:
        result = self._one(
            "SELECT app.telegram_outbox_due(%s, %s, %s)", self._property, limit, self._actor
        )
        assert isinstance(result, list)
        return result

    def record_attempt(
        self, outbox_id: str, outcome: str, error_code: str | None, message_id: int | None
    ) -> str:
        return str(
            self._one(
                "SELECT app.telegram_record_send_attempt(%s, %s, %s, %s, %s, %s)",
                self._property,
                outbox_id,
                outcome,
                error_code,
                message_id,
                self._actor,
            )
        )

    def health(self) -> dict[str, Any]:
        result = self._one("SELECT app.telegram_health(%s, %s)", self._property, self._actor)
        assert isinstance(result, dict)
        return result

    def bot_state(self, bot: str, user: int) -> dict[str, Any]:
        result = self._one(
            "SELECT app.telegram_bot_state(%s, %s, %s, %s)", self._property, bot, user, self._actor
        )
        assert isinstance(result, dict)
        return result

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
        # reply_to names the inbound message answered: the database keeps each answer to it
        # once (DL-202 (B)).
        self._one(
            "SELECT app.telegram_bot_reply(%s, %s, %s, %s, %s, %s::jsonb, %s, %s::jsonb, %s, %s)",
            self._property,
            bot,
            user,
            chat,
            step,
            None if data is None else json.dumps(data),
            language,
            json.dumps(messages),
            self._actor,
            reply_to,
        )

    def choose_language(self, bot: str, user: int, language: str) -> None:
        self._one(
            "SELECT app.telegram_choose_language(%s, %s, %s, %s, %s) IS NULL",
            self._property,
            bot,
            user,
            language,
            self._actor,
        )

    def tenant_link(self, user: int, name: str, unit: str) -> dict[str, Any]:
        result = self._one(
            "SELECT app.telegram_tenant_link(%s, %s, %s, %s, %s)",
            self._property,
            user,
            name,
            unit,
            self._actor,
        )
        assert isinstance(result, dict)
        return result

    def tenant_end_finished_links(self) -> int:
        return int(
            self._one(
                "SELECT app.telegram_tenant_end_finished_links(%s, %s)",
                self._property,
                self._actor,
            )
        )

    def remove_old_link_attempts(self) -> int:
        return int(
            self._one(
                "SELECT app.telegram_remove_old_link_attempts(%s, %s)",
                self._property,
                self._actor,
            )
        )

    def visit_reminders(self) -> int:
        return int(
            self._one("SELECT app.visit_request_reminders(%s, %s)", self._property, self._actor)
        )

    def invoice_reminders(self) -> int:
        """Queue the reminder for Invoices due in 1 to 3 days (DL-211)."""
        return int(
            self._one("SELECT app.telegram_invoice_reminders(%s, %s)", self._property, self._actor)
        )

    def receipts_queue(self) -> int:
        """Queue the Receipts of the last days not yet sent to someone linked (DL-215)."""
        return int(
            self._one("SELECT app.telegram_receipts_queue(%s, %s)", self._property, self._actor)
        )

    def joint_inspections_queue(self) -> int:
        """Queue the copy of each Joint Inspection Done in the last days (DL-244)."""
        return int(
            self._one(
                "SELECT app.telegram_joint_inspections_queue(%s, %s)", self._property, self._actor
            )
        )

    def joint_inspection_for_outbox(self, outbox_id: str) -> dict[str, Any] | None:
        """The inspection of a Joint Inspection copy message, or None for another message."""
        found = self._one(
            "SELECT app.telegram_joint_inspection_for_outbox(%s, %s, %s)",
            self._property,
            UUID(outbox_id),
            self._actor,
        )
        return found if isinstance(found, dict) else None

    def rent_notices_run(self) -> int:
        """Record today's unpaid-Rent notice of each linked Lease, from 09:00 (DL-237)."""
        return int(self._one("SELECT app.rent_notices_run(%s, %s)", self._property, self._actor))

    def short_stay_notices_run(self) -> int:
        """Record the guest notices that are due and send them to the booking's links (DL-238)."""
        return int(
            self._one("SELECT app.short_stay_notices_run(%s, %s)", self._property, self._actor)
        )

    def housekeeping_auto_assign(self) -> int:
        """Give each Housekeeping task due and never given to the least busy cleaner (DL-242)."""
        return int(
            self._one("SELECT app.housekeeping_auto_assign(%s, %s)", self._property, self._actor)
        )

    def warnings_queue(self) -> int:
        """Queue the warnings staff recorded in the last days, once per linked tenant (DL-217)."""
        return int(
            self._one("SELECT app.telegram_warnings_queue(%s, %s)", self._property, self._actor)
        )

    def visit_requests_remove_old(self) -> int:
        return int(
            self._one("SELECT app.visit_requests_remove_old(%s, %s)", self._property, self._actor)
        )

    def tenant_form_data(self) -> dict[str, Any]:
        result = self._one(
            "SELECT app.telegram_tenant_form_data(%s, %s)", self._property, self._actor
        )
        assert isinstance(result, dict)
        return result

    def tenant_offline_data(self) -> dict[str, Any]:
        result = self._one(
            "SELECT app.telegram_tenant_offline_data(%s, %s)", self._property, self._actor
        )
        assert isinstance(result, dict)
        return result

    def offline_clock(self) -> dict[str, Any]:
        result = self._one("SELECT app.telegram_offline_clock(%s, %s)", self._property, self._actor)
        assert isinstance(result, dict)
        return result

    def tenant_link_code(self, user: int, code: str) -> dict[str, Any]:
        # DL-214: the Tenant bot's Start with the one-time code of a QR.
        result = self._one(
            "SELECT app.telegram_tenant_link_code(%s, %s, %s, %s)",
            self._property,
            user,
            code,
            self._actor,
        )
        assert isinstance(result, dict)
        return result

    def link_codes_offline(self) -> list[dict[str, Any]]:
        result = self._one(
            "SELECT app.telegram_link_codes_offline(%s, %s)", self._property, self._actor
        )
        assert isinstance(result, list)
        return [item for item in result if isinstance(item, dict)]

    def bot_name_set(self, bot: str, username: str) -> bool:
        result = self._one(
            "SELECT app.telegram_bot_name_set(%s, %s, %s, %s)",
            self._property,
            bot,
            username,
            self._actor,
        )
        return result is True

    def tenant_problem_report(
        self,
        inbound_id: str,
        form: dict[str, Any],
        media_ids: list[str],
        relay_alerted: bool = False,
    ) -> dict[str, Any]:
        # A report the relay already sent to the caretaker is saved without a second alert
        # (DL-210): the flag lasts only for this one change.
        flag = (
            " FROM (SELECT set_config('prm.relay_alerted', 'on', true)) AS flag"
            if relay_alerted
            else ""
        )
        result = self._one(
            "SELECT app.telegram_tenant_problem_report(%s, %s, %s::jsonb, %s::jsonb, %s)" + flag,
            self._property,
            inbound_id,
            json.dumps(form),
            json.dumps(media_ids),
            self._actor,
        )
        assert isinstance(result, dict)
        return result

    def tenant_report_check(self, user: int, fixed: bool) -> dict[str, Any]:
        result = self._one(
            "SELECT app.telegram_tenant_report_check(%s, %s, %s, %s)",
            self._property,
            user,
            fixed,
            self._actor,
        )
        assert isinstance(result, dict)
        return result

    def tenant_my_reports(self, user: int) -> dict[str, Any]:
        result = self._one(
            "SELECT app.telegram_tenant_my_reports(%s, %s, %s)",
            self._property,
            user,
            self._actor,
        )
        assert isinstance(result, dict)
        return result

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
        result = self._one(
            "SELECT app.telegram_contact_add(%s, %s, %s, %s, %s, %s, %s, %s, %s)",
            self._property,
            inbound_id,
            bot,
            user,
            chat,
            language,
            name,
            message,
            self._actor,
        )
        assert isinstance(result, dict)
        return result

    def faq_for_bot(self, bot: str) -> list[dict[str, Any]]:
        result = self._one(
            "SELECT app.telegram_faq_for_bot(%s, %s, %s)", self._property, bot, self._actor
        )
        assert isinstance(result, list)
        return [entry for entry in result if isinstance(entry, dict)]

    def tenant_helper_on(self) -> bool:
        """The Owner turned the Tenant helper (AI) on (DL-272, DL-273)."""
        result = self._one("SELECT app.tenant_helper_settings(%s)", self._property)
        return isinstance(result, dict) and result.get("enabled") is True

    def tenant_helper_ask(self, inbound_id: str, user: int, words: str) -> dict[str, Any]:
        """Saves a linked person's own words as a question for the Tenant helper (DL-273)."""
        result = self._one(
            "SELECT app.tenant_helper_ask(%s, %s, %s, %s, %s)",
            self._property,
            self._actor,
            inbound_id,
            user,
            words,
        )
        assert isinstance(result, dict)
        return result

    def tenant_helper_pay(self, user: int, number: str) -> dict[str, Any]:
        """Pay with ABA QR for one of the person's unpaid Invoices (DL-272)."""
        result = self._one(
            "SELECT app.tenant_helper_pay(%s, %s, %s, %s)",
            self._property,
            self._actor,
            user,
            number,
        )
        assert isinstance(result, dict)
        return result

    def tenant_helper_report_sent(self, draft: str, user: int, report: str) -> dict[str, Any]:
        """The tenant sent the Problem report the Tenant helper filled (DL-272)."""
        result = self._one(
            "SELECT app.tenant_helper_report_sent(%s, %s, %s, %s, %s)",
            self._property,
            self._actor,
            draft,
            user,
            report,
        )
        assert isinstance(result, dict)
        return result

    def front_desk_ai_on(self) -> bool:
        """The Owner turned the Front desk AI on (DL-278, DL-279)."""
        result = self._one("SELECT app.front_desk_ai_settings(%s)", self._property)
        return isinstance(result, dict) and result.get("enabled") is True

    def front_desk_ai_ask(
        self, inbound_id: str, user: int, chat: int, sender: str | None, words: str
    ) -> dict[str, Any]:
        """Saves a new customer's own words as a question for the Front desk AI (DL-278)."""
        result = self._one(
            "SELECT app.front_desk_ai_ask(%s, %s, %s, %s, %s, %s, %s)",
            self._property,
            self._actor,
            inbound_id,
            user,
            chat,
            sender,
            words,
        )
        assert isinstance(result, dict)
        return result

    def front_desk_ai_mark_request(self, inbound_id: str, card: dict[str, Any]) -> None:
        """Marks the inquiry saved from this message as one the Front desk AI filled (DL-278)."""
        self._one(
            "SELECT app.front_desk_ai_mark_request(%s, %s, %s, %s, %s, %s, %s, %s, %s, %s)",
            self._property,
            self._actor,
            inbound_id,
            card.get("kind"),
            card.get("check_in"),
            card.get("check_out"),
            card.get("guests"),
            card.get("price_usd_cents"),
            card.get("note_en"),
            card.get("note_km"),
        )

    def customer_choices(self, user: int) -> dict[str, Any]:
        result = self._one(
            "SELECT app.telegram_customer_choices(%s, %s, %s)", self._property, user, self._actor
        )
        assert isinstance(result, dict)
        return result

    def visit_request_add(
        self, inbound_id: str, user: int, chat: int, language: str, request: dict[str, Any]
    ) -> dict[str, Any]:
        result = self._one(
            "SELECT app.telegram_visit_request_add(%s, %s, %s, %s, %s, %s::jsonb, %s)",
            self._property,
            inbound_id,
            user,
            chat,
            language,
            json.dumps(request),
            self._actor,
        )
        assert isinstance(result, dict)
        return result

    def _staff(self) -> UUID:
        if self._service is None:
            raise StaffBotUnavailable("the Staff bot needs --service-actor-id")
        return self._service

    def _staff_dict(self, query: str, *values: object) -> dict[str, Any]:
        result = self._one(query, *values)
        assert isinstance(result, dict)
        return result

    def staff_who(self, user: int) -> dict[str, Any]:
        return self._staff_dict(
            "SELECT app.telegram_staff_who(%s, %s, %s, %s)",
            self._property,
            user,
            self._staff(),
            self._actor,
        )

    def staff_task_tap(self, inbound_id: str, user: int, chat: int, data: str) -> dict[str, Any]:
        return self._staff_dict(
            "SELECT app.telegram_staff_task_tap(%s, %s, %s, %s, %s, %s, %s)",
            self._property,
            inbound_id,
            user,
            chat,
            data,
            self._staff(),
            self._actor,
        )

    def staff_work_tap(self, inbound_id: str, user: int, chat: int, data: str) -> dict[str, Any]:
        """Done or Cannot do under a staff task (DL-289, migration 20270920_475)."""
        return self._staff_dict(
            "SELECT app.telegram_staff_work_tap(%s, %s, %s, %s, %s, %s, %s)",
            self._property,
            inbound_id,
            user,
            chat,
            data,
            self._staff(),
            self._actor,
        )

    def staff_work_note(
        self, inbound_id: str, user: int, chat: int, reply_to: int, text: str
    ) -> dict[str, Any]:
        """The reply to "Why?" under a staff task (DL-289)."""
        return self._staff_dict(
            "SELECT app.telegram_staff_work_note(%s, %s, %s, %s, %s, %s, %s, %s)",
            self._property,
            inbound_id,
            user,
            chat,
            reply_to,
            text,
            self._staff(),
            self._actor,
        )

    def staff_join(self, user: int, name: str, phone: str) -> dict[str, Any]:
        return self._staff_dict(
            "SELECT app.telegram_staff_join(%s, %s, %s, %s, NULL, %s, %s)",
            self._property,
            user,
            name,
            phone,
            self._staff(),
            self._actor,
        )

    def staff_check(self, user: int, scan: dict[str, Any], at: str) -> dict[str, Any]:
        return self._staff_dict(
            "SELECT app.telegram_staff_check(%s, %s, %s::jsonb, %s::timestamptz, %s, %s)",
            self._property,
            user,
            json.dumps(scan),
            at or None,
            self._staff(),
            self._actor,
        )

    def staff_card(self, user: int, scan: dict[str, Any], at: str) -> dict[str, Any]:
        return self._staff_dict(
            "SELECT app.telegram_staff_card(%s, %s, %s::jsonb, %s::timestamptz, %s, %s)",
            self._property,
            user,
            json.dumps(scan),
            at or None,
            self._staff(),
            self._actor,
        )

    def staff_photos_due(self) -> list[dict[str, Any]]:
        result = self._one(
            "SELECT app.telegram_staff_photos_due(%s, %s, %s)",
            self._property,
            self._staff(),
            self._actor,
        )
        assert isinstance(result, list)
        return [entry for entry in result if isinstance(entry, dict)]

    def staff_photo_removed(self, file_id: str) -> None:
        self._one(
            "SELECT app.telegram_staff_photo_removed(%s, %s, %s, %s) IS NULL",
            self._property,
            file_id,
            self._staff(),
            self._actor,
        )

    def staff_form_data(self) -> dict[str, Any]:
        return self._staff_dict(
            "SELECT app.telegram_staff_form_data(%s, %s)", self._property, self._actor
        )

    def staff_problem_report(
        self,
        inbound_id: str,
        form: dict[str, Any],
        media_ids: list[str],
        relay_alerted: bool = False,
    ) -> dict[str, Any]:
        # An urgent report the relay already sent to the caretaker is saved without a second
        # alert (DL-213, as DL-210 for the Tenant bot).
        flag = (
            " FROM (SELECT set_config('prm.relay_alerted', 'on', true)) AS flag"
            if relay_alerted
            else ""
        )
        return self._staff_dict(
            "SELECT app.telegram_staff_problem_report(%s, %s, %s::jsonb, %s::jsonb, %s)" + flag,
            self._property,
            inbound_id,
            json.dumps(form),
            json.dumps(media_ids),
            self._actor,
        )

    def staff_close_job(
        self, inbound_id: str, form: dict[str, Any], media_ids: list[str]
    ) -> dict[str, Any]:
        return self._staff_dict(
            "SELECT app.telegram_staff_close_job(%s, %s, %s::jsonb, %s::jsonb, %s)",
            self._property,
            inbound_id,
            json.dumps(form),
            json.dumps(media_ids),
            self._actor,
        )

    def staff_meter_readings(
        self, inbound_id: str, form: dict[str, Any], media_ids: list[str]
    ) -> dict[str, Any]:
        return self._staff_dict(
            "SELECT app.telegram_staff_meter_readings(%s, %s, %s::jsonb, %s::jsonb, %s)",
            self._property,
            inbound_id,
            json.dumps(form),
            json.dumps(media_ids),
            self._actor,
        )

    def staff_meter_check(
        self, inbound_id: str, form: dict[str, Any], media_ids: list[str]
    ) -> dict[str, Any]:
        return self._staff_dict(
            "SELECT app.telegram_staff_meter_check(%s, %s, %s::jsonb, %s::jsonb, %s)",
            self._property,
            inbound_id,
            json.dumps(form),
            json.dumps(media_ids),
            self._actor,
        )

    def staff_checklist(
        self, inbound_id: str, form: dict[str, Any], media_ids: list[str]
    ) -> dict[str, Any]:
        return self._staff_dict(
            "SELECT app.telegram_staff_checklist(%s, %s, %s::jsonb, %s::jsonb, %s)",
            self._property,
            inbound_id,
            json.dumps(form),
            json.dumps(media_ids),
            self._actor,
        )

    def staff_patrol(
        self, inbound_id: str, form: dict[str, Any], media_ids: list[str]
    ) -> dict[str, Any]:
        return self._staff_dict(
            "SELECT app.telegram_staff_patrol(%s, %s, %s::jsonb, %s::jsonb, %s)",
            self._property,
            inbound_id,
            json.dumps(form),
            json.dumps(media_ids),
            self._actor,
        )

    def staff_daily_summary(self) -> int:
        return int(
            self._one(
                "SELECT app.telegram_staff_daily_summary(%s, %s)", self._property, self._actor
            )
        )

    def staff_task_reminders(self) -> int:
        """The 09:00 reminder of each staff task still open on its due day (DL-289)."""
        return int(
            self._one(
                "SELECT app.staff_task_reminders(%s, %s, %s)",
                self._property,
                self._staff(),
                self._actor,
            )
        )

    def staff_question_tap(
        self, inbound_id: str, user: int, chat: int, data: str
    ) -> dict[str, Any]:
        """Yes, No or Write an answer under a question (DL-290, migration 20270922_476)."""
        return self._staff_dict(
            "SELECT app.telegram_staff_question_tap(%s, %s, %s, %s, %s, %s, %s)",
            self._property,
            inbound_id,
            user,
            chat,
            data,
            self._staff(),
            self._actor,
        )

    def staff_handover_tap(
        self, inbound_id: str, user: int, chat: int, data: str
    ) -> dict[str, Any]:
        """Reply, Send or Change under a hand-over for the Front desk (DL-290)."""
        return self._staff_dict(
            "SELECT app.telegram_staff_handover_tap(%s, %s, %s, %s, %s, %s, %s)",
            self._property,
            inbound_id,
            user,
            chat,
            data,
            self._staff(),
            self._actor,
        )

    def staff_reply(
        self, inbound_id: str, user: int, chat: int, reply_to: int, text: str
    ) -> dict[str, Any]:
        """A reply-box answer: to a question, or to a hand-over (DL-290)."""
        return self._staff_dict(
            "SELECT app.telegram_staff_reply(%s, %s, %s, %s, %s, %s, %s, %s)",
            self._property,
            inbound_id,
            user,
            chat,
            reply_to,
            text,
            self._staff(),
            self._actor,
        )

    def ai_manager_on(self) -> bool:
        """The Owner turned the AI Manager on (DL-264); its Staff bot buttons then go in the
        10-second lane (DL-290)."""
        result = self._one("SELECT app.ai_manager_settings(%s)", self._property)
        return isinstance(result, dict) and result.get("enabled") is True

    def front_desk_handovers_send(self) -> int:
        """New hand-overs to the Front desk on duty, and late ones to the Manager (DL-290)."""
        return int(
            self._one("SELECT app.front_desk_handovers_send(%s, %s)", self._property, self._actor)
        )

    def front_desk_handover_closing(self) -> list[dict[str, Any]]:
        """The Front desk's hand-over messages of answered questions, to edit (DL-290)."""
        found = self._one(
            "SELECT app.front_desk_handover_closing(%s, %s)", self._property, self._actor
        )
        return [row for row in found if isinstance(row, dict)] if isinstance(found, list) else []

    def front_desk_handover_closed(self, send_id: str, outcome: str) -> bool:
        return bool(self._one("SELECT app.front_desk_handover_closed(%s, %s)", send_id, outcome))

    def staff_unit_check(
        self, inbound_id: str, form: dict[str, Any], media_ids: list[str]
    ) -> dict[str, Any]:
        return self._staff_dict(
            "SELECT app.telegram_staff_unit_check(%s, %s, %s::jsonb, %s::jsonb, %s)",
            self._property,
            inbound_id,
            json.dumps(form),
            json.dumps(media_ids),
            self._actor,
        )

    def staff_maintenance_check(
        self, inbound_id: str, form: dict[str, Any], media_ids: list[str]
    ) -> dict[str, Any]:
        return self._staff_dict(
            "SELECT app.telegram_staff_maintenance_check(%s, %s, %s::jsonb, %s::jsonb, %s)",
            self._property,
            inbound_id,
            json.dumps(form),
            json.dumps(media_ids),
            self._actor,
        )
