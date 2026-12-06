"""Monday in Khmer is "ចន្ទ" (migration 20271013_499, DL-386, owner 06/12/2026)."""

from __future__ import annotations

import psycopg
import pytest
from alembic.config import Config
from alembic.script import ScriptDirectory

from test_move_in_migration import migrated_database_url as migrated_database_url

REVISION = "20271013_499"


def test_the_khmer_monday_migration_follows_494_and_is_forward_only() -> None:
    migration = ScriptDirectory.from_config(Config("alembic.ini")).get_revision(REVISION)
    assert migration is not None and migration.down_revision == "20271012_494"
    with pytest.raises(RuntimeError, match="forward-only"):
        migration.module.downgrade()


def test_the_database_writes_monday_as_chan(migrated_database_url: str) -> None:
    with psycopg.connect(migrated_database_url) as owner:
        # 07/12/2026 is a Monday in Phnom Penh.
        day = owner.execute(
            "SELECT app.visit_day_words('2026-12-07 03:00+00'::timestamptz, "
            "'Asia/Phnom_Penh', 'km') ->> 'day'"
        ).fetchone()
        assert day == ("ថ្ងៃចន្ទ 07/12/2026",)
        starter = owner.execute("SELECT app.telegram_faq_starter()::text").fetchone()
        assert starter is not None
        assert "ថ្ងៃចន្ទ" in starter[0] and "ច័ន្ទ" not in starter[0]
