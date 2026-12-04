"""HTTP tests for the AI office page and New task (AI Manager upgrade step 6, DL-291), with an
in-memory flow.

Owner (AI staff thread, AI Manager upgrade phases 1 to 5 agreed 28 and 29 Nov 2026): the page is
for the Owner and the Manager (right "AI office"); Staff cannot open it. Give task, Not now and
New task need "Give tasks"; Add to FAQ and No need `telegram.faq`. The Manager sees only what the
Manager's rights open, and an AI staff's cost only with the right to its history.
"""

from __future__ import annotations

from datetime import date
from typing import Any
from uuid import UUID, uuid4

from fastapi.testclient import TestClient

from property_rental.ai_office_api import (
    AiOfficeInvalid,
    AiOfficeRefused,
    NewTask,
    SuggestionDecision,
    UnavailableAiOfficeFlow,
)
from property_rental.app import create_app
from test_unit_api import BROWSER, actor_with

OWNER_RIGHTS = (
    "ai_office.view",
    "staff_tasks.give",
    "telegram.faq",
    "problem_reports.read",
    "short_stays.read",
    "hr.employees.read",
    "hr.attendance.read",
    "expenses.approve",
    "telegram.contact",
    "utility.read",
    "accountant_ai.books_check",
)
EMPLOYEE = UUID("0b8f4d8e-61a2-4d8c-9a54-3c1f9a7d2e01")
TASK = {
    "request_id": "6a1c1b8e-3f7b-4d1a-8f0e-2b9c4a7d5e10",
    "employee_id": str(EMPLOYEE),
    "due_on": "2026-11-29",
    "unit_id": None,
    "problem_report_id": None,
    "title": "  Fix the door lock ",
    "details": "Bring the new lock.",
}


class InMemoryAiOfficeFlow:
    def __init__(self) -> None:
        self.reads: list[tuple[str, date | None, list[str]]] = []
        self.given: list[tuple[str, NewTask]] = []
        self.decisions: list[tuple[int, SuggestionDecision]] = []
        self.faqs: list[tuple[int, str]] = []
        self.report_reads: list[tuple[date | None, str | None, str | None]] = []
        self.fail: Exception | None = None

    def _check(self) -> None:
        if self.fail is not None:
            raise self.fail

    def day(
        self, actor_id: str, property_id: UUID, day: date | None, areas: list[str]
    ) -> dict[str, Any]:
        del actor_id, property_id
        self._check()
        self.reads.append(("day", day, areas))
        shown = "REPAIRS" in areas
        return {
            "day": str(day or date(2026, 11, 29)),
            "today": "2026-11-29",
            "can_give": True,
            "can_faq": True,
            "staff": [
                {
                    "staff": "AI_MANAGER",
                    "enabled": True,
                    "counts": {"reviews": 2},
                    "history": shown,
                    "month_cost_micro_usd": 11_400_000 if shown else None,
                    "monthly_limit_usd_cents": 3000 if shown else None,
                },
                {
                    "staff": "TENANT_HELPER",
                    "enabled": True,
                    "counts": {"answers": 5},
                    "history": True,
                    "month_cost_micro_usd": 1,
                    "monthly_limit_usd_cents": 0,
                },
            ],
            "suggestions": [],
            "tasks": [],
            "questions": [],
            "handovers": [],
            "faq": [],
        }

    def choices(
        self, actor_id: str, property_id: UUID, day: date | None, areas: list[str]
    ) -> dict[str, Any]:
        del actor_id, property_id
        self._check()
        self.reads.append(("choices", day, areas))
        return {"day": str(day), "people": [], "units": [], "problem_reports": []}

    def give(self, actor_id: str, property_id: UUID, task: NewTask) -> dict[str, Any]:
        del property_id
        self._check()
        self.given.append((actor_id, task))
        return {"result": "GIVEN", "task_id": str(uuid4()), "number": "T-0007"}

    def decide(
        self, actor_id: str, property_id: UUID, number: int, choice: SuggestionDecision
    ) -> str:
        del actor_id, property_id
        self._check()
        self.decisions.append((number, choice))
        return "GIVEN" if choice.decision == "GIVE" else "NOT_NOW"

    def faq_decide(self, actor_id: str, property_id: UUID, number: int, decision: str) -> str:
        del actor_id, property_id
        self._check()
        self.faqs.append((number, decision))
        return "ADDED" if decision == "ADD" else "NO"

    def reports(
        self,
        actor_id: str,
        property_id: UUID,
        day: date | None,
        topic: str | None,
        search: str | None,
    ) -> dict[str, Any]:
        """The Reports list (DL-292, test_report_feed_api.py)."""
        del actor_id, property_id
        self._check()
        self.report_reads.append((day, topic, search))
        return {
            "day": None if search else str(day or date(2026, 11, 30)),
            "today": "2026-11-30",
            "search": search,
            "topic": topic,
            "counts": {} if search else {"DAILY": 1},
            "items": [{"id": str(uuid4()), "topic": "DAILY", "body_en": "Day review"}],
        }


def client(property_id: UUID, flow: object, *capabilities: str) -> TestClient:
    return TestClient(
        create_app(
            actor_resolver=lambda _: actor_with(property_id, *capabilities),
            ai_office_flow=flow,  # type: ignore[arg-type]
        )
    )


def test_the_page_needs_ai_office_and_shows_only_the_readers_areas() -> None:
    property_id = uuid4()
    flow = InMemoryAiOfficeFlow()
    url = f"/properties/{property_id}/ai-office"
    staff = client(property_id, flow, "units.read", "problem_reports.read", "hr.attendance.read")
    other_property = client(uuid4(), flow, *OWNER_RIGHTS)
    assert staff.get(url).status_code == 403
    assert other_property.get(url).status_code == 403
    assert flow.reads == []

    page = client(property_id, flow, *OWNER_RIGHTS).get(url, params={"day": "2026-11-28"})
    assert page.status_code == 200
    data = page.json()["data"]
    assert flow.reads[-1][:2] == ("day", date(2026, 11, 28))
    # Every review area the Owner's rights open (AREA_RIGHTS).
    assert set(flow.reads[-1][2]) == {
        "REPAIRS",
        "CLEANING",
        "CHECKS",
        "ATTENDANCE",
        "EXPENSES",
        "AI_STAFF",
        "METERS",
        "BOOKS",
        "TASKS",
        "QUESTIONS",
    }
    manager_card, helper_card = data["staff"]
    assert manager_card["month_cost"] == "$11.40" and manager_card["monthly_limit"] == "$30.00"
    assert manager_card["month_used_percent"] == 38
    # A limit of $0.00 shows 0% used (the AI staff is stopped by its limit anyway).
    assert helper_card["month_cost"] == "$0.01" and helper_card["month_used_percent"] == 0

    # A Manager who holds only "AI office": tasks and questions, no costs.
    manager = client(property_id, flow, "ai_office.view")
    seen = manager.get(url).json()["data"]
    assert flow.reads[-1] == ("day", None, ["TASKS", "QUESTIONS"])
    assert seen["staff"][0]["month_cost"] is None and seen["staff"][0]["monthly_limit"] is None
    assert seen["staff"][0]["month_used_percent"] is None
    assert manager.get(url, params={"day": "29-11-2026"}).status_code == 422


def test_new_task_needs_give_tasks_a_browser_and_a_good_form() -> None:
    property_id = uuid4()
    flow = InMemoryAiOfficeFlow()
    url = f"/properties/{property_id}/ai-office/tasks"
    owner = client(property_id, flow, *OWNER_RIGHTS)
    reader = client(property_id, flow, "ai_office.view")

    assert reader.post(url, headers=BROWSER, json=TASK).status_code == 403
    assert owner.post(url, json=TASK).status_code == 403  # no browser check
    for change in (
        {"title": "   "},
        {"title": "x" * 101},
        {"details": "d" * 1001},
        {"unit_id": str(uuid4()), "problem_report_id": str(uuid4())},
        {"due_on": "tomorrow"},
        {"request_id": None},
        {"secret": "x"},
    ):
        assert owner.post(url, headers=BROWSER, json=TASK | change).status_code == 422, change
    assert flow.given == []

    given = owner.post(url, headers=BROWSER, json=TASK)
    assert given.status_code == 200 and given.json()["data"]["number"] == "T-0007"
    _actor, task = flow.given[-1]
    assert task.title == "Fix the door lock" and task.details == "Bring the new lock."
    assert task.employee_id == EMPLOYEE and task.due_on == date(2026, 11, 29)

    flow.fail = AiOfficeInvalid("NOT_FREE")
    refused = owner.post(url, headers=BROWSER, json=TASK)
    assert refused.status_code == 422 and refused.json()["error"]["code"] == "AI_OFFICE_NOT_FREE"
    flow.fail = AiOfficeRefused("refused")
    assert owner.post(url, headers=BROWSER, json=TASK).status_code == 403


def test_task_choices_need_give_tasks_and_pass_the_day_and_areas() -> None:
    property_id = uuid4()
    flow = InMemoryAiOfficeFlow()
    url = f"/properties/{property_id}/ai-office/task-choices"
    assert client(property_id, flow, "ai_office.view").get(url).status_code == 403
    found = client(property_id, flow, "staff_tasks.give", "problem_reports.read").get(
        url, params={"day": "2026-11-30"}
    )
    assert found.status_code == 200 and found.json()["data"]["day"] == "2026-11-30"
    assert flow.reads[-1] == ("choices", date(2026, 11, 30), ["REPAIRS"])


def test_suggestion_and_faq_decisions_need_their_rights_and_a_good_choice() -> None:
    property_id = uuid4()
    flow = InMemoryAiOfficeFlow()
    giver = client(property_id, flow, "ai_office.view", "staff_tasks.give")
    faq = client(property_id, flow, "ai_office.view", "telegram.faq")
    url = f"/properties/{property_id}/ai-office/suggestions/12/decision"
    faq_url = f"/properties/{property_id}/ai-office/faq/3/decision"

    assert faq.post(url, headers=BROWSER, json={"decision": "GIVE"}).status_code == 403
    assert giver.post(faq_url, headers=BROWSER, json={"decision": "ADD"}).status_code == 403
    for body in (
        {"decision": "MAYBE"},
        {"decision": "GIVE", "employee_id": str(EMPLOYEE)},
        {"decision": "GIVE", "due_on": "2026-11-30"},
        {"decision": "NOT_NOW", "employee_id": str(EMPLOYEE), "due_on": "2026-11-30"},
    ):
        assert giver.post(url, headers=BROWSER, json=body).status_code == 422, body
    zero = f"/properties/{property_id}/ai-office/suggestions/0/decision"
    assert giver.post(zero, headers=BROWSER, json={"decision": "GIVE"}).status_code == 422

    changed = giver.post(
        url,
        headers=BROWSER,
        json={"decision": "GIVE", "employee_id": str(EMPLOYEE), "due_on": "2026-11-30"},
    )
    assert changed.status_code == 200 and changed.json()["data"] == {"result": "GIVEN"}
    number, choice = flow.decisions[-1]
    assert number == 12 and choice.employee_id == EMPLOYEE
    assert choice.due_on == date(2026, 11, 30)
    later = giver.post(url, headers=BROWSER, json={"decision": "NOT_NOW"})
    assert later.json()["data"] == {"result": "NOT_NOW"}

    assert faq.post(faq_url, headers=BROWSER, json={"decision": "ADD"}).json()["data"] == {
        "result": "ADDED"
    }
    assert faq.post(faq_url, headers=BROWSER, json={"decision": "NO"}).json()["data"] == {
        "result": "NO"
    }
    assert faq.post(faq_url, json={"decision": "NO"}).status_code == 403  # no browser check
    assert flow.faqs == [(3, "ADD"), (3, "NO")]


def test_the_ai_office_without_a_database_answers_503() -> None:
    property_id = uuid4()
    owner = client(property_id, UnavailableAiOfficeFlow(), *OWNER_RIGHTS)
    assert owner.get(f"/properties/{property_id}/ai-office").status_code == 503
    assert (
        owner.post(
            f"/properties/{property_id}/ai-office/tasks", headers=BROWSER, json=TASK
        ).status_code
        == 503
    )
