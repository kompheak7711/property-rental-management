"""CI fails when "Find what changed" fails or gives no clear answer (DL-268, DL-269).

That job of ci.yml decides whether the long backend and PostgreSQL jobs run. When its script fails
unseen, or a value is neither true nor false, those jobs are skipped and CI stays green. So the
shell text of the deciding step and of both gate steps is read from ci.yml and run here, with the
shell its settings ask for and with made-up git and python3 commands. GitHub Actions itself does
not run: how it reads an if: or counts a skipped job is not checked.
"""

from __future__ import annotations

import os
import re
import shlex
import subprocess
import sys
from pathlib import Path
from typing import Any, Final, NamedTuple

import pytest
import yaml  # type: ignore[import-untyped]  # PyYAML comes with uvicorn[standard]

REPOSITORY_ROOT: Final = Path(__file__).resolve().parents[2]
CI: Final = Path(".github/workflows/ci.yml")
DECISION: Final = "Decide whether the backend and database checks are needed"
# How GitHub starts a step on Linux: with no shell: setting, and with shell: bash.
SHELLS: Final = {
    None: ["bash", "-e"],
    "bash": ["bash", "--noprofile", "--norc", "-eo", "pipefail"],
}
EXPRESSION: Final = re.compile(r"\$\{\{\s*(.+?)\s*\}\}")
REAL_PYTHON: Final = f'exec {shlex.quote(sys.executable)} "$@"'


class Gate(NamedTuple):
    """One gate step, the value it reads and the jobs it waits for."""

    job: str
    step: str
    value: str
    needed: tuple[str, ...]


BACKEND: Final = Gate(
    "backend", "Check that every backend test part passed", "full", ("backend-tests",)
)
POSTGRESQL: Final = Gate(
    "postgresql-migrations",
    "Check that every PostgreSQL job passed",
    "database",
    ("postgresql-chunks", "postgresql-ledger"),
)


def _job(name: str) -> dict[str, Any]:
    workflow = yaml.safe_load((REPOSITORY_ROOT / CI).read_text(encoding="utf-8"))
    assert name in workflow["jobs"], f"{CI}: no job '{name}'"
    job: dict[str, Any] = workflow["jobs"][name]
    return job


def _step(job: str, name: str) -> dict[str, Any]:
    found: list[dict[str, Any]] = [s for s in _job(job)["steps"] if s.get("name") == name]
    assert len(found) == 1, f"{CI}: job '{job}' has {len(found)} steps '{name}', not 1"
    return found[0]


def _run(
    step: dict[str, Any], values: dict[str, str], folder: Path, commands: dict[str, str]
) -> subprocess.CompletedProcess[str]:
    """Run the step's own text. values fills each ${{ }}; commands come first on the path."""
    name, shell = step["name"], step.get("shell")
    assert shell in SHELLS, f"{CI}: step '{name}': this test does not know shell: {shell}"

    def fill(text: str) -> str:
        unknown = set(EXPRESSION.findall(text)) - set(values)
        assert not unknown, f"{CI}: step '{name}': this test has no value for {sorted(unknown)}"
        return EXPRESSION.sub(lambda found: values[found[1]], text)

    programs = folder / "bin"
    programs.mkdir()
    for command, body in commands.items():
        (programs / command).write_text(f"#!/bin/sh\n{body}\n", encoding="utf-8")
        (programs / command).chmod(0o755)
    script = folder / "step.sh"
    script.write_text(fill(step["run"]), encoding="utf-8")
    return subprocess.run(
        [*SHELLS[shell], str(script)],
        cwd=REPOSITORY_ROOT,
        env={
            "PATH": f"{programs}{os.pathsep}{os.environ['PATH']}",
            "GITHUB_OUTPUT": str(folder / "output"),
            **{key: fill(str(value)) for key, value in step.get("env", {}).items()},
        },
        stdin=subprocess.DEVNULL,
        capture_output=True,
        text=True,
        timeout=60,
        check=False,
    )


def _run_gate(
    gate: Gate, value: str, results: dict[str, str], folder: Path, changes: str = "success"
) -> subprocess.CompletedProcess[str]:
    values = {
        "needs.changes.result": changes,
        f"needs.changes.outputs.{gate.value}": value,
        **{f"needs.{job}.result": result for job, result in results.items()},
    }
    return _run(_step(gate.job, gate.step), values, folder, {})


@pytest.mark.parametrize(
    ("event", "git", "python", "expected"),
    [
        pytest.param(
            "pull_request",
            "echo frontend/src/App.tsx",
            "cat > /dev/null; exit 1",
            None,
            id="the-script-fails",
        ),
        pytest.param("workflow_dispatch", "exit 128", REAL_PYTHON, "true", id="a-run-by-hand"),
        pytest.param(
            "pull_request",
            "echo frontend/src/App.tsx",
            REAL_PYTHON,
            "false",
            id="a-frontend-only-change",
        ),
        pytest.param("pull_request", "exit 128", REAL_PYTHON, "true", id="git-diff-fails"),
    ],
)
def test_the_ci_decision_step_fails_when_its_script_fails(
    tmp_path: Path, event: str, git: str, python: str, expected: str | None
) -> None:
    """expected is the answer for both values, or None when the step must fail."""
    step = _step("changes", DECISION)
    pull_request = event == "pull_request"
    values = {
        "github.event_name": event,
        "github.event.pull_request.base.sha": "1" * 40 if pull_request else "",
        "github.event.pull_request.head.sha": "2" * 40 if pull_request else "",
        "github.event.before": "",
        "github.sha": "3" * 40,
    }
    done = _run(step, values, tmp_path, {"git": git, "python3": python})

    start = f"{CI}: step '{DECISION}': exit code {done.returncode}"
    if expected is None:
        if done.returncode == 0:
            pytest.fail(
                f"{start} when the script fails (shell: {step.get('shell', 'not set')}):"
                " the failure goes unseen",
                pytrace=False,
            )
        return
    assert done.returncode == 0, f"{start}, not 0: {done.stderr}"
    output = (tmp_path / "output").read_text(encoding="utf-8")
    assert output.splitlines() == [f"full={expected}", f"database={expected}"]


@pytest.mark.parametrize(
    ("gate", "value", "failed", "passes"),
    [
        pytest.param(BACKEND, "", None, False, id="full-empty"),
        pytest.param(BACKEND, "yes", None, False, id="full-yes"),
        pytest.param(BACKEND, "true", None, True, id="full-true-parts-passed"),
        pytest.param(BACKEND, "true", "backend-tests", False, id="full-true-parts-failed"),
        pytest.param(BACKEND, "false", None, True, id="full-false-parts-skipped"),
        pytest.param(POSTGRESQL, "", None, False, id="database-empty"),
        pytest.param(POSTGRESQL, "yes", None, False, id="database-yes"),
        pytest.param(POSTGRESQL, "true", None, True, id="database-true-jobs-passed"),
        pytest.param(
            POSTGRESQL, "true", "postgresql-chunks", False, id="database-true-chunks-failed"
        ),
        pytest.param(
            POSTGRESQL, "true", "postgresql-ledger", False, id="database-true-ledger-failed"
        ),
        pytest.param(POSTGRESQL, "false", None, True, id="database-false-jobs-skipped"),
    ],
)
def test_the_ci_gates_fail_on_a_value_that_is_neither_true_nor_false(
    tmp_path: Path, gate: Gate, value: str, failed: str | None, passes: bool
) -> None:
    # GitHub skips the long jobs on every value but true.
    usual = "success" if value == "true" else "skipped"
    results = {job: "failure" if job == failed else usual for job in gate.needed}
    done = _run_gate(gate, value, results, tmp_path)

    start = f"{CI}: step '{gate.step}': exit code {done.returncode} with {gate.value} = '{value}'"
    if (done.returncode == 0) == passes:
        return
    if passes:
        pytest.fail(f"{start} and {results}: must pass: {done.stderr}", pytrace=False)
    if failed is not None:
        pytest.fail(f"{start} and {results}: a failed job must fail", pytrace=False)
    pytest.fail(f"{start}: neither true nor false must fail", pytrace=False)


@pytest.mark.parametrize(
    "gate", [pytest.param(BACKEND, id="full"), pytest.param(POSTGRESQL, id="database")]
)
def test_the_ci_gates_fail_when_the_deciding_job_did_not_succeed(
    tmp_path: Path, gate: Gate
) -> None:
    problems: list[str] = []
    condition = str(_job(gate.job).get("if", "not set"))
    if EXPRESSION.sub(r"\1", condition).strip() != "!cancelled()":
        problems.append(
            f"{CI}: job '{gate.job}': if is {condition}, not ${{{{ !cancelled() }}}}:"
            " the gate can be skipped when Find what changed fails, and a skipped job counts as"
            " passed"
        )
    done = _run_gate(gate, "false", dict.fromkeys(gate.needed, "skipped"), tmp_path, "failure")
    if done.returncode == 0:
        problems.append(
            f"{CI}: step '{gate.step}': exit code 0 with {gate.value} = 'false' when Find what"
            " changed ended with 'failure': must fail"
        )
    if problems:
        pytest.fail("\n".join(problems), pytrace=False)
