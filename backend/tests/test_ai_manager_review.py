"""AI Manager upgrade step 2 (DL-289): the 07:30 and 18:00 reviews of the team's work.

Owner (AI staff thread, AI Manager upgrade phases 1 to 5 agreed 28 and 29 Nov 2026): the app finds
what needs attention by fixed rules; one AI call writes the summary and the suggestions in
English and Khmer; the AI may pick a person only from the app's list and a due day within 7
days; the Manager's review leaves out what the Manager may not see; at the cost limit the lists
still come without the AI. Tests use a fake AI and fake reads; nothing real is called.
"""

from __future__ import annotations

import json
from collections.abc import Mapping
from datetime import UTC, date, datetime, timedelta
from pathlib import Path
from types import SimpleNamespace
from typing import Any
from uuid import UUID

import anthropic
import httpx
import psycopg
import pytest

from property_rental import ai_manager_report as report
from property_rental import ai_manager_review as review
from property_rental.ai_manager_answer import MODEL
from property_rental.ai_manager_tools import (
    AREA_RIGHTS,
    TOOL_RIGHTS,
    AiManagerToolForbiddenError,
    visible_facts,
)
from test_ai_manager_report import (
    ACTOR,
    ANSWERS,
    OWNER,
    PROPERTY,
    FakeStore,
    FakeWarnings,
    cambodia,
)

MANAGER = 515151
MANAGER_ACTOR = UUID("00000000-0000-4000-8000-0000000000aa")
DARA = "00000000-0000-4000-8000-0000000000d1"
SREY = "00000000-0000-4000-8000-0000000000d2"
TODAY = date(2026, 11, 22)
EVERYTHING = frozenset({*AREA_RIGHTS.values(), *TOOL_RIGHTS.values()})
# A Manager who may see repairs, cleaning, daily checks and attendance, free Units and Leases,
# but not payments, Invoices, expense requests, the AI staff hand-overs or the Books check.
MANAGER_RIGHTS = frozenset(
    {
        "ai_office.view",
        "problem_reports.read",
        "short_stays.read",
        "hr.employees.read",
        "hr.attendance.read",
        "units.read",
        "leases.read",
    }
)

ITEMS: list[dict[str, Any]] = [
    {
        "key": "repair:UP-0123",
        "kind": "REPAIR_OPEN",
        "area": "REPAIRS",
        "rank": 1,
        "since": "2026-11-17T03:00:00+00:00",
        "number": "UP-0123",
        "unit": "U204",
        "where": "Unit U204",
        "type": "Air-con",
        "urgent": True,
        "status": "RECEIVED",
        "days_open": 5,
        "technician": None,
    },
    {
        "key": "cleaning:t1",
        "kind": "CLEANING_NOT_DONE",
        "area": "CLEANING",
        "rank": 2,
        "since": "2026-11-22",
        "unit": "U305",
        "task": "CHANGE_OVER",
        "day": "2026-11-22",
        "guest_arrives_today": True,
        "assigned_to": "Sreyneang",
    },
    {
        "key": "expense:ER-0007",
        "kind": "EXPENSE_WAITING",
        "area": "EXPENSES",
        "rank": 7,
        "since": "2026-11-19T02:00:00+00:00",
        "number": "ER-0007",
        "amount_usd_cents": 4550,
        "days_waiting": 3,
        "asked_by": "Sophea",
    },
    {
        "key": "absent:e1:2026-11-21",
        "kind": "ABSENT",
        "area": "ATTENDANCE",
        "rank": 6,
        "since": "2026-11-21",
        "name": "Vanna",
        "job": "Cleaner",
        "day": "2026-11-21",
    },
    {
        "key": "books:2026-11-22",
        "kind": "BOOKS_CHECK",
        "area": "BOOKS",
        "rank": 11,
        "since": "2026-11-22",
        "fix": 1,
        "check": 2,
    },
]
TEAM: dict[str, Any] = {
    "REPAIRS": {"new": 2, "done": 3, "open_now": 4, "urgent_open_now": 1},
    "CLEANING": {"tasks": 6, "done": 5, "skipped": 0, "not_done": 1},
    "CHECKS": {
        "daily_checks": [
            {"kind": "CLEANING", "on_duty": 2, "sent": 1, "not_sent": ["Sophea"]},
            {"kind": "TECHNICAL", "on_duty": 1, "sent": 1, "not_sent": []},
        ],
        "rounds_missed": 1,
        "shift_checks_missing": [],
    },
    "ATTENDANCE": {"worked": 6, "late": ["Dara"], "absent": ["Vanna"], "on_leave": 0},
    "EXPENSES": {"asked": 1, "waiting_now": 2},
    "AI_STAFF": {
        "tenant_helper": {"answers": 14, "handovers": 2},
        "front_desk_ai": {"answers": 6, "handovers": 1},
        "bill_readings": 0,
        "handovers_waiting": 1,
    },
    "BOOKS": {"fix": 1, "check": 2},
}
PEOPLE: list[dict[str, Any]] = [
    {"employee_id": DARA, "name": "Dara", "job": "Technician", "job_km": "ជាងបច្ចេកទេស"},
    {"employee_id": SREY, "name": "Sreyneang", "job": "Cleaner", "job_km": "អ្នកសម្អាត"},
]
AI_ANSWER: dict[str, Any] = {
    "summary": [
        {
            "en": "Repairs moved well: 3 done, but the U204 air-con is still open.",
            "km": "ការជួសជុលល្អ: រួច 3 ប៉ុន្តែម៉ាស៊ីនត្រជាក់ U204 នៅបើក។",
            "areas": ["REPAIRS"],
            "items": ["repair:UP-0123"],
        },
        {
            "en": "One expense request has waited 3 days.",
            "km": "សំណើចំណាយមួយរង់ចាំ 3 ថ្ងៃ។",
            "areas": ["EXPENSES"],
            "items": ["expense:ER-0007"],
        },
        {
            "en": "Cleaning was nearly all done.",
            "km": "ការសម្អាតស្ទើរតែរួចទាំងអស់។",
            "areas": ["CLEANING"],
            "items": [],
        },
    ],
    "suggestions": [
        {
            "item": "repair:UP-0123",
            "en": "Fix the U204 air-con.",
            "km": "ជួសជុលម៉ាស៊ីនត្រជាក់ U204។",
            "employee_id": DARA,
            "due_date": "2026-11-23",
        },
        {
            "item": "expense:ER-0007",
            "en": "Decide expense request ER-0007.",
            "km": "សម្រេចសំណើចំណាយ ER-0007។",
            "employee_id": None,
            "due_date": None,
        },
        {
            "item": "cleaning:t1",
            "en": "Clean U305 before the guest comes.",
            "km": "សម្អាត U305 មុនភ្ញៀវមក។",
            "employee_id": SREY,
            "due_date": "2026-11-22",
        },
    ],
}


class FakeSource:
    def __init__(self) -> None:
        self.down = False
        self.asked: list[tuple[UUID, date]] = []
        self.questions = 0
        self.ask_down = False
        self.facts_extra: dict[str, Any] = {}
        self.replies: list[dict[str, Any]] = []
        self.replies_since: list[datetime] = []
        self.replies_down = False

    def facts(self, actor_id: UUID, property_id: UUID, at: datetime, day: date) -> dict[str, Any]:
        self.asked.append((actor_id, day))
        if self.down:
            raise psycopg.OperationalError("down")
        return {
            "today": TODAY.isoformat(),
            "day": day.isoformat(),
            "team": TEAM,
            "items": ITEMS,
        } | self.facts_extra

    def candidates(self, actor_id: UUID, property_id: UUID, day: date) -> list[dict[str, Any]]:
        return PEOPLE

    def ask_employees(self, actor_id: UUID, property_id: UUID) -> int:
        self.questions += 1
        if self.ask_down:
            raise psycopg.OperationalError("down")
        return 2

    def faq_candidates(
        self, actor_id: UUID, property_id: UUID, since: datetime
    ) -> list[dict[str, Any]]:
        self.replies_since.append(since)
        if self.replies_down:
            raise psycopg.OperationalError("down")
        return self.replies


class Tools:
    """The 8 questions, asked as the bot's account or as the Manager's app user."""

    def __init__(self) -> None:
        self.calls: list[tuple[UUID, str]] = []

    def run(
        self, actor_id: UUID, property_id: UUID, name: str, arguments: Mapping[str, object]
    ) -> dict[str, object]:
        assert actor_id in (ACTOR, MANAGER_ACTOR) and property_id == PROPERTY
        self.calls.append((actor_id, name))
        return ANSWERS[name]


class Store(FakeStore):
    def __init__(self) -> None:
        super().__init__()
        self.values |= {"day_review_time": "18:00", "urgent_repair_minutes": 60}
        self.held: dict[UUID, frozenset[str]] = {ACTOR: EVERYTHING}
        self.managers: set[UUID] = set()

    def rights(self, actor_id: UUID) -> frozenset[str]:
        return self.held.get(actor_id, frozenset())

    def may_be_manager(self, actor_id: UUID) -> bool:
        return actor_id in self.managers


def _with_manager(store: Store, language: str | None = "km") -> None:
    store.values |= {
        "manager_actor_id": str(MANAGER_ACTOR),
        "manager_telegram_user_id": MANAGER,
        "manager_language": language,
    }
    store.held[MANAGER_ACTOR] = MANAGER_RIGHTS
    store.managers.add(MANAGER_ACTOR)


def _usage() -> SimpleNamespace:
    return SimpleNamespace(
        input_tokens=4000,
        output_tokens=900,
        cache_creation_input_tokens=0,
        cache_read_input_tokens=0,
    )


def _response(answer: object, stop: str = "end_turn") -> SimpleNamespace:
    words = answer if isinstance(answer, str) else json.dumps(answer, ensure_ascii=False)
    return SimpleNamespace(
        stop_reason=stop,
        content=[SimpleNamespace(type="text", text=words)],
        model=MODEL,
        usage=_usage(),
    )


class FakeClient:
    def __init__(self, responses: list[Any]) -> None:
        self.responses = list(responses)
        self.requests: list[dict[str, Any]] = []
        self.beta = SimpleNamespace(messages=SimpleNamespace(create=self.create))

    def create(self, **request: Any) -> Any:
        self.requests.append(json.loads(json.dumps(request, default=str)))
        found = self.responses.pop(0)
        if isinstance(found, Exception):
            raise found
        return found


def _run(
    store: Store,
    now: datetime,
    folder: Path,
    *,
    client: Any = None,
    source: FakeSource | None = None,
    warnings: FakeWarnings | None = None,
    tools: Tools | None = None,
    logged: list[str] | None = None,
) -> report.ReportResult:
    return report.run_reports(
        store=store,  # type: ignore[arg-type]
        tools=tools or Tools(),
        warnings=warnings or FakeWarnings(),
        actor_id=ACTOR,
        property_id=PROPERTY,
        now=now,
        status_directory=folder,
        log=(logged.append if logged is not None else lambda _: None),
        reviews=source or FakeSource(),
        client=client,
    )


def _saved(store: Store, kind: str, role: str = "OWNER") -> list[dict[str, Any]]:
    return [
        message
        for message in store.saved.values()
        if message["kind"] == kind and message.get("chat_role", "OWNER") == role
    ]


def test_the_app_keeps_only_what_it_can_check_from_the_ais_answer() -> None:
    facts = {"team": TEAM, "items": ITEMS}
    answer = json.loads(json.dumps(AI_ANSWER))
    answer["summary"] += [
        {"en": "About parking.", "km": "ចំណត។", "areas": ["PARKING"], "items": []},
        {"en": "A made-up line.", "km": "បន្ទាត់។", "areas": [], "items": ["repair:UP-9999"]},
        {"en": " ", "km": "ទទេ។", "areas": [], "items": []},
    ]
    answer["suggestions"] += [
        # Not on the app's list of people.
        {
            "item": "absent:e1:2026-11-21",
            "en": "Talk.",
            "km": "និយាយ។",
            "employee_id": "x",
            "due_date": None,
        },
        # A due day 8 days away.
        {
            "item": "books:2026-11-22",
            "en": "Fix.",
            "km": "កែ។",
            "employee_id": None,
            "due_date": "2026-11-30",
        },
        # A line the app did not find, and a second suggestion for the same line.
        {
            "item": "repair:UP-9999",
            "en": "Fix.",
            "km": "កែ។",
            "employee_id": None,
            "due_date": None,
        },
        {
            "item": "repair:UP-0123",
            "en": "Again.",
            "km": "ម្ដងទៀត។",
            "employee_id": None,
            "due_date": None,
        },
    ]
    checked = review.check_answer(answer, facts, PEOPLE, TODAY)
    assert [line.text["en"] for line in checked.summary] == [
        line["en"] for line in AI_ANSWER["summary"]
    ]
    assert [offer.item for offer in checked.suggestions] == [
        "repair:UP-0123",
        "expense:ER-0007",
        "cleaning:t1",
    ]
    first = checked.suggestions[0]
    assert first.employee is not None and first.employee["name"] == "Dara"
    assert first.due == date(2026, 11, 23)
    assert checked.dropped == 7
    # At most 6 summary lines and 5 suggestions are kept.
    many = {
        "summary": [AI_ANSWER["summary"][2]] * 9,
        "suggestions": [
            {
                "item": item["key"],
                "en": "Do it.",
                "km": "ធ្វើ។",
                "employee_id": None,
                "due_date": "2026-11-29",
            }
            for item in ITEMS + ITEMS[:1]
        ],
    }
    capped = review.check_answer(many, facts, PEOPLE, TODAY)
    assert len(capped.summary) == review.SUMMARY_MAX and len(capped.suggestions) == 5
    assert capped.dropped == 4


def test_the_morning_report_carries_yesterdays_team_work_and_suggestions(tmp_path: Path) -> None:
    store = Store()
    client = FakeClient([_response(AI_ANSWER)])
    source = FakeSource()
    result = _run(store, cambodia(7, 30), tmp_path, client=client, source=source)
    assert result.morning_report
    [owner] = _saved(store, "MORNING_REPORT")
    body = owner["body"]
    assert owner["telegram_user_id"] == OWNER and owner["chat_role"] == "OWNER"
    assert body.startswith("Good morning. CHETANA report for Sun 22 Nov 2026.")
    assert "Money received yesterday: $1,250.00 (3 payments)" in body
    assert "Staff yesterday" not in body
    assert (
        "Yesterday's team work:\n"
        "- Repairs moved well: 3 done, but the U204 air-con is still open.\n"
        "- One expense request has waited 3 days.\n"
        "- Cleaning was nearly all done.\n"
    ) in body
    # The morning report has its own Books check line, so the list leaves it out.
    assert (
        "Needs attention (4, most urgent first):\n"
        "1. URGENT UP-0123 Unit U204: Air-con, open 5 days\n"
        "2. Unit U305: cleaning not done, the guest arrives today (Sreyneang)\n"
        "3. Expense request ER-0007 ($45.50) by Sophea: waiting 3 days\n"
        "4. Vanna (Cleaner): absent without leave on Sat 21 Nov\n"
    ) in body
    assert (
        "Suggestions:\n"
        "1. Fix the U204 air-con. Suggest: Dara (Technician), due Mon 23 Nov.\n"
        "2. Decide expense request ER-0007.\n"
        "3. Clean U305 before the guest comes. Suggest: Sreyneang (Cleaner), due Sun 22 Nov.\n"
    ) in body
    assert body.endswith("Ask me anything about the app in this chat.")
    # One AI call, with structured output; its cost is saved on the Owner's message.
    [request] = client.requests
    assert request["output_config"]["format"]["type"] == "json_schema"
    assert "UP-0123" in request["messages"][0]["content"]
    assert "Dara" in request["messages"][0]["content"]
    assert owner["cost_micro_usd"] > 0 and owner["model"] == MODEL
    assert source.asked == [(ACTOR, date(2026, 11, 21))]
    assert not _saved(store, "MORNING_REPORT", "MANAGER")


def test_the_manager_gets_it_in_khmer_without_what_the_managers_rights_do_not_open(
    tmp_path: Path,
) -> None:
    store = Store()
    _with_manager(store, None)  # no language picked yet: Khmer
    client = FakeClient([_response(AI_ANSWER)])
    tools = Tools()
    _run(store, cambodia(7, 30), tmp_path, client=client, tools=tools)
    assert len(client.requests) == 1
    [mine] = _saved(store, "MORNING_REPORT", "MANAGER")
    body = mine["body"]
    assert mine["telegram_user_id"] == MANAGER and not mine.get("cost_micro_usd")
    assert body.startswith("អរុណសួស្តី។ របាយការណ៍ CHETANA សម្រាប់ថ្ងៃ 22/11/2026។")
    # Parts the Manager has no right for are left out; the rest are asked as the Manager.
    assert "ប្រាក់ទទួលបានម្សិលមិញ" not in body and "ថ្លៃឈ្នួលមិនទាន់បង់" not in body
    assert "បន្ទប់ទំនេរថ្ងៃនេះ: 2 (U101, U305)" in body
    assert "បញ្ហាដែលនៅបើក: 2 (បន្ទាន់ 1)" in body
    assert (MANAGER_ACTOR, "money_received") not in tools.calls
    assert (MANAGER_ACTOR, "open_problems") in tools.calls
    assert "ការជួសជុលល្អ: រួច 3 ប៉ុន្តែម៉ាស៊ីនត្រជាក់ U204 នៅបើក។" in body
    assert "ER-0007" not in body and "សំណើចំណាយ" not in body
    assert "1. បន្ទាន់ UP-0123 បន្ទប់ U204: Air-con, បើក 5 ថ្ងៃ" in body
    assert "3. Vanna (Cleaner): អវត្តមានគ្មានច្បាប់ ថ្ងៃ 21/11" in body
    assert "1. ជួសជុលម៉ាស៊ីនត្រជាក់ U204។ ស្នើ: Dara (ជាងបច្ចេកទេស), ត្រឹមថ្ងៃ 23/11។" in body
    assert body.endswith("សួរខ្ញុំអំពីកម្មវិធីនៅក្នុងការជជែកនេះ។")
    # A Manager who picked English reads English.
    english = Store()
    _with_manager(english, "en")
    _run(english, cambodia(7, 30), tmp_path / "en", client=FakeClient([_response(AI_ANSWER)]))
    [read] = _saved(english, "MORNING_REPORT", "MANAGER")
    assert read["body"].startswith("Good morning.") and "Yesterday's team work:" in read["body"]
    # A Manager who may not be Manager any more gets nothing.
    gone = Store()
    _with_manager(gone)
    gone.managers.clear()
    _run(gone, cambodia(7, 30), tmp_path / "gone", client=FakeClient([_response(AI_ANSWER)]))
    assert not _saved(gone, "MORNING_REPORT", "MANAGER")


def test_at_the_cost_limit_or_without_the_ai_the_lists_still_come(tmp_path: Path) -> None:
    store = Store()
    store.cost = 2000 * 10_000
    client = FakeClient([])
    _run(store, cambodia(7, 30), tmp_path, client=client)
    [owner] = _saved(store, "MORNING_REPORT")
    assert client.requests == []
    assert (
        "Yesterday's team work:\n"
        "- Repairs: 3 done, 2 new, 4 still open (1 urgent)\n"
        "- Cleaning: 5 of 6 done, 1 not done\n"
        "- Daily checks: 2 of 3 sent (not sent: Sophea)\n"
        "- Patrol rounds missed: 1\n"
        "- Attendance: 6 worked; absent: Vanna; late: Dara\n"
        "- Expense requests: 1 new, 2 waiting\n"
        "- AI staff: Tenant helper 14 answers, 2 hand-overs; Front desk AI 6 answers, "
        "1 hand-overs; 1 hand-overs waiting for a person\n"
    ) in owner["body"]
    assert "Suggestions:" not in owner["body"]
    assert "The AI limit for this month is used up" in owner["body"]
    assert not owner.get("cost_micro_usd")

    nokey = Store()
    _run(nokey, cambodia(7, 30), tmp_path / "nokey", client=None)
    [plain] = _saved(nokey, "MORNING_REPORT")
    assert "- Repairs: 3 done" in plain["body"] and "AI limit" not in plain["body"]


def test_when_the_ai_or_the_facts_fail_the_report_still_comes(tmp_path: Path) -> None:
    request = httpx.Request("POST", "https://api.anthropic.com/v1/messages")
    for index, failure in enumerate(
        [
            anthropic.APIConnectionError(request=request),
            _response("not json"),
            _response(AI_ANSWER, stop="refusal"),
        ]
    ):
        store = Store()
        logged: list[str] = []
        _run(
            store,
            cambodia(7, 30),
            tmp_path / str(index),
            client=FakeClient([failure]),
            logged=logged,
        )
        [owner] = _saved(store, "MORNING_REPORT")
        assert "- Repairs: 3 done, 2 new" in owner["body"]
        assert "Suggestions:" not in owner["body"]
        assert any(line.startswith("ai_manager_review:ai_failed:") for line in logged)
    store = Store()
    source = FakeSource()
    source.down = True
    client = FakeClient([])
    logged = []
    _run(store, cambodia(7, 30), tmp_path / "down", client=client, source=source, logged=logged)
    [owner] = _saved(store, "MORNING_REPORT")
    assert "Yesterday's team work: the app could not answer this now." in owner["body"]
    assert "Money received yesterday: $1,250.00" in owner["body"]
    assert client.requests == [] and "ai_manager_review:facts_not_read" in logged


def test_the_day_review_comes_once_at_the_day_review_time(tmp_path: Path) -> None:
    store = Store()
    _with_manager(store, "en")
    source = FakeSource()
    assert not _run(store, cambodia(17, 59), tmp_path, source=source).day_review
    client = FakeClient([_response(AI_ANSWER)])
    assert _run(store, cambodia(18, 0), tmp_path, client=client, source=source).day_review
    [owner] = _saved(store, "DAY_REVIEW")
    [mine] = _saved(store, "DAY_REVIEW", "MANAGER")
    assert owner["body"].startswith(
        "Good evening. CHETANA day review for Sun 22 Nov 2026.\n\nToday's team work:\n"
    )
    assert "Money received" not in owner["body"]
    # The day review lists the Books check too (there is no Books line in it).
    assert "5. Books check: 1 to fix, 2 to check" in owner["body"]
    assert "Books check" not in mine["body"]
    assert source.asked[-1] == (ACTOR, TODAY)
    assert not _run(store, cambodia(18, 5), tmp_path, client=client, source=source).day_review
    assert len(client.requests) == 1
    # Another review time from Settings, and none while the AI Manager is off.
    later = Store()
    later.values["day_review_time"] = "19:30"
    assert not _run(later, cambodia(18, 0), tmp_path / "later").day_review
    assert _run(later, cambodia(19, 31), tmp_path / "later").day_review
    off = Store()
    off.values["enabled"] = False
    assert not _run(off, cambodia(18, 0), tmp_path / "off").day_review


def test_an_urgent_repair_nobody_has_taken_is_warned_to_both_after_the_quiet_hours(
    tmp_path: Path,
) -> None:
    store = Store()
    _with_manager(store)
    warnings = FakeWarnings()
    warnings.not_taken = [
        {
            "id": "p1",
            "report_number": "UP-0200",
            "kind": "UNIT",
            "unit_number": "U204",
            "place": None,
            "problem_type": "Water leak",
            "created_at": cambodia(10, 0),
        }
    ]
    _run(store, cambodia(10, 30), tmp_path, warnings=warnings)
    assert not [m for m in store.saved.values() if "nobody has taken" in m["body"]]
    _run(store, cambodia(11, 1), tmp_path, warnings=warnings)
    owner = [m for m in store.saved.values() if "nobody has taken" in m["body"]]
    assert [m["body"] for m in owner] == [
        "Urgent repair nobody has taken: UP-0200 Water leak at Unit U204, made at 10:00. "
        "Open it in the app: Operations, Problem reports."
    ]
    [mine] = _saved(store, "WARNING", "MANAGER")
    assert mine["telegram_user_id"] == MANAGER
    assert mine["body"].startswith(
        "ការជួសជុលបន្ទាន់ដែលមិនទាន់មាននរណាទទួល: UP-0200 Water leak នៅ បន្ទប់ U204"
    )
    count = len(store.saved)
    _run(store, cambodia(11, 3), tmp_path, warnings=warnings)
    assert len(store.saved) == count

    # Made in the evening: it waits through the quiet hours until 06:00.
    night = Store()
    warnings.not_taken = [dict(warnings.not_taken[0], id="p2", created_at=cambodia(21, 30))]
    _run(night, cambodia(22, 45), tmp_path / "night", warnings=warnings)
    assert not night.saved
    _run(night, cambodia(6, 0, day=23), tmp_path / "night", warnings=warnings)
    assert [m["kind"] for m in night.saved.values()] == ["WARNING"]
    # A Manager without the Problem reports right does not get it.
    blind = Store()
    _with_manager(blind)
    blind.held[MANAGER_ACTOR] = frozenset({"ai_office.view"})
    warnings.not_taken = [dict(warnings.not_taken[0], id="p3", created_at=cambodia(9, 0))]
    _run(blind, cambodia(11, 0), tmp_path / "blind", warnings=warnings)
    assert not _saved(blind, "WARNING", "MANAGER") and _saved(blind, "WARNING")


@pytest.mark.parametrize("language", ["en", "km"])
def test_every_line_kind_reads_in_both_languages(language: str) -> None:
    more: list[dict[str, Any]] = [
        {"kind": "REPEAT_PROBLEM", "unit": "U101", "type": "Water leak", "times": 3, "days": 30},
        {
            "kind": "CLEANING_NOT_DONE",
            "unit": "U102",
            "day": "2026-11-20",
            "guest_arrives_today": False,
            "assigned_to": None,
        },
        {
            "kind": "HANDOVER_WAITING",
            "from": "TENANT_HELPER",
            "who": "Chan",
            "office_hours_waited": 3,
        },
        {"kind": "LATE_OFTEN", "name": "Dara", "job": "Technician", "times": 2},
        {"kind": "CHECKLIST_NOT_SENT", "check": "CLEANING", "people": ["Sophea", "Vanna"]},
        {"kind": "METER_MISSING", "missing": 4, "reading_day": "2026-11-24"},
        {
            "kind": "REPAIR_OPEN",
            "number": "BP-0001",
            "unit": None,
            "where": "Lobby floor 1",
            "type": "Light",
            "urgent": False,
            "days_open": 4,
        },
    ]
    lines = [review.item_line(item, language) for item in ITEMS + more]
    assert all(line and line not in review.WORDS[language] for line in lines)
    assert "U101" in lines[5] and "3" in lines[5]
    assert "Chan" in lines[7] and "Sophea, Vanna" in lines[9]
    assert "Lobby floor 1" in lines[11]
    shown = review.team_lines(TEAM, language)
    assert len(shown) == 7
    assert review.team_lines({}, language) == [review.WORDS[language]["nothing"]]


def test_the_review_leaves_out_areas_the_readers_rights_do_not_open() -> None:
    facts = {"today": "2026-11-22", "team": TEAM, "items": ITEMS}
    seen = visible_facts(facts, MANAGER_RIGHTS)
    assert set(seen["team"]) == {"REPAIRS", "CLEANING", "CHECKS", "ATTENDANCE"}
    assert [item["key"] for item in seen["items"]] == [
        "repair:UP-0123",
        "cleaning:t1",
        "absent:e1:2026-11-21",
    ]
    checked = review.check_answer(AI_ANSWER, facts, PEOPLE, TODAY)
    owners = review.for_reader(checked, facts, owner=True)
    managers = review.for_reader(checked, seen, owner=False)
    assert len(owners.summary) == 3 and len(owners.suggestions) == 3
    assert [line.areas for line in managers.summary] == [("REPAIRS",), ("CLEANING",)]
    assert [offer.item for offer in managers.suggestions] == ["repair:UP-0123", "cleaning:t1"]
    general = review.AiReview(
        summary=[review.SummaryLine({"en": "A calm day.", "km": "ថ្ងៃស្ងប់។"}, (), ())]
    )
    assert review.for_reader(general, seen, owner=False).summary == []
    assert len(review.for_reader(general, seen, owner=True).summary) == 1


def test_the_new_questions_need_their_rights_when_the_manager_asks() -> None:
    from property_rental.ai_manager_answer import ManagerTools

    asked: list[str] = []

    class Inner:
        def run(
            self, actor_id: UUID, property_id: UUID, name: str, arguments: Mapping[str, object]
        ) -> dict[str, object]:
            asked.append(name)
            return {}

    tools = ManagerTools(Inner(), frozenset({"ai_office.view", "problem_reports.read"}))
    for name in ("needs_attention", "repairs", "ai_staff_work"):
        tools.run(MANAGER_ACTOR, PROPERTY, name, {})
    with pytest.raises(AiManagerToolForbiddenError):
        tools.run(MANAGER_ACTOR, PROPERTY, "staff_work", {})
    assert asked == ["needs_attention", "repairs", "ai_staff_work"]


def test_a_day_shows_as_the_reader_reads_it() -> None:
    assert review.day_text("2026-11-23", "en") == "Mon 23 Nov"
    assert review.day_text(date(2026, 11, 23), "km") == "23/11"
    assert review.day_text("soon", "en") == "soon"
    assert review.day_text(datetime(2026, 11, 23, tzinfo=UTC) + timedelta(hours=1), "en") == (
        "Mon 23 Nov"
    )


# --- DL-290: the AI Manager asks the employee who knows ------------------------------------


@pytest.mark.parametrize("language", ["en", "km"])
def test_an_employees_answer_shows_on_its_line_in_both_languages(language: str) -> None:
    repair = ITEMS[0]
    plain = review.item_line(repair, language)
    words = review.WORDS[language]

    def asked(**change: Any) -> str:
        found = {"employee": "Dara", "status": "ANSWERED", "answer": "YES", "time": "10:05"}
        return review.item_line({**repair, "asked": found | change}, language)

    assert asked() == plain + words["asked_yes"].format(name="Dara", time="10:05")
    assert asked(answer="NO") == plain + words["asked_no"].format(name="Dara", time="10:05")
    written = asked(answer="TEXT", note="The part comes on Monday")
    assert written == plain + " (Dara, 10:05: The part comes on Monday)"
    long = asked(answer="TEXT", note="x" * 300)
    assert long.endswith("x" * 119 + "…)") and "x" * 120 not in long
    assert asked(status="NO_ANSWER") == plain + words["asked_none"].format(name="Dara")
    assert asked(status="WAITING") == plain + words["asked_waiting"].format(name="Dara")
    assert asked(employee=None, status="NO_ANSWER") == plain + words["asked_none"].format(
        name=words["someone"]
    )
    assert review.asked_text(repair, language) == ""
    assert review.asked_text({**repair, "asked": "Dara"}, language) == ""
    # The team's questions line comes only when someone was asked.
    team = {"QUESTIONS": {"asked": 3, "answered": 2, "no_answer": 1}}
    [line] = review.team_lines(team, language)
    assert line == words["questions"].format(asked=3, answered=2, no_answer=1)
    assert review.team_lines({"QUESTIONS": {"asked": 0}}, language) == [words["nothing"]]


def test_the_questions_join_the_review_facts_by_line_key() -> None:
    from property_rental.ai_manager_tools import with_questions

    facts = {"today": "2026-11-22", "team": TEAM, "items": ITEMS}
    assert with_questions(facts, None) == facts
    questions = {
        "team": {"QUESTIONS": {"asked": 1, "answered": 1, "no_answer": 0}},
        "answers": {
            "repair:UP-0123": {
                "employee": "Dara",
                "status": "ANSWERED",
                "answer": "NO",
                "note": None,
                "time": "10:05",
                "telegram_user_id": 9001,
            },
            "repair:UP-9999": {"employee": "Srey", "status": "WAITING"},
        },
    }
    joined = with_questions(facts, questions)
    assert joined["team"] == TEAM | {"QUESTIONS": {"asked": 1, "answered": 1, "no_answer": 0}}
    [repair, *others] = joined["items"]
    # Only the answer's own words go on, never the employee's Telegram account.
    assert repair["asked"] == {
        "employee": "Dara",
        "status": "ANSWERED",
        "answer": "NO",
        "note": None,
        "time": "10:05",
    }
    assert all("asked" not in item for item in others)
    assert len(joined["items"]) == len(ITEMS)


def test_after_the_review_the_ai_manager_asks_the_employees_and_a_failure_is_logged(
    tmp_path: Path,
) -> None:
    store = Store()
    source = FakeSource()
    source.facts_extra = {
        "team": TEAM | {"QUESTIONS": {"asked": 2, "answered": 1, "no_answer": 1}},
        "items": [
            {
                **ITEMS[0],
                "asked": {
                    "employee": "Dara",
                    "status": "ANSWERED",
                    "answer": "TEXT",
                    "note": "Waiting for the part",
                    "time": "16:20",
                },
            },
            *ITEMS[1:],
        ],
    }
    logged: list[str] = []
    _run(store, cambodia(7, 30), tmp_path / "ok", source=source, logged=logged)
    [owner] = _saved(store, "MORNING_REPORT")
    assert (
        "1. URGENT UP-0123 Unit U204: Air-con, open 5 days (Dara, 16:20: Waiting for the part)"
        in (owner["body"])
    )
    assert "- Questions to staff: 2 asked, 1 answered" in owner["body"]
    assert source.questions == 1 and "ai_manager_review:questions_asked=2" in logged
    # The questions fail: the report still comes and the failure is logged.
    store = Store()
    source = FakeSource()
    source.ask_down = True
    logged = []
    _run(store, cambodia(7, 30), tmp_path / "down", source=source, logged=logged)
    assert _saved(store, "MORNING_REPORT")
    assert source.questions == 1 and "ai_manager_review:questions_not_asked" in logged
    # The facts fail: nobody is asked.
    store = Store()
    source = FakeSource()
    source.down = True
    _run(store, cambodia(7, 30), tmp_path / "nofacts", source=source)
    assert source.questions == 0
