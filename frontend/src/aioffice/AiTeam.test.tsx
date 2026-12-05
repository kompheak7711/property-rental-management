// AI staff design PR 2 (DL-366): the AI team page: Needs you, Your AI team, Today and All work
// today, built from the day the page already reads.

import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { MENU, pageName } from "../shell/navigation";
import { AiOfficePage } from "./AiOfficePage";
import { needSpan, needsYou, teamCost, todayLines } from "./AiTeam";
import type {
  AiOfficeApi,
  AiOfficeDay,
  AiStaffCard,
  OfficeHandover,
  OfficeSuggestion,
  OfficeTask,
  ReportsPage,
} from "./aiOfficeClient";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

function suggestion(patch: Partial<OfficeSuggestion> = {}): OfficeSuggestion {
  return {
    number: 15,
    made_on: "2026-11-29",
    time: "15:08",
    area: "REPAIRS",
    text_en: "U204: air-con repair is 5 days late",
    text_km: "U204៖ ការជួសជុលម៉ាស៊ីនត្រជាក់យឺត 5 ថ្ងៃ",
    unit: "U204",
    unit_id: "unit-204",
    problem_report: "UP-0127",
    problem_report_id: "report-127",
    employee_id: "emp-dara",
    employee: "Dara",
    employee_km: "ដារ៉ា",
    due_on: "2026-11-30",
    decision: null,
    chat_role: null,
    decided_by: null,
    decided_time: null,
    decided_on: null,
    task: null,
    open: true,
    ...patch,
  };
}

function task(patch: Partial<OfficeTask> = {}): OfficeTask {
  return {
    number: "T-0041",
    title_en: "Clean the roof water tank",
    title_km: "សម្អាតធុងទឹកលើដំបូល",
    details: null,
    unit: null,
    unit_id: null,
    problem_report: null,
    problem_report_id: null,
    employee: "Rithy",
    employee_km: "រិទ្ធី",
    due_on: "2026-11-27",
    status: "LATE",
    note: null,
    ended_on: null,
    ended_time: null,
    given_by: "kompheak",
    given_role: "OWNER",
    given_on: "2026-11-26",
    given_time: "07:42",
    ai_suggested: true,
    ...patch,
  };
}

function handover(patch: Partial<OfficeHandover> = {}): OfficeHandover {
  return {
    time: "14:21",
    source: "Tenant helper",
    who_en: "Sok Dara · Unit U208",
    who_km: "Sok Dara · បន្ទប់ U208",
    summary: "Asks to keep an e-bike in the room and charge it there.",
    sent_to: ["Sophea"],
    to_manager: false,
    answered_by: null,
    answered_by_km: null,
    answered_time: null,
    status: "WAITING",
    ...patch,
  };
}

function staff(patch: Partial<AiStaffCard> & Pick<AiStaffCard, "staff">) {
  return {
    enabled: true,
    counts: {},
    books: null,
    history: true,
    month_cost: "$1.00",
    monthly_limit: "$20.00",
    month_used_percent: 5,
    ...patch,
  } satisfies AiStaffCard;
}

/** A day with one item of every kind that may need the Owner. */
function busyDay(patch: Partial<AiOfficeDay> = {}): AiOfficeDay {
  return {
    day: "2026-11-29",
    today: "2026-11-29",
    can_give: true,
    can_faq: true,
    staff: [
      staff({
        staff: "AI_MANAGER",
        counts: { reviews: 1, suggestions: 3, questions: 2, faq: 1 },
        month_cost: "$11.40",
        monthly_limit: "$30.00",
        month_used_percent: 38,
      }),
      staff({
        staff: "TENANT_HELPER",
        counts: { answers: 41, handovers: 2 },
        month_cost: "$24.10",
        monthly_limit: "$30.00",
        month_used_percent: 80,
      }),
      staff({
        staff: "FRONT_DESK_AI",
        history: false,
        month_cost: null,
        monthly_limit: null,
        month_used_percent: null,
      }),
      staff({
        staff: "ACCOUNTANT_AI",
        counts: { bills_read: 3 },
        books: { status: "DONE", fix: 2, check: 3 },
        month_cost: "$2.60",
        monthly_limit: "$20.00",
        month_used_percent: 13,
      }),
    ],
    suggestions: [
      suggestion(),
      suggestion({
        number: 12,
        time: "08:10",
        text_en: "U112: no water",
        text_km: "U112៖ គ្មានទឹក",
        open: false,
        decision: "GIVEN",
        task: {
          number: "T-0044",
          employee: "Dara",
          employee_km: "ដារ៉ា",
          due_on: "2026-11-29",
        },
      }),
    ],
    tasks: [
      task(),
      task({
        number: "T-0044",
        title_en: "U112 no water",
        status: "DONE",
        employee: "Dara",
        ended_on: "2026-11-29",
        ended_time: "10:02",
      }),
      task({ number: "T-0045", status: "OPEN", due_on: "2026-11-30" }),
    ],
    questions: [
      {
        time: "13:30",
        area: "CLEANING",
        employee: "Rithy",
        employee_km: "រិទ្ធី",
        question_en: "Was the roof water tank cleaned?",
        question_km: "តើបានសម្អាតធុងទឹកលើដំបូលហើយឬនៅ?",
        status: "WAITING",
        answer: null,
        note: null,
        answered_time: null,
        unit: null,
        unit_id: null,
        problem_report: null,
        problem_report_id: null,
      },
    ],
    handovers: [
      handover(),
      handover({
        time: "10:15",
        source: "Front desk AI",
        who_en: "Li Wei",
        who_km: "Li Wei",
        summary: "Asks for a lower price.",
        answered_by: "Sophea",
        answered_by_km: "សុភា",
        answered_time: "10:32",
        status: "ANSWERED",
      }),
    ],
    faq: [
      {
        number: 3,
        time: "09:05",
        for_bots: "TENANT",
        question_en: "Where do I put my rubbish?",
        question_km: "តើខ្ញុំដាក់សំរាមនៅឯណា?",
        answer_en: "Please use the bins on the ground floor.",
        answer_km: "សូមប្រើធុងសំរាមនៅជាន់ផ្ទាល់ដី។",
        decision: null,
        chat_role: null,
        decided_by: null,
        decided_time: null,
        faq_number: null,
        open: true,
      },
    ],
    ...patch,
  };
}

const NO_REPORTS: ReportsPage = {
  day: "2026-11-29",
  today: "2026-11-29",
  search: null,
  counts: {},
  items: [],
};

function fakeApi(day: AiOfficeDay): AiOfficeApi {
  return {
    day: vi.fn().mockResolvedValue(day),
    reports: vi.fn().mockResolvedValue(NO_REPORTS),
    choices: vi.fn().mockResolvedValue({
      day: "2026-11-29",
      today: "2026-11-29",
      people: [],
      units: [],
      problem_reports: [],
    }),
    give: vi.fn(),
    decide: vi.fn().mockResolvedValue("GIVEN"),
    faqDecide: vi.fn().mockResolvedValue("ADDED"),
  } as unknown as AiOfficeApi;
}

function page(api: AiOfficeApi, language: "en" | "km" = "en") {
  return render(
    <AiOfficePage active api={api} language={language} propertyId="p1" />,
  );
}

/** The section or nav that a heading names. */
async function around(heading: string, tag: "section" | "nav") {
  const found = (
    await screen.findByRole("heading", { name: heading })
  ).closest<HTMLElement>(tag);
  if (found === null) throw new Error(`no ${tag} around ${heading}`);
  return found;
}

async function needsSection() {
  return within(await around("Needs you", "section"));
}

describe("AI team page", () => {
  it("TEST-FE-2678 Needs you lists, only for today, the hand-overs with no answer, open suggestions, late tasks, open FAQ suggestions, the Books check and an AI at 80% or more, in that order", () => {
    const day = busyDay();
    expect(needsYou(day).map((need) => need.kind)).toEqual([
      "handover",
      "suggestion",
      "task",
      "faq",
      "books",
      "limit",
    ]);
    const limit = needsYou(day).at(-1);
    expect(limit?.kind === "limit" && limit.card.staff).toBe("TENANT_HELPER");
    // An earlier day: its open items stay in its lists, nothing needs the reader there.
    expect(needsYou({ ...day, day: "2026-11-28" })).toEqual([]);
    // A Books check with nothing found, an AI turned off or whose cost the reader may not see.
    expect(
      needsYou(
        busyDay({
          handovers: [],
          suggestions: [],
          tasks: [],
          faq: null,
          staff: [
            staff({
              staff: "ACCOUNTANT_AI",
              books: { status: "DONE", fix: 0, check: 0 },
            }),
            staff({
              staff: "TENANT_HELPER",
              enabled: false,
              month_used_percent: 95,
            }),
            staff({
              staff: "FRONT_DESK_AI",
              history: false,
              month_used_percent: 90,
            }),
          ],
        }),
      ),
    ).toEqual([]);
  });

  it("TEST-FE-2679 shows at most 5 Needs you cards, each with its why line, then See all; no card is alone in a row on a desktop", async () => {
    page(fakeApi(busyDay()));
    const needs = await needsSection();
    expect(needs.getByText("6 waiting")).toBeTruthy();
    expect(
      needs.getAllByRole("article").map((card) => card.dataset.need),
    ).toEqual(["handover", "suggestion", "task", "faq", "books"]);
    const chat = needs.getByRole("article", {
      name: "Sok Dara · Unit U208 is waiting for an answer",
    });
    expect(within(chat).getByText("No answer yet")).toBeTruthy();
    // A suggestion or FAQ card names its kind once, in its top line: no tag repeats it.
    for (const kind of ["suggestion", "faq"]) {
      const card = needs
        .getAllByRole("article")
        .find((article) => article.dataset.need === kind);
      expect(card?.querySelector(".ait-need-top")?.textContent).toMatch(
        kind === "faq" ? /· FAQ ·/ : /· suggestion ·/,
      );
      expect(card?.querySelector(".ui-chip")).toBeNull();
    }
    expect(chat.querySelector(".ait-why")?.textContent).toBe(
      "Why: Passed to Sophea at 14:21.",
    );
    expect(
      within(chat)
        .getByRole("link", { name: "Open chat" })
        .getAttribute("href"),
    ).toBe("#/tgcontact");
    const late = needs.getByRole("article", {
      name: "T-0041 · Clean the roof water tank",
    });
    expect(late.querySelector(".ait-why")?.textContent).toBe(
      "Why: due 27/11/2026, not done yet.",
    );
    const books = needs.getByRole("article", {
      name: "The Books check found 2 to fix and 3 to check",
    });
    expect(
      within(books)
        .getByRole("link", { name: "Open Books check" })
        .getAttribute("href"),
    ).toBe("#/bookscheck");
    fireEvent.click(needs.getByRole("button", { name: "See all 6" }));
    const limit = needs.getByRole("article", {
      name: "Tenant helper has used 80% of this month's limit",
    });
    expect(within(limit).getByText("Near limit")).toBeTruthy();
    fireEvent.click(needs.getByRole("button", { name: "Show fewer" }));
    expect(needs.getAllByRole("article")).toHaveLength(5);
    // Three a row on a desktop; the cards left over share the last rows.
    const spans = (count: number) =>
      Array.from({ length: count }, (_, index) => needSpan(index, count));
    expect(spans(1)).toEqual([6]);
    expect(spans(2)).toEqual([3, 3]);
    expect(spans(3)).toEqual([2, 2, 2]);
    expect(spans(4)).toEqual([3, 3, 3, 3]);
    expect(spans(5)).toEqual([2, 2, 2, 3, 3]);
    expect(spans(7)).toEqual([2, 2, 2, 3, 3, 3, 3]);
    expect(spans(8)).toEqual([2, 2, 2, 2, 2, 2, 3, 3]);
  });

  it("TEST-FE-2680 the Needs you buttons make the same saves as the lists, only for a reader who may, and Open Tasks shows the Tasks list", async () => {
    const api = fakeApi(busyDay());
    page(api);
    const needs = await needsSection();
    const card = needs.getByRole("article", {
      name: "U204: air-con repair is 5 days late",
    });
    expect(
      within(card).getByText("Give to Dara, due 30/11/2026."),
    ).toBeTruthy();
    expect(
      within(card).getByRole("link", { name: "UP-0127" }).getAttribute("href"),
    ).toContain("report-127");
    fireEvent.click(within(card).getByRole("button", { name: "Give task" }));
    expect(api.decide).toHaveBeenCalledWith("p1", 15, { decision: "GIVE" });
    expect(
      await screen.findByText(
        "Task given. The employee has it in the Staff bot now.",
      ),
    ).toBeTruthy();
    const faq = (await needsSection()).getByRole("article", {
      name: "Add this answer to the FAQ?",
    });
    expect(faq.querySelector(".ait-why")?.textContent).toBe(
      "Why: for the Tenant helper, so the AI can answer it itself next time.",
    );
    fireEvent.click(within(faq).getByRole("button", { name: "Add to FAQ" }));
    expect(api.faqDecide).toHaveBeenCalledWith("p1", 3, "ADD");
    fireEvent.click(
      (await needsSection()).getByRole("button", { name: "Open Tasks" }),
    );
    expect(await screen.findByRole("heading", { name: "Tasks" })).toBeTruthy();
    cleanup();
    // A Manager without Give tasks and FAQ: the cards show, their buttons do not.
    page(fakeApi(busyDay({ can_give: false, can_faq: false })));
    const read = await needsSection();
    expect(read.queryByRole("button", { name: "Give task" })).toBeNull();
    expect(read.queryByRole("button", { name: "Not now" })).toBeNull();
    expect(read.queryByRole("button", { name: "Add to FAQ" })).toBeNull();
  });

  it("TEST-FE-2681 Your AI team shows only the AI staff the reader may open, each with its face, status, main number of the day and cost, and the cost of all of them", async () => {
    page(fakeApi(busyDay()));
    const team = within(await around("Your AI team", "section"));
    expect(
      team.getAllByRole("article").map((card) => card.dataset.staff),
    ).toEqual(["AI_MANAGER", "TENANT_HELPER", "ACCOUNTANT_AI"]);
    expect(team.getByText("Cost this month: $38.10 of $80.00")).toBeTruthy();
    const helper = team.getByRole("article", { name: "Tenant helper" });
    expect(
      helper.querySelector("svg.ais-face")?.getAttribute("data-staff"),
    ).toBe("TENANT_HELPER");
    expect(within(helper).getByText("Near limit")).toBeTruthy();
    expect(helper.querySelector(".ait-big")?.textContent).toBe(
      "41 answers today",
    );
    expect(within(helper).getByText("2 hand-overs")).toBeTruthy();
    expect(
      within(helper)
        .getByRole("link", { name: "Tenant helper" })
        .getAttribute("href"),
    ).toBe("#/helperhistory");
    expect(
      team
        .getByRole("article", { name: "Accountant AI" })
        .querySelector(".ait-big")?.textContent,
    ).toBe("3 bills read today");
    expect(
      teamCost([
        staff({
          staff: "AI_MANAGER",
          month_cost: "$1,250.40",
          monthly_limit: "$2,000.00",
        }),
        staff({
          staff: "ACCOUNTANT_AI",
          month_cost: "$0.65",
          monthly_limit: "$20.00",
        }),
      ]),
    ).toEqual(["$1,251.05", "$2,020.00"]);
    expect(
      teamCost([staff({ staff: "AI_MANAGER", month_cost: "USD 1.00" })]),
    ).toBeNull();
  });

  it("TEST-FE-2682 Today lists what happened, newest first and at most 10 lines; each line opens its list or the chat", async () => {
    const lines = todayLines("en", busyDay());
    expect(lines.map((line) => [line.time, line.who, line.text])).toEqual([
      [
        "15:08",
        "AI Manager",
        "Suggested: U204: air-con repair is 5 days late. Waiting for you.",
      ],
      [
        "14:21",
        "Tenant helper",
        "Passed Sok Dara · Unit U208 to Sophea: Asks to keep an e-bike in the room and charge it there. No answer yet.",
      ],
      [
        "13:30",
        "AI Manager",
        "Asked Rithy: Was the roof water tank cleaned? No answer yet.",
      ],
      [
        "10:15",
        "Front desk AI",
        "Passed Li Wei to Sophea: Asks for a lower price. Sophea answered at 10:32.",
      ],
      [
        "10:02",
        "Dara · task from an AI suggestion",
        "Task T-0044, U112 no water: done.",
      ],
      [
        "09:05",
        "AI Manager",
        "Suggested an FAQ answer: Where do I put my rubbish?",
      ],
      [
        "08:10",
        "AI Manager",
        "Suggested: U112: no water. You gave it to Dara as T-0044.",
      ],
    ]);
    const many = busyDay({
      suggestions: Array.from({ length: 12 }, (_, index) =>
        suggestion({
          number: index + 1,
          time: `0${String(index % 10)}:${String(10 + index)}`,
        }),
      ),
    });
    page(fakeApi(many));
    const today = within(await around("Today", "section"));
    expect(today.getAllByRole("listitem")).toHaveLength(10);
    expect(today.getByText("7 more in All work.")).toBeTruthy();
    expect(
      today.getByText(
        "Single AI answers are counted on each AI's card, not listed here.",
      ),
    ).toBeTruthy();
    expect(
      today.getAllByRole("link", { name: "Chat" })[0]?.getAttribute("href"),
    ).toBe("#/tgcontact");
    fireEvent.click(
      today.getAllByRole("button", { name: "Question" })[0] ?? document.body,
    );
    expect(
      await screen.findByRole("heading", { name: "Questions to staff" }),
    ).toBeTruthy();
  });

  it("TEST-FE-2683 All work today keeps the five lists, New task and Reports, the menu calls the page AI team, and an earlier day is named by its date", async () => {
    const today = page(fakeApi(busyDay()));
    const all = within(await around("All work today", "nav"));
    expect(
      all.getAllByRole("button").map((button) => button.textContent),
    ).toEqual([
      "Suggestions 2",
      "Tasks 3",
      "Questions to staff 1",
      "Hand-overs 2",
      "FAQ suggestions 1",
      "Reports 0",
      "New task",
    ]);
    expect(
      all
        .getByRole("button", { name: "Suggestions 2" })
        .getAttribute("aria-pressed"),
    ).toBe("true");
    fireEvent.click(all.getByRole("button", { name: "New task" }));
    expect(
      await screen.findByRole("region", { name: "New task" }),
    ).toBeTruthy();
    expect(
      all.getByRole("button", { name: "Tasks 3" }).getAttribute("aria-pressed"),
    ).toBe("true");
    expect([pageName("aioffice", "en"), pageName("aioffice", "km")]).toEqual([
      "AI team",
      "ក្រុម AI",
    ]);
    const group = MENU.find((entry) => entry.label?.[0] === "AI staff");
    expect(group?.items[0]?.page).toBe("aioffice");
    // An earlier day is named by its date, not "this day" (owner, 5 Dec 2026).
    today.unmount();
    page(fakeApi(busyDay({ day: "2026-11-28" })));
    expect(await around("Saturday 28/11/2026", "section")).toBeTruthy();
    expect(await around("All work on 28/11/2026", "nav")).toBeTruthy();
    const team = within(await around("Your AI team", "section"));
    expect(team.getAllByText(/on 28\/11\/2026$/).length).toBeGreaterThan(0);
    expect(document.body.textContent).not.toMatch(/this day/i);
  });
});
