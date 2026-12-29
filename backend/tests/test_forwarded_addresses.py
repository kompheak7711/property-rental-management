"""Every short address of the API is passed on to it (DL-250, DL-253, DL-275).

Most routes start with /api/v1. Some have a short address without it, such as /units/{unit_id}.
The API gets a request for a short address only when the web server in front of it passes the
first word on, so five lists hold these words: the dev server, the cloud server's Caddyfile, the
screen recorder, the replay of the screen checks, and the API's own caching rule. This test reads
the files (it starts no web server) and compares each list with the routes of the app.
"""

from __future__ import annotations

import re
from pathlib import Path
from typing import Final

from property_rental.app import UNPREFIXED_API_PATHS, create_app

REPOSITORY_ROOT: Final = Path(__file__).resolve().parents[2]
# Where each file holds its list: the one group is the pattern an address is compared with.
PATTERN_PLACES: Final = {
    "frontend/vite.config.ts": r'"(\^/\([^"]+)":\s*api\b',
    "deploy/cloud/Caddyfile": r"@routes\s+path_regexp\s+(\S+)",
    "frontend/e2e/record.mjs": r"\bAPI_PATH\s*=\s*/(\S+)/;",
    "frontend/e2e/replay.ts": r"\bAPI_PATH\s*=\s*/(\S+)/;",
}
SERVER_LIST: Final = "backend/src/property_rental/app.py"


def _short_routes() -> list[str]:
    paths = create_app(actor_resolver=lambda _: None).openapi()["paths"]
    return sorted(path for path in paths if not path.startswith("/api/"))


def _pattern(file: str) -> str:
    """The pattern as written in the file; there must be exactly one."""
    found = re.findall(PATTERN_PLACES[file], (REPOSITORY_ROOT / file).read_text(encoding="utf-8"))
    assert len(found) == 1, f"{file}: expected one list of short addresses, found {len(found)}"
    return str(found[0])


def _words(file: str, pattern: str) -> set[str]:
    """The first words the pattern names, without `api` (the addresses with /api/v1)."""
    group = re.search(r"\(([a-z|-]+)\)", pattern)
    assert group is not None, f"{file}: the list of short addresses has no group of words"
    return set(group[1].split("|")) - {"api"}


def test_every_short_address_is_passed_on_by_every_list() -> None:
    routes = _short_routes()
    assert routes, "the app has no route without /api/"
    not_passed = {
        SERVER_LIST: [route for route in routes if not route.startswith(UNPREFIXED_API_PATHS)]
    }
    words = {SERVER_LIST: {path.strip("/") for path in UNPREFIXED_API_PATHS}}
    for file in PATTERN_PLACES:
        pattern = _pattern(file)
        not_passed[file] = [route for route in routes if re.search(pattern, route) is None]
        words[file] = _words(file, pattern)

    first_words = {route.split("/")[1] for route in routes}
    unknown = {file: sorted(listed - first_words) for file, listed in words.items()}
    problems = [
        f"{title}: " + "; ".join(f"{file}: {', '.join(items)}" for file, items in found.items())
        for title, found in (
            (
                "Short addresses that a list does not pass on",
                {file: items for file, items in not_passed.items() if items},
            ),
            (
                "Words in a list that no route has",
                {file: items for file, items in unknown.items() if items},
            ),
        )
        if found
    ]
    assert not problems, "\n".join(problems)
