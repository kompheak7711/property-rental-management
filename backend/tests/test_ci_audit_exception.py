"""The one exception of the CI dependency audit neither grows nor outlives its reason (DL-402).

Both backend audits in ci.yml leave out one finding in Pillow 13.0.0. Another --ignore-vuln only
makes pip-audit report less, so CI would stay green. These checks read the workflow files and
backend/uv.lock only (no network): no other finding is left out, no other workflow file leaves
one out, and the option goes as soon as a newer Pillow is locked.

Both audits read the package list from a pipe. Without pipefail a failed uv export goes unseen and
the audit is green on an empty list. The last check stays when the exception ends.
"""

from __future__ import annotations

import re
import tomllib
from pathlib import Path
from typing import Final

import pytest
import yaml  # type: ignore[import-untyped]  # PyYAML comes with uvicorn[standard]
from packaging.version import Version

REPOSITORY_ROOT: Final = Path(__file__).resolve().parents[2]
CI: Final = Path(".github/workflows/ci.yml")
ACCEPTED: Final = "CVE-2026-137940"
AFFECTED: Final = Version("13.0.0")
OPTION: Final = re.compile(r"--ignore-vuln[\s=\\]*[\"']?([^\s\"'|;&)]*)")


def audit_exception_problems(root: Path) -> list[str]:
    """Name each --ignore-vuln under root that DL-402 does not allow, by file, line and ID."""
    lock = tomllib.loads((root / "backend/uv.lock").read_text(encoding="utf-8"))
    pillows = [Version(item["version"]) for item in lock["package"] if item["name"] == "pillow"]
    locked = str(max(pillows)) if pillows else "none"
    outdated = not pillows or max(pillows) > AFFECTED
    problems: list[str] = []
    for path in sorted({root / CI, *(root / CI.parent).glob("*.y*ml")}):
        name = path.relative_to(root)
        # Whole-line comments go; the line numbers stay.
        text = re.sub(r"(?m)^[ \t]*#.*$", "", path.read_text(encoding="utf-8"))
        for found in OPTION.finditer(text):
            line = text.count("\n", 0, found.start()) + 1
            start = f"{name}:{line}: --ignore-vuln {found[1] or '(no ID)'}: "
            if name != CI:
                problems.append(start + "DL-402 allows the option only in ci.yml")
            elif found[1] != ACCEPTED:
                problems.append(start + f"DL-402 accepts only {ACCEPTED}")
            elif outdated:
                problems.append(
                    start + f"backend/uv.lock locks Pillow {locked}, not {AFFECTED} or older:"
                    " take the option and its comment out (DL-402)"
                )
    return problems


# A made-up workflow file: the first audit is on line 6, the second on line 8.
WORKFLOW: Final = """\
name: Made-up
jobs:
  audit:
    steps:
      - run: >-
          uvx pip-audit -r /dev/stdin {first}
      - run: >-
          uvx pip-audit -r /dev/stdin {second}
"""
GOOD: Final = "--ignore-vuln CVE-2026-137940"
IN_CI: Final = ".github/workflows/ci.yml"
IN_OTHER: Final = ".github/workflows/other.yml"
NOT_ACCEPTED: Final = "DL-402 accepts only CVE-2026-137940"
ONLY_IN_CI: Final = "DL-402 allows the option only in ci.yml"


def _take_out(locked: str) -> str:
    return (
        f"backend/uv.lock locks Pillow {locked}, not 13.0.0 or older:"
        " take the option and its comment out (DL-402)"
    )


@pytest.mark.parametrize(
    ("first", "second", "other", "pillows", "expected"),
    [
        # Accepted: both forms of the option, one audit step with it, and no option.
        pytest.param(GOOD, GOOD, "", ["13.0.0"], [], id="both-steps"),
        pytest.param(
            "--ignore-vuln=CVE-2026-137940",
            '--ignore-vuln \\\n          "CVE-2026-137940"',
            "",
            ["13.0.0"],
            [],
            id="equals-sign-quotes-and-line-break",
        ),
        pytest.param(GOOD, "", "", ["13.0.0"], [], id="one-step"),
        pytest.param(GOOD, GOOD, "", ["12.9.0"], [], id="older-pillow"),
        pytest.param("", "", "", ["13.0.0"], [], id="no-option"),
        pytest.param("", "", "", ["13.0.1"], [], id="no-option-newer-pillow"),
        pytest.param(
            "\n          # --ignore-vuln CVE-2000-0001", "", "", ["13.0.0"], [], id="comment-line"
        ),
        # The exception grows.
        pytest.param(
            "--ignore-vuln CVE-2000-0001",
            GOOD,
            "",
            ["13.0.0"],
            [f"{IN_CI}:6: --ignore-vuln CVE-2000-0001: {NOT_ACCEPTED}"],
            id="another-id",
        ),
        pytest.param(
            GOOD,
            f"{GOOD} --ignore-vuln=GHSA-0000-0000-0000",
            "",
            ["13.0.0"],
            [f"{IN_CI}:8: --ignore-vuln GHSA-0000-0000-0000: {NOT_ACCEPTED}"],
            id="second-id-next-to-the-accepted-one",
        ),
        pytest.param(
            '--ignore-vuln "$ID"',
            "--ignore-vuln",
            "",
            ["13.0.0"],
            [
                f"{IN_CI}:6: --ignore-vuln $ID: {NOT_ACCEPTED}",
                f"{IN_CI}:8: --ignore-vuln (no ID): {NOT_ACCEPTED}",
            ],
            id="variable-and-missing-id",
        ),
        pytest.param(
            "\n          # a comment line keeps the line numbers",
            "--ignore-vuln CVE-2000-0001",
            "",
            ["13.0.0"],
            [f"{IN_CI}:9: --ignore-vuln CVE-2000-0001: {NOT_ACCEPTED}"],
            id="line-number-after-a-comment",
        ),
        pytest.param(
            GOOD,
            GOOD,
            GOOD,
            ["13.0.0"],
            [f"{IN_OTHER}:6: {GOOD}: {ONLY_IN_CI}"],
            id="another-workflow-file",
        ),
        # The exception outlives its reason.
        pytest.param(
            GOOD,
            GOOD,
            "",
            ["13.0.1"],
            [f"{IN_CI}:{line}: {GOOD}: {_take_out('13.0.1')}" for line in (6, 8)],
            id="newer-pillow-both-steps",
        ),
        pytest.param(
            "",
            GOOD,
            "",
            ["13.0.1"],
            [f"{IN_CI}:8: {GOOD}: {_take_out('13.0.1')}"],
            id="newer-pillow-one-step",
        ),
        pytest.param(
            GOOD,
            "",
            "",
            ["13.0.0", "13.1.0"],
            [f"{IN_CI}:6: {GOOD}: {_take_out('13.1.0')}"],
            id="two-pillows-locked",
        ),
        pytest.param(
            GOOD,
            "",
            "",
            [],
            [f"{IN_CI}:6: {GOOD}: {_take_out('none')}"],
            id="pillow-no-longer-locked",
        ),
    ],
)
def test_the_audit_exception_check_names_each_growth_and_a_newer_pillow(
    tmp_path: Path, first: str, second: str, other: str, pillows: list[str], expected: list[str]
) -> None:
    (tmp_path / CI).parent.mkdir(parents=True)
    (tmp_path / CI).write_text(WORKFLOW.format(first=first, second=second), encoding="utf-8")
    (tmp_path / IN_OTHER).write_text(WORKFLOW.format(first=other, second=""), encoding="utf-8")
    packages = [("made-up", "99.0.0"), *(("pillow", version) for version in pillows)]
    lock = "".join(
        f'[[package]]\nname = "{name}"\nversion = "{version}"\n\n' for name, version in packages
    )
    (tmp_path / "backend").mkdir()
    (tmp_path / "backend/uv.lock").write_text(lock, encoding="utf-8")

    assert audit_exception_problems(tmp_path) == expected


def test_the_ci_audit_leaves_out_only_the_accepted_pillow_finding() -> None:
    problems = audit_exception_problems(REPOSITORY_ROOT)
    assert not problems, "\n".join(problems)


def test_the_ci_audit_steps_fail_when_the_package_export_fails() -> None:
    workflow = yaml.safe_load((REPOSITORY_ROOT / CI).read_text(encoding="utf-8"))
    audits = [
        step
        for job in workflow["jobs"].values()
        for step in job["steps"]
        if "pip-audit" in step.get("run", "")
    ]
    assert audits, f"{CI}: no step runs pip-audit"
    problems = [
        f"{CI}: step '{step['name']}': shell is {step.get('shell', 'not set')}, not bash:"
        " without pipefail a failed uv export goes unseen"
        for step in audits
        if "|" in step["run"] and step.get("shell") != "bash"
    ]
    assert not problems, "\n".join(problems)
