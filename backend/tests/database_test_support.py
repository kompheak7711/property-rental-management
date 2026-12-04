"""Database reads shared by the PostgreSQL test suites (R4, DL-318).

Several suites carried their own copy of these reads. They keep their own names for them
(`held`, `outstanding`, `database_now`), which about 90 other suites import from them, and
those names now call the functions here, so each read is written once.
"""

from datetime import datetime
from typing import Any
from uuid import UUID

import psycopg


def _one(url: str, query: str, *parameters: object) -> tuple[Any, ...]:
    with psycopg.connect(url) as connection:
        found = connection.execute(query, parameters).fetchone()
    assert found is not None
    return found


def database_clock(url: str) -> datetime:
    """The database's own clock.

    The database refuses a time later than its statement time, and it runs in a container
    whose clock can lag the host clock, so a time taken from the host clock can fail at
    random (TEST-019).
    """
    value = _one(url, "SELECT clock_timestamp()")[0]
    assert isinstance(value, datetime)
    return value


def deposit_held_value(url: str, deposit: UUID, *, as_of_now: bool = False) -> int:
    """The deposit's held value in cents: for all time, or as of the statement's time."""
    if as_of_now:
        query = "SELECT app.deposit_held_value_at(%s,statement_timestamp())"
    else:
        query = "SELECT app.deposit_held_value_at(%s,'infinity')"
    return int(_one(url, query, deposit)[0])


def invoice_line_outstanding(url: str, line: UUID) -> int:
    """What is still owed on the Invoice line, in cents."""
    return int(_one(url, "SELECT app.invoice_line_outstanding(%s)", line)[0])
