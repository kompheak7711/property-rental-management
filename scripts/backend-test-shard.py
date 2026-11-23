"""Split the backend test files into parts that take about the same time in CI.

DL-269 (owner, 22 Nov 2026): the backend tests run as parallel parts. Every file in
backend/tests named test_*.py goes to exactly one part, so a new file is never left out. The
seconds in ops/backend-test-times.json only balance the parts; a file not listed counts as the
median. The split is the same on every run (longest file first, into the part with the least
time so far).

    python3 scripts/backend-test-shard.py --part 1 --parts 4   # the files of part 1, one a line
    python3 scripts/backend-test-shard.py --times-from job.log  # refresh the seconds from a CI log
"""

from __future__ import annotations

import argparse
import json
import re
import statistics
from datetime import datetime
from pathlib import Path
from typing import Final

ROOT: Final = Path(__file__).resolve().parents[1]
TESTS: Final = ROOT / "backend" / "tests"
TIMES: Final = ROOT / "ops" / "backend-test-times.json"
NOTE: Final = (
    "Seconds each backend test file took in CI. Used only to balance the backend test parts; "
    "a file not listed counts as the median. Refresh with "
    "scripts/backend-test-shard.py --times-from <CI job log>."
)


def test_files() -> list[str]:
    return sorted(path.name for path in TESTS.glob("test_*.py"))


def split(parts: int) -> list[list[str]]:
    seconds: dict[str, int] = json.loads(TIMES.read_text(encoding="utf-8"))["seconds"]
    files = test_files()
    median = statistics.median(seconds.values()) if seconds else 1
    weight = {name: seconds.get(name, median) for name in files}
    buckets: list[list[str]] = [[] for _ in range(parts)]
    totals = [0.0] * parts
    for name in sorted(files, key=lambda item: (-weight[item], item)):
        index = totals.index(min(totals))
        buckets[index].append(name)
        totals[index] += weight[name]
    return [sorted(bucket) for bucket in buckets]


def times_from_log(log: Path) -> dict[str, int]:
    """Seconds per file from a CI job log of `pytest` (timestamped lines)."""
    line_pattern = re.compile(r"^(\S+?)Z (?:(tests/test_\S+\.py) |=+ .* in [0-9.]+s)")
    seconds: dict[str, float] = {}
    current: tuple[str, datetime] | None = None
    for line in log.read_text(encoding="utf-8", errors="replace").splitlines():
        match = line_pattern.match(line)
        if match is None:
            continue
        stamp = datetime.fromisoformat(match.group(1)[:26])
        if current is not None:
            name, started = current
            seconds[name] = seconds.get(name, 0.0) + (stamp - started).total_seconds()
        current = None if match.group(2) is None else (match.group(2)[6:], stamp)
    return {name: max(1, round(value)) for name, value in sorted(seconds.items())}


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--part", type=int)
    parser.add_argument("--parts", type=int, default=4)
    parser.add_argument("--times-from", type=Path)
    arguments = parser.parse_args()
    if arguments.times_from is not None:
        seconds = times_from_log(arguments.times_from)
        TIMES.write_text(
            json.dumps({"_note": NOTE, "seconds": seconds}, indent=1) + "\n",
            encoding="utf-8",
        )
        print(f"{len(seconds)} files written to {TIMES.relative_to(ROOT)}")
        return
    if arguments.part is None or not 1 <= arguments.part <= arguments.parts:
        parser.error("--part must be from 1 to --parts")
    for name in split(arguments.parts)[arguments.part - 1]:
        print(f"tests/{name}")


if __name__ == "__main__":
    main()
