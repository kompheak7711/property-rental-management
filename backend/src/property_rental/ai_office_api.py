"""AI Manager upgrade step 6: the AI office page and New task (DL-291).

Owner (AI staff thread, AI Manager upgrade phases 1 to 5 agreed 28 and 29 Nov 2026): the AI
office page, for the Owner and the Manager (right "AI office"), shows one day at a time: each AI
staff's work and its cost this month against its limit, the suggestions with what happened and
who decided, the staff tasks, the questions to employees and the FAQ suggestions. Only the
buttons that also exist in the bot change anything: Give task and Not now (right "Give tasks";
Give task may first pick another employee or due day, like Change in the bot), and Add to FAQ
and No (right `telegram.faq`). New task (flow 5) gives a task by hand: the title and details as
written, an employee linked to the Staff bot who works that day, the due day, and the Unit or
Problem report it is about.

All reports in one place, step 1 (DL-292, owner 30 Nov 2026): the Reports list, every report the
bots sent, one day at a time with a topic filter, or a search of all days; the database leaves out
what the reader's rights do not open (migration `20270928_479`).

The reads and saves are the definer functions of migration `20270926_478` (and steps 3 and 5's
decisions with the chat OFFICE). The reader's rights choose the review areas the page shows
(AREA_RIGHTS, as for the reviews), so the Manager sees only what the Manager's rights open.
"""

from __future__ import annotations

from collections.abc import Callable
from datetime import date
from typing import Annotated, Any, Final, Literal, Protocol, TypeVar, cast
from uuid import UUID

import psycopg
from fastapi import APIRouter, HTTPException, Path, Query, Request, status
from pydantic import BaseModel, ConfigDict, Field, model_validator

from property_rental.access_control import (
    AI_OFFICE_CAPABILITY,
    STAFF_TASKS_GIVE_CAPABILITY,
    TELEGRAM_FAQ_CAPABILITY,
)
from property_rental.ai_manager_api import usd_from_micro
from property_rental.ai_manager_tools import AREA_RIGHTS
from property_rental.api_refusals import Refusal, RefusedRequest
from property_rental.browser_security import require_browser_mutation
from property_rental.identity import (
    ActorResolver,
    AuthenticatedActor,
    AuthorizationRequirement,
    is_authorized,
)
from property_rental.settings import Settings

TITLE_MAX: Final = 100
DETAILS_MAX: Final = 1000
NUMBER_MAX: Final = 99_999_999
DAY_READ: Final = "SELECT app.ai_office_day(%s, %s, %s, %s)"
CHOICES_READ: Final = "SELECT app.ai_office_task_choices(%s, %s, %s, %s)"
GIVE: Final = "SELECT app.give_staff_task(%s, %s, %s, %s, %s, %s, %s, %s, %s)"
CHANGE: Final = "SELECT app.ai_manager_change_card(%s, %s, 'OFFICE', %s, %s, %s)"
DECIDE: Final = "SELECT app.ai_manager_decide(%s, %s, %s, 'OFFICE', %s)"
FAQ_DECIDE: Final = "SELECT app.ai_manager_faq_decide(%s, %s, %s, 'OFFICE', %s)"
REPORTS_READ: Final = "SELECT app.ai_office_reports(%s, %s, %s, %s, %s)"
SEARCH_MIN: Final = 2
SEARCH_MAX: Final = 100
Topic = Literal["DAILY", "URGENT", "MONEY", "TASKS", "AI_STAFF"]
_T = TypeVar("_T")
PROBLEMS: Final[dict[str, str]] = {
    "NOT_VALID": "These values are refused",
    "OUT_OF_RANGE": "The day must be from today to 7 days ahead",
    "NOT_FOUND": "This person or record is not at this Property",
    "NOT_LINKED": "This employee has no Staff bot chat",
    "NOT_FREE": "This employee does not work on that day",
}


class AiOfficeUnavailable(RuntimeError):
    """The database cannot be reached."""


class AiOfficeRefused(PermissionError):
    """The database refused the person (the rights changed since the sign-in)."""


class AiOfficeInvalid(ValueError):
    """A value breaks the approved rules; `code` is the database hint."""

    def __init__(self, code: str) -> None:
        super().__init__(code)
        self.code = code


class NewTask(BaseModel):
    """New task on the AI office page; `request_id` makes a second tap give the same task."""

    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)

    request_id: UUID
    employee_id: UUID
    due_on: date
    unit_id: UUID | None = None
    problem_report_id: UUID | None = None
    title: str = Field(min_length=1, max_length=TITLE_MAX)
    details: str | None = Field(default=None, max_length=DETAILS_MAX)

    @model_validator(mode="after")
    def _one_record(self) -> NewTask:
        if self.unit_id is not None and self.problem_report_id is not None:
            raise ValueError("a task is about one Unit or one Problem report")
        return self


class SuggestionDecision(BaseModel):
    """Give task (optionally with another employee and due day, like Change) or Not now."""

    model_config = ConfigDict(extra="forbid")

    decision: Literal["GIVE", "NOT_NOW"]
    employee_id: UUID | None = None
    due_on: date | None = None

    @model_validator(mode="after")
    def _change_with_give(self) -> SuggestionDecision:
        if (self.employee_id is None) != (self.due_on is None):
            raise ValueError("pick the employee and the due day together")
        if self.decision == "NOT_NOW" and self.employee_id is not None:
            raise ValueError("Not now has no employee")
        return self


class FaqDecision(BaseModel):
    model_config = ConfigDict(extra="forbid")

    decision: Literal["ADD", "NO"]


class AiOfficeFlow(Protocol):
    def day(
        self, actor_id: str, property_id: UUID, day: date | None, areas: list[str]
    ) -> dict[str, Any]: ...

    def choices(
        self, actor_id: str, property_id: UUID, day: date | None, areas: list[str]
    ) -> dict[str, Any]: ...

    def give(self, actor_id: str, property_id: UUID, task: NewTask) -> dict[str, Any]: ...

    def decide(
        self, actor_id: str, property_id: UUID, number: int, choice: SuggestionDecision
    ) -> str: ...

    def faq_decide(self, actor_id: str, property_id: UUID, number: int, decision: str) -> str: ...

    def reports(
        self,
        actor_id: str,
        property_id: UUID,
        day: date | None,
        topic: str | None,
        search: str | None,
    ) -> dict[str, Any]: ...


class UnavailableAiOfficeFlow:
    """Used when the app has no database."""

    def _fail(self) -> AiOfficeUnavailable:
        return AiOfficeUnavailable("AI office persistence is not configured")

    def day(self, *_: object) -> dict[str, Any]:
        raise self._fail()

    def choices(self, *_: object) -> dict[str, Any]:
        raise self._fail()

    def give(self, *_: object) -> dict[str, Any]:
        raise self._fail()

    def decide(self, *_: object) -> str:
        raise self._fail()

    def faq_decide(self, *_: object) -> str:
        raise self._fail()

    def reports(self, *_: object) -> dict[str, Any]:
        raise self._fail()


def _raise(exc: psycopg.Error) -> None:
    if exc.sqlstate == "42501":
        raise AiOfficeRefused("refused") from exc
    if exc.sqlstate == "22023":
        hint = str(getattr(exc.diag, "message_hint", "") or "")
        raise AiOfficeInvalid(hint or "NOT_VALID") from exc
    raise AiOfficeUnavailable("AI office persistence failed") from exc


class PostgresAiOfficeFlow:
    """Reads and saves through the definer functions of migration `20270926_478`."""

    def __init__(self, database_url: str) -> None:
        self._database_url = database_url

    def _run(self, call: Callable[[psycopg.Connection[Any]], _T]) -> _T:
        try:
            with psycopg.connect(self._database_url, connect_timeout=3) as connection:
                return call(connection)
        except psycopg.Error as exc:
            _raise(exc)
            raise  # pragma: no cover - _raise always raises

    @staticmethod
    def _value(
        connection: psycopg.Connection[Any], statement: str, values: tuple[object, ...]
    ) -> Any:
        row = connection.execute(statement, values).fetchone()
        if row is None or row[0] is None:
            raise AiOfficeUnavailable("AI office answer is empty")
        return row[0]

    def day(
        self, actor_id: str, property_id: UUID, day: date | None, areas: list[str]
    ) -> dict[str, Any]:
        return cast(
            dict[str, Any],
            self._run(lambda c: self._value(c, DAY_READ, (actor_id, property_id, day, areas))),
        )

    def choices(
        self, actor_id: str, property_id: UUID, day: date | None, areas: list[str]
    ) -> dict[str, Any]:
        return cast(
            dict[str, Any],
            self._run(lambda c: self._value(c, CHOICES_READ, (actor_id, property_id, day, areas))),
        )

    def give(self, actor_id: str, property_id: UUID, task: NewTask) -> dict[str, Any]:
        values = (
            property_id,
            actor_id,
            task.request_id,
            task.employee_id,
            task.due_on,
            task.unit_id,
            task.problem_report_id,
            task.title,
            task.details,
        )
        return cast(dict[str, Any], self._run(lambda c: self._value(c, GIVE, values)))

    def decide(
        self, actor_id: str, property_id: UUID, number: int, choice: SuggestionDecision
    ) -> str:
        def act(connection: psycopg.Connection[Any]) -> str:
            # Change and Give task in one transaction: both happen, or neither.
            if choice.employee_id is not None:
                changed = self._value(
                    connection,
                    CHANGE,
                    (property_id, number, choice.employee_id, choice.due_on, actor_id),
                )
                if changed.get("result") != "CHANGED":
                    return str(changed.get("result"))
            decision = "GIVEN" if choice.decision == "GIVE" else "NOT_NOW"
            decided = self._value(connection, DECIDE, (property_id, number, decision, actor_id))
            return str(decided.get("result"))

        return self._run(act)

    def faq_decide(self, actor_id: str, property_id: UUID, number: int, decision: str) -> str:
        decided = self._run(
            lambda c: self._value(c, FAQ_DECIDE, (property_id, number, decision, actor_id))
        )
        return str(decided.get("result"))

    def reports(
        self,
        actor_id: str,
        property_id: UUID,
        day: date | None,
        topic: str | None,
        search: str | None,
    ) -> dict[str, Any]:
        values = (actor_id, property_id, day, topic, search)
        return cast(dict[str, Any], self._run(lambda c: self._value(c, REPORTS_READ, values)))


def _money(cents: int) -> str:
    whole, part = divmod(cents, 100)
    return f"${whole:,}.{part:02d}"


def _staff_card(card: dict[str, Any]) -> dict[str, Any]:
    """The cost as exact USD text (to the cent, rounded up) next to the limit, when shown."""
    micro = card.get("month_cost_micro_usd")
    limit = card.get("monthly_limit_usd_cents")
    if micro is None or limit is None:
        return {**card, "month_cost": None, "monthly_limit": None, "month_used_percent": None}
    micro, limit = int(micro), int(limit)
    used = 0 if limit == 0 else min(999, (micro * 100) // (limit * 10_000))
    return {
        **card,
        "month_cost": usd_from_micro(micro),
        "monthly_limit": _money(limit),
        "month_used_percent": used,
    }


def create_ai_office_router(
    resolver: ActorResolver, flow: AiOfficeFlow, settings: Settings
) -> APIRouter:
    """The AI office page (AI office), New task and the decisions (Give tasks, FAQ)."""
    router = APIRouter(tags=["ai-office"])

    def person(request: Request, property_id: UUID, capability: str) -> AuthenticatedActor:
        actor = resolver(request)
        if actor is None:
            raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED)
        if not is_authorized(actor, AuthorizationRequirement(capability, str(property_id))):
            raise HTTPException(status_code=status.HTTP_403_FORBIDDEN)
        return actor

    def areas(actor: AuthenticatedActor, property_id: UUID) -> list[str]:
        """The review areas the person's rights open (AREA_RIGHTS, as for the reviews)."""
        return [
            area
            for area, right in AREA_RIGHTS.items()
            if is_authorized(actor, AuthorizationRequirement(right, str(property_id)))
        ]

    def meta(request: Request) -> dict[str, object]:
        return {"request_id": request.state.request_id}

    def run(call: Callable[[], _T]) -> _T:
        try:
            return call()
        except AiOfficeRefused as exc:
            raise HTTPException(status_code=status.HTTP_403_FORBIDDEN) from exc
        except AiOfficeInvalid as exc:
            # Coded for the screen: AI_OFFICE_NOT_FREE and the like.
            raise RefusedRequest(
                Refusal(
                    status.HTTP_422_UNPROCESSABLE_CONTENT,
                    "AI_OFFICE_" + exc.code.upper(),
                    PROBLEMS.get(exc.code, PROBLEMS["NOT_VALID"]),
                )
            ) from exc
        except AiOfficeUnavailable as exc:
            raise HTTPException(status_code=status.HTTP_503_SERVICE_UNAVAILABLE) from exc

    @router.get("/properties/{property_id}/ai-office")
    def read_day(
        property_id: UUID,
        request: Request,
        day: Annotated[date | None, Query()] = None,
    ) -> dict[str, object]:
        actor = person(request, property_id, AI_OFFICE_CAPABILITY)
        found = run(lambda: flow.day(actor.actor_id, property_id, day, areas(actor, property_id)))
        page = {**found, "staff": [_staff_card(card) for card in found.get("staff") or []]}
        return {"data": page, "meta": meta(request)}

    @router.get("/properties/{property_id}/ai-office/reports")
    def read_reports(
        property_id: UUID,
        request: Request,
        day: Annotated[date | None, Query()] = None,
        topic: Annotated[Topic | None, Query()] = None,
        q: Annotated[
            str | None, Query(min_length=SEARCH_MIN, max_length=SEARCH_MAX, pattern=r"\S")
        ] = None,
    ) -> dict[str, object]:
        """The Reports list (DL-292): one day's reports, or with `q` a search of all days."""
        actor = person(request, property_id, AI_OFFICE_CAPABILITY)
        found = run(lambda: flow.reports(actor.actor_id, property_id, day, topic, q))
        return {"data": found, "meta": meta(request)}

    @router.get("/properties/{property_id}/ai-office/task-choices")
    def read_choices(
        property_id: UUID,
        request: Request,
        day: Annotated[date | None, Query()] = None,
    ) -> dict[str, object]:
        actor = person(request, property_id, STAFF_TASKS_GIVE_CAPABILITY)
        found = run(
            lambda: flow.choices(actor.actor_id, property_id, day, areas(actor, property_id))
        )
        return {"data": found, "meta": meta(request)}

    @router.post("/properties/{property_id}/ai-office/tasks")
    def give_task(property_id: UUID, task: NewTask, request: Request) -> dict[str, object]:
        actor = person(request, property_id, STAFF_TASKS_GIVE_CAPABILITY)
        require_browser_mutation(request, settings)
        given = run(lambda: flow.give(actor.actor_id, property_id, task))
        return {"data": given, "meta": meta(request)}

    @router.post("/properties/{property_id}/ai-office/suggestions/{number}/decision")
    def decide(
        property_id: UUID,
        number: Annotated[int, Path(ge=1, le=NUMBER_MAX)],
        choice: SuggestionDecision,
        request: Request,
    ) -> dict[str, object]:
        actor = person(request, property_id, STAFF_TASKS_GIVE_CAPABILITY)
        require_browser_mutation(request, settings)
        result = run(lambda: flow.decide(actor.actor_id, property_id, number, choice))
        return {"data": {"result": result}, "meta": meta(request)}

    @router.post("/properties/{property_id}/ai-office/faq/{number}/decision")
    def decide_faq(
        property_id: UUID,
        number: Annotated[int, Path(ge=1, le=NUMBER_MAX)],
        choice: FaqDecision,
        request: Request,
    ) -> dict[str, object]:
        actor = person(request, property_id, TELEGRAM_FAQ_CAPABILITY)
        require_browser_mutation(request, settings)
        result = run(lambda: flow.faq_decide(actor.actor_id, property_id, number, choice.decision))
        return {"data": {"result": result}, "meta": meta(request)}

    return router
