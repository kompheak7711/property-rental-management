"""Decide which long CI checks a change needs (DL-268, owner 22 Nov 2026).

Reads the changed file paths, one a line, on stdin and prints two lines for $GITHUB_OUTPUT:

    full=true|false      the whole backend suite (4 parts), lint, types and build
    database=true|false  the PostgreSQL migration gate and the General Ledger database tests

- Only files under frontend/ or docs/, with or without the test list ops/traceability.json
  (DL-449), or that list alone: full=false, database=false. With any other file the list counts
  as "anything else" below.
- Also backend test files (backend/tests/test_*.py) that no PostgreSQL suite imports, for
  example a fix to an API test: full=true, database=false. The database suites cannot see them.
- Also the cloud server files (deploy/cloud/, DL-275): full=true, database=false. They are
  checked by backend/tests/test_cloud_deployment_files.py and change no migration.
- Anything else (backend/src, migrations, a *_migration.py suite or a file it imports, a
  *_support.py helper, scripts, CI, packages): full=true, database=true.
- No list (a run by hand, or the diff failed): everything runs.
"""

from __future__ import annotations

import re
import sys
from pathlib import Path
from typing import Final

ROOT: Final = Path(__file__).resolve().parents[1]
TESTS: Final = ROOT / "backend" / "tests"
TEST_LIST: Final = "ops/traceability.json"
IMPORT: Final = re.compile(
    r"^\s*(?:from|import)\s+([A-Za-z_][A-Za-z0-9_]*)", re.MULTILINE
)


def modules_the_database_suites_use() -> set[str]:
    """Test modules imported by a PostgreSQL suite, followed through further test imports."""
    local = {path.stem for path in TESTS.glob("*.py")}
    used: set[str] = set()
    queue = [path.stem for path in TESTS.glob("test_*_migration.py")]
    while queue:
        name = queue.pop()
        if name in used:
            continue
        used.add(name)
        text = (TESTS / f"{name}.py").read_text(encoding="utf-8")
        queue.extend(found for found in IMPORT.findall(text) if found in local)
    return used


def decide(changed: list[str]) -> tuple[bool, bool]:
    if not changed:
        return True, True
    outside_frontend = [
        path for path in changed if not path.startswith(("frontend/", "docs/"))
    ]
    if all(path == TEST_LIST for path in outside_frontend):
        return False, False
    database_modules = modules_the_database_suites_use()
    for path in outside_frontend:
        if path.startswith("deploy/cloud/"):
            continue
        name = Path(path).name
        is_backend_test = (
            path.startswith("backend/tests/")
            and Path(path).parent == Path("backend/tests")
            and name.startswith("test_")
            and name.endswith(".py")
        )
        if (
            not is_backend_test
            or name.endswith("_migration.py")
            or Path(path).stem in database_modules
        ):
            return True, True
    return True, False


def main() -> None:
    changed = [line.strip() for line in sys.stdin if line.strip()]
    full, database = decide(changed)
    print(f"full={'true' if full else 'false'}")
    print(f"database={'true' if database else 'false'}")


if __name__ == "__main__":
    main()
