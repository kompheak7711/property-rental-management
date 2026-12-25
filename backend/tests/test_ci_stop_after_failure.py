"""A failed CI job ends as "failure" before the other jobs of its run are stopped (DL-418).

A job that cancels its own run is still running at that moment, so GitHub cancels it too: it reads
"cancelled", and nobody sees which job failed. So a small stop job after each long job names the
failed job and cancels the run. These checks read ci.yml only. GitHub Actions itself does not run:
how it reads an if: or ends a cancelled job is not checked.
"""

from __future__ import annotations

import re
from collections.abc import Mapping
from pathlib import Path
from typing import Any, Final

import pytest
import yaml  # type: ignore[import-untyped]  # PyYAML comes with uvicorn[standard]

REPOSITORY_ROOT: Final = Path(__file__).resolve().parents[2]
CI: Final = Path(".github/workflows/ci.yml")
STOP_JOB: Final = "stop-after-"
CANCEL: Final = re.compile(r"\bgh[\s\\]+run[\s\\]+cancel\b|/(?:force-)?cancel\b")
# The part of a job name that differs in each matrix job: "Tests (part ${{ matrix.part }} of 4)".
MATRIX_PART: Final = re.compile(r"\s*\([^()]*\$\{\{.*$")
# The jobs of ci.yml that need no stop job, each with the reason.
NO_STOP_JOB: Final = {
    "changes": "the job backend fails directly after it and has a stop job",
    "backend-tests": "the job backend fails directly after it and has a stop job",
    "postgresql-migrations": "it only adds up the results of other jobs",
}


def _needs(job: dict[str, Any]) -> list[str]:
    needs = job.get("needs", [])
    return [needs] if isinstance(needs, str) else list(needs)


def _commands(step: dict[str, Any]) -> str:
    """The step's shell text without its whole-line comments."""
    return re.sub(r"(?m)^[ \t]*#.*$", "", str(step.get("run", "")))


def _may_cancel(part: dict[str, Any]) -> bool:
    given = part.get("permissions")
    return given == "write-all" or (isinstance(given, dict) and given.get("actions") == "write")


def _stop_job_problems(name: str, jobs: dict[str, dict[str, Any]]) -> list[str]:
    job = jobs[name]
    steps = job.get("steps", [])
    start = f"{CI}: job '{name}'"
    problems: list[str] = []
    if not _may_cancel(job):
        problems.append(f"{start} has no actions: write of its own, so it cannot stop the run")
    cancels = [index for index, step in enumerate(steps) if CANCEL.search(_commands(step))]
    if not cancels:
        problems.append(f"{start} does not stop the run")
    needs = _needs(job)
    if len(needs) != 1 or needs[0] not in jobs:
        problems.append(f"{start} waits for {needs}, not for exactly one job of the file")
        return problems
    failed = needs[0]
    condition = str(job.get("if", "not set"))
    expected = f"${{{{ failure() && needs.{failed}.result != 'skipped' }}}}"
    if condition != expected:
        problems.append(f"{start}: if is {condition}, not {expected}")
    title = MATRIX_PART.sub("", str(jobs[failed].get("name", failed)))
    before = steps[: cancels[0]] if cancels else steps
    lines = [line for step in before for line in _commands(step).splitlines()]
    if not any("::error::" in line and title in line for line in lines):
        problems.append(f"{start} does not name '{title}' in an error line before the stop")
    return problems


def stop_problems(text: str, no_stop_job: Mapping[str, str]) -> list[str]:
    """Name each way in which the workflow text does not let a failed job end before the stop."""
    workflow: dict[str, Any] = yaml.safe_load(text)
    jobs: dict[str, dict[str, Any]] = workflow["jobs"]
    stop_jobs = [name for name in jobs if name.startswith(STOP_JOB)]
    followed = {needed for name in stop_jobs for needed in _needs(jobs[name])}
    problems: list[str] = []
    if _may_cancel(workflow):
        problems.append(f"{CI}: the top of the file gives actions: write to every job")
    for name, job in jobs.items():
        start = f"{CI}: job '{name}'"
        problems.extend(
            f"{start} waits for the stop job '{needed}'"
            for needed in _needs(job)
            if needed in stop_jobs
        )
        if name in stop_jobs:
            problems.extend(_stop_job_problems(name, jobs))
            continue
        problems.extend(
            f"{start} stops its own run in step '{step.get('name', 'no name')}',"
            ' so it reads "cancelled", not "failure"'
            for step in job.get("steps", [])
            if CANCEL.search(_commands(step))
        )
        if _may_cancel(job):
            problems.append(f"{start} has actions: write, which only a stop job needs")
        if name not in followed and name not in no_stop_job:
            problems.append(f"{start} has no stop job, so the other jobs run on after it fails")
    problems.extend(
        f"{CI}: no job '{name}', but the list of jobs without a stop job names it"
        for name in no_stop_job
        if name not in jobs
    )
    return problems


# A made-up workflow file that is right. Each case below changes one text in it.
WORKFLOW: Final = """\
name: Made-up
permissions:
  contents: read
jobs:
  find:
    name: Find
    steps:
      - name: Look
        run: make find
  build:
    name: Build (part ${{ matrix.part }} of 2)
    needs: find
    steps:
      - name: Make
        run: make build
  stop-after-build:
    name: Stop after a failed "Build"
    needs: build
    if: ${{ failure() && needs.build.result != 'skipped' }}
    permissions:
      actions: write
    steps:
      - name: Name the failed job
        run: |
          echo "::error::Failed: Build."
      - name: Stop the other jobs
        run: |
          gh run cancel "$RUN"
"""
STOP_JOB_TEXT: Final = WORKFLOW[WORKFLOW.index("  stop-after-build:") :]
STEPS_TEXT: Final = STOP_JOB_TEXT[STOP_JOB_TEXT.index("      - name: Name the failed job") :]
NAME_STEP: Final = STEPS_TEXT[: STEPS_TEXT.index("      - name: Stop the other jobs")]
CANCEL_STEP: Final = STEPS_TEXT[len(NAME_STEP) :]
CONDITION: Final = "${{ failure() && needs.build.result != 'skipped' }}"
BUILD: Final = f"{CI}: job 'build'"
STOP: Final = f"{CI}: job 'stop-after-build'"
OWN_STOP: Final = 'so it reads "cancelled", not "failure"'
NOT_NAMED: Final = f"{STOP} does not name 'Build' in an error line before the stop"


@pytest.mark.parametrize(
    ("old", "new", "expected"),
    [
        pytest.param("name: Made-up", "name: Made-up", [], id="right"),
        pytest.param("run: make find", "run: |\n          # gh run cancel", [], id="comment-line"),
        # The form of V1-060: the job stops its own run in its last step.
        pytest.param(
            STOP_JOB_TEXT,
            '      - name: Stop\n        if: failure()\n        run: gh run cancel "$RUN"\n',
            [
                f"{BUILD} stops its own run in step 'Stop', {OWN_STOP}",
                f"{BUILD} has no stop job, so the other jobs run on after it fails",
            ],
            id="the-job-stops-its-own-run",
        ),
        pytest.param(
            "run: make build",
            "run: gh api -X POST repos/made-up/app/actions/runs/1/cancel",
            [f"{BUILD} stops its own run in step 'Make', {OWN_STOP}"],
            id="the-job-stops-its-own-run-through-the-api",
        ),
        pytest.param(
            STOP_JOB_TEXT,
            "",
            [f"{BUILD} has no stop job, so the other jobs run on after it fails"],
            id="no-stop-job",
        ),
        pytest.param(
            "  find:\n    name: Find\n",
            "  search:\n    name: Find\n",
            [
                f"{CI}: job 'search' has no stop job, so the other jobs run on after it fails",
                f"{CI}: no job 'find', but the list of jobs without a stop job names it",
            ],
            id="a-new-job-and-an-old-name-in-the-list",
        ),
        # The stop job itself is wrong.
        pytest.param(
            "needs: build",
            "needs: [find, build]",
            [f"{STOP} waits for ['find', 'build'], not for exactly one job of the file"],
            id="waits-for-two-jobs",
        ),
        pytest.param(
            CONDITION,
            "${{ failure() }}",
            [f"{STOP}: if is ${{{{ failure() }}}}, not {CONDITION}"],
            id="runs-when-an-earlier-job-failed",
        ),
        pytest.param(
            f"    if: {CONDITION}\n",
            "",
            [f"{STOP}: if is not set, not {CONDITION}"],
            id="no-condition",
        ),
        pytest.param("Failed: Build.", "Failed: Find.", [NOT_NAMED], id="names-another-job"),
        pytest.param(STEPS_TEXT, CANCEL_STEP + NAME_STEP, [NOT_NAMED], id="names-it-too-late"),
        pytest.param(CANCEL_STEP, "", [f"{STOP} does not stop the run"], id="does-not-stop"),
        # The right to cancel a run, and a job that waits for a stop job.
        pytest.param(
            "    permissions:\n      actions: write\n",
            "",
            [f"{STOP} has no actions: write of its own, so it cannot stop the run"],
            id="no-right-to-stop",
        ),
        pytest.param(
            "  contents: read\n",
            "  contents: read\n  actions: write\n",
            [f"{CI}: the top of the file gives actions: write to every job"],
            id="every-job-has-the-right",
        ),
        pytest.param(
            "    needs: find\n",
            "    needs: find\n    permissions: write-all\n",
            [f"{BUILD} has actions: write, which only a stop job needs"],
            id="another-job-has-the-right",
        ),
        pytest.param(
            "    name: Find\n",
            "    name: Find\n    needs: stop-after-build\n",
            [f"{CI}: job 'find' waits for the stop job 'stop-after-build'"],
            id="a-job-waits-for-a-stop-job",
        ),
    ],
)
def test_the_stop_check_names_each_wrong_stop(old: str, new: str, expected: list[str]) -> None:
    assert WORKFLOW.count(old) == 1, f"the made-up workflow must hold this text once: {old}"
    problems = stop_problems(WORKFLOW.replace(old, new), {"find": "made-up reason"})
    assert problems == expected


def test_a_failed_ci_job_ends_before_the_run_is_stopped() -> None:
    text = (REPOSITORY_ROOT / CI).read_text(encoding="utf-8")
    problems = stop_problems(text, NO_STOP_JOB)
    if problems:
        pytest.fail("\n".join(problems), pytrace=False)
