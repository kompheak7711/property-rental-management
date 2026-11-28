"""The Front desk AI rights, drafts and marks (migration 20270909_465, DL-280).

Owner (Front desk AI thread, 24 Nov 2026): only the Owner changes the Front desk AI settings,
office days and photos; the Owner and the Manager read its history. Contact office marks a
message the AI passed on "From Front desk AI" with the reason, summary, the words in English
and Khmer and the AI's draft, which the front desk edits and sends or discards; Visit requests
marks an inquiry the AI filled, with the short-stay details and the call note.
"""

from __future__ import annotations

import json
import uuid
from datetime import timedelta
from typing import Any

import psycopg
import pytest
from alembic.config import Config
from alembic.script import ScriptDirectory

from test_default_role_bundles_migration import SEED_QUERY
from test_front_desk_ai_answer_migration import (
    HAND_OVER,
    INQUIRY,
    MARK,
    _ask,
    _inbound,
)
from test_front_desk_ai_read_migration import place as place
from test_migrations import _run_alembic, _temporary_migration_database
from test_move_in_migration import migrated_database_url as migrated_database_url
from test_role_bundle_migration import add_account, the_property
from test_telegram_base_migration import TelegramDatabase, refused, run
from test_telegram_base_migration import telegram_database as telegram_database
from test_telegram_tenant_link_migration import today

REVISION = "20270909_465"
DISCARD = "SELECT app.front_desk_ai_discard_draft(%s, %s, %s, %s)"
PAGE = "SELECT app.telegram_contact_page(%s, %s)"
HELD = (
    "SELECT bundle.name, held.capability_id FROM app.role_bundles AS bundle "
    "JOIN app.role_bundle_capabilities AS held ON held.role_bundle_id = bundle.role_bundle_id "
    "AND held.version = bundle.version WHERE held.capability_id LIKE 'front_desk_ai.%' "
    "ORDER BY bundle.name, held.capability_id"
)
CUSTOMER = 9650001


def test_front_desk_ai_screens_migration_follows_464_and_is_forward_only() -> None:
    scripts = ScriptDirectory.from_config(Config("alembic.ini"))
    migration = scripts.get_revision(REVISION)
    assert migration is not None and migration.down_revision == "20270908_464"
    assert scripts.get_heads() == ["20270924_477"]
    with pytest.raises(RuntimeError, match="forward-only"):
        migration.module.downgrade()


def test_the_two_rights_are_in_the_catalog_and_shown_under_administration(
    migrated_database_url: str,
) -> None:
    with psycopg.connect(migrated_database_url) as connection:
        assert connection.execute(
            "SELECT capability_id, family, grant_path, provenance FROM app.capabilities "
            "WHERE family = 'front_desk_ai' ORDER BY capability_id"
        ).fetchall() == [
            ("front_desk_ai.history", "front_desk_ai", "bundle", "front-desk-ai-step-6"),
            ("front_desk_ai.manage", "front_desk_ai", "bundle", "front-desk-ai-step-6"),
        ]
        assert connection.execute(
            "SELECT permission.permission_code, permission.group_code, permission.name_en, "
            "map.capability_id FROM app.permissions AS permission "
            "JOIN app.permission_capabilities AS map "
            "ON map.permission_code = permission.permission_code "
            "WHERE permission.permission_code LIKE 'FRONT_DESK_AI%' "
            "ORDER BY permission.permission_code"
        ).fetchall() == [
            ("FRONT_DESK_AI", "ADMIN", "Front desk AI (settings)", "front_desk_ai.manage"),
            ("FRONT_DESK_AI_HISTORY", "ADMIN", "Front desk AI history", "front_desk_ai.history"),
        ]


def test_the_owner_role_gets_both_rights_and_the_manager_role_the_history_only() -> None:
    with _temporary_migration_database("prm_desk_rights") as url:
        assert _run_alembic("upgrade", "20270908_464").returncode == 0
        with psycopg.connect(url) as connection:
            property_id = the_property(connection)
            add_account(connection, "owner")
            connection.execute(SEED_QUERY, (property_id,))
            connection.commit()
            assert connection.execute(HELD).fetchall() == []
        upgraded = _run_alembic("upgrade", REVISION)
        assert upgraded.returncode == 0, upgraded.stderr
        with psycopg.connect(url) as connection:
            assert connection.execute(HELD).fetchall() == [
                ("Manager", "front_desk_ai.history"),
                ("Owner", "front_desk_ai.history"),
                ("Owner", "front_desk_ai.manage"),
            ]
            reasons = connection.execute(
                "SELECT DISTINCT reason FROM app.audit_events "
                "WHERE action = 'identity.role_bundle.updated' AND reason LIKE '%DL-280%'"
            ).fetchall()
            assert len(reasons) == 1 and "Front desk AI settings for the Owner" in reasons[0][0]


def _hand_over(db: TelegramDatabase, words: str, draft: str | None) -> str:
    question, _saved = _ask(db, CUSTOMER, words)
    reply = uuid.uuid4()
    done = run(
        db.runtime_url, HAND_OVER, db.property_id, db.owner, reply, question, "DISCOUNT",
        "Wants a lower price.", "I have passed your message to our front desk.", ["facts"],
        900, 60, 4000, "claude-opus-5-5", draft, "Can I pay less?", None,
    )  # fmt: skip
    return str(done["contact_message_id"])


def test_contact_office_shows_the_ai_mark_and_the_front_desk_discards_the_draft(
    telegram_database: TelegramDatabase, place: dict[str, Any]
) -> None:
    db = telegram_database
    message = _hand_over(db, "能便宜一点吗", "谢谢。我们的前台会尽快回复您。")
    no_draft = _hand_over(db, "Cheaper please?", None)
    page = run(db.runtime_url, PAGE, db.property_id, db.owner)
    by_id = {item["id"]: item for item in page["waiting"]}
    mark = by_id[message]["front_desk"]
    assert mark["reason"] == "DISCOUNT" and mark["summary"] == "Wants a lower price."
    assert mark["message_en"] == "Can I pay less?" and mark["message_km"] is None
    assert mark["draft"] == "谢谢。我们的前台会尽快回复您。" and mark["draft_discarded"] is False
    assert isinstance(mark["late"], bool)
    assert by_id[message]["helper"] is None
    others = [item for item in page["waiting"] + page["answered"] if item["id"] != message]
    assert all(item["front_desk"] is None for item in others if item["id"] != no_draft)
    # Discard: needs the Contact office right, a reason and a draft; once is enough.
    refused(db.runtime_url, "22023", DISCARD, db.property_id, db.owner, message, "  ")
    refused(db.runtime_url, "P0002", DISCARD, db.property_id, db.owner, no_draft, "No draft")
    refused(db.runtime_url, "P0002", DISCARD, db.property_id, db.owner, uuid.uuid4(), "None")
    done = run(db.runtime_url, DISCARD, db.property_id, db.owner, message, "Wrong tone")
    assert done == {"result": "DISCARDED", "id": message}
    again = run(db.runtime_url, DISCARD, db.property_id, db.owner, message, "Again")
    assert again == done
    page = run(db.runtime_url, PAGE, db.property_id, db.owner)
    mark = {item["id"]: item for item in page["waiting"]}[message]["front_desk"]
    assert mark["draft"] is None and mark["draft_discarded"] is True
    with psycopg.connect(db.owner_url) as connection:
        row = connection.execute(
            "SELECT reason, discarded_by FROM app.front_desk_ai_draft_discards "
            "WHERE contact_message_id = %s",
            (message,),
        ).fetchone()
        assert row == ("Wrong tone", db.owner)
        audits = connection.execute(
            "SELECT count(*) FROM app.audit_events WHERE action = 'front_desk_ai.draft.discarded' "
            "AND entity_id = %s",
            (message,),
        ).fetchone()
        assert audits == (2,)
    refused(
        db.owner_url,
        "55000",
        "UPDATE app.front_desk_ai_draft_discards SET reason = 'x' WHERE contact_message_id = %s "
        "RETURNING 1",
        message,
    )
    with psycopg.connect(db.runtime_url) as connection:
        privileges = connection.execute(
            "SELECT has_table_privilege('app.front_desk_ai_draft_discards', 'INSERT'), "
            "has_function_privilege('app.front_desk_ai_discard_draft(uuid,uuid,uuid,text)', "
            "'EXECUTE')"
        ).fetchone()
        assert privileges == (False, True)


def test_visit_requests_show_the_inquiry_the_ai_filled(
    telegram_database: TelegramDatabase, place: dict[str, Any]
) -> None:
    db = telegram_database
    day = today(db)
    inquiry = _inbound(db, 9650002, "Send", phone="+85512865002")
    request = {"contact_by": "TELEGRAM", "name": "Mina", "unit_type": "STUDIO",
               "move_in": "LATER", "note": "Short stay 3 nights."}  # fmt: skip
    run(
        db.runtime_url, INQUIRY, db.property_id, inquiry, 9650002, 9650002, "ko",
        json.dumps(request), db.owner,
    )  # fmt: skip
    check_in, check_out = day + timedelta(days=10), day + timedelta(days=13)
    marked = run(
        db.runtime_url, MARK, db.property_id, db.owner, inquiry, "SHORT_STAY", check_in,
        check_out, 2, 9000, "Short stay, 2 guests.", "ស្នាក់នៅខ្លី ភ្ញៀវ 2 នាក់។",
    )  # fmt: skip
    page = run(db.runtime_url, "SELECT app.visit_requests_page(%s, %s)", db.property_id, db.owner)
    cards = {card["id"]: card for card in page["requests"]}
    mark = cards[marked["visit_request_id"]]["front_desk"]
    assert mark == {
        "kind": "SHORT_STAY",
        "check_in_on": check_in.isoformat(),
        "check_out_on": check_out.isoformat(),
        "guest_count": 2,
        "price_shown_usd_cents": 9000,
        "call_note_en": "Short stay, 2 guests.",
        "call_note_km": "ស្នាក់នៅខ្លី ភ្ញៀវ 2 នាក់។",
    }
    assert all(
        card["front_desk"] is None
        for card in page["requests"]
        if card["id"] != marked["visit_request_id"]
    )
