"""Old assets in the Opening balances and assets sold or thrown away (migration 20271011_497).

DL-375 and DL-376 (owner 4 Dec 2026, finance review fix 6): equipment and buildings bought
before the ledger starts are an Assets list in the Opening balances, so each item is in the
Fixed asset register with its depreciation; the Owner marks an item sold or thrown away, its
depreciation runs to the end of the month before, and the gain or loss goes to 4120.

Each test uses the one Property inside its transaction and rolls back.
"""

from __future__ import annotations

from collections.abc import Iterator
from datetime import date
from pathlib import Path
from typing import Any
from uuid import UUID

import psycopg
import pytest
from alembic.config import Config
from alembic.script import ScriptDirectory
from psycopg.types.json import Jsonb

from test_gl_close_migration import (
    capital,
    keep_open,
    lines,
    period,
    preview,
    settle,
    worked_out_net,
)
from test_gl_money_records_migration import Books
from test_move_in_migration import migrated_database_url as migrated_database_url
from test_unit_migration import insert_actor, insert_property

BUILDING = {
    "item": "Main building",
    "account": "1510",
    "cost_cents": 12_000_000,
    "useful_life_years": 20,
    # 114 months (6 of the year bought, then 9 full years) of $500.00.
    "depreciation_before_cents": 5_700_000,
}
LAND = {"item": "Land", "account": "1500", "cost_cents": 30_000_000, "bought_on": "2010-01-01"}
FRIDGE = {
    "item": "Old fridge",
    "account": "1520",
    "cost_cents": 60_000,
    "useful_life_years": 3,
    "depreciation_before_cents": 60_000,
}
LAPTOP = {
    "item": "Office laptop",
    "account": "1530",
    "cost_cents": 120_000,
    "useful_life_years": 2,
    # 6 months (July to December of the year bought) of $50.00.
    "depreciation_before_cents": 30_000,
}


def old_items(year: int) -> tuple[dict[str, Any], dict[str, Any], dict[str, Any]]:
    """The building, the fridge and the laptop, bought 10, 5 and 1 years before a ledger's year.

    Counted back from that year, so the months used and every amount are the same in any year.
    """
    return (
        {**BUILDING, "bought_on": f"{year - 10}-06-10"},
        {**FRIDGE, "bought_on": f"{year - 5}-03-15"},
        {**LAPTOP, "bought_on": f"{year - 1}-06-01"},
    )


@pytest.fixture
def fresh(migrated_database_url: str) -> Iterator[Books]:
    """The one Property, its ledger not started (other tests may have left V1 records)."""
    with psycopg.connect(migrated_database_url) as connection:
        existing = connection.execute("SELECT id FROM app.properties").fetchone()
        if existing:
            property_id = UUID(str(existing[0]))
        else:
            property_id = insert_property(connection, insert_actor(connection))
        books = Books(connection, property_id, start=False)
        if books.scalar(
            "SELECT count(*) FROM app.gl_fiscal_years WHERE property_id = %s", (property_id,)
        ):
            pytest.skip("The kept Property already has a ledger")
        yield books
        connection.rollback()


def begin(books: Books, year: int) -> None:
    books.call("gl_begin_ledger", books.property_id, books.owner, year)
    if date(year, 1, 1) <= books.today:
        keep_open(books)
        settle(books)


def balance_with_cash(books: Books, cash_cents: int) -> None:
    """Cash, and the Owner's capital for the rest (the Assets list included)."""
    books.call(
        "gl_set_opening_lines",
        books.property_id,
        books.owner,
        lines(("1010", cash_cents, 0), *capital(cash_cents + worked_out_net(books))),
    )


def assets(books: Books) -> dict[str, dict[str, Any]]:
    rows = books.connection.execute(
        "SELECT value.item, value.id, value.status, value.monthly_cents, "
        "value.depreciation_cents, value.value_cents, fixed.opening_asset_id "
        "FROM app.gl_asset_values(%s) AS value "
        "JOIN app.gl_fixed_assets AS fixed ON fixed.id = value.id",
        (books.property_id,),
    ).fetchall()
    return {
        str(row[0]): {
            "id": row[1],
            "status": row[2],
            "monthly": int(row[3]),
            "depreciation": int(row[4]),
            "value": int(row[5]),
            "from_opening": row[6] is not None,
        }
        for row in rows
    }


def register_matches_1590(books: Books) -> None:
    total = sum(item["depreciation"] for item in assets(books).values())
    assert total == -books.balance("1590")


def depreciate(books: Books, period_id: UUID) -> None:
    """Post one month's depreciation (this function takes no correlation id)."""
    books.connection.execute("SELECT app.gl_post_depreciation(%s, %s)", (period_id, books.owner))


def test_the_assets_list_puts_each_old_item_in_the_register(fresh: Books) -> None:
    year = fresh.today.year - 1
    old_building, old_fridge, _ = old_items(year)
    one = Jsonb([old_building])
    fresh.refused("55000", "gl_set_opening_assets", fresh.property_id, fresh.owner, one)
    begin(fresh, year)
    fresh.refused("42501", "gl_set_opening_assets", fresh.property_id, fresh.manager, one)
    for wrong, words in (
        ({**old_building, "bought_on": f"{year}-01-01"}, "bought before"),
        ({**LAND, "useful_life_years": 50}, "land has no years"),
        ({**old_building, "useful_life_years": None}, "years are 1 to 100"),
        ({**old_building, "account": "1590"}, "1500, 1510, 1520 or 1530"),
        ({**old_building, "depreciation_before_cents": 12_000_001}, "0 up to the cost"),
        ({**old_fridge, "depreciation_before_cents": 10_000}, "years are used up"),
        ({**old_building, "unit_id": "00000000-0000-0000-0000-000000000001"}, "only 1520"),
    ):
        fresh.refused(
            "22023",
            "gl_set_opening_assets",
            fresh.property_id,
            fresh.owner,
            Jsonb([LAND, wrong]),
            match=words,
        )
    assert (
        fresh.call(
            "gl_set_opening_assets",
            fresh.property_id,
            fresh.owner,
            Jsonb([old_building, LAND, old_fridge]),
        )
        == 3
    )
    worked = {row[0]: row[1:3] for row in preview(fresh) if row[3] and row[0].startswith("15")}
    assert worked == {
        "1500": (30_000_000, 0),
        "1510": (12_000_000, 0),
        "1520": (60_000, 0),
        "1590": (0, 5_760_000),
    }
    # An asset account typed by hand as well would count the items twice.
    cash = 50_000
    fresh.call(
        "gl_set_opening_lines",
        fresh.property_id,
        fresh.owner,
        lines(
            ("1010", cash, 0),
            ("1520", 1_000, 0),
            *capital(cash + 1_000 + worked_out_net(fresh)),
        ),
    )
    fresh.refused(
        "22023",
        "gl_post_opening_balances",
        fresh.property_id,
        fresh.owner,
        match="Assets list",
    )
    balance_with_cash(fresh, cash)
    fresh.call("gl_post_opening_balances", fresh.property_id, fresh.owner)
    fresh.refused(
        "55000",
        "gl_set_opening_assets",
        fresh.property_id,
        fresh.owner,
        Jsonb([]),
        match="fixed once posted",
    )

    items = assets(fresh)
    assert set(items) == {"Main building", "Land", "Old fridge"}
    assert all(item["from_opening"] and item["status"] == "IN_USE" for item in items.values())
    building = items["Main building"]
    assert (building["monthly"], building["depreciation"], building["value"]) == (
        50_000,
        5_700_000,
        6_300_000,
    )
    assert (items["Land"]["monthly"], items["Land"]["value"]) == (0, 30_000_000)
    assert items["Old fridge"]["value"] == 0
    register_matches_1590(fresh)
    # Each item has its own lines in the opening entry.
    per_item = fresh.connection.execute(
        "SELECT count(DISTINCT line.fixed_asset_id) FROM app.gl_journal_lines AS line "
        "JOIN app.gl_journal_entries AS entry ON entry.id = line.entry_id "
        "WHERE entry.property_id = %s AND entry.entry_kind = 'OPENING'",
        (fresh.property_id,),
    ).fetchone()
    assert per_item == (3,)

    def due(item: str, month_end: date) -> int:
        return int(
            fresh.scalar("SELECT app.gl_depreciation_due(%s, %s)", (items[item]["id"], month_end))
        )

    january = date(year, 1, 31)
    assert (due("Main building", january), due("Old fridge", january)) == (50_000, 0)
    assert due("Land", january) == 0

    # A change of years counts from the ledger's first day: 25 years less 114 months used.
    fresh.call("gl_change_asset_life", building["id"], fresh.owner, 25, "Roof replaced in 2024")
    row = fresh.connection.execute(
        "SELECT starts_on, value_cents, months_left FROM app.gl_fixed_asset_life_changes "
        "WHERE fixed_asset_id = %s ORDER BY created_at DESC, id DESC LIMIT 1",
        (building["id"],),
    ).fetchone()
    assert row == (date(year, 1, 1), 6_300_000, 186)


def test_an_item_sold_or_thrown_away_leaves_the_books(fresh: Books) -> None:
    year = fresh.today.year - 1
    old_building, _, old_laptop = old_items(year)
    begin(fresh, year)
    fresh.call(
        "gl_set_opening_assets", fresh.property_id, fresh.owner, Jsonb([old_building, old_laptop])
    )
    balance_with_cash(fresh, 50_000)
    fresh.call("gl_post_opening_balances", fresh.property_id, fresh.owner)
    items = assets(fresh)
    building, laptop = items["Main building"]["id"], items["Office laptop"]["id"]
    depreciate(fresh, period(fresh, year, 1))

    sale = date(year, 3, 15)
    fresh.refused("42501", "gl_dispose_asset", building, fresh.manager, sale, 1, "1010", "Sold")
    fresh.refused(
        "22023", "gl_dispose_asset", building, fresh.owner, sale, 1, "1010", " ", match="Say why"
    )
    fresh.refused(
        "22023",
        "gl_dispose_asset",
        building,
        fresh.owner,
        date(fresh.today.year + 1, 1, 1),
        0,
        None,
        "Sold",
        match="between the day bought and today",
    )
    fresh.refused(
        "22023",
        "gl_dispose_asset",
        building,
        fresh.owner,
        sale,
        7_000_000,
        "1100",
        "Sold",
        match="cash or bank",
    )

    # Sold on 15 March: February's depreciation is posted with the sale, March's is not.
    entry = fresh.call(
        "gl_dispose_asset", building, fresh.owner, sale, 7_000_000, "1010", "Sold to the bank"
    )
    sold = fresh.lines(f"asset_disposal:{building}")
    assert ("6140", 50_000, 0) in sold
    assert ("1590", 0, 50_000) in sold
    # 5,700,000 before + 50,000 in January + 50,000 for February.
    assert ("1590", 5_800_000, 0) in sold
    assert ("1010", 7_000_000, 0) in sold
    assert ("1510", 0, 12_000_000) in sold
    # Value left 6,200,000; received 7,000,000: a gain of 8,000.00.
    assert ("4120", 0, 800_000) in sold
    assert sum(debit - credit for _, debit, credit in sold) == 0
    row = fresh.connection.execute(
        "SELECT asset.status, asset.disposed_on, asset.disposal_entry_id, "
        "disposal.depreciation_cents, disposal.gain_cents, disposal.received_cents "
        "FROM app.gl_fixed_assets AS asset "
        "JOIN app.gl_asset_disposals AS disposal ON disposal.fixed_asset_id = asset.id "
        "WHERE asset.id = %s",
        (building,),
    ).fetchone()
    assert row == ("DISPOSED", sale, entry, 50_000, 800_000, 7_000_000)
    after = assets(fresh)["Main building"]
    assert (after["status"], after["value"]) == ("DISPOSED", 0)
    register_matches_1590(fresh)
    fresh.refused(
        "55000",
        "gl_dispose_asset",
        building,
        fresh.owner,
        sale,
        0,
        None,
        "Again",
        match="Only an item in use",
    )

    # The sold item takes no more depreciation; March is posted for the laptop.
    for month in (2, 3):
        depreciate(fresh, period(fresh, year, month))
    assert (
        fresh.scalar(
            "SELECT count(*) FROM app.gl_journal_lines AS line "
            "JOIN app.gl_journal_entries AS entry ON entry.id = line.entry_id "
            "WHERE line.fixed_asset_id = %s AND entry.entry_kind = 'DEPRECIATION'",
            (building,),
        )
        == 2
    )
    fresh.refused(
        "55000",
        "gl_dispose_asset",
        laptop,
        fresh.owner,
        date(year, 3, 10),
        0,
        None,
        "Broken",
        match="already posted",
    )
    # Thrown away in April: no money, so the value left is a loss.
    fresh.call("gl_dispose_asset", laptop, fresh.owner, date(year, 4, 2), 0, None, "Broken screen")
    gone = fresh.lines(f"asset_disposal:{laptop}")
    # 30,000 before + 3 months of 5,000 = 45,000; value left 75,000.
    assert gone == [("1590", 45_000, 0), ("1530", 0, 120_000), ("4120", 75_000, 0)]
    register_matches_1590(fresh)
    fresh.refused("55000", "gl_change_asset_life", laptop, fresh.owner, 3, "More years")


def test_account_4120_is_in_the_chart_template(fresh: Books) -> None:
    row = fresh.connection.execute(
        "SELECT name_en, name_km, account_type FROM app.gl_chart_template WHERE code = '4120'"
    ).fetchone()
    assert row == ("Gain or loss on assets sold", "ចំណេញ ឬខាតពីការលក់ទ្រព្យសកម្ម", "INCOME")


def test_migration_497_follows_493_and_is_the_head() -> None:
    root = Path(__file__).resolve().parents[1]
    config = Config(str(root / "alembic.ini"))
    config.set_main_option("script_location", str(root / "migrations"))
    script = ScriptDirectory.from_config(config)
    revision = script.get_revision("20271011_497")
    assert revision is not None and revision.down_revision == "20271006_493"
    assert script.get_heads() == ["20271017_503"]  # the Overview read 498 and the HR fix 494 follow
