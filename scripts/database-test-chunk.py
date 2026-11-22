"""Pick one chunk of the main PostgreSQL test list (DL-269 trial, owner 22 Nov 2026).

Reads the list, one file a line in run order, on stdin and prints the files of chunk I of N.
Chunks are contiguous, so each keeps the run order of its files; they are balanced by the
seconds in ops/database-test-times.json (a file not listed counts as the median).

    printf '%s\\n' $database_test_suites | python3 scripts/database-test-chunk.py 2/3
"""

from __future__ import annotations

import json
import statistics
import sys
from pathlib import Path
from typing import Final

TIMES: Final = Path(__file__).resolve().parents[1] / "ops" / "database-test-times.json"


def chunk(files: list[str], index: int, count: int) -> list[str]:
    seconds: dict[str, int] = json.loads(TIMES.read_text(encoding="utf-8"))["seconds"]
    median = statistics.median(seconds.values()) if seconds else 1
    weights = [seconds.get(Path(name).name, median) for name in files]
    total = sum(weights)
    bounds = [total * step / count for step in range(1, count)]
    parts: list[list[str]] = [[] for _ in range(count)]
    running = 0.0
    part = 0
    for name, weight in zip(files, weights, strict=True):
        while part < count - 1 and running + weight / 2 > bounds[part]:
            part += 1
        parts[part].append(name)
        running += weight
    return parts[index - 1]


def main() -> None:
    try:
        index_text, count_text = sys.argv[1].split("/")
        index, count = int(index_text), int(count_text)
    except (IndexError, ValueError):
        sys.exit("usage: database-test-chunk.py I/N")
    if not 1 <= index <= count:
        sys.exit("I must be from 1 to N")
    files = [line.strip() for line in sys.stdin if line.strip()]
    for name in chunk(files, index, count):
        print(name)


if __name__ == "__main__":
    main()
